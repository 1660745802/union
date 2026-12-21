# 并集 Union — 后端

Fastify 5 + TypeScript + SQLite（better-sqlite3，WAL）。模块化单体：HTTP API + SSE 实时通道 + 小应用静态分发。

## 目录

```
src/kernel/      基础设施：config、db（迁移）、access（可见性唯一实现）、http（响应/错误）、auth、storage、sync（change_log + rev）
src/modules/     业务模块：identity / social / entries / media / sync / miniapps / rituals
tests/           vitest（可见性矩阵、关系、回收站、小应用、仪式）
```

## 运行

```bash
cd server
npm install
JWT_SECRET=$(openssl rand -hex 32) DATA_DIR=~/.union PORT=3100 npm run dev
```

- `DATA_DIR` 下放 `union.db`、`uploads/`、`miniapps/`、`backups/`。
- 首次启动若 `users` 表为空，`GET /api/v1/setup/status` 返回 `needs_setup: true`，浏览器打开 `/setup` 建管理员。
- 生产构建：`npm run build`（含迁移文件复制）→ `node dist/index.js`。

## 测试

```bash
npm test          # vitest run
npm run typecheck # tsc --noEmit
```

## 约定

- 响应统一 `{data}` / `{error:{code,message,details?}}`，HTTP 状态码与 `code` 语义一致。
- 鉴权：`Authorization: Bearer <access_token>`；401 时用 `/api/v1/auth/refresh` 换新令牌（refresh 轮换 + 重用检测）。
- 可见性判定**只**在 `src/kernel/access/` 实现，任何模块不得自行拼 SQL 判权。
- 迁移只增不改：`src/kernel/db/migrations/NNNN_*.sql`，已应用的不可再修改。

## 相关文档

- 架构与 DDL：`../docs/ARCHITECTURE.md`
- 需求与规则：`../docs/REQUIREMENTS.md`
- 部署：`../Dockerfile`、`../docker-compose.yml`、`../.env.example`
