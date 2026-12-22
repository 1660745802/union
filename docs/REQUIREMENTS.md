# 并集 Union — 需求梳理

## 1. 一句话与目标

两个人的私人空间：回忆层（时间轴/日历/胶囊/那年今日）+ 日常层（纪念日/每日一问/99 件小事）+ 玩乐层（H5 小应用平台）。自托管、无广告、无算法推荐。

非目标：不做 IM、不做陌生人社交、不做广场运营。


## 2. 角色与关系

- R-REL-1 注册即成员；R-REL-2 情侣绑定需双方确认，任一方可撤回；R-REL-3 解绑需双方确认；R-REL-4 不做好友；R-REL-5 屏蔽后互不可见；R-REL-6 未绑定可单人使用（private 日记 + 小应用）；R-REL-7 邀请注册：每个正常用户（含管理员）都能生成自己的邀请码（同时未使用 ≤5 个，默认 7 天有效），数据库记录每个用户的邀请人 `invited_by`（管理员与小助手为空），界面不显示邀请人；R-REL-9 全站只有一个管理员，不能降级、停用或新增；R-REL-8 在一起日期可设。


## 3. 帖子可见性分级（核心规则）

- R-VIS-1 三档：public（站里的朋友都能看到，需登录）/ couple（只有我们俩）/ private（只有自己）；匿名访客看不到任何条目，广场需登录；R-VIS-2 已绑定默认 `couple`，未绑定默认 `private`；R-VIS-3 放宽需显式确认；R-VIS-4 胶囊收窄到 `couple`/`private`；R-VIS-5 `private` 仅作者可见；R-VIS-6 广场只显示 public；R-VIS-7 服务端强制校验；R-VIS-8 可见性可改，改后 Toast +「撤销」；R-VIS-9 附件继承条目可见性。


## 4. 功能需求

### 4.1 账号与个人资料（A）
- A1 注册（邀请码/开放）、登录、登出、刷新令牌（轮换；重用则撤销整族）、修改密码（`token_version++` 踢出其他设备）。
- A2 资料：昵称、用户名（唯一）、头像、简介、`default_visibility`。
- A3 个人主页 `/u/:username`：接口需登录（`GET /api/v1/users/:username` 未登录 401，页面跳登录），显示对方**对我可见**的条目与公开统计；被屏蔽时只返回最小资料（`relation: 'blocked'`，不含条目与统计），不暴露关系细节。
- A4 管理端：用户列表、停用/启用、重置密码；邀请码管理（可看全部）；小助手设置（见 O4）。注册模式由环境变量 `ALLOW_REGISTRATION` 配置；无角色调整（唯一管理员）。

### 4.2 条目（帖子）与回应（E）
- E1 条目字段：`uid`、作者、`title?`、`content`、`occurred_at`、`created_at/updated_at`、`visibility`、`kind`（`memo | capsule | question | milestone | wish_done | plan | comment`）、`pinned`、`state`（`normal | archived | deleted`）、`parent_uid?`（评论/批注）、`location?`、`mood?`、`locked_until?`、`source`（`web | android | import | system | ai | miniapp`）、`source_uid`、`couple_id`（couple 级条目归属的那段关系）。
- E2 正文唯一真源，`#标签` 自动派生并建全文索引（FTS5 中文 trigram）。
- E3 评论（页边批注）与印章回应（预设反应，可自定义）；能看见且登录即可参与。
- E4 删除进回收站 30 天，作者可恢复；归档不删除。
- E5 时间线视图：并集时间轴（默认，`scope=couple`）/ 我的（`scope=me`）/ 广场（`/feed`，需登录）；首页在未绑定情侣时等同「我的」。
- E6 筛选：作者、日期/月份/某天、标签、关键词、类型、置顶。

### 4.3 附件与媒体（M）
- M1 图片/音视频附件上传；JPEG 上传解析 EXIF 拍摄时间（不解析 GPS，见 §7.3）；流式读取并支持 Range 分片。
- M2 取流必须鉴权（继承所属条目可见性）；未挂载附件的上传者可见。
- M3 附件存储本地目录，可备份。

### 4.4 日常仪式与回忆（R）
- R1 **双色日历**：按 `occurred_at` 标记「只有我写 / 只有 ta 写 / 都写了」；点日期进**合页**（当天全部条目与评论，可补一页）。
- R2 **那年今日 / 随机漫步**：只覆盖可见条目。
- R3 **纪念日与倒数**：`events`（按 `couple_id`）；在一起天数来自 `start_date`；支持每年重复与倒数提醒。
- R4 **今日一问**：每天一题（题库轮换 + 自定义）；双方各自作答后同时揭晓，合拍可生成条目（情侣级）。
- R5 **一起做的 99 件小事**：愿望清单（`wishes`），勾选完成生成 `wish_done` 里程碑。
- R6 **我们的月刊**：按月生成双色海报（可保存/分享），只含可见条目。
- R7 （已移出 v1，见 §4.10）条目仅保留可选 `location` 字段，不做地图聚合页。
- R8 以上仪式数据均按情侣关系隔离；未绑定情侣时不可用（v1 单人模式只开放 private 日记与小应用；今日一问、99 件小事的单人开放见 TODO.md 后续候选）。

### 4.5 双人 H5 小应用平台（P）— 可在线更新的玩法
- P1 **小应用包**：`miniapp.json`（slug、name、version semver、entry、icon、category、mode `solo|async|realtime|same-screen`、capabilities、sdkVersion）+ 静态资源；单包 ≤ 50MB、解压 ≤ 200MB、≤ 2000 文件；zip 校验（防穿越、符号链接）。
- P2 **分发与版本**：admin 在 `/admin/miniapps` 上传/上架/下架/回滚/删除；客户端检查版本，按需下载新包到本地；服务端不执行小应用代码。
- P3 **宿主**：Web 用不透明源 iframe（`sandbox="allow-scripts"`，`postMessage` 桥，CSP 禁外联）；Android 用 `WebView` + `WebViewAssetLoader` 本地域名 + JS Bridge；**JWT 永不进 WebView**；同一份 SDK（`window.union`）两端通用。
- P4 **能力与授权**（SDK v1，manifest 声明 `capabilities` 默认 `[]`；`grantCapability` 只允许授权 manifest 声明过的能力）：
  - 能力 id（`server/src/modules/miniapps/service.ts` `CAPABILITIES`）：`storage`（共享 KV，按情侣/个人作用域隔离，`expected_rev` 做 CAS）、`realtime`（双人房间中继，房间 `couple:<id>:miniapp:<slug>`）、`scores`、`photos`（只取我与伴侣的情侣级照片）、`timeline`（固定 `couple` 级发帖）、`notify`（给我和 ta 发一条提醒）、`haptic`。
  - 授权规则：服务端对全部能力接口强制 `requireGrant`（`storage`/`scores`/`realtime`/`photos`/`timeline`）；宿主调用前先确保已授权：Android 对 `photos`/`timeline`/`notify` 弹确认（`SENSITIVE_CAPS`），其余自动记录授权；Web 对基础能力静默记录授权，敏感能力弹授权抽屉。
- P5 **实时**：SSE（Bearer 鉴权，房间=小应用+情侣作用域）；消息不落库，≤4KB/条、每用户每房间 5 秒 ≤20 条；每房间 ≤8 连接、全实例 ≤200 连接；在线人数广播。
- P6 **上架约束**：小应用之间、小应用与核心数据之间隔离；对局史/分数按 `couple_id` 隔离；未绑定情侣时仅展示单机小工具。
- P7 **示例**：现有 `examples/`：`couple-toolbox`（双人工具箱：共同清单/见面时差/旅行计划，storage + realtime 实时同步 + haptic）、`love-ledger`、`good-morning-night`（早晚安打卡墙）；原五子棋/翻牌/转盘三个小游戏已移除；提供模板与打包脚本，允许移植第三方开源小游戏（按开源许可署名）。

### 4.6 数据导出（I）
- I1 用户导出与还原自己的全部条目与附件（`/api/v1/export`、`/api/v1/import`）——**v1 必做**（M2，见 §7）；流式 zip 导出包只含本人内容，可在 Web「我 → 数据导出与还原」或接口按 `client_id`/`uid` 去重还原（`couple` 降级为 `private`，`public` 保留，`private` 不变）。
- I2 管理员整库备份：复制 SQLite 文件与 `uploads/` 目录（运维手段，无 API）。

### 4.7 同步与实时（S）
- S1 Android 离线优先：本地 Room 唯一数据源；离线写/改/删落 `pending_ops`，联网幂等提交（`client_id`）。
- S2 服务端 `change_log(seq)` 增量流；只同步「我 + 情侣」范围并逐条按查看者鉴权/脱敏。
- S3 撤销与重对齐：可见性变化、绑定/解绑、屏蔽/取消屏蔽、用户停用启用 → `sync_meta.rev++`；客户端 `rev` 落后则清空同步表（保留待发队列）并走 `/sync/snapshot` 分页重建。
- S4 Web 端用在线查询 + 乐观更新即可，最小离线壳（PWA）。

### 4.8 Web 与 Android 客户端（C）
- C1 Web（Vue 3 + Vite + TS，PWA，移动优先）：路由见 `web/src/router/` 与 design/SCREENS.md；含管理页、小应用宿主；未登录只能访问登录/注册与公开页。
- C2 Android（Kotlin + Compose，多模块，minSdk 26）：登录/注册（邀请码）、关系页（绑定/解绑、屏蔽与取消屏蔽）、底栏 4 项（今天/日历/工具箱/我们）+ 居中「写一页」，「我」在右上头像；原「回忆」并入「今天」与「日历」（日历支持选中日安排与记录浏览）、发布页（三档可见性选择器、拍照、上传队列）、条目详情支持正文编辑与可见性调整、Glance 小组件、系统分享直达、**MiniappActivity 小应用容器**。
- C3 通知（可选，ntfy 或 WebPush），**仅 3 类，均可单独关闭**：① 伴侣新内容（仅 `couple` 级）② 纪念日临近 ③ 胶囊解锁。评论、印章、每日一问、绑定请求、小应用通知等不推送。

### 4.9 运维与管理（O）
- O1 Docker 多阶段构建 + `docker compose`（端口 3100，数据卷 `${UNION_DATA_DIR:-~/.union}`，HEALTHCHECK）。
- O2 环境变量（`.env.example`；详见 ARCHITECTURE.md §10）：部署用 `UNION_PORT`（compose 映射为容器内 `PORT`，默认 3100）、`UNION_DATA_DIR`、`JWT_SECRET`、`TZ`、`ALLOW_REGISTRATION`、`SITE_NAME`、`SITE_URL`、`CORS_ORIGINS`、`NTFY_URL?`、`NTFY_TOKEN?`、`RATE_LIMIT?`、`RATE_LIMIT_MAX?`、`AI_BASE_URL?`、`AI_API_KEY?`、`AI_MODEL?`、`AI_DAILY_LIMIT?`（AI 四项仅作小助手首次默认值）。
- O3 管理后台：用户、邀请码、小应用（上传/上下架/版本/回滚）、APK 发布（上传/列表/停用）、小助手设置与运营面板（注册模式由环境变量 `ALLOW_REGISTRATION` 控制）。
- O4 小助手（服务端 AI，默认关闭）：管理员在 `/admin` 配置地址/Key（加密存库，只显示打码）/模型/每日上限/开关；普通用户没有任何 AI 设置或入口，界面不出现「AI」。只做服务器自己的事：每日一问补题、起笔提示库、通知文案变体、站务小助手在节日/节气发公开短帖（每天 ≤1 条，可关），并在广场公开帖下温和回帖（每天 ≤3 条，同一帖只回一次，可单独关）、管理员运营周报（只用聚合数字）、公开内容疑似广告/辱骂标记给管理员（不自动删）。全部后台批量生成、存库、离线读取，不在用户请求里调模型；模型不读情侣/私密/胶囊内容与附件；失败静默退回内置内容。生成内容管理员可停用。App 内不做 AI 出图。
- O5 应用内更新（M7）：管理员在 `/admin` 上传 APK（`POST /api/v1/admin/releases`，`version_code` 必须递增）；`GET /api/v1/app/latest` 返回最新未停用版本；`GET /api/v1/app/releases/:code.apk` 免登录、支持 Range。Android 在「我」页顶部提示（今天页不弹窗、不强制更新），用系统 DownloadManager 下载、校验 sha256 后调起系统安装器。接口见 [API.md §11](API.md)。

### 4.10 后续候选（非 v1，不排期）
- 我们的地图：带位置的条目按地点聚合（原 R7）。v1 仅保留条目可选 `location` 字段；与「非目标：二人地图/实时定位」不冲突，只做静态聚合时再评估。
- 用户自带 API Key 的写作助理（续写/润色）：用户量大时共享 key 撑不住，届时由用户填自己的 key（现在不做）。
- 小应用静态 URL 版本化缓存、Android 离线包缓存、屏幕截取能力（`screenshot.capture`）。小游戏板块暂停，待重新设计后再排期。

---

## 5. 非功能需求

| 维度 | 要求 |
|---|---|
| 性能 | 首屏 ≤3s；时间轴分页 20 条；图片懒加载 |
| 安全 | JWT；密码 bcrypt；建议 HTTPS，客户端也支持明文 HTTP（自部署）；可见性服务端强制 |
| 可用 | 自托管；SQLite；备份 `data/` |
| 体验 | 触摸 ≥44px；正文 ≥15sp；`prefers-reduced-motion` 去动画；离线可读缓存 |
| 无障碍 | 对比度 ≥4.5:1（正文）；读屏标签；字号缩放 1.3 倍不截断 |
| 兼容 | Web 现代浏览器；Android 8+ |

体验品质：克制、温柔、不催促；30 秒完成一个仪式；不绑定也能用；私密默认、放宽显式。


## 6. 约束与工程基线（沿用 bill）

- monorepo：`server/`、`web/`、`android/`、`examples/`（示例小应用）、`tools/`、`docs/`；小应用 SDK 源码在 `server/src/modules/miniapps/sdk.ts`。
- 技术栈：Fastify 5 + TS + better-sqlite3 + zod + bcryptjs + jsonwebtoken（server）；Vue 3.5 + Vite + Tailwind 4 + Pinia + TanStack Query（web）；Kotlin + Compose + Hilt + Room + Retrofit + WorkManager（android）。
- 命名：产品「并集 Union」、包名 `com.union.android`、容器/网络 `union-app`、端口 **3100**（避开 bill 的 3000）、数据目录 `~/.union`、数据库 `union.db`。
- 时间统一 Unix 秒；同步用毫秒；API 前缀 `/api/v1`，对外 `updated_at` 为 ISO8601。

---

## 7. 里程碑与进度

### 7.0 v1 发布门槛
1. M0–M7 全部 ✅（含 M2 数据导出、M7 迭代）。
2. P-C1 ~ P-C10 全部完成；P-C12 已落地双人工具箱（见 PRODUCT-DECISIONS §8）。
3. 视觉升级落地（§5 体验品质；[design/VISUAL-UPGRADE.md](design/VISUAL-UPGRADE.md)）。
4. Android 与手机浏览器上主流程可用（含 ntfy 推送、小组件）。

不挡发布：M7 的遗留真机验证（App 内更新安装后自启动、系统通知栏弹出，见 [TODO.md](TODO.md)）；小助手未配置 Key 时整体关闭。

### 7.1 里程碑（权威进度源，以代码为准）
> README 与其他文档不再重复列进度。基线：`server` `npx vitest run` 全部通过；`web` `vue-tsc --noEmit` + `vite build` 通过；`android` 单测与 `./gradlew :app:assembleDebug` 通过。

| 阶段 | 状态 | 内容 |
|---|---|---|
| M0 骨架 | ✅ | 多用户、邀请码、情侣绑定/解绑、屏蔽、三档可见性（`kernel/access`）、条目/评论/印章/附件、change_log 同步、Docker |
| M1 Web 核心 | ✅ | 时间线/我的/广场/主页/详情/关系/日历/搜索/回收站/管理；评论分页（`cursor`，「查看更早的评论」）；`tools/e2e-smoke.mjs` |
| M2 数据导出 | ✅ | `/api/v1/export` 流式 zip（仅本人条目/评论/附件，10 分钟 1 次）、`/api/v1/import` 去重还原并安全降级（`couple`→`private`，保留 `public`）；Web 与 Android「我」页均有「导出我的数据」 |
| M3 小应用平台 | ✅ | 包校验与版本回滚、KV(CAS)、分数、授权、SSE 实时、`photos`/`timeline`/`notify`/`haptic`、Web/Android 宿主、3 个示例包（`examples/couple-toolbox`、`love-ledger`、`good-morning-night`） |
| M4 Android 首发 | ✅ | 登录/关系/时间线/发布(三档)/评论/我们/玩乐/回收站；Room 缓存与离线写队列；今天页；系统分享直达；Glance 小组件（1×2/2×2/4×2）；发布器（自绘抽屉/居中 Dialog） |
| M5 独特体验 | ✅ | 胶囊、今日一问、纪念日（公历/农历）、99 件小事、那年今日、随机回忆、月度回顾与月刊海报图、共享日程、ntfy 三类通知 |
| M6 打磨 | ✅ | P-C7–P-C10、年度回顾（Web 与 Android）、性能/无障碍/发布 |
| M7 迭代 | ✅ | 见下表；遗留真机验证见 [TODO.md](TODO.md) |

M7 明细：

| 项 | 内容 | 状态 |
|---|---|---|
| 可见性三档 | public（登录可见）/ couple / private；好友功能整体删除（`friendships` 保留不读）；旧值 `registered`/`friends` 写入按 public | ✅ |
| 文案亲切化 | 对 ta 说话，不对用户讲产品卖点/技术词；见 [design/COPY.md](design/COPY.md) | ✅ |
| 写作页 | 手机全屏、平板居中大卡；工具栏贴键盘（照片/#标签/心情/地点/胶囊 + 可见性胶囊）；草稿按账号隔离；起笔提示读 `/prompts/today` | ✅ Web 与 Android |
| 用户邀请 + 唯一管理员 | 见 R-REL-7、R-REL-9（迁移 0015） | ✅ 服务端、Web 邀请卡、Android「我」页邀请卡 |
| 服务端小助手 | 见 O4；接口见 [API.md §10](API.md)；小助手发帖默认关 | ✅ 服务端 + Web 管理页 |
| 早晚安回执 | `POST /api/v1/greetings`、`/today.greetings`；两人互相看到回执，不依赖小应用 | ✅ 服务端、Web、Android（今天页回执卡） |
| App 内更新 | `/api/v1/app/latest`、APK 下载（Range）、管理员上传；Android 下载后校验 sha256 并调起安装 | ✅ 服务端（API.md §11）、Android「我」页更新卡；安装后自启动未真机验证（TODO.md） |
| 默认服务器地址 | release 打包时注入，地址不进仓库（见 android/README.md） | ✅ `BuildConfig.DEFAULT_BASE_URL`（`-PunionServerUrl` / `UNION_SERVER_URL` / 签名属性 `defaultServerUrl`） |

### 7.2 产品舒适性项（来源：PRODUCT-DECISIONS.md）

| 编号 | 归属 | 内容 | 状态 |
|---|---|---|---|
| P-C1 | M4/M5 | 首页「今天」聚合卡：在一起第 N 天、下一个纪念日倒数、今日一问状态、伴侣最新 couple 内容 | ✅ 服务端 `/today`、Web、Android；天数统一读 `day_number` |
| P-C2 | M5 | 共享日程：`plan` 默认 couple；日历看两人安排 + 纪念日角标；对方增改走通知 | ✅ 服务端 `/calendar`、Web、Android |
| P-C3 | M4 | Glance 小组件：伴侣最新 couple 照片 + 在一起天数 + 下一个纪念日倒数；未绑定显示自己最近照片 + 绑定引导 | ✅ 服务端 `/widget`、Android 1×2/2×2/4×2 |
| P-C4 | M4 | 发布器：未绑定隐藏「情侣」并提示；胶囊只能 couple/private；纯图可发；草稿自动保存；离线处理 | ✅ Web 离线时发布按钮置灰并提示「离线中，联网后再发」，内容随草稿留在本地，不做离线队列；Android 有离线写队列 |
| P-C5 | M5 | 纪念日：公历/农历重复、提前 7 天 + 1 天 + 当天提醒、往年回忆、双方可编辑并标创建者 | ✅ 服务端、Web、Android |
| P-C6 | M5 | ntfy 只做 3 类：伴侣新内容（默认开）、纪念日临近、胶囊解锁；全部可关 | ✅ 服务端、Web 设置页（订阅口令打码、「换新主题」二次确认、未配置推送时开关先保存）、Android 三开关 |
| P-C7 | M6 | 99 件小事约 60 条中文模板（五类）+ 随机抽一张 + 一键建 10 条 | ✅ 服务端、Web、Android；行首圆圈点一下完成，删除收进 ⋯ 菜单并二次确认，已完成沉底折叠 |
| P-C8 | M6 | 今日一问 streak：断签不清零、无惩罚文案、无补签付费 | ✅ 服务端 `/questions/stats`、Web、Android |
| P-C9 | M6 | 「N 年前的今天」主页卡 + 月度回顾（照片墙 + 关键词）+ 年度回顾 | ✅ Web（含 1080×1920 分享图）、Android；引语只取日常帖正文 |
| P-C10 | M6 | 三步绑定引导 + 未绑定单人模式（private 日记 + 小应用） | ✅ Web、Android；发起方可「撤回请求」，接收方「接受绑定 / 拒绝」 |
| P-C11 | — | 外部数据导入向导 | ❌ 取消（不做外部数据迁移适配） |
| P-C12 | — | 小应用生态承载「养成/记账/闹钟」；示例小应用 `love-ledger`、`good-morning-night` 保留；双人工具箱 `couple-toolbox`（共同清单/见面时差/旅行计划） | ✅ 双人工具箱已落地（`examples/couple-toolbox`，storage） |
| P-C13 | — | 共同小屋 lite：主题房间 + 纪念事件解锁摆件（无货币、无购买、无偷菜） | 后续候选，非 v1 门槛 |
| P-C14 | — | 一起种一颗：双方各点一次、定时成熟、开出一张回忆卡，不收费 | 后续候选，非 v1 门槛 |
| X1 | — | 旧照片批量导入：读取 JPEG EXIF 拍摄时间，按本地日期归档为条目（`POST /api/v1/photos/import`） | ✅ 服务端（`media/exif.ts`、`entries/photo-import.ts`、迁移 0019）、Web「我 → 旧照片导入」；Android 暂无导入 UI |
| X2 | — | 关系里程碑自动回顾：第 100/365/520/1000 天、恋爱周年、重复纪念日，自动汇总区间统计与引语（`/milestones`） | ✅ 服务端（`rituals/milestones.ts`）、Web 里程碑页与首页提示；Android 暂无入口 |

### 7.3 工程约束与已知限制
- 管理员与普通用户受同样可见性约束，不提供「以管理员身份查看他人内容」（规则见 ARCHITECTURE §2.5，`server/tests/admin-visibility.test.ts` 覆盖条目、附件、评论、时间线、搜索、sync、export 与后台元数据接口）。
- 删除根条目会连带删除其下全部评论（含 ta 的），确认框写明条数；时间线上已开启的胶囊显示「封存于 X · 于 Y 开启」。
- Web 不做离线发布队列（见 P-C4）；Safari 暂无设备覆盖测试。
- 小应用能力授权已两端对齐：服务端全部能力接口强制 `requireGrant`；Android/Web 宿主在调用前确保已授权（Android 对 `photos`/`timeline`/`notify` 弹确认，其余自动记录；Web 基础能力静默记录、敏感能力弹抽屉）。
- 旧照片导入目前仅 Web 有入口；EXIF 只解析 JPEG 的 `DateTimeOriginal`/`DateTimeDigitized`/`DateTime`（含 `OffsetTimeOriginal`），不解析 GPS。
- 里程碑自动回顾目前仅 Web 有页面（`/milestones` 与首页「今天」提示）；Android 暂无入口。
- 无障碍基线：200% 缩放下无横向滚动与文字截断；纯键盘可完成「写一页→选可见性→发布」，发布器有焦点陷阱，Esc 关闭后焦点回到「写一页」；全站 `:focus-visible` 为 2px 主色实线；`prefers-reduced-motion` 下无位移动效；触摸目标 ≥44px（详见 design/ACCESSIBILITY.md）。
- 视觉升级（英雄区 / 底栏 / 六种卡片 / 可见性菜单 / 发布器）取值见 [design/DESIGN-SYSTEM.md](design/DESIGN-SYSTEM.md)；Android 衬线暂用系统 Serif，未内置霞鹜文楷。
- 底栏 4 项（今天/日历/工具箱/我们）+ 居中「写一页」，「我」在右上头像；「关系」入口在「我」页。
- 接口：today / calendar / widget / events / 通知 / 邀请（`/api/v1/invites`）见 [API.md](API.md)；「邀请朋友」界面见 [design/SCREENS.md §12](design/SCREENS.md)。SCREENS 中的「邀请票」升级提案未实现。

## 8. 默认决策

1. 未绑定发布器默认 `private`（P-C4）
2. 胶囊可见性收窄到 `couple`/`private`（P-C4）
3. 共享日程默认 `couple`；ta 新增/修改安排会推送「加了/改了一个安排」，受「ta 发了新内容」开关控制（P-C2）
4. 今日一问提醒默认关（P-C8）
5. 通知只 3 类，默认只开「ta 发来新内容」（P-C6）
6. 小应用能力默认 `[]`，需用户授权后可用（v1 强制范围见 P4 / §7.3）
