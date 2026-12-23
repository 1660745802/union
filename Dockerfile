# 多阶段构建：Web 静态产物 + 服务端，最终镜像单进程运行（server 托管 web/dist）
FROM node:22-bookworm-slim AS web-build
WORKDIR /src/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-bookworm-slim AS server-build
ARG NPM_CONFIG_DISTURL=https://npmmirror.com/mirrors/node
WORKDIR /src/server
# better-sqlite3 是原生模块，编译需要 python3/make/g++；仅本阶段安装，不进最终镜像
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY server/package*.json ./
RUN npm_config_disturl="$NPM_CONFIG_DISTURL" npm ci
COPY server/ ./
RUN npm run build && cp -r src/kernel/db/migrations dist/kernel/db/ && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=3100 DATA_DIR=/data WEB_DIR=/app/web/dist
WORKDIR /app
COPY --from=server-build --chown=node:node /src/server/package*.json ./
COPY --from=server-build --chown=node:node /src/server/node_modules ./node_modules
COPY --from=server-build --chown=node:node /src/server/dist ./dist
COPY --from=web-build --chown=node:node /src/web/dist ./web/dist
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3100) + '/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
