# 并集 Union · 架构设计（前后端 + App + 小应用平台）

本文是**工程架构的权威文档**：模块边界、关系与可见性、数据模型定稿、同步/实时、小应用运行时、Web 与 Android 工程结构、部署与演进路径。
> **实现状态约定**：以代码为准。标「规划」的内容是设计目标、尚未实现；标「待核」的是暂未能从代码确认的内容。
>
> **v1.2 修订**：从"单对情侣的单空间"扩展为**多用户实例**——用户注册后可**绑定情侣**；帖子有**三档可见性**（公开 / 情侣 / 私密）。原来的 `space` 概念拆为「个人」+「情侣」两层，`space_id` 不再出现在业务表里。

---

## 0. 架构目标与原则

把「并集」当成一个**长期演进的平台型项目**来设计，而不是一个日志 App：

| 目标 | 架构含义 |
|---|---|
| 功能可持续膨胀（日记 → 工具 → 小游戏 → 新玩法） | **App 是壳**：核心 App 只做通用能力；玩法/工具走**服务端下发的小应用包**；服务端按**模块化单体**组织，新能力 = 新模块 |
| 多用户的小型私域社区 | 账号 / 注册 / 情侣绑定 / 三档可见性是一等公民；访问控制集中在 `kernel/access` 一个地方 |
| 离线优先、多端一致 | **变更流（change_log）同步引擎** + 客户端幂等写入队列；Room 是 Android UI 的唯一数据源 |
| 两人实时互动 | 内置**实时网关**（当前为小应用 SSE 中继 + 在线状态；通用 WS 网关为规划），小应用和核心功能共用 |
| 数据主权 | 单机 Docker、SQLite 单文件、可整库备份；所有领域表由模块独占 |
| 未来能长大 | 用户、可见性、情侣域从第一天建模；存储 / 推送 / 实时 / AI 走接口隔离，单进程阻塞时可拆 worker/ws，SQLite 可换 Postgres |
| 安全默认 | 小应用与核心隔离（CSP、沙箱、能力授权、令牌不进 WebView）；私密 / 情侣 / 锁定胶囊的脱敏只有一个实现 |


---

## 1. 系统全景

```
 Web PWA (Vue 3 + Vite + Pinia)          Android (Kotlin + Compose, 多模块)
   └ 小应用宿主 iframe（不透明源）           └ MiniappActivity（WebView 宿主）
              │  HTTPS JSON / multipart / SSE（小应用实时）  │
 ┌────────────▼─────────────────────────────────────────────▼─────────┐
 │ server（Node ≥20，Fastify 5，单进程，同时托管 web/dist）             │
 │  modules: identity · social · entries · media · rituals ·           │
 │           miniapps（含 SSE 实时与 SDK 分发）· sync                  │
 │  kernel : access(可见性) · auth · db(迁移) · http · errors ·        │
 │           ids · clock · storage · static · sync · users             │
 └──────┬───────────────────────────┬─────────────────────────────────┘
        │ SQLite WAL (union.db)     │ 本地磁盘 uploads/ miniapps/<slug>/
```


进程模型：**一个 Node 进程**，SQLite WAL，better-sqlite3 同步写天然串行。定时任务由进程内调度器 `server/src/kernel/scheduler.ts` 执行（setInterval，启动 60s 后首跑，之后每小时）：孤儿附件清理、`runNotifyTick`（纪念日提醒、胶囊到期）。任务幂等（推送用 `notify_log` 去重）。另有 SSE 心跳（25s）。规划：`jobs` 表 outbox + scheduler（§2.4）；`UNION_ROLE=all|api|worker|ws` 拆进程（未落地）。部署见 §10。

---

## 2. 服务端：模块化单体

### 2.1 模块边界（每个模块独占自己的表）

> 实际已实现：`identity social entries media rituals miniapps sync`（`server/src/modules/`，其中 `sync` 只有 routes）。`memories realtime migration notify ai admin` 为规划；其职责当前分散在 entries/rituals/miniapps 路由。

| 模块 | 职责 | 拥有的表 | 对外（其他模块只能调 service，不能碰 repo/表） |
|---|---|---|---|
| `identity` | 注册、登录、访问令牌与刷新令牌、账号启用/停用、邀请码 | `users`, `refresh_tokens`, `invite_codes` | `authService`, `userService`, `requireAuth`, `requireAdmin` |
| `social` | **情侣绑定**、屏蔽、按用户名找人 | `couples`, `user_blocks`（`friend_relations` 表保留、不再读） | `coupleService.getActive(userId)`, `isPartner(a,b)`, `relationResolver` |
| `entries` | 条目/评论/印章、标签派生、**可见性校验与脱敏**、时间线/广场/主页查询、FTS 搜索、那年今日 | `entries`, `tags`, `entry_tags`, `reactions`, `entries_fts` | `entriesService`（唯一带脱敏的读入口） |
| `media` | 附件上传、EXIF、缩略图、取流、随机照片 | `attachments` | `mediaService.attach()`, `canServe(viewer, attachment)`, `randomCouplePhotos(coupleId)` |
| `rituals` | 纪念日/倒数、99 件小事、每日一问（双方同日同题、都答完才揭晓并生成条目）、那年今日、随机漫步、我们的月刊/年刊/里程碑回顾（共用 `digest.ts` 周期摘要） | `events`, `wishes`, `questions`, `couple_questions`, `question_answers`（胶囊落在 `entries`） | `ritualsService` |
| `memories` | **读模型**：双色日历（情侣） / 单色日历（个人）、统计、月刊数据、地图点位 | 无自有表 | `memoriesService.calendar()`, `stats()`, `mapPoints()` |
| `miniapps` | 小应用注册/版本/包校验/静态资源/共享 KV/对局/授权（状态以 `couple_id` 为域） | `miniapps`, `miniapp_state`, `miniapp_scores`, `miniapp_grants` | `miniappsService`, 静态路由，`/sdk/union.js`、`/sdk/bridge.json` |
| `realtime`（实际并入 `miniapps`） | SSE 订阅/发布、在线状态；内存连接表 | 无 | `miniapps/service.ts` 的 subscribe / publish / roomPresence |
| `sync` | 变更流读取（按请求者 rank 过滤/脱敏）、快照、撤销对齐 | `change_log`, `sync_meta` | `syncService.changesSince(requester)`, `snapshot(requester)` |
| `notify` | 设备与 ntfy topic、推送模板、限流、站内通知 | `devices`, `notifications` | `notifyService.toPartner(coupleId, …)`, `toUser(userId, …)` |
| `ai` | LLM 客户端（OpenAI 兼容，`AI_BASE_URL`）、提示词、限额；默认关闭 | 无（可选 `ai_usage` 记用量） | `aiService` |
| `admin` | 用户/邀请码管理、小应用管理 | `app_releases`（规划） | 复用各模块 service |
| `kernel` | 非业务横切：config、db、tx（含 `afterCommit`）、auth 中间件、**access（可见性矩阵）**、**calendar（站点时区日期算术）**、**events（进程内事件总线）**、jobs、storage 驱动、errors、ids、clock | `jobs`, `migrations` | 所有模块 |

**依赖规则（规划用 `dependency-cruiser` 在 CI 强制；当前无该配置）**：模块内部固定分层 `routes.ts` → `service.ts` → `repo.ts` → `domain.ts`；禁止模块 A 导入模块 B 的 `repo.ts`；禁止跨模块 JOIN；`kernel` 不依赖任何模块；`access` 通过 `social` 注入的关系解析器工作。

### 2.2 目录结构（以代码为准）

```
server/src/
├── app.ts config.ts index.ts
├── kernel/    access  auth/tokens  calendar  db/(migrations/0001–0007 *.sql)  clock errors http ids static storage sync users
└── modules/   identity social entries media rituals miniapps(routes service sdk) sync(routes)
server/tests/  helpers miniapps relations rituals trash visibility *.test.ts
tools/         e2e-smoke.mjs  install-examples.mjs
examples/      couple-toolbox love-ledger good-morning-night；dist-miniapps/*.zip 为打包产物
```
规划（未实现）：`kernel/jobs`、`workers/`、`contract/`。

**事件（`kernel/events`）**：`entries/service.ts` 在条目创建/更新的事务提交后（`kernel/db` 的 `afterCommit`）`emit('entry:created' | 'entry:updated', …)`；`notify/service.ts` 订阅后决定是否推伴侣（跳过 `source='system'`）。附件挂载与条目插入在 `createEntry` 同一事务里完成，通知不再由各路由分别触发。

### 2.3 请求生命周期

请求 → 认证中间件 → 模块路由 → zod 校验 → service（事务内）→ 响应 `ok(data)` / 错误 `AppError` → 统一错误处理。幂等写接口支持 `client_id` / `Idempotency-Key`。

### 2.4 领域事件与后台任务（当前：进程内调度器；jobs 表为规划）

- 当前代码**没有** `jobs` 表与独立 worker（调度器为进程内，见上）：今日一问在当天首次请求时惰性选题，纪念日倒数读取时计算；回收站 30 天自动清理未找到（`entries/service.ts` 只有手动 `purgeEntry`，待核）。
- 规划设计：`change_log` 是同步事实，`jobs` 是副作用事实（durable outbox，事务内写业务行 + job）。典型 job：`thumbnail.generate`、`capsule.unlock_notify`、`daily_question.pick`（00:05）、`event.remind`、`push.notify`、`recap.build`（每月 1 日）、`trash.purge`。scheduler 每 30s 扫到期任务，单任务超时 60s，`attempts>5` 标 failed。

### 2.5 账号、关系与可见性（核心领域规则）

#### 账号与注册
- `users.role`: `admin`（首个注册用户，全站只有一个，不能提升他人也不能降级或停用；管理小应用上架、APK 发布、邀请码、实例设置）/ `member`。`users.status`: `active` / `disabled`（停用立即生效：token_version++、公开内容下线）。
- 注册模式 `ALLOW_REGISTRATION=open|invite|closed`（默认 `invite`）：`open` 任何人可注册；`invite` 需有效邀请码（一次性；有效期由创建时的 `expires_in_sec` 决定，可为空即不过期；每个登录用户可在「我 → 邀请朋友」自己生成，同时最多 5 个未用的，`/api/v1/invites`；管理员另有 `/admin/invites`）；注册时 `users.invited_by` 记下邀请人，仅存库、界面与接口都不显示；`closed` 仅管理员创建。
- 密码哈希 bcrypt（cost 10）；无默认管理员密码，首次访问 `/setup` 由管理员自行设置。**访问令牌** JWT HS256 2h（`sub, ver, role`）；**刷新令牌** 32 字节随机、哈希入库 `refresh_tokens`，每次刷新旋转，旧令牌重用 → 撤销整族。
- 改密 / 重置 / 停用 → `users.token_version++`，所有访问令牌立即失效。

#### 关系模型
- **情侣绑定（唯一、互斥）**：每个用户同一时间最多一个 `status='active'` 的情侣。发起：按用户名找到对方 → 发请求（`couples.status='pending'`）→ 对方接受 → `active`，可设 `start_date`。取消/拒绝：pending 任一方可取消/拒绝（改 `ended`）。解绑：任一方发起 → 对方确认 → `ended`；生效后双方立即失去对方 `couple` 级条目的查看权；情侣域的共享仪式数据进入只读归档，仅双方可导出。重新绑定需先解除现有 active 关系。
- **屏蔽**：`user_blocks(blocker_id, blocked_id)`。被屏蔽方对屏蔽者的一切条目都不可见（包括公开级），不能发情侣请求，不能评论或回应；搜索不到对方。
- 关系变化（绑定/解绑/屏蔽）→ 在事务内 `recordChange(entity='couple')`，并把 `sync_meta.rev` 加一（见 §5）。

#### 三档可见性（`entries.visibility`）
| 级别 | 值 | 谁能看 | 阈值 |
|---|---|---|---|
| 公开 | `public` | 本站所有已登录、状态正常的注册用户（界面「站里的朋友都能看到」）；匿名访客看不到任何条目 | 1 |
| 情侣 | `couple` | 仅作者与已绑定（active）的情侣（界面「只有我们俩」） | 3 |
| 私密 | `private` | 仅作者本人（界面「只有自己」） | 4 |

- **查看者等级**：未登录访客 0；已登录注册用户 1；作者的情侣 3；作者本人 4；被屏蔽者视为 -1。
- 输出只会出现 `public`/`couple`/`private`；写入接口收到旧值 `registered`/`friends` 时按 `public` 处理（迁移 `0013_three_visibility.sql`）。
- **判定**：`canView(viewer, entry) ⇔ 已登录 && 无屏蔽关系 && rank(viewer, entry.author) ≥ threshold(entry.visibility)`；再叠加胶囊规则。**唯一实现**在 `kernel/access`，所有读路径（时间线、广场、主页、搜索、统计、同步、小应用 `photos`、导出）必须过它，用测试矩阵钉死。需要把可见性下推到 SQL（聚合、计数、分页）时用 `kernel/access/scope.ts` 的 `entryScope`——它是 `entryViewMode` 的集合式编译形态，两者等价由 `tests/access-scope.test.ts` 交叉表钉死；`state` / `kind` 等生命周期过滤留在调用点。
- 默认可见性：`users.default_visibility`（默认 `couple`，可在设置里改）；未绑定情侣的用户选 `couple` 时实际只有自己能看到，UI 提示可改。
- 评论与回应：**可见性恒等于根条目**（评论行的 `visibility` 不独立生效，`canView` 解析根条目）；能看见条目且已登录的用户可回应/评论；作者可删自己条目下的评论；限流（评论 20/分、回应 60/分）。
- **时空胶囊**：`kind='capsule'` 只允许 `visibility ∈ {couple, private}`。锁定期间（`locked_until > now`）只有作者能看全文；情侣看到的是**封存信封**（标题/正文不下发，仅 `locked:true, locked_until`）；其他等级永远看不到。解锁后按 `couple` 级正常展示。
- 附件可见性**继承条目**：未挂到条目的附件仅上传者可用；取流一律需登录（匿名访客看不到任何条目与附件）。
- 作者看自己的条目时带 `visibility` 字段；看别人的条目时不下发可见性字段。
- 管理员与普通用户受同样可见性约束：不提供「以管理员身份查看他人内容」的能力。

#### 站点时区日期（`kernel/calendar`）
- 所有「日 / 月 / 年」的边界一律走 `kernel/calendar.ts`：`dayKey(ts)`、`dayStartSec(day)`、`monthRange(month)`、`yearRange(year)`、`hourIn(tz, ts)` 以及纯日期字符串算术（`addDays`、`daysBetween`、`isoWeekday`、`weekStartOf`、`nextMonth`）。它读 `config().tz`（缺省 `Asia/Shanghai`）与 `kernel/clock`。
- 不要在别处再写 `Intl.DateTimeFormat` 或硬编码 `+8h`；对外接口需要调用方自己时区时（如旧照片导入的 `tz_offset_minutes`）显式传参。

#### 入口与页面语义
- **我的**：只有自己写的条目（含所有可见性）。
- **情侣**（绑定后的默认首页「并集时间轴」）：`author ∈ {我, 伴侣}` 且 `canView(我, ·)` 的条目（即伴侣的 public/couple 级，排除 private）。
- **广场**（`GET /feed`）：全站 `public` 条目，需登录（匿名 401）。
- **个人主页 `/u/:username`**：该用户对我可见的条目（作者本人看全部；情侣看 public + couple；其他已登录用户只看 public）。

### 2.6 契约

当前：zod 校验 + 各端手写类型（`web/src/api/`、`android/core/network`）。规划：OpenAPI 生成客户端。

### 2.7 REST 路由总览（`/api/v1`；API 的唯一权威清单，以 `server/src/modules/*/routes.ts` 为准）

| 领域 | 路由 |
|---|---|
| 初始化/认证 | `GET /setup/status`、`POST /setup`、`POST /auth/register|login|refresh|logout` |
| 我/管理 | `GET|PATCH /me`、`POST /me/password`；`GET|POST /invites`、`DELETE /invites/:id`；admin：`GET|POST /admin/invites`、`DELETE /admin/invites/:id`、`GET /admin/users`、`POST /admin/users/:uid/status|role|reset-password` |
| 情侣 | `GET /couple`、`POST /couple/requests`、`POST /couple/requests/:uid/accept|decline`、`POST /couple/:uid/unbind-request|unbind-confirm|unbind-withdraw` |
| 屏蔽/找人 | `GET|POST /blocks`、`DELETE /blocks/:uid`、`GET /users/search`、`GET /users/:username` |
| 条目 | `GET /timeline`（`scope=me|couple`）、`GET /feed`（广场，需登录；`scope` 参数忽略）、`GET|POST /entries`、`GET|PATCH|DELETE /entries/:uid`、`POST /entries/:uid/pin`、`GET /search`、`GET /trash`、`POST /entries/:uid/restore`、`DELETE /trash/:uid`、`POST /entries/:uid/reactions`、`DELETE /entries/:uid/reactions/:stamp`、`GET|POST /entries/:uid/comments` |
| 媒体 | `POST /attachments`、`GET|DELETE /attachments/:uid`、`GET /avatars/:uid`、`POST /entries/:uid/attachments`、`DELETE /entries/:uid/attachments/:auid` |
| 仪式 | `events` CRUD、`GET /together`、`wishes` CRUD + `POST /wishes/:uid/complete`、`GET /questions/today`、`POST /questions/today/answer`、`GET /questions/history`、`GET /on-this-day`、`GET /entries/random`、`GET /recap/:month`、`GET /recap/year/:year`、`GET /milestones`、`GET /milestone-recap` |
| 同步 | `GET /sync/state`、`GET /sync/changes?since=&rev=&limit=`（默认 200，最大 500）、`GET /sync/snapshot` |
| 小应用 | 见 §6.2；另有 `GET /sdk/union.js`、`GET /miniapps/:slug/*`（非 `/api/v1` 前缀） |
| 其他 | `GET /health` → `{status:'ok', version}` |

请求体与查询参数以 `server/src/modules/*/routes.ts` 的 zod schema 为准。

**规划，未实现**：`/public/*` 匿名只读接口、`/tags`、`/stats/overview`、`/capsules`、`/attachments/random`、`/devices`、`/app/update`、`/admin/app/release|backup|diagnostics|settings`、`/ai/*`、`/miniapps/:slug/bundle`、`/miniapps/:slug/notify`、`/realtime/ticket`。实时只有 SSE，无 WS 网关。

---

---

## 3. 实时通道（SSE，miniapps 模块内）
> 现状以代码为准（`server/src/modules/miniapps/routes.ts`、`service.ts` 的 subscribe/publish）。最初设计的 WS + 一次性 ticket **未实现**，评估后改为 SSE：只有小应用双人房间需要实时，SSE 用普通 HTTP + Bearer 鉴权即可，Android 用 OkHttp、Web 用 fetch 流读取（EventSource 不能带 Authorization 头）。
- 订阅：`GET /api/v1/miniapps/:slug/events`（Bearer 鉴权）→ `text/event-stream`。房间 = (小应用, 作用域)，作用域 = 当前 active 情侣 id，未绑定为 `-userId`（只有自己）。服务端按令牌算作用域，客户端无法指定房间。
- 下发：`{type:'presence', count}`、`{type:'message', from, payload, at}`；`retry: 3000`，每 25s 一条注释心跳。
- 发送：`POST /api/v1/miniapps/:slug/events {payload}` → `{delivered}`。单条 payload ≤4KB；每用户每房间 5 秒内最多 20 条，超出返回 `RATE_LIMITED`。
- 连接上限：每房间 8 条、全实例 200 条，超出返回 `RATE_LIMITED`（429）。
- 单进程内存房间表；多进程时需换 Redis pub/sub（`publish()` 接口不变）。
- 只有进程内调度器（每小时：孤儿附件清理、纪念日/胶囊推送），没有 jobs worker：今日一问在首次请求当天时惰性选题，纪念日倒数在读取时计算。
---
## 4. 数据模型（定稿）

### 4.1 通用约定
- 时间：Unix 秒 INTEGER；`updated_at_ms` 毫秒单调（同步用）。ID：内部 `INTEGER PRIMARY KEY AUTOINCREMENT`，对外一律 `uid`（12 位 nanoid）。
- 个人域 = `author_id` / `user_id`；情侣域 = `couple_id`（`couples.id`，解绑后数据保留，按规则冻结/归档）。
- 状态变更三件套：写业务表 → 更新 `updated_at_ms` → `INSERT INTO change_log`（同一个 `tx()`）。
- 所有外键 `ON DELETE` 一律不用物理删除；条目用 `deleted_at` 软删；用户永不物理删（`status='disabled'`）。

### 4.2 核心表

**权威 DDL 是 `server/src/kernel/db/migrations/*.sql`（前进式，0001–0007）**，本文不再复制，避免漂移。

| 迁移 | 表 |
|---|---|
| `0001_init` | `users` `invite_codes`（含 `note`） `refresh_tokens` `couples`（含 `unbind_requested_by/at`） `friend_relations` `user_blocks` `entries` `tags` `entry_tags` `reactions` `attachments` `change_log` `sync_meta` |
| `0002_attachments_meta` | attachments 来源/校验字段 |
| `0003_miniapps` | `miniapps` `miniapp_state` `miniapp_scores` `miniapp_grants` |
| `0004_rituals` | `events` `wishes` `questions` `couple_questions` `question_answers` |
| `0015_invites_tree` | `users.invited_by`（回填自已用邀请码的创建者）；唯一部分索引 `idx_users_single_admin`（全站一个管理员）；邀请码按创建者查询的索引 |
| `0007_miniapp_versions_settings` | `miniapp_versions` `user_settings`；`miniapps` 增 `version_sha256 prev_version etag`（0005、0006 未逐个核对） |

设计要点（已与迁移 0001 核对一致）：
- `entries.visibility` 取值 `public|couple|private`，默认 `couple`；评论行存根条目可见性副本，`canView` 以根条目为准。
- `kind`：`memo|capsule|question|wish_done|milestone|comment`；`source`：`web|android|system|ai|miniapp`；`state`：`normal|archived`；软删 `deleted_at`。
- 唯一索引：`(author_id, source_uid)`、`(author_id, client_id)`（导入/离线幂等）；`couples` 对 `user_a_id`、`user_b_id` 的 `status='active'` 部分唯一索引（每用户最多一个 active）；`friend_relations` 规范对 `user_low_id < user_high_id`；`reactions UNIQUE(entry_id, user_id, stamp)`。
- 附件挂到条目后可见性继承条目；未挂载仅上传者可用。
- rituals 以 `couple_id` 为域（具体列以迁移为准）：`events`（纪念日/倒数、每年重复、提醒天数；农历存 `calendar','lunar_leap'`，服务端唯一换算，非闰年 2/29 落 2/28、农历闰月在无闰月年用同数字平月、三十缺则廿九；按 floating date 不换算时区，提醒按接收方本地日期；提醒去重键 `(event_id, occurrence_date, offset_days, recipient_id)`，静默时段 23:00–08:00 顺延不丢弃）、`wishes`（完成时生成 `wish_done` 条目）、`questions`（实例级题库）、`couple_questions`（每对情侣每天一题 `UNIQUE(couple_id, day)`）、`question_answers`（双方都答完才揭晓并生成条目）。
- **小应用表的作用域**：`miniapp_state` / `miniapp_scores` 用 `scope_id`（>0 为情侣 id，<0 为 `-user_id`，未绑定个人），`miniapp_grants` 主键 `(miniapp_uid, user_id, capability)`，**没有 `couple_id` 列**；`miniapps` 是实例级注册表。
- 尚未建表（规划）：`jobs devices import_jobs import_map app_releases`。
- **情侣时间轴** = `entries.author_id IN (我, 伴侣)` 且 `parent_uid IS NULL`，再按 `canView` 过滤（伴侣的 private 自动不可见）；**日历**：情侣视图取我 + 伴侣的条目，个人视图只取我的。
- **解绑后**：`couples.status='ended'`，双方立即失去对方 couple 级（及更窄）条目的查看权；`events/wishes/question_answers` 冻结（不再写入、不展示、可导出）。

### 4.3 变更流 `change_log` 与撤销对齐 `sync_meta`

`change_log(seq 自增游标, entity, entity_uid, op upsert|delete, author_id, couple_id, visibility 快照, actor_id, changed_at_ms)` 与单行 `sync_meta(rev)`，DDL 见 `0001_init.sql`；`entity ∈ entry|reaction|event|wish|question|attachment|miniapp|profile|couple|friend`。

写入规则（kernel 提供 `recordChange(tx, …)`）：任何同步实体的创建/修改/软删都追加一行（同一事务）；`deleted_at` 非空或硬删 → `op='delete'`。

**把 `sync_meta.rev` 加一的时机**（只增不减）：
1. 条目的 `visibility` 变化；
2. 情侣绑定生效 / 解绑生效；
3. 屏蔽 / 取消屏蔽；
4. 用户被停用 / 启用。

原因：同步是"按请求者当前关系过滤增量"，任何让**已有内容对某些人变得可见或不可见**的关系变化，都无法靠旧的增量补齐（看不到 `delete` 或补不到历史 `upsert`）。`rev` 变了客户端就做一次**快照对齐**（数据量是私人实例级别，成本可接受）。

### 4.4 迁移与搜索

迁移文件在 `server/src/kernel/db/migrations/`（`0001_init` … `0015_invites_tree`），启动时按序执行。搜索：SQLite FTS5 规划中，当前用 LIKE 前缀匹配。

## 5. 同步引擎（Android 离线优先，Web 可选）

```
客户端写 → 本地 Room 立即生效 + pending_ops(client_id, base_updated_at)
        → WorkManager/网络恢复提交 POST（携带 client_id）
服务端   → client_id 幂等：已存在直接返回既有实体
        → 冲突：服务器按 updated_at_ms LWW，响应返回最终实体，客户端覆盖本地
客户端   → 拉取 GET /sync/changes?since=游标&rev=本地 rev → 逐条应用（事务内）→ 更新游标/rev
```

- **同步范围**：只同步「我 + 情侣」可见的条目（含伴侣的 public）、我的仪式数据、我的通知与资料；**广场 / 陌生人主页**为在线拉取，不进离线库。
- 响应：`{ changes:[{seq, entity, op, uid, data?}], next_seq, has_more, rev }`。`data` 是已按请求者脱敏/过滤的实体 JSON；请求者不可见的变更直接跳过（不占 limit 计数或连续翻页直到取够）。
- **rev 不一致 → 快照对齐**：若请求带的 `rev < sync_meta.rev`，服务端返回 `{ reset:true, rev, snapshot_url:"/api/v1/sync/snapshot" }`；客户端清空本地同步表（保留 `pending_ops` 与草稿），分页拉 `GET /sync/snapshot?page=`（每页 500 条，覆盖条目/回应/仪式/附件元数据），完成后把游标设为快照的 `seq`、`rev` 设为最新。
- 删除：`change_log` 永久保留；不可见即跳过；关系变化由 rev 快照兜底。
- 依赖顺序：评论（`parent_uid`）先于父条目或同批应用时暂存；快照按父条目在前返回。
- 媒体：同步只带附件元数据（uid、thumb 路由、宽高）；图片由 Coil 按需带鉴权头拉取并磁盘缓存（public 附件不带鉴权也可拉）。
- 冲突字段：客户端只提交自己改的字段（PATCH）；对已删除条目提交 → `409 ENTRY_DELETED`，客户端移除；可见性变为不可见后本地行被快照/删除指令清掉。
- 实时加速（可选）：前台时用 `user:<id>` 房间事件触发立即 `sync`；不依赖实时即可正确。

---

## 6. 小应用平台架构（核心扩展点）

### 6.1 组件与作用域

管理员上传 zip / html 到 `POST /api/v1/miniapps/install`（admin，multipart；Web 入口 `/admin`）；`modules/miniapps/{routes,service,sdk}.ts` 校验 zip 安全解压、manifest、文件数/体积、sha256，存储到 `data/miniapps/<slug>/` + `miniapp_versions`（历史），静态服务 `GET /miniapps/:slug/*`，SDK `GET /sdk/union.js`（内联于 sdk.ts，无 packages/miniapp-sdk）。宿主：Web 用 `PlayView.vue` iframe `sandbox="allow-scripts"`，Android 用 `MiniappActivity`（feature:play）WebView + `JavascriptInterface(UnionNative)`。

- 小应用是**实例级**的（admin 安装一次，所有人可见）；状态/对局按 `scope_id` 隔离（绑定情侣 `couples.id`，未绑定 `-user_id`，`scopeOf`，`service.ts:89`）。一对情侣的数据另一对看不到。未绑定情侣的账号可以进入小应用并使用个人作用域（与单人模式一致）。

### 6.2 包、版本与路由（`server/src/modules/miniapps`）

- manifest（`miniapp.json`）与 SDK API 的实现以 `server/src/modules/miniapps/` 为准。能力集合 `CAPABILITIES`（`service.ts:62`）= `photos timeline notify haptic realtime scores storage`。
- 安装（admin）：`.zip`（含 `miniapp.json`）或 `.html`。限制（`service.ts:59-61`）：文件数 ≤2000、解压 ≤200MB、state 单值 ≤64KB；上传体积受 `MAX_UPLOAD_MB`（默认 30）约束；包体积上限待核。配额目标：storage key ≤64B、每 (couple,slug) ≤1MB/≤200 键；scores 限 maxScore + 频率；授权按 (couple,user,slug,capability) 且换伴侣失效（已加 scope_id，迁移 0008）。
- 版本：历史在 `miniapp_versions(status active|archived, sha256)`，`POST /miniapps/:slug/rollback {version}`（admin）回滚；`miniapps` 表有 `prev_version`、`etag`。
- 路由（均在 `/api/v1/miniapps`，需登录）：`GET /`、`GET /:slug`、`GET /:slug/versions`(admin)、`POST /:slug/rollback`(admin)、`POST /install`(admin)、`POST /:slug/enabled`(admin)、`GET|PUT|DELETE /:slug/state`（整体状态，非 `:key`；PUT 用 `expected_rev` 做 CAS）、`GET|POST /:slug/scores`（list limit ≤100）、`GET|POST /:slug/grants`、`GET /:slug/photos/random`、`POST /:slug/timeline`、`GET|POST /:slug/events`（SSE）、`GET /:slug/presence`。
- 静态响应（`GET /miniapps/:slug/*`，`routes.ts:60-80`）：`Cache-Control: no-cache` + `ETag "miniapp-<sha256>"`、`X-Content-Type-Options: nosniff`、CSP `default-src 'self' data: blob:; img-src 'self' data: blob:; media-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' data: blob:; frame-ancestors 'self'`。未实现 `/miniapps-assets/<slug>/<version>/`、immutable、CORS `*`、`unsafe-eval`；CSP 为零外联（`img-src` 不含 `https:`）。
- bundle 下载接口（`/miniapps/:slug/bundle`）、签名 URL（`/public/miniapp-media`）未实现，Android 取包方式待核。

### 6.3 桥协议与能力矩阵（SDK：`server/src/modules/miniapps/sdk.ts`，`union.version='1.0.0'`）

- **桥协议单表**：方法 → 能力、能力 → 是否敏感与授权文案，只定义在 `server/src/modules/miniapps/bridge.ts`（导出 `BRIDGE_SPEC`）。运行时经 `GET /sdk/bridge.json`（`Cache-Control: no-cache` + ETag）提供给 Web 宿主；Android 端内 asset `android/feature/play/src/main/assets/miniapp-bridge.json` 与之同源，`server/tests/miniapp-bridge.test.ts` 校验一致。宿主只做解释（授权门控、规范回复），不再各写一份能力表；新增方法/能力改一处。

```
miniapp → host : { __union:1, type:'request', id, method, params }   Web: window.parent.postMessage；Android: UnionNative.postMessage(JSON)
host → miniapp : { __union:1, type:'response', id, data | error }
host → miniapp : { __union:1, type:'event', event, payload }          presence / 实时消息
页面 load 时 SDK 发 { __union:1, type:'ready' }；请求 15s 无响应 reject「宿主无响应」
```

| SDK 调用 | bridge method | 所需能力 | 服务端 |
|---|---|---|---|
| `ready()` / `request(cap)` | `ready` / `grant` | — | `POST /grants` |
| `storage.get/set(key,value,expectedRev)/clear` | `state.get/set/clear` | storage | `/state`（整体状态 + rev CAS，value ≤64KB） |
| `scores.submit(score, meta)` / `list(limit)` | `scores.*` | scores | `/scores` |
| `photos.random(count)` | `photos.random` | photos（敏感） | `/photos/random` |
| `timeline.post(content, attachmentUids)` | `timeline.post` | timeline（敏感） | `/timeline`，固定 `couple` 级、`source='miniapp'` |
| `realtime.on/onPresence/send/presence/connect` | `realtime.*` | realtime | `/events`(SSE)、`/presence` |
| `notify(text)` | `notify` | notify（敏感） | 无 `/notify` 路由，实现待核 |
| `haptic(style)` `setTitle(t)` `close(r)` | `haptic` `title` `close` | haptic / — | 宿主本地 |

- 授权：敏感能力首次调用由宿主弹授权面板 → `POST /grants`（记录 `(miniapp_uid, user_id, capability)`）；设置页可撤销（待核）。限流（notify 3 次/分钟、timeline 10 次/分钟）、`screenshot.capture`、`storage.cas`、`identity` 未实现（规划）。
- 令牌不进小应用：宿主/原生代办所有 API 调用。

### 6.4 宿主实现要点

**Web（`web/src/views/PlayView.vue`）**
- `/play/:slug` → 全屏 `<iframe sandbox="allow-scripts">`（**不给 `allow-same-origin`**，不透明源，拿不到父页 localStorage 里的 JWT；跨文档通信只走 `postMessage`），源为 `/miniapps/<slug>/<entry>`。
- 打开小应用前先拉 `/sdk/bridge.json`（vite dev 已代理 `/sdk`）缓存桥协议；加载失败则不打开（fail-closed）。宿主监听 `message`，按表里的 method → capability 做授权门控后分发 → 调 `/api`（JWT 在宿主）→ 回发结果；`ready` 与 `state.clear` 回复形状与 Android 统一（`{ app: { slug, name, mode, capabilities }, me, couple }` / `{ cleared: true }`）。
- 不透明源下 iframe 的子资源需要 CORS；现状静态响应未见 `Access-Control-Allow-Origin`（待核，ADR-009 的代价）。
- 更新：列表 ETag 每小时/进入页面时重验；新版本提示"下次打开生效"（设计）。

**Android（`android/feature/play` 的 `MiniappActivity`；以下为设计要求，实现程度待核）**
- 包缓存 `filesDir/miniapps/<slug>/<version>/`：下载 zip → 校验 sha256 → 解压 → 原子改名；保留当前与上一版。
- `WebViewAssetLoader`：`https://miniapp.union.local/<slug>/<version>/` → 本地目录，`/__union/sdk.js` → APK assets；纯本地 https，无网可玩。
- 锁定 WebView：`shouldInterceptRequest` 白名单主机、`shouldOverrideUrlLoading` 拦截一切导航；`allowFileAccess/ContentAccess=false`、禁 mixed content、禁第三方 cookie、禁地理定位；**JWT 永远不进 WebView**，桥接 API 调用由原生 `TokenStore` + OkHttp 完成。
- 桥：`addJavascriptInterface(UnionBridge, "UnionNative")`（仅 `@JavascriptInterface postMessage(String)`）；`onPageStarted` 注入 `window.__UNION_HOST__`；回投用 `evaluateJavascript`。能力表从 APK asset `miniapp-bridge.json` 读取（与服务端 `/sdk/bridge.json` 同源），method 是否已知、能力门控、敏感能力与授权文案都由表驱动；asset 缺失时所有请求拒绝。
- 实时：服务端是 SSE（`UnionApi.kt` 已有 `POST miniapps/{slug}/events`），原生侧订阅后 `evaluateJavascript` 投递；前后台发 `pause/resume`；无网时 `realtime`/`state` 调用返回 `OFFLINE`。
- 屏幕与交互：按 manifest 设方向；`FLAG_KEEP_SCREEN_ON`；返回键先交给页面（`history.back()` 或 `union.on('back')`），无响应再退出；屏幕截取 `PixelCopy`（规划，SDK 暂无 screenshot）。
- 启动流程：点卡片 → 比对本地包版本与最近 manifest（最多 1 小时缓存，下拉强制刷新）→ 有新版先玩旧版后台下载，完成后提示"下次进入生效"，不打断对局。

### 6.5 小应用开发体验
- 现有：`examples/{couple-toolbox,love-ledger,good-morning-night}` 源码与 `dist-miniapps/*.zip`；Web `/admin` 上传即测。
- 规划（均不存在）：`miniapp-templates/`、`scripts/pack-miniapp.sh`、`server/dev-miniapps/` 自动挂载、`docs/miniapp-SDK.md`、`docs/miniapp-porting.md`、`union-miniapp` CLI。

---

## 7. Web 前端架构

**栈**：Vue 3.5 + TypeScript + Vite 7 + Vue Router 4 + Pinia + Tailwind 4。PWA 只有 `web/public/manifest.webmanifest` 与 icon。**目录**：`web/src/{App.vue, main.ts, router.ts, api/, components/, composables/, views/}`；Web 测试 `web/tests/*.test.ts`（`npm test` = vitest run，node 环境）。**关系状态**：`web/src/composables/relationship.ts` 是 `/today` + `/couple` 的唯一取数处——一份 `TodayData` 类型、共享缓存的 `/today`（并发请求合并）、单人模式优先级（本地意图优先、否则 `auth.user.solo_mode`，按账号存键，绑定成功后自动退出）与纯函数 `relationshipStatus()`（六态：loading/failed/bound/pending-in/pending-out/unbound/solo；「取失败」不落到「未绑定」，`couple` 的绑定/解绑结果优先于过期的 `today.bound`）。换账号时共享 `/today` 清空；失败态由各调用方按自己的请求结果展示，互不牵连。首页英雄区、迷你卡、仪式页、连接页都走它；`applyCoupleState()` 让连接页的绑定/解绑结果同步回共享 `couple` 状态并使在途 `/couple` 回包过期。路由：`/setup /login /register / /me-space /feed /square /calendar /play /play/:slug /search /connections /rituals /u/:username /e/:uid /me /admin`；小应用管理在 `/admin`（`AdminView.vue`）。token 以 [design/DESIGN-SYSTEM.md](design/DESIGN-SYSTEM.md) 为准；规划：Vue Query、Workbox PWA、虚拟列表、中文字体子集化、Vitest + Playwright + axe。

---

## 8. Android App 架构（多模块 Gradle）

> 语言与 UI 栈定稿：**Kotlin + Jetpack Compose（原生 Android）**，不使用 Flutter。理由见 §13 ADR-011。

**模块（`android/settings.gradle.kts`）**：`:app`、`:core`（含 `network/UnionApi.kt`）、`:feature:{auth,timeline,social,me,play,rituals}`。规划拆分：`core:{common,designsystem,datastore,database,network,data,sync,media,miniapp-sdk-assets}`、`feature:{compose,calendar,memories,miniapp-host,widget,settings}`、`build-logic`。Glance 小组件在 `:app` 的 `widget/` 包内。

**依赖规则**：`feature:*` 只依赖 `core:data / core:designsystem / core:common`（+ 自身）；feature 之间禁止互相依赖，跨页面跳转走 `app` 的导航路由（`@Serializable`）。`core:data` → `database/network/datastore`；`core:sync` → `database/network`；`core:database` 不认识网络。M4 前完成物理拆分。

**关键设计**：单向数据流 `Compose ← ViewModel(StateFlow<UiState>) ← Repository(Flow from Room) ← SyncEngine/Network`；Room 是唯一事实来源，一次性事件用 `Channel`。SyncEngine：`SyncWorker`（周期 15min + 网络恢复 + 前台 expedited）提交 `pending_ops` → 拉 `sync/changes?since&rev` 应用变更（单事务）→ `reset:true` 走 `SnapshotResync`；状态以 `SyncStatus` Flow 暴露在时间线顶部。写入：`DraftEntry` → `pending_ops` + 乐观插入本地 entries（`local_status=pending`）；照片压缩到 `pending_media/`，`UploadWorker` 上传后回填 `attachment_uid`。小应用宿主见 §6.4（`feature:play` 承载）。安全：token 存 DataStore；debug 与 release 都允许明文 HTTP（自部署常无 HTTPS，登录页对 `http://` 地址给出提示）；WebView 不共享 Cookie。测试：JVM 单测 + Robolectric + Compose UI 测试 + 契约测试 + detekt + Kover。

---

## 9. 契约与共享代码

当前**没有** `contract/`、`packages/`、`scripts/gen-openapi.ts`。契约由服务端 zod + 各端手写类型承担；SDK 是单文件，在 `server/src/modules/miniapps/sdk.ts`，经 `GET /sdk/union.js` 提供。规划：`openapi.json` 生成、fixtures 契约测试、CI 漂移检查。不引入跨端代码共享框架（不用 KMP/Flutter）；共享的是契约与 SDK。

---

## 10. 配置、部署、观测

- **环境变量**（`server/src/config.ts`）：`PORT`(3100)、`JWT_SECRET`（production 下 <32 位或占位值则启动失败）、`DATA_DIR`、`DB_PATH`、`TZ`(Asia/Shanghai)、`MAX_UPLOAD_MB`(30)、`ALLOW_REGISTRATION=open|invite|closed`(invite)、`SITE_NAME`、`SITE_URL`、`CORS_ORIGINS`(默认不放行跨域)、`NODE_ENV`、`LOG_LEVEL`。compose 另有 `UNION_PORT`、`UNION_DATA_DIR`。`NTFY_URL`/`NTFY_TOKEN`（可空）、`RATE_LIMIT`(on|off，test 默认 off)、`RATE_LIMIT_MAX`(300/分钟/IP)。`AI_BASE_URL`（OpenAI 兼容，如 `http://127.0.0.1:3425/v1`）、`AI_API_KEY`（可空）、`AI_MODEL`（如 `group/default`）、`AI_DAILY_LIMIT`（默认 50 次/天）：服务端智能运营的首次默认值，管理员在 `/admin` 保存的配置优先；未配置则模块安静关闭，详见 API.md §10。限流只计 `/api/` 下非 GET/HEAD/OPTIONS 请求；静态资源、SPA、`/miniapps/*`、`/sdk/*` 与 API 读请求豁免；登录/注册/初始化路由另有 5–10 次/分钟上限。
- **数据目录**（容器内 `/data`）：`union.db`(+wal/shm)、`uploads/`、`miniapps/<slug>/`、`backups/`。
- **Docker**（`Dockerfile`、`docker-compose.yml`）：3 阶段 `node:22-bookworm-slim`，运行用户 `node`，`EXPOSE 3100`，`HEALTHCHECK` 请求 `/health`；server 托管 `web/dist`（SPA 回退）。compose：宿主网络（构建与运行都用 host，监听宿主 `UNION_PORT`，构建代理用 `BUILD_PROXY`）、卷 `${UNION_DATA_DIR:-~/.union}:/data`，`JWT_SECRET` 必填。首次访问 `/setup` 创建管理员，无默认密码。
- **备份**：拷贝数据目录；`POST /admin/backup`（`VACUUM INTO` + 打包媒体）为规划，未实现。
- **观测**：Fastify pino 日志（`LOG_LEVEL`）；`/health` 只返回 `{status:'ok', version}`；diagnostics、`/metrics` 为规划。
- **安全基线（已实现）**：`@fastify/rate-limit` 全局 300/min，登录/注册等路由单独限流（5 与 10 次/分钟）；`bodyLimit` 2MB；上传受 `MAX_UPLOAD_MB`；响应头 `X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`；CORS 默认关闭；SQL 参数化；Bearer 非 Cookie，不适用 CSRF；HSTS 由反代负责。

---

## 11. 测试与 CI

- **实际**：server 测试 `server/tests/*.test.ts`（helpers、miniapps、relations、rituals、trash、visibility、access-scope、miniapp-bridge）；Web 测试 `web/tests/*.test.ts`（vitest，`relationship`）；`tools/e2e-smoke.mjs` 冒烟脚本。仓库无 `.github/`（无 CI 工作流）、无 dependency-cruiser 配置。
- **目标测试矩阵（规划）**：可见性矩阵、同步增量与快照对齐、幂等、小应用包校验与回滚、OpenAPI 漂移；Web：vue-tsc + build + vitest + playwright；Android：detekt + testDebugUnitTest + Kover；CI 含 docker build + compose smoke。
- **架构拦截器（规划）**：dependency-cruiser、web 分层导入检查、Gradle feature 依赖规则、迁移文件哈希比对（不得改已发布迁移）。

---

## 12. 演进路径（什么时候改什么）

| 阶段 | 现状能力 | 何时升级 | 升级方式 |
|---|---|---|---|
| 自部署小社区（目标） | 单进程 + SQLite + 本地磁盘；多用户 / 情侣 / 三档可见性 | 几十个用户、十几对情侣 | — |
| 更大社区 / 多实例 | 已有多用户模型 | 公开广场活跃、用户数百 | ① 条目查询加覆盖索引与分页优化 ② 广场读缓存/物化视图 ③ `UNION_ROLE` 拆 api/worker ④ SSE 广播换 Redis pub/sub ⑤ 存储换 S3 ⑥ 最后才考虑 Postgres |
| 小应用生态 | 自制约 10 个包 | 需要命令行/脚手架/调试 | 发布 `union-miniapp` CLI（校验+打包+本地预览）；SDK v2 保持 v1 兼容 |
| iOS | 暂无 | 明确需要 iOS 客户端 | 先评估 Web PWA（已完整可用）；再决定 KMP / Flutter |

---

## 13. 架构决策记录（ADR 摘要）

| 编号 | 决策 | 理由 |
|---|---|---|
| ADR-001 | 模块化单体，不拆微服务 | 自部署单机；SQLite 单写者；模块边界 + 依赖 lint 防腐化 |
| ADR-002 | SQLite WAL + 单 Node 进程 + DB 内 jobs 表 | 零外部依赖，事务内 outbox 保证一致性 |
| ADR-003 | 多用户模型：个人域 + 情侣域 | 一个实例服务多位用户；三档可见性是一等公民 |
| ADR-004 | 可见性用「查看者等级 ≥ 阈值」的 3 档模型 | 规则简单可测；脱敏只在 `kernel/access` 一处 |
| ADR-005 | 同步用 `change_log` 单调 `seq` 游标 + `sync_meta.rev` 撤销对齐 | 解决可见性变化导致的历史可见性无法靠增量补齐 |
| ADR-006 | 情侣绑定互斥，解绑需对方确认 | 与产品语义一致；防止数据归属不清 |
| ADR-007 | 玩法用小应用（H5 包）而不是原生插件 | App 不发版即可上新玩法；Web/Android 共用一套包 |
| ADR-008 | 小应用状态按 `couple_id` 隔离；令牌不进 WebView | 第三方代码由宿主代办 + 能力授权 |
| ADR-009 | Web 现行 `sandbox="allow-scripts"` | 隔离 JWT 所在 localStorage；同源资源需 CORS + 桥走 postMessage |
| ADR-010 | Fastify + zod + OpenAPI 生成 + 契约 fixtures | 保持技术基线；三端契约有自动化检查 |
| ADR-011 | **Android 原生 Kotlin + Jetpack Compose**，多模块 Gradle | WebView 宿主、Glance 小组件、分享、WorkManager 都是原生系统能力 |
| ADR-013 | 推送用可选 ntfy，FCM 不作为依赖 | 自托管/国产机无 GMS；可完全关闭 |
| ADR-014 | 实时只做同房间中继 + 共享 KV | 安全与简单；回合制/实时两类游戏均可覆盖 |

---

## 14. 文档关系

- [PRODUCT-DECISIONS.md](PRODUCT-DECISIONS.md)：产品定位、独特体验、小应用原则、竞品取舍；视觉 token 以 [design/DESIGN-SYSTEM.md](design/DESIGN-SYSTEM.md) 为准。
- 本文：工程架构。需求规则与进度见 [REQUIREMENTS.md](REQUIREMENTS.md)；文档分层规则见 [README.md](README.md)。

