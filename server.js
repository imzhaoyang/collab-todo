const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { pool, initDb } = require("./db");

const PORT = process.env.PORT || 4173;
const PUBLIC_DIR = __dirname;
const SESSION_COOKIE = "collab_todo_session";
const SESSION_DAYS = 30;

const clients = new Set();
let dbReady = initDb();

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { hash, salt };
}

function verifyPassword(password, user) {
  const { hash } = hashPassword(password, user.password_salt);
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(user.password_hash, "hex"));
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function toPublicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: new Date(user.created_at).getTime()
  };
}

function mapTask(row) {
  return {
    id: row.id,
    title: row.title,
    creatorId: row.creator_id,
    parentId: row.parent_id,
    done: row.done,
    createdAt: new Date(row.created_at).getTime(),
    updatedAt: new Date(row.updated_at).getTime(),
    creatorName: row.creator_name,
    assigneeIds: row.assignee_ids || [],
    assigneeNames: row.assignee_names || []
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function parseCookies(req) {
  return Object.fromEntries(String(req.headers.cookie || "").split(";").filter(Boolean).map(pair => {
    const [key, ...value] = pair.trim().split("=");
    return [key, decodeURIComponent(value.join("="))];
  }));
}

function sessionCookie(token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}

function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

async function getCurrentUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;

  const result = await pool.query(
    `SELECT users.*
     FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = $1 AND sessions.expires_at > now()`,
    [hashToken(token)]
  );
  return result.rows[0] || null;
}

async function requireUser(req, res) {
  const user = await getCurrentUser(req);
  if (!user) sendJson(res, 401, { ok: false, error: "请先登录" });
  return user;
}

async function createSession(res, user) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000);
  await pool.query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
    [hashToken(token), user.id, expiresAt]
  );
  res.setHeader("Set-Cookie", sessionCookie(token));
}

async function clearSession(req, res) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
  res.setHeader("Set-Cookie", clearSessionCookie());
}

async function fetchUsers() {
  const result = await pool.query("SELECT id, name, email, role, created_at FROM users ORDER BY created_at ASC");
  return result.rows.map(toPublicUser);
}

async function fetchTasks() {
  const result = await pool.query(
    `SELECT
       tasks.*,
       creators.name AS creator_name,
       COALESCE(array_agg(assignees.id ORDER BY assignees.name) FILTER (WHERE assignees.id IS NOT NULL), '{}') AS assignee_ids,
       COALESCE(array_agg(assignees.name ORDER BY assignees.name) FILTER (WHERE assignees.id IS NOT NULL), '{}') AS assignee_names
     FROM tasks
     JOIN users creators ON creators.id = tasks.creator_id
     LEFT JOIN task_assignees ON task_assignees.task_id = tasks.id
     LEFT JOIN users assignees ON assignees.id = task_assignees.user_id
     GROUP BY tasks.id, creators.name
     ORDER BY tasks.created_at ASC`
  );
  return result.rows.map(mapTask);
}

async function publicState(currentUser = null) {
  const [users, tasks] = await Promise.all([fetchUsers(), fetchTasks()]);
  return { currentUser: toPublicUser(currentUser), users, tasks };
}

async function broadcast() {
  const base = await publicState(null);
  clients.forEach(client => {
    const payload = { ...base, currentUser: toPublicUser(client.currentUser) };
    client.write(`data: ${JSON.stringify(payload)}\n\n`);
  });
}

async function findTask(client, id) {
  const result = await client.query("SELECT * FROM tasks WHERE id = $1", [id]);
  return result.rows[0] || null;
}

async function descendantIds(client, id) {
  const result = await client.query(
    `WITH RECURSIVE descendants AS (
       SELECT id FROM tasks WHERE parent_id = $1
       UNION ALL
       SELECT tasks.id FROM tasks JOIN descendants ON tasks.parent_id = descendants.id
     )
     SELECT id FROM descendants`,
    [id]
  );
  return result.rows.map(row => row.id);
}

async function canEditTask(client, user, task) {
  if (user.role === "admin" || task.creator_id === user.id) return true;
  const result = await client.query(
    "SELECT 1 FROM task_assignees WHERE task_id = $1 AND user_id = $2",
    [task.id, user.id]
  );
  return result.rowCount > 0;
}

async function validAssigneeIds(client, assigneeIds) {
  if (!Array.isArray(assigneeIds) || !assigneeIds.length) return [];
  const result = await client.query("SELECT id FROM users WHERE id = ANY($1::uuid[])", [assigneeIds]);
  return result.rows.map(row => row.id);
}

async function setTaskAssignees(client, taskId, assigneeIds) {
  await client.query("DELETE FROM task_assignees WHERE task_id = $1", [taskId]);
  if (!assigneeIds.length) return;
  await client.query(
    `INSERT INTO task_assignees (task_id, user_id)
     SELECT $1, unnest($2::uuid[])
     ON CONFLICT DO NOTHING`,
    [taskId, assigneeIds]
  );
}

async function handleRegister(req, res) {
  const payload = await readBody(req);
  const name = String(payload.name || "").trim();
  const email = String(payload.email || "").trim().toLowerCase();
  const password = String(payload.password || "");

  if (!name) throw new Error("请输入姓名");
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("请输入有效邮箱");
  if (password.length < 8) throw new Error("密码至少需要 8 位");

  const existingUsers = await pool.query("SELECT id FROM users LIMIT 1");
  const role = existingUsers.rowCount ? "member" : "admin";
  const { hash, salt } = hashPassword(password);

  try {
    const result = await pool.query(
      `INSERT INTO users (name, email, password_hash, password_salt, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [name, email, hash, salt, role]
    );
    const user = result.rows[0];
    await createSession(res, user);
    sendJson(res, 200, { ok: true, state: await publicState(user) });
    await broadcast();
  } catch (error) {
    if (error.code === "23505") throw new Error("这个邮箱已经注册");
    throw error;
  }
}

async function handleLogin(req, res) {
  const payload = await readBody(req);
  const email = String(payload.email || "").trim().toLowerCase();
  const password = String(payload.password || "");
  const result = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
  const user = result.rows[0];

  if (!user || !verifyPassword(password, user)) throw new Error("邮箱或密码不正确");

  await createSession(res, user);
  sendJson(res, 200, { ok: true, state: await publicState(user) });
}

async function handleAction(payload, user) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    switch (payload.type) {
      case "add-user": {
        if (user.role !== "admin") throw new Error("只有管理员可以添加成员");
        const name = String(payload.name || "").trim();
        const email = String(payload.email || "").trim().toLowerCase();
        const password = String(payload.password || "");
        if (!name) throw new Error("成员姓名不能为空");
        if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("请输入有效邮箱");
        if (password.length < 8) throw new Error("初始密码至少需要 8 位");
        const { hash, salt } = hashPassword(password);
        await client.query(
          `INSERT INTO users (name, email, password_hash, password_salt, role)
           VALUES ($1, $2, $3, $4, 'member')`,
          [name, email, hash, salt]
        );
        break;
      }
      case "create-task": {
        const title = String(payload.title || "").trim();
        if (!title) throw new Error("事项标题不能为空");
        const parentId = payload.parentId || null;
        if (parentId && !(await findTask(client, parentId))) throw new Error("父事项不存在");
        const assigneeIds = await validAssigneeIds(client, payload.assigneeIds);
        const taskResult = await client.query(
          `INSERT INTO tasks (title, creator_id, parent_id)
           VALUES ($1, $2, $3)
           RETURNING id`,
          [title, user.id, parentId]
        );
        await setTaskAssignees(client, taskResult.rows[0].id, assigneeIds.length ? assigneeIds : [user.id]);
        break;
      }
      case "update-task": {
        const task = await findTask(client, payload.id);
        if (!task) throw new Error("事项不存在");
        if (!(await canEditTask(client, user, task))) throw new Error("你没有权限修改这个事项");

        if (typeof payload.title === "string") {
          const title = payload.title.trim();
          if (!title) throw new Error("事项标题不能为空");
          await client.query("UPDATE tasks SET title = $1, updated_at = now() WHERE id = $2", [title, task.id]);
        }
        if (typeof payload.done === "boolean") {
          await client.query("UPDATE tasks SET done = $1, updated_at = now() WHERE id = $2", [payload.done, task.id]);
        }
        if (Array.isArray(payload.assigneeIds)) {
          const assigneeIds = await validAssigneeIds(client, payload.assigneeIds);
          await setTaskAssignees(client, task.id, assigneeIds.length ? assigneeIds : [user.id]);
          await client.query("UPDATE tasks SET updated_at = now() WHERE id = $1", [task.id]);
        }
        if (Object.hasOwn(payload, "parentId")) {
          const nextParent = payload.parentId || null;
          if (nextParent && !(await findTask(client, nextParent))) throw new Error("父事项不存在");
          const descendants = await descendantIds(client, task.id);
          if (nextParent !== task.id && !descendants.includes(nextParent)) {
            await client.query("UPDATE tasks SET parent_id = $1, updated_at = now() WHERE id = $2", [nextParent, task.id]);
          }
        }
        break;
      }
      case "delete-task": {
        const task = await findTask(client, payload.id);
        if (!task) throw new Error("事项不存在");
        if (user.role !== "admin" && task.creator_id !== user.id) throw new Error("只有创建人或管理员可以删除事项");
        await client.query("DELETE FROM tasks WHERE id = $1", [task.id]);
        break;
      }
      default:
        throw new Error("Unknown action");
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505") throw new Error("邮箱已存在");
    throw error;
  } finally {
    client.release();
  }
}

function serveStatic(req, res) {
  const requested = req.url === "/" ? "/index.html" : decodeURIComponent(req.url.split("?")[0]);
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const ext = path.extname(filePath);
    const type = ext === ".html" ? "text/html; charset=utf-8"
      : ext === ".js" ? "application/javascript; charset=utf-8"
      : ext === ".css" ? "text/css; charset=utf-8"
      : "application/octet-stream";
    res.writeHead(200, { "Content-Type": type });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    await dbReady;
    const url = req.url.split("?")[0];

    if (url === "/api/state") {
      sendJson(res, 200, await publicState(await getCurrentUser(req)));
      return;
    }

    if (url === "/api/register" && req.method === "POST") {
      await handleRegister(req, res);
      return;
    }

    if (url === "/api/login" && req.method === "POST") {
      await handleLogin(req, res);
      return;
    }

    if (url === "/api/logout" && req.method === "POST") {
      await clearSession(req, res);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (url === "/api/events") {
      const currentUser = await getCurrentUser(req);
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no"
      });
      res.currentUser = currentUser;
      res.write(`data: ${JSON.stringify(await publicState(currentUser))}\n\n`);
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }

    if (url === "/api/action" && req.method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      const payload = await readBody(req);
      await handleAction(payload, user);
      await broadcast();
      sendJson(res, 200, { ok: true });
      return;
    }

    serveStatic(req, res);
  } catch (error) {
    if (!res.headersSent) sendJson(res, 400, { ok: false, error: error.message });
  }
});

server.listen(PORT, () => {
  console.log(`Collaborative To Do List running at http://localhost:${PORT}`);
});
