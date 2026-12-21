# Android 设计规范（手机 + 平板）

适用 `android/`（Compose + Material3 + Glance 1.1.1，compose-bom 2024.12.01）。测试机 Xiaomi Pad 6（1800×2880，density≈3.0，竖屏 600×960dp / 横屏 960×600dp）。
视觉语言以 `VISUAL-UPGRADE.md` 为准，token / 组件 / 文案见 `DESIGN-SYSTEM.md`，读屏与对比度见 `ACCESSIBILITY.md`，插图见 `ART-ASSETS.md`。本文只写 Android 落法与逐屏版式。原型：`mockups/web-visual.html`、`mockups/web-visual-frames.html`。

## 1. 视觉语言的 Compose 落法

| 项 | 落法 |
|---|---|
| token | `Theme.kt` 的 `UnionColors` 增 `heroA/heroMid/heroB/glass/scrim/card2`；`Shapes` 增 `rCard=24dp`、`rSheet=28dp`、`rIn=14dp`；阴影 `Modifier.shadow(elevation, shape, ambientColor=ink.copy(.10f), spotColor=ink.copy(.14f))`，深色下改 `border(1.dp, white.copy(.06f))` |
| 字体 | `FontFamily.Serif`（系统 Noto Serif CJK / 思源宋体），不打包；大数字 `TextStyle(Serif, W600)`；缺字库时退回系统默认，版式不变 |
| 英雄区 | `Brush.linearGradient(heroA, heroMid, heroB)` + 右上 `radialGradient(gold.copy(.18f))` + `paper_grain.png` 以 `alpha=.05` 平铺，圆角 28dp |
| 顶栏 | 不做实时模糊（`RenderEffect` 仅 API 31+）：`paper.copy(.92f)` + 1dp `line`，滚动后 `shadow(2dp)` |
| 卡片 | `EntryCard.kt` 改为 `UnionEntryCard(entry, variant)`，variant 由 `kind`/fields 推导；**移除现有 6 个表情反应**，只留盖章（心形）+ 评论 + 可见性徽标 |
| 发布器 | `ComposerSheet(containerColor = card2, shape = topStart/topEnd 28dp)`；正文 `BasicTextField` 无边框、20sp 衬线、行高 1.8 |
| 空态 | `UnionEmpty(art, title, body, primary?, secondary?)`，插画 150dp；**不再用一行灰字** |
| 图片 | Coil：先画同图 18px 模糊（`crossfade` 关闭），成功后 `Crossfade(550)`；拼图 2 张并排 / 3 张左大右二 / 4 张 2×2 |
| 取色 | `dynamicColor = false`，A/B 是语义色 |
| 动效 | 与 Web 同名同参（VISUAL-UPGRADE §8）：`AnimatedContent` `fadeIn(320)+slideInVertically{it/28}`；卡片错峰 `min(index,8)*40ms` / 420ms `CubicBezierEasing(.2f,.8f,.2f,1f)`；数字 `animateIntAsState(tween(900, FastOutSlowInEasing))`；盖章 `spring(dampingRatio=.55f, stiffness=500f)`；`LocalMotionDurationScale.current.scaleFactor == 0` 时全部落终值 |

## 2. 导航

**方案 A（已落地）**：底栏 `1fr 1fr 88px 1fr 1fr`，中间 60dp 圆钮上凸 12dp（保证不被底栏裁切），「我」改为顶栏右侧 44dp 头像按钮；`Routes.Me` 仍保留。**方案 B（备选）**：五项等分 + 右下 `FloatingActionButton`。

行为：`popUpTo(startDestination){saveState=true}` + `launchSingleTop` + **`restoreState=true`**（当前缺）；返回键 详情 → Tab 根 → 今天 → 退出；再点已选 Tab 回到顶部（`onClickLabel = "回到顶部"`）；「写一页」在当前页打开发布器（拆掉 `composeRequest++ → goTo(Timeline)`），保存后停在原页；长按 500ms 弹「只写文字 / 从相册选图 / 拍一张 / 写给未来（胶囊）」。底栏高 62dp + `navigationBarsPadding()`，选中项顶部 22×3dp 金条，图标 22dp、文字 12sp、项高 ≥56dp。

## 3. 逐屏版式

- **启动 / 登录**：`launch-cover` 铺满 `LaunchTheme` 背景（`ContentScale.Crop`），居中 `logo-mark` 72dp + 衬线「并集」40sp +「把两个人的日子，写在一起」。登录/注册为纸色底 + 顶部 38% 晕染，表单放进 18dp 圆角卡（`card2`、内边距 20dp）：分段控件选登录/注册；填充式输入框 56dp、`rIn` 14dp、底 `sunken`、聚焦 2dp `b` 边；主按钮 56dp 圆角 28 `aInk` 白字；「服务器地址」折叠在下方；错误 14sp 红字在按钮上方，`liveRegion = Polite`。
- **今天**：版式见 VISUAL-UPGRADE §1/§2（顶栏 → 英雄区 → 横向卡组 → 发布入口条 → 时间线）。Android 落法：`LazyRow` 卡宽 168 高 112 圆角 18，英雄区 72sp 衬线数字 + 双头像 46dp，加载同尺寸三段骨架。
- **时间线卡片**：六变体见 VISUAL-UPGRADE §5，Android 用 `UnionEntryCard(entry, variant)`；动作条高 52dp（盖章 / 评论 / 可见性徽标 44×44dp），`⋯` 在右上，删除走对话框「删除这一页？」。
- **发布器（写作页）**：Compact 全屏页（顶栏「关闭」/「发布」（胶囊为「封存」）），Medium/Expanded 用 560dp 居中 `Dialog`；正文无边框 17sp 衬线、行距 1.6，占满剩余高度；缩略图紧跟正文（72dp，删除钮视觉 24dp / 热区 44）；空页显示一行起笔提示（读 `/prompts/today`，失败用内置）；工具栏贴键盘（`imePadding`）：照片、#标签（光标前 `#xxx` 时补全已有标签）、心情（8 个表情）、地点（手填）、胶囊（沙漏，金底金墨，默认 30 天后 09:00），右侧「谁能看到」色点小胶囊点开 56dp 行的底部菜单（未绑定不出现情侣并注「绑定后才能选」，胶囊时只列情侣/私密）。成功后新卡落顶 + 金章 + Toast 按谁能看到（情侣「已发布 · ta 也能看到」/ 私密「已发布 · 只有自己能看」/ 公开「已发布 · 大家都能看到」）；关闭、点遮罩、返回键都直接存草稿并 Toast「草稿已保存」。
- **日历**：沿用双色月历，格 ≥48dp、整格一个目标；安排 ▲ 左上、纪念日 ◆ 右下；月网格上方图例行（橘=我、蓝=ta、◆ 纪念日）；选中日面板头部「＋ 加一条安排」。
- **我们**：顶部分段 tab（滑块动画）。今日一问题目 24sp 衬线，未揭晓两半模糊；99 件小事进度环 +「随机加 10 件」「模板库」，完成项划掉，空态 `empty-wishes`；纪念日与回忆沿用现有。
- **工具箱**：2 列卡片网格，18dp 圆角、插画底（无插画用色块 + 图标），整卡可点。
- **关系 / 绑定引导**：未绑定进入三步引导（`?guide=1` 或首次进入），每步 `bind_step1/2/3` + 标题 + 说明 + 主按钮 56dp +「先自己用」，顶部写「第 1 步，共 3 步」+ 三段进度条（不只靠圆点）；已绑定顶部情侣卡（渐变同英雄区）+ 屏蔽区（搜索框改填充式 `sunken`）。解绑与黑名单沿用现有。
- **我 / 设置**：分组卡（圆角 18，行高 56dp）；通知设置与 Web 一致（SCREENS §11）。
- **空 / 失败 / 离线**：统一 `UnionEmpty`（插画 150dp + 22sp 衬线标题 + 说明 + 主按钮 56dp + 可选文字按钮）；失败在原位保留圆角外框 +「没能加载，再试一次」+「重试」；离线顶栏下方 `goldSoft` 细条「现在离线，写下的内容会先存着」。

## 4. Glance 小组件

数据 `GET /api/v1/widget`（`bound / partner_name / day_number / next_event{title,date,days_left} / photo{url,caption,from,at} / recorded_days`），只取 `couple` 级，解绑后不显示前任内容。刷新 `updatePeriodMillis = 1800000` + 退后台 `updateAll`；缓存 JSON 兜底，离线右下角「离线」。
`SizeMode.Responsive(110×110 / 250×110 dp)`；不做 4×4。

| 尺寸 | 版式 |
|---|---|
| 2×2 | 满铺 ta 最新照片（Crop，圆角 20dp），底部 48dp 渐变遮罩上「第 N 天」17sp 粗白字；无照片则纸色底 + `widget_empty` 淡底 + 大数字；不放纪念日 |
| 4×2 | 左 110dp 方形照片；右「第 N 天」20sp + 纪念日倒数 13sp `goldInk` + 照片说明 12sp 一行省略 |

状态：未发过照片「ta 发照片后会出现在这里」；无纪念日隐藏该行；未绑定显示自己最近照片 + 角标「我的」，2×2 写「和 ta 一起用 · 点这里绑定」，4×2 加「已记录 N 天」；未登录「点这里登录」；加载中纸色空底。点击：照片/整体 → 今天；纪念日 → 日历当月；绑定引导 → 引导页。暗色用 `ColorProvider(day, night)` 取 `DarkUnionColors`，照片文字一律压遮罩；读屏整块读「并集小组件，在一起第 N 天」。

## 5. 分享到应用

`ACTION_SEND`（`text/plain`、`image/*`）与 `ACTION_SEND_MULTIPLE`，分享名「并集 · 写一页」。文本 → 正文（`EXTRA_SUBJECT` 放第一行）；1 图 → 附件 1、正文可空；多图 ≤9，超出 Toast「最多 9 张，先放了前 9 张」。可见性取默认，**未绑定固定私有**并提示「还没绑定 ta，这一页默认只有你能看到。去绑定」。已登录直接打开发布器带入草稿、**不自动发布**；未登录先登录再带入（`rememberSaveable` 保存 Intent）；已有草稿时问「合并到草稿，还是新写一页？」；图片先复制进缓存再上传，失败保留草稿，放弃时删除孤儿附件。

## 6. 通知

3 类与三个开关对应，正文不含内容原文（文案见 SCREENS §11）。渠道 `partner` / `event` / `capsule`；`VISIBILITY_PRIVATE` + `setPublicVersion`（标题「并集」，正文「有一条新提醒」）；小图标单色剪影；点击到对应条目 / 日历当月 / 胶囊；同类 10 分钟合并；`IMPORTANCE_DEFAULT`；Android 13+ 在用户打开开关时才请求 `POST_NOTIFICATIONS`。

## 7. 平板（半页）

依赖 `material3-adaptive`（`currentWindowAdaptiveInfo().windowSizeClass`，`isWidthAtLeastBreakpoint(600)` 避免 599↔600 抖动）。Compact <600dp 底栏单栏；Medium 600–839dp 左侧 `NavigationRail` 80dp（顶部「写一页」56dp）+ 内容 `widthIn(max=640dp)`；Expanded ≥840dp Rail + 双栏（今天 / 日历左列表 360dp + 右详情，右栏空态「选一页，在这里读」+ `empty_timeline`）。玩乐运行页全屏；发布器 560dp 居中 `Dialog`，`Ctrl+Enter` 发布、`Esc` 存草稿、`imePadding()`；正文字号不放大，只增加留白；Rail 选中态 `aInk` + 左侧 3dp 金线。

## 8. TalkBack

触摸区 ≥48dp、间距 ≥8dp，纯图标按钮必有 `contentDescription`，装饰为 `null`（标签清单见 `ACCESSIBILITY.md §4`）。读序：导航「写一页，按钮」→「今天，标签页，已选中，4 之 1」→ 头像「我，按钮」；今天页「今天 12 月 20 日」→「在一起第 365 天」→「下一个纪念日：…，还有 12 天，按钮」→ 横向卡 →「今天想记点什么，写一页，按钮」→ 时间线条目；卡片「{作者}，{时间}，{谁能看到：情侣}」→ 正文 →「{N} 张照片」→ 盖章 → 评论 → 可见性 → 更多；发布器标题 → 正文 → 附件「第 1 张，共 2 张，删除，按钮」→ 谁能看到（单选组）→ 发布，错误 `liveRegion = Polite`。文字缩放用 `sp` + `heightIn(min=)`，200% 时底栏标签允许两行；对话框打开落正文、关闭回触发者。

## 9. 实现顺序

已完成：token / 底栏方案 A / 今天页 / 时间线卡片 / 发布器（写作页）/ 登录注册 / 关系页 / 动效 / 小组件 / 分享入口 / 平板。
待做：通知渠道 → 美术资源替换（`ART-ASSETS.md`）→ 逐屏过 §8。

## 10. 已定

1. 底栏用方案 A（Web 与 Android 一致）。
2. 英雄区固定渐变纸纹，不自动换 ta 的照片。
3. 夜间静音不做，通知设置底部提示在 ntfy App 里设免打扰。
4. 小组件 4×4 不做。
