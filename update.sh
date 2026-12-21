#!/usr/bin/env bash
# 重新构建并重启并集（Docker，宿主网络）。用法：./update.sh
#
# 部署配置不放在仓库里，默认读 ~/.config/union/union.env（可用 UNION_ENV_FILE 指定），可写：
#   UNION_PORT=3100
#   UNION_DATA_DIR=/path/to/data          # 容器内 /data，须归 uid 1000
#   JWT_SECRET=...                        # 至少 32 位，换掉会让所有人重新登录
#   BUILD_PROXY=http://127.0.0.1:7897     # 可选：构建时下载依赖用的代理
#   UNION_COMPOSE_OVERRIDE=deploy/xxx.yml # 可选：额外的 compose 文件
#
# 为什么用宿主网络：宿主代理通常只监听 127.0.0.1，默认 bridge 网络里的构建容器连不上，
# ~/.docker/config.json 里的 host.docker.internal 在 Linux 上默认也解析不了。
# 运行期同样用宿主网络（docker-compose.yml 的 network_mode: host），改 compose 时不要再加回 ports。
set -euo pipefail
cd "$(dirname "$0")"

ENV_FILE="${UNION_ENV_FILE:-$HOME/.config/union/union.env}"
if [ -f "$ENV_FILE" ]; then
  set -a; . "$ENV_FILE"; set +a
else
  echo "未找到 $ENV_FILE，改用当前目录的 .env（如有）" >&2
fi

FILES=(-f docker-compose.yml)
if [ -n "${UNION_COMPOSE_OVERRIDE:-}" ]; then FILES+=(-f "$UNION_COMPOSE_OVERRIDE"); fi

# 拉最新代码（如需可解开下面这一行）
# git pull --rebase --autostash

# 更新前备份数据库（容器还在跑也安全，用 SQLite 在线备份）
DB="${UNION_DATA_DIR:-$HOME/.union}/union.db"
if [ -f "$DB" ] && command -v sqlite3 >/dev/null; then
  BAK="$DB.bak-$(date +%Y%m%d-%H%M%S)"
  sqlite3 "$DB" ".backup '$BAK'"
  echo "已备份数据库：$BAK"
  # 只保留最近 10 份自动备份
  ls -1t "$DB".bak-2* 2>/dev/null | tail -n +11 | xargs -r rm -f
fi

DOCKER_BUILDKIT=1 COMPOSE_DOCKER_CLI_BUILD=1 docker compose "${FILES[@]}" build
docker compose "${FILES[@]}" down
docker compose "${FILES[@]}" up -d
docker compose "${FILES[@]}" ps

PORT="${UNION_PORT:-3100}"
for i in $(seq 1 30); do
  if curl -fs -o /dev/null "http://127.0.0.1:$PORT/health"; then echo "健康检查通过：http://127.0.0.1:$PORT"; exit 0; fi
  sleep 1
done
echo "30 秒内健康检查没通过，看日志：docker logs union-app" >&2
exit 1
