# 并集 Union：两个人的共同空间

自部署的情侣空间（多用户小社区）。注册（邀请制）后两人绑定成情侣；每条内容按三档可见性（情侣 / 私密 / 公开，公开指本站登录用户可见）控制给谁看，评论跟随所属内容。内容分三层：回忆（日记、相册、时空胶囊）、日常（纪念日、愿望、今日一问）、玩乐（可在线更新的 H5 小应用）。

单仓库包含后端（`server/`，Fastify + TypeScript + SQLite）、Web（`web/`，Vue 3 + Vite）、Android（`android/`，Kotlin + Compose）三部分。

## 快速开始

```bash
cp .env.example .env     # 至少填 JWT_SECRET：openssl rand -hex 32
mkdir -p ~/.union && sudo chown 1000:1000 ~/.union   # 容器以 uid 1000 运行，数据目录须归它所有
docker compose up -d     # 构建镜像并启动（也可先单独 docker compose build），访问 http://localhost:3100
```

更新部署：`./update.sh`（读 `~/.config/union/union.env`，先备份数据库，再构建、重启并等健康检查通过）。容器用宿主网络（`network_mode: host`），直接监听宿主 `UNION_PORT`，能访问只绑 127.0.0.1 的本机服务（如 AI 网关）。构建也走宿主网络；需要代理时设 `BUILD_PROXY=http://127.0.0.1:<端口>`，不要依赖 `~/.docker/config.json` 里的 `host.docker.internal`（Linux 默认解析不了）。

首次访问 `/setup`，由管理员自行设置账号和密码。数据保存在 `UNION_DATA_DIR`（默认 `~/.union`，容器内 `/data`）。可选环境变量（`UNION_PORT`、`TZ`、`ALLOW_REGISTRATION`、`PUBLIC_FEED_ENABLED`、`SITE_NAME`、`SITE_URL`、`CORS_ORIGINS`）见 `.env.example`。推送用 `NTFY_URL`、`NTFY_TOKEN`，详见 `docs/ARCHITECTURE.md`。

本地开发：

```bash
cd server && npm install && DATA_DIR=../data/dev JWT_SECRET=<32+ 字符> npm run dev   # :3100
cd web && npm install && npm run dev                                                 # :5173，/api 代理到 :3100
cd android && ./gradlew :app:assembleDebug                                           # JDK 17
```

## 文档

文档分层、各文档职责与更新规则见 [docs/README.md](docs/README.md)。

## 模块说明

- [server/README.md](server/README.md)
- [web/README.md](web/README.md)
- [android/README.md](android/README.md)
- 小应用示例：`examples/`；打包：`node tools/pack-miniapps.mjs`，产物在 `dist-miniapps/`（不入库）
