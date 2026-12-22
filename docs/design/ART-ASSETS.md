# 美术资源清单

> App 内插画、空态、引导、信封与图标的唯一命名来源。Web 落 `web/src/assets/art/`（`.webp`），Android 落 `android/app/src/main/res/drawable-nodpi/`（`.png`），同名。
> 生成方：magpie 图片模型，由 agent 在开发期离线生成；App 内**不做**任何 AI 入口。

## 1. 统一风格

纸 `#F6F1E7` / 墨 `#17161A` / A 橘 `#C95B34` / B 蓝 `#3D5C86` / 印章金 `#B0892F`。水彩纸纹、柔和边缘、无硬阴影。浅色 `multiply` 混合、`opacity: 0.42`；深色 `screen`、`opacity: 0.22`。素材放 `web/src/assets/art/`（Web `.webp`）与 Android `res/drawable`。

## 2. 清单与状态

| 名称 | 用途 | 状态 |
|---|---|---|
| `empty-timeline` | 首页时间线空态 | 已生成（`.webp`） |
| `empty-plaza` | 广场空态 | 已生成（`.webp`） |
| `bind-step1/2/3` | 绑定引导三步 | 已生成（`.webp`） |
| `capsule-envelope` | 时空胶囊信封（未解锁） | 已生成（`.webp`） |
| `anniversary` | 纪念日卡装饰 / 空态 | 已生成（`.webp`） |
| `widget-empty` | 小组件无照片占位 | 已生成（`.webp`） |
| `paper-grain` | 纸片卡、英雄区、弹层底纹 | 已生成（`.webp`） |
| `hero-wash` | 英雄区背景 | 已生成（`.webp`） |
| `logo-mark` | 品牌图标、分享卡缩略图 | 已生成（`.webp`） |
| `app-icon-fg/bg` | Android 自适应图标；Web favicon 由 fg 缩放 | 已生成（`.webp`） |
| `hero-solo-mode` | 单人模式英雄区背景（左半边水彩，右侧留白放数字） | 已生成（`.webp` / `.png`，2026-12） |
| `question` | 今日一问空态 | 已生成（2026-12） |
| `empty-wishes` | 99 件小事空态 | 已生成（2026-12） |
| `empty-memories` | 回忆（那年今日）空态 | 已生成（2026-12） |

待生成：`empty-search` `empty-error` `capsule-opened` `capsule-seal` `wishes-star` `milestone-stamp` `widget-photo-empty` `launch-cover` `logo-wordmark` `favicon-256`。

## 3. 优先级与完成标准

P0（已生成）：空态四张、绑定三步、信封、纪念日、小组件占位、纸纹、英雄区、logo、应用图标。P1：`capsule-opened` `capsule-seal` `question` `wishes-star`。P2：其余待生成项。

完成标准：1920×1080 导出；Web `.webp` ≤200KB；Android `.webp` ≤100KB；浅/深两主题各测一次对比度。

