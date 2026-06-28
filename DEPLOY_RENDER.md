# Render 发布步骤

## 1. 准备 GitHub 仓库

只上传 `outputs` 目录里的项目文件，不要上传：

- `.env`
- `node_modules/`

它们已经写在 `.gitignore` 里。

如果你用命令行，可以在 `outputs` 目录执行：

```bash
git init
git add .
git commit -m "Initial collab todo app"
```

然后在 GitHub 新建仓库，把本地仓库 push 上去。

## 2. 在 Render 创建 Web Service

1. 打开 https://render.com
2. 点击 `New +`
3. 选择 `Web Service`
4. 连接刚才的 GitHub 仓库
5. 如果 Render 没有自动读取 `render.yaml`，手动填：

```text
Runtime: Node
Build Command: npm install
Start Command: npm run init-db && npm start
```

## 3. 添加环境变量

在 Render 的 `Environment` 里添加：

```text
NODE_ENV=production
DATABASE_URL=你的 Supabase Transaction pooler 连接串
```

注意：不要把 `.env` 上传到 GitHub。Render 上只需要在环境变量里填 `DATABASE_URL`。

## 4. 部署后检查

Render 部署完成后会给你一个公网地址，例如：

```text
https://collab-todo.onrender.com
```

打开后注册第一个账号，它会自动成为管理员。

## 5. 常见问题

如果看到数据库连接失败：

- 确认 `DATABASE_URL` 是 Supabase 的 `Transaction pooler` 或 `Session pooler` URI。
- 确认密码没有保留方括号 `[]`。
- 如果密码里有特殊字符，建议在 Supabase 重置成只包含字母数字的新密码。

如果看到端口相关报错：

- Render 会自动注入 `PORT`，代码已经支持 `process.env.PORT`，不用手动设置。
