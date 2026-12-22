# 并集 Union — 接口细节

> 字段/接口以代码（`server/src/modules/*/routes.ts`）为准；全量路由清单见 [ARCHITECTURE.md §2.7](ARCHITECTURE.md)。

## 1. 首页聚合 `GET /api/v1/today`（P-C1）
需登录。一次请求返回首页卡片所需全部数据；响应 `{ data: TodaySummary }`。

| 字段 | 类型 | 说明 |
|---|---|---|
| `bound` | boolean | 是否有 active 情侣关系。`false` 时下列情侣字段全为 `null`，客户端走单人模式 |
| `partner` | `{uid, username, nickname, avatar_attachment_uid}` \| null | 伴侣简要信息 |
| `together` | `{days, day_number, start_date}` \| null | `days` = 今天 − 起始日；**「在一起第 N 天」用 `day_number`（= days + 1），绑定当天为「第 1 天」**（`tests/widget.test.ts` 覆盖 `/today` 与 `/widget` 一致）。起始日取 `couples.start_date`，没有则取接受绑定那天 |
| `next_event` | EventView \| null | 剩余天数最小的纪念日（与 `GET /events` 单项同结构：`uid,title,date,kind,repeat,remind_days,note,next_date,days_left,passed_days`） |
| `question` | `{text, answered, partner_answered, revealed}` \| null | 今日一问三态：未答 = `answered:false`；我已答等 ta = `answered && !revealed`；已揭晓 = `revealed`。**不含答案**，答案走 `GET /questions/today` |
| `partner_latest` | Entry \| null | 伴侣最新一条 `visibility=couple`、属于当前这段关系、未删除、非评论的条目（序列化结构同 `GET /entries/:uid`，经过可见性判定，胶囊未解锁时为信封）。没有则 `null`，客户端显示空态 |
| `on_this_day` | number | 往年今日的条目数（入口常驻用，详情走 `GET /on-this-day`） |
| `recorded_days` | number | 自己写过内容的天数（单人模式显示「已记录 N 天」） |

## 2. 月历 `GET /api/v1/calendar?month=YYYY-MM`（P-C2）
需登录；`month` 缺省为本月，格式错返回 400。只统计我和当前伴侣、逐条过可见性（对方的 private、他人的内容不计）。

| 字段 | 说明 |
|---|---|
| `month` | `YYYY-MM` |
| `bound` | 是否已绑定情侣 |
| `days` | `{ "YYYY-MM-DD": { mine, partner, plans, events: string[] } }`，只含有内容的日期；`events` 为当天纪念日标题 |
| `plans` | 当月安排（`is_plan=true` 的条目，完整 Entry 结构，按时间升序） |
| `events` | 当月纪念日 `{ uid, title, date, kind, repeat }`，每年重复的按月日落到本月 |

新建安排：`POST /api/v1/entries`，`{ kind: 'plan', content, occurred_at }`（或 `is_plan: true`），返回 `kind:'memo'`、`is_plan:true`。

## 3. 小组件 `GET /api/v1/widget`（P-C3）
需登录，`Cache-Control: no-store`。

| 字段 | 说明 |
|---|---|
| `bound` | 是否已绑定 |
| `partner_name` | 伴侣昵称（无则用户名），未绑定 null |
| `day_number` | 在一起第 N 天（绑定当天 = 1），未绑定 null |
| `next_event` | `{title, date, days_left}` 最近的纪念日，没有则 null |
| `photo` | 已绑定：伴侣最新一张**情侣级**照片；未绑定：自己最近一张照片。`{uid, url, from:'partner'\|'me', entry_uid, caption(≤40 字), at}`；排除评论、胶囊、已删除/归档 |
| `recorded_days` | 自己写过内容的天数 |

## 4. 纪念日与通知（P-C5 / P-C6）
- `GET /api/v1/events` 每项：`calendar`('solar'|'lunar')、`lunar_label`（农历时如「农历正月初一」）、`remind_7`、`remind_1`(bool)、`reminder_due`('7d'|'1d'|'today'|null)、`years`（第几个年头，非重复为 null）、`created_by`{uid,nickname}。`POST/PATCH` 接受 `calendar`、`remind_7`、`remind_1`；农历时 `date` 仍传公历日期（服务端换算并保存农历月日）。
- `GET /api/v1/events/:uid/memories` → `{ items: [{ year, date, entries: Entry[] }] }`，往年每次纪念日当天两人条目（已过可见性）。
- `GET /api/v1/me/notifications` → `{ available, ntfy_url, topic, partner, event, capsule }`；`available=false` 表示站点没配 `NTFY_URL`。`PATCH` 同字段（布尔，可部分）；`POST /me/notifications/rotate` 换主题；`POST /me/notifications/test` → `{ sent }`（未配置返回 409）。
- 订阅方式：ntfy App 订阅 `${ntfy_url}/${topic}`；主题名即凭据，界面应提示勿外传。

## 5. 早晚安回执（M7）
需登录。**幂等**：同一用户同一天同一时段重复提交返回已有记录，不新增。时段是实例时区的「今天」。

### `POST /api/v1/greetings`
请求体 `{ kind: 'morning' | 'night' }`；`kind` 非法返回 400 `VALIDATION`，未登录 401。

响应 `{ data: { greeting: { kind, day, created_at }, created: boolean } }`。`created:false` 表示今天这个时段已经打过，返回的是已有记录（`created_at` 不变）。

### `GET /api/v1/today` 的 `greetings` 字段
```json
{
  "greetings": {
    "me": { "morning_at": 1766246400, "night_at": null },
    "partner": { "morning_at": null, "night_at": 1766246400 }
  }
}
```
- `morning_at` / `night_at` 是 Unix 秒，没打过为 `null`。
- **未绑定时 `partner` 为 `null`**（客户端显示「绑定后 ta 也能收到」）。
- 只统计今天，历史打卡不下发（不需要，客户端不展示历史）。
- 覆盖测试：`tests/greetings.test.ts`。

## 6. 年度回顾 `GET /api/v1/recap/year/:year`（P-C9）

`:year` 为四位年份（如 `2026`），非法格式返回 `400`。

```json
{
  "recap": {
    "year": 2026,
    "bound": true,
    "together_days": 365,
    "entry_count": 43,
    "photo_count": 13,
    "months": [{ "month": 1, "count": 3 }, { "month": 2, "count": 1 }],
    "photos": ["att-uid-1", "att-uid-2"],
    "wishes_done": 12,
    "question_days": 1,
    "events": [{ "uid": "...", "title": "在一起纪念日", "date": "2025-12-20", "kind": "anniversary", "repeat": true }],
    "tags": [{ "tag": "日常", "count": 8 }],
    "quote_a": { "uid": "...", "name": "小鱼", "text": "最长一条的前 40 字" },
    "quote_b": { "uid": "...", "name": "阿哲", "text": "另一条的前 40 字" }
  }
}
```

- **可见性**：经 `kernel/access` 的 `entryViewMode` 过滤，只汇总请求者能看到的条目；未解锁胶囊（`locked_until > now`）不计入内容统计。
- **未绑定**：`bound: false`，只汇总请求者自己的条目；`quote_b` 为 `null`。
- **`photos`**：最多 9 张，每季度至少 1 张（有则取），优先 `couple` 可见性。
- **`question_days`**：两人都答过的天数（`GROUP BY day HAVING COUNT(DISTINCT user_id) = 2`）。
- **`events`**：`repeat = 1` 的每年都列；`repeat = 0` 只列当年。
- **`together_days`**：从 `couples.start_date` 到当年年末（或当前，取较早者）的天数，未设为 `null`。

## 6.1 关系里程碑自动回顾

### `GET /api/v1/milestones`
需登录。返回 `{ today, together, items }`：
- `together`：同 `/today` 的 `together`（未绑定为 `null`），`items` 为空数组。
- `items`：`{ key, type: 'days'|'couple_anniversary'|'event_anniversary', title, date, days_until, reached, is_today, day?, years? }`，按 `date` 升序。包含第 100/365/520/1000 天、最近 10 个已到的恋爱周年 + 下一个、每个重复纪念日最近 5 次已到 + 下一个。
- key：`days-100`、`couple-anniv-YYYY`、`event-anniv-<event_uid>-YYYY-MM-DD`。

### `GET /api/v1/milestone-recap?key=<key>`
需登录且已绑定（否则 409 `COUPLE_NOT_ACTIVE`）。返回 `{ recap }`：
- `{ key, type, title, date, from, to, days_together, entry_count, photo_count, days_written, tags, photos, wishes_done, question_days, quote_a, quote_b }`。
- 只汇总请求者可见的条目（`couple` 可见 + 自己写的），不含未解锁胶囊；`days-100` 的回顾区间是从在一起当天到第 100 天（累计），周年/纪念日为两次发生之间。
- 还没到的里程碑返回 409「还没到这一天，到了再来看回顾」；未知 key 返回 404。

## 6.2 旧照片批量导入 `POST /api/v1/photos/import`

- 请求体 `{ items: [{ attachment_uid, captured_at? }], visibility?: 'couple'|'private', tz_offset_minutes?: -840..840 }`（最多 200 项）。
- 先逐张 `POST /api/v1/attachments` 上传（上传 JPEG 时服务端解析 EXIF 拍摄时间写入 `attachments.captured_at`，附件响应含 `captured_at`）；导入时时间优先级：附件 EXIF → `items[].captured_at` → 附件 `created_at`。
- 按本地日期一天归档为一条 `memo`（`source='import'`、`refs.imported_photos={date,count}`、`occurred_at` 为当天最早一张）；已挂在某个条目上的附件跳过，全部跳过时返回 400。
- 响应 201 `{ entries, imported, days }`；默认 `couple`，未绑定时降级 `private`。

## 7. 评论分页 `GET /api/v1/entries/:uid/comments`

- 参数：`limit`（默认 20，上限 50）、`cursor`（上一页返回的 `next_cursor`）、`order`（`asc` 默认 / `desc`）。
- 返回 `{ items: Entry[], next_cursor: string | null }`；`next_cursor` 为 `null` 表示没有更多。
- `order=asc`：按时间正序，`cursor` 指向已看到的最后一条，下一页是它之后的（更新）。
- `order=desc`：按时间倒序（最新在前），`cursor` 指向本页最后一条，下一页是它之前的（更早）；Web 详情页「查看更早的评论」走这一模式。

## 7.1 可见性（三档）
- `visibility` 只会是 `public`（本站已登录用户都能看）/ `couple`（作者与当前情侣）/ `private`（仅作者）。写入接口（`POST/PATCH /entries`、`PATCH /me` 的 `default_visibility`、导入）收到旧值 `registered`/`friends` 时按 `public` 处理，不报错；响应与导出里只有三个值。
- 匿名访客读不到任何条目；`GET /api/v1/feed` 需登录，匿名返回 401。`scope`：`me` = 只属于我（仅本人作者的条目，不含伴侣公开帖与小助手帖）、`couple` = 我们（本人与伴侣），其余或缺省 = 广场（本站已登录用户的公开条目，不含锁定胶囊）。`me`/`couple` 与 `GET /api/v1/entries?scope=` 口径相同。没有好友接口（`/api/v1/friends*` 返回 404）；屏蔽（`/blocks`）可用。

## 7.2 邀请（`ALLOW_REGISTRATION=invite` 时用）
- `GET /api/v1/invites`（需登录）→ `{ items: [{ id, code, expires_at, created_at, status: 'open'|'used'|'expired', used_at }], limit: 5, open_count }`。只返回我自己生成的码；**不返回谁用了**。
- `POST /api/v1/invites` body `{ days?: 1–30 }`（默认 7）→ 201 新邀请。我手里同时最多 5 个没用掉、没过期的，满了返回 409「手里最多同时留 5 个邀请…」。
- `DELETE /api/v1/invites/:id`：只能删自己的、还没被用掉的；别人的码返回 404，已用掉的 409。
- 注册（`POST /auth/register`）用了谁的码，`users.invited_by` 就记谁（管理员与历史上没有邀请码的账号为 NULL）；只存在库里，任何接口和界面都不返回。
- 管理员接口 `GET|POST /admin/invites`、`DELETE /admin/invites/:id` 保留（管理员也能生成不限时的码）。
- 全站只有一个管理员：`POST /admin/users/:uid/role` 只要角色会变化就返回 409「只能有一个管理员」（既不能提升别人，也不能降级管理员）；管理员不可被停用（409）。数据库有唯一部分索引 `idx_users_single_admin` 兜底。迁移 `0015_invites_tree.sql`。

## 8. 其他约定
- **附件上传幂等**：`POST /api/v1/attachments?client_id=<≤64>`（也可放表单字段，须在文件之前）；同一上传者同一 `client_id` 返回同一附件。迁移 `0009_attachments_client_solo.sql`，测试 `tests/api-gaps.test.ts`。
- **对方增改安排的通知**：伴侣新增/修改安排推「加了/改了一个安排」，点击打开 `/calendar`；受「ta 发了新内容」开关控制。
- **孤儿附件清理**：未挂条目、未作头像、创建超过 24 小时的附件由进程内调度器每小时清理（`purgeOrphanAttachments`，测试环境不启定时器）；客户端丢弃草稿时可 `DELETE /api/v1/attachments/:uid`。
- **`GET /couple` 与 `PATCH /couple/start-date`**：`couple` 对象含 `uid, status, start_date, created_at, accepted_at, ended_at, partner(UserBrief|null), requested_by_me(bool), unbind_requested_by_me(bool), unbind_requested_at`，不返回 `requested_by` 的用户 id；客户端只用两个 `_by_me` 布尔判断方向。已绑定情侣任一方可调 `PATCH /api/v1/couple/start-date`（body `{ start_date: 'YYYY-MM-DD' }`，不允许未来日期）修改在一起日期，返回最新 `CoupleState`。
- **小应用管理与能力撤销**：管理员可通过 `GET /api/v1/miniapps?all=1` 查看含已下架在内的全部小应用；用户可通过 `DELETE /api/v1/miniapps/:slug/grants/:capability` 撤销先前授予小应用的某项能力。
- **单人模式**：`users.solo_mode`；`GET /api/v1/me` 返回 `solo_mode: boolean`，`PATCH /api/v1/me` 接受 `{ solo_mode: boolean }`。
- **限流**：只计 `/api/` 下写接口与认证接口（`isLimitedRequest`），静态资源与 API 读请求豁免（`tests/rate-limit.test.ts`）。

## 9. 未实现的接口缺口
| # | 缺口 | 现状 / 计划 |
|---|---|---|
| G-7 | `GET /api/v1/wishes/templates` 返回 `{items:[{cat,title}]}`（五类约 60 条）；`POST /api/v1/wishes/bulk {titles:string[]}`（≤10 条、一事务） | **已就绪**：实际路径 `POST /api/v1/wishes/batch {titles}` → `{items, skipped}`（不是 /bulk）；清单上限 99 |
| G-8 | `GET /questions/today` 增 `together_days` / `run_days`（累计作答天数，无补签、无「断签」文案） | **已就绪**：独立接口 `GET /api/v1/questions/stats` → `{total_days, current_run, best_run, last_together_day, answered_today}`（没有塞进 /questions/today） |

## 10. 服务端小助手 / 智能运营（P-AI，对应需求 O4）

由**服务端**启用，用户不需要在设置里填任何密钥。配置有两种来源，**管理员在 `/admin` 保存的值（表 `ai_settings`）优先于环境变量**：

- 环境变量（`.env.example`，只作为首次默认值）：`AI_BASE_URL`（OpenAI 兼容，如 `http://127.0.0.1:3425/v1`）、`AI_API_KEY`（可空）、`AI_MODEL`（如 `group/default`）、`AI_DAILY_LIMIT`（默认 50 次/天，失败也占额度）。`AI_BASE_URL` 与 `AI_MODEL` 缺一即关闭。
- 管理员配置：地址、模型名、每日上限、总开关、API Key。**API Key 用 `JWT_SECRET` 派生密钥加密后存库**（AES-256-GCM），读接口只回打码后的后 4 位（`••••1234`）；`JWT_SECRET` 变更导致解不开时 `api_key_unreadable: true`，需管理员重填。

**未配置或总开关关闭时整个模块安静关闭**：定时任务不运行，管理读接口返回 `enabled: false` 与空列表；`GET /api/v1/prompts/today` 返回空列表（前端用内置提示），管理接口 404，界面不出现任何相关字样。

**隐私与降级**：模型只看到公开条目文字、聚合统计数字、题库、日历，以及管理员点「现在生成」时的固定要求；永远不读 `couple`/`private` 条目、胶囊与附件；不发送用户名。调用 15 秒超时，失败、超时、超额都静默降级，绝不阻塞用户请求；后台结果全部落库缓存，不在请求链路里异步等待。`ai_runs` 只记时间、用途、成败、token 数、耗时，不存提示词与正文。

**额度分配**：每日上限为所有用途合计；后台任务按 `quotaShare` 封顶（审核 60%，题库/小助手/周报/文案库 80%），保证配额不被某一类吃光。测试连接不占额度。

### 10.1 管理员接口（均需 admin；未登录 401，非管理员 403）

| 接口 | 说明 |
|---|---|
| `GET /api/v1/admin/ai/settings` | `{enabled, switch_on, base_url, model, daily_limit, api_key_set, api_key_masked, api_key_unreadable, helper_posts, helper_comments, source:{base_url,model,api_key,daily_limit:'db'\|'env'\|'none'/'default'}, used_today, unused_questions}` |
| `PUT /api/v1/admin/ai/settings` | 可传 `{enabled?, base_url?, model?, daily_limit?(0..100000), api_key?, helper_posts?, helper_comments?}`；`api_key` 不传=不改、空串=清空；`base_url` 仅 http/https（拦截云元数据与链路本地地址）；返回同 GET |
| `POST /api/v1/admin/ai/test` | 用已保存配置发一句最短请求（总开关关着也能测），返回 `{ok, latency_ms, error?, model?}`；未配置 `error: 'not_configured'`；不占额度 |
| `GET /api/v1/admin/ai/status` | `{enabled, used_today, failed_today, daily_limit, helper_posts, unused_questions}` |
| `GET /api/v1/admin/ai/questions` | `{enabled, items:[{uid,text,disabled,used_days,created_at}], unused}`，仅 `source='ai'` 的题 |
| `POST /api/v1/admin/ai/questions/generate` | 「现在生成 20 道」：不看库存与周周期，立即生成一批并入库（未启用 404），返回 `{status:'generated'\|'failed', added, unused}`；失败 `added: 0` |
| `POST /api/v1/admin/ai/questions/:uid/status` | `{disabled:boolean}` 停用/恢复；停用的题不再被抽到（需 `pickQuestionForCouple` 过滤 `disabled = 0`） |
| `GET /api/v1/admin/ai/weekly` | `{enabled, latest, items}`；每项 `{week_start, stats, suggestions[3], created_at}` |
| `GET /api/v1/admin/ai/flags?status=open\|dismissed\|handled\|all` | 疑似广告/辱骂标记 `{id, entry_uid, category:'ad'\|'abuse', reason, status, author, excerpt}`；条目已非公开或已删除时 `excerpt` 为 `null` |
| `POST /api/v1/admin/ai/flags/:id/status` | `{status:'dismissed'\|'handled'\|'open'}` |
| `GET /api/v1/admin/ai/content?kind=` | 预生成文案库：`kind` ∈ `notify_page`（ta 写了新一页）/ `notify_plan`（安排变动）/ `notify_remind`（纪念日与胶囊）/ `prompt`（起笔提示）/ `helper_post`（小助手帖文存稿）；返回 `{enabled, kind, items:[{id,kind,text,tag,disabled,created_at}], enabled_count}` |
| `POST /api/v1/admin/ai/content/generate` | `{kind:'notify_page'\|'notify_plan'\|'notify_remind'\|'prompt'}` 立即补一批（未启用 404），返回 `{status, added, items, enabled_count}` |
| `POST /api/v1/admin/ai/content/:id/status` | `{disabled:boolean}` 停用/恢复；停用的不再被选中 |

### 10.2 用户端接口（需登录）

| 接口 | 说明 |
|---|---|
| `GET /api/v1/prompts/today` | `{items:string[≤3]}`：今日起笔提示，按日期稳定选取（同一天所有人、所有端相同）；只读库，没有库存或模块关闭时 `items: []`，前端用内置提示 |

通知文案：`ntfy` 三类通知发送时从库里随机取一条模板（`{name}` 代入昵称/纪念日名），库里没有就用原来的固定文案；全程只读库。用户端界面与通知不出现「AI」字样，小助手账号昵称「站里的小助手」。

### 10.3 定时任务（`aiJob`，每 5 分钟一次，各任务按周期去重，重启安全）

- **题库扩充**：每周一次，未用过且未停用的题 < 60 时生成 20 道，写入 `questions`（`builtin=1, source='ai'`），按二字组相似度（≥0.6）与敏感词过滤、去重；库存充足也算本周完成；失败当天不重试、次日再试。
- **小助手**：站点时区 9 点后，若明天是节日/节气/母亲父亲节/520/站点周年（或开张满 100 的倍数天）就发 1 条公开短帖，每天至多 1 条；同一节日已有未停用存稿（`ai_copy.kind='helper_post'`）直接复用，不再调模型；不使用任何情侣纪念日；管理员可用 `helper_posts:false` 关闭。
- **小助手回帖**：站点时区 9 点后，从公开帖里挑一条「在等回复」的（72 小时内、非小助手本人、未被小助手回过；含问号/求助词，或满 45 分钟没人评论）温和回一句，每天至多 3 条，同一帖只回一次；不读附件与 couple/private 条目，涉及钱、联系方式、医疗、投诉的帖不接话；`source='system'` 故不进一问一答、不算活跃、也不再送审；管理员可用 `helper_comments:false` 单独关闭。
- **运营周报**：为上一整周生成，输入为聚合数字 `{active_couples, total_couples, new_posts, new_public_posts, qa_assigned, qa_completed, qa_completion_rate, new_users, errors_5xx}`（含前一周对比），输出 3 条建议，存 `ai_weekly`，仅管理员可读。`errors_5xx` 来自 `ops_counters`（`aiRoutes` 的 `onResponse` 钩子计 5xx，因此 `aiRoutes` 须在其他路由之前注册）。
- **公开内容审核**：新的公开条目/评论（≤10 条一批，每条截 300 字）只做标记，不删除、不通知作者；最多占每日额度 60%，失败退避 30 分钟；首次启用只回看最近 24 小时。

迁移 `0014_ai.sql`、`0016_ai_copy.sql`；测试 `tests/ai.test.ts`、`tests/ai-extras.test.ts`、`tests/ai-copy.test.ts`（假 fetch，不连真模型）。

用户自带 key 的写作助理：后续候选，未实现。

## 11. App 内更新（安卓安装包）

APK 存 `DATA_DIR/releases/<version_code>.apk`，文件名只由整数版本号决定；元数据在表 `app_releases`（迁移 `0017_app_releases.sql`）。

| 接口 | 说明 |
|---|---|
| `POST /api/v1/admin/releases` | 仅 admin。`multipart/form-data`：文件字段 `apk`（≤300MB），表单字段 `version_code`（整数，必须**大于**已有最大值，含已停用的，否则 409）、`version_name`（≤40 字）、`notes`（≤4000 字，可空）。边收边算 `sha256`，返回 201 `{release:{id,version_code,version_name,notes,size,sha256,created_at,disabled,url}}`；缺文件/字段非法 400 |
| `GET /api/v1/admin/releases` | 仅 admin。`{items:[...]}`，按 `version_code` 降序，含已停用 |
| `POST /api/v1/admin/releases/:id/disable` | 仅 admin。停用后 `latest` 不再返回、下载 404；记录不存在 404 |
| `GET /api/v1/app/latest` | 需登录。未停用的最大版本 `{version_code, version_name, notes, size, sha256, url:"/api/v1/app/releases/<code>.apk"}`；没有发布返回 `{data:null}` |
| `GET /api/v1/app/releases/:code.apk` | **不需要登录**（系统 DownloadManager 不带令牌）。流式下载，`Content-Type: application/vnd.android.package-archive`，`Content-Length`，`Accept-Ranges: bytes`；支持单段 `Range`（`a-b` / `a-` / `-n`，返回 206 + `Content-Range`；越界 416）；已停用、不存在、文件名不合法一律 404 |

客户端拿到 `latest` 后与自身 `versionCode` 比较，下载完成后应校验 `sha256` 再安装。
