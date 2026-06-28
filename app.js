let state = { currentUser: null, users: [], tasks: [] };
let filter = "all";
let events = null;
let authMode = "login";

const appShell = document.querySelector("#appShell");
const loginView = document.querySelector("#loginView");
const loginForm = document.querySelector("#loginForm");
const loginNameEl = document.querySelector("#loginName");
const loginEmailEl = document.querySelector("#loginEmail");
const loginPasswordEl = document.querySelector("#loginPassword");
const registerFields = document.querySelector("#registerFields");
const authSubmitBtn = document.querySelector("#authSubmitBtn");
const toggleAuthBtn = document.querySelector("#toggleAuthBtn");
const currentUserNameEl = document.querySelector("#currentUserName");
const currentUserRoleEl = document.querySelector("#currentUserRole");
const memberListEl = document.querySelector("#memberList");
const newMemberEl = document.querySelector("#newMember");
const newMemberEmailEl = document.querySelector("#newMemberEmail");
const newMemberPasswordEl = document.querySelector("#newMemberPassword");
const addMemberBtn = document.querySelector("#addMemberBtn");
const memberPermissionNote = document.querySelector("#memberPermissionNote");
const logoutBtn = document.querySelector("#logoutBtn");
const taskForm = document.querySelector("#taskForm");
const taskTitleEl = document.querySelector("#taskTitle");
const taskAssigneesEl = document.querySelector("#taskAssignees");
const taskListEl = document.querySelector("#taskList");
const toastEl = document.querySelector("#toast");

function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;"
  }[char]));
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toastEl.classList.remove("show"), 1800);
}

async function postJson(url, payload = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) throw new Error(data.error || "操作失败");
  return data;
}

async function sendAction(payload) {
  try {
    await postJson("/api/action", payload);
  } catch (error) {
    showToast(error.message);
  }
}

function currentUserId() {
  return state.currentUser?.id || null;
}

function isAdmin() {
  return state.currentUser?.role === "admin";
}

function userName(id) {
  return state.users.find(user => user.id === id)?.name || "未知成员";
}

function canEditTask(task) {
  const userId = currentUserId();
  return isAdmin() || task.creatorId === userId || task.assigneeIds.includes(userId);
}

function canDeleteTask(task) {
  return isAdmin() || task.creatorId === currentUserId();
}

function formatTime(timestamp) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(timestamp));
}

function renderAuthMode() {
  const registering = authMode === "register";
  registerFields.classList.toggle("hidden", !registering);
  authSubmitBtn.textContent = registering ? "注册并进入" : "登录";
  toggleAuthBtn.textContent = registering ? "已有账号？登录" : "还没有账号？注册";
}

function renderAuth() {
  const loggedIn = Boolean(state.currentUser);
  loginView.classList.toggle("hidden", loggedIn);
  appShell.classList.toggle("hidden", !loggedIn);
  renderAuthMode();

  if (!loggedIn) return;
  currentUserNameEl.textContent = state.currentUser.name;
  currentUserRoleEl.textContent = isAdmin() ? "管理员" : "成员";
  addMemberBtn.disabled = !isAdmin();
  newMemberEl.disabled = !isAdmin();
  newMemberEmailEl.disabled = !isAdmin();
  newMemberPasswordEl.disabled = !isAdmin();
  memberPermissionNote.textContent = isAdmin() ? "管理员可以添加团队成员账号" : "仅管理员可添加成员";
}

function renderMembers() {
  taskAssigneesEl.innerHTML = state.users.map(user => (
    `<option value="${escapeHtml(user.id)}" ${user.id === currentUserId() ? "selected" : ""}>${escapeHtml(user.name)}</option>`
  )).join("");

  memberListEl.innerHTML = state.users.map(user => {
    const badge = user.id === currentUserId() ? "当前" : user.role === "admin" ? "管理员" : "成员";
    return `<div class="member-chip"><span>${escapeHtml(user.name)}</span><span class="badge">${badge}</span></div>`;
  }).join("");
}

function getChildren(parentId) {
  return state.tasks
    .filter(task => task.parentId === parentId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

function flattenTasks(parentId = null, depth = 0) {
  return getChildren(parentId).flatMap(task => [
    { ...task, depth },
    ...flattenTasks(task.id, depth + 1)
  ]);
}

function matchesFilter(task) {
  if (filter === "open") return !task.done;
  if (filter === "done") return task.done;
  if (filter === "mine") return task.assigneeIds.includes(currentUserId());
  return true;
}

function visibleWithAncestors(tasks) {
  if (filter === "all") return tasks;
  const visibleIds = new Set();
  const byId = new Map(state.tasks.map(task => [task.id, task]));

  tasks.forEach(task => {
    if (!matchesFilter(task)) return;
    let cursor = task;
    while (cursor) {
      visibleIds.add(cursor.id);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
    }
  });

  return tasks.filter(task => visibleIds.has(task.id));
}

function assigneeSelect(task) {
  return `<select class="assignees" data-action="assignees" data-id="${task.id}" multiple size="2" ${canEditTask(task) ? "" : "disabled"}>${state.users.map(user => (
    `<option value="${escapeHtml(user.id)}" ${task.assigneeIds.includes(user.id) ? "selected" : ""}>${escapeHtml(user.name)}</option>`
  )).join("")}</select>`;
}

function renderTasks() {
  const flatTasks = flattenTasks();
  const visibleTasks = visibleWithAncestors(flatTasks);

  document.querySelector("#totalCount").textContent = state.tasks.length;
  document.querySelector("#openCount").textContent = state.tasks.filter(task => !task.done).length;
  document.querySelector("#doneCount").textContent = state.tasks.filter(task => task.done).length;

  if (!visibleTasks.length) {
    taskListEl.innerHTML = `<div class="empty">暂无事项</div>`;
    return;
  }

  taskListEl.innerHTML = visibleTasks.map(task => {
    const editable = canEditTask(task);
    const deletable = canDeleteTask(task);
    return `
      <article class="task-row ${task.done ? "done" : ""}" data-depth="${task.depth}" style="--depth:${task.depth}">
        <input class="checkbox" data-action="toggle" data-id="${task.id}" type="checkbox" ${task.done ? "checked" : ""} ${editable ? "" : "disabled"} aria-label="完成事项" />
        <input data-action="title" data-id="${task.id}" type="text" value="${escapeHtml(task.title)}" ${editable ? "" : "disabled"} aria-label="事项标题" />
        <div class="meta">
          <span>创建人：${escapeHtml(task.creatorName || userName(task.creatorId))}</span>
          <span>创建时间：${formatTime(task.createdAt)}</span>
        </div>
        ${assigneeSelect(task)}
        <div class="actions">
          <button class="icon-btn" data-action="add-child" data-id="${task.id}" type="button" title="添加子事项">＋</button>
          <button class="icon-btn" data-action="indent" data-id="${task.id}" type="button" title="缩进为上一事项的子事项" ${editable ? "" : "disabled"}>→</button>
          <button class="icon-btn" data-action="outdent" data-id="${task.id}" type="button" title="减少缩进" ${editable ? "" : "disabled"}>←</button>
          <button class="icon-btn danger" data-action="delete" data-id="${task.id}" type="button" title="删除事项" ${deletable ? "" : "disabled"}>×</button>
        </div>
      </article>
    `;
  }).join("");
}

function renderFilters() {
  document.querySelectorAll(".filter-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.filter === filter);
  });
}

function render() {
  renderAuth();
  if (!state.currentUser) return;
  renderMembers();
  renderTasks();
  renderFilters();
}

function selectedAssigneeIds(selectEl) {
  const selected = Array.from(selectEl.selectedOptions).map(option => option.value);
  return selected.length ? selected : [currentUserId()];
}

function findTask(id) {
  return state.tasks.find(task => task.id === id);
}

function descendantIds(id) {
  const children = state.tasks.filter(task => task.parentId === id);
  return children.flatMap(child => [child.id, ...descendantIds(child.id)]);
}

function indentTask(id) {
  const flat = flattenTasks();
  const index = flat.findIndex(task => task.id === id);
  if (index <= 0) {
    showToast("没有可作为父事项的上一条任务");
    return;
  }

  const previous = flat[index - 1];
  if (descendantIds(id).includes(previous.id)) {
    showToast("不能缩进到自己的子事项下面");
    return;
  }

  sendAction({ type: "update-task", id, parentId: previous.id });
}

function outdentTask(id) {
  const task = findTask(id);
  if (!task || !task.parentId) {
    showToast("已经是顶层事项");
    return;
  }
  const parent = findTask(task.parentId);
  sendAction({ type: "update-task", id, parentId: parent ? parent.parentId : null });
}

toggleAuthBtn.addEventListener("click", () => {
  authMode = authMode === "login" ? "register" : "login";
  renderAuthMode();
});

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  const payload = {
    email: loginEmailEl.value.trim(),
    password: loginPasswordEl.value
  };
  if (authMode === "register") payload.name = loginNameEl.value.trim();

  try {
    const data = await postJson(authMode === "register" ? "/api/register" : "/api/login", payload);
    state = data.state;
    loginPasswordEl.value = "";
    startEvents();
    render();
  } catch (error) {
    showToast(error.message);
  }
});

logoutBtn.addEventListener("click", async () => {
  try {
    await postJson("/api/logout");
    if (events) events.close();
    state.currentUser = null;
    render();
  } catch (error) {
    showToast(error.message);
  }
});

addMemberBtn.addEventListener("click", () => {
  const name = newMemberEl.value.trim();
  const email = newMemberEmailEl.value.trim();
  const password = newMemberPasswordEl.value;
  if (!name || !email || !password) return;
  sendAction({ type: "add-user", name, email, password });
  newMemberEl.value = "";
  newMemberEmailEl.value = "";
  newMemberPasswordEl.value = "";
});

[newMemberEl, newMemberEmailEl, newMemberPasswordEl].forEach(input => {
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      addMemberBtn.click();
    }
  });
});

taskForm.addEventListener("submit", event => {
  event.preventDefault();
  const title = taskTitleEl.value.trim();
  if (!title) return;
  sendAction({
    type: "create-task",
    title,
    assigneeIds: selectedAssigneeIds(taskAssigneesEl)
  });
  taskTitleEl.value = "";
});

document.querySelector(".filters").addEventListener("click", event => {
  const button = event.target.closest("button[data-filter]");
  if (!button) return;
  filter = button.dataset.filter;
  render();
});

taskListEl.addEventListener("click", event => {
  const target = event.target.closest("[data-action]");
  if (!target || target.disabled) return;
  const id = target.dataset.id;
  const action = target.dataset.action;

  if (action === "add-child") {
    const title = prompt("输入子事项名称");
    if (title && title.trim()) {
      sendAction({ type: "create-task", title: title.trim(), parentId: id, assigneeIds: [currentUserId()] });
    }
  }
  if (action === "indent") indentTask(id);
  if (action === "outdent") outdentTask(id);
  if (action === "delete" && confirm("确认删除该事项及其所有子事项？")) {
    sendAction({ type: "delete-task", id });
  }
});

taskListEl.addEventListener("change", event => {
  const target = event.target;
  const id = target.dataset.id;
  const action = target.dataset.action;
  if (!id || target.disabled) return;

  if (action === "toggle") {
    sendAction({ type: "update-task", id, done: target.checked });
  }
  if (action === "assignees") {
    sendAction({ type: "update-task", id, assigneeIds: selectedAssigneeIds(target) });
  }
  if (action === "title") {
    sendAction({ type: "update-task", id, title: target.value });
  }
});

function startEvents() {
  if (events) events.close();
  events = new EventSource("/api/events");
  events.onmessage = event => {
    state = JSON.parse(event.data);
    render();
  };
  events.onerror = () => showToast("实时连接正在重试");
}

async function init() {
  const response = await fetch("/api/state");
  state = await response.json();
  if (state.currentUser) startEvents();
  render();
}

init().catch(() => showToast("应用初始化失败"));
