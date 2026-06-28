# 协同 To Do List 发布说明

这个版本已经升级为 PostgreSQL / Supabase 持久化，并加入邮箱密码账号体系。

## 已实现

- 数据存储在 PostgreSQL，兼容 Supabase Postgres。
- 首个注册用户自动成为管理员，后续注册用户默认为普通成员。
- 用户使用邮箱 + 密码登录，密码使用 `crypto.scrypt` 加盐哈希保存。
- 会话保存在数据库 `sessions` 表中，浏览器只保存 HttpOnly Cookie。
- 任务记录创建人和多个执行人。
- 创建人、执行人、管理员可以编辑任务；只有创建人或管理员可以删除任务。
- 管理员可以创建成员账号并设置初始密码。
- 多浏览器窗口通过 Server-Sent Events 实时同步。

## 本地运行

先安装依赖：

```bash
npm install
```

配置数据库连接：

```bash
cp .env.example .env
```

把 `.env` 里的 `DATABASE_URL` 改成你的 PostgreSQL / Supabase 连接串。然后初始化数据库表：

```bash
DATABASE_URL="你的连接串" npm run init-db
```

启动服务：

```bash
DATABASE_URL="你的连接串" npm start
```

打开：

```text
http://localhost:4173
```

第一次注册的账号会自动成为管理员。

## Supabase 配置

1. 在 Supabase 新建项目。
2. 打开 Project Settings -> Database，复制 Connection string。
3. 使用 URI 格式，形如：

```text
postgresql://postgres:[YOUR-PASSWORD]@db.xxxxxx.supabase.co:5432/postgres
```

4. 设置环境变量：

```text
DATABASE_URL=postgresql://postgres:[YOUR-PASSWORD]@db.xxxxxx.supabase.co:5432/postgres
NODE_ENV=production
```

默认会启用 SSL；本地 PostgreSQL 如不需要 SSL，可设置：

```text
PGSSL=disable
```

## Render 部署建议

1. 将 `outputs` 目录上传到 GitHub 仓库。
2. 在 Render 新建 `Web Service`。
3. 配置：

```text
Runtime: Node
Build Command: npm install && npm run init-db
Start Command: npm start
```

4. 添加环境变量：

```text
DATABASE_URL=你的 Supabase 或 Render PostgreSQL 连接串
NODE_ENV=production
```

## 表结构

应用启动或执行 `npm run init-db` 时会自动创建：

- `users`：用户、角色、密码哈希
- `sessions`：登录会话
- `tasks`：任务主体
- `task_assignees`：任务执行人关联表

## 后续生产化建议

当前版本已经适合部署试用。正式长期使用时建议继续加：

1. 邮箱验证和忘记密码流程。
2. 团队空间、邀请链接和成员移除。
3. 任务排序、截止日期、备注、评论和操作日志。
4. 数据库迁移工具，例如 Prisma / Knex / node-pg-migrate。
5. 自动化测试、健康检查和错误监控。
