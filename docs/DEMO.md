# 演示实例（并集 Union）

「小鱼 × 阿哲」示例数据：在一起 365 天、时间轴 45 条、胶囊、一问一答、纪念日、99 件小事、3 个示例小应用。只走公开 HTTP API 灌入，不碰数据库。

## 1. 启动

```bash
cd server && npm install && npm run dev   # :3000
cd web && npm install && npm run dev      # :5173
```

或 `npm run build` 后由 server 托管 `web/dist`。

## 2. 灌数据 / 重建

`UNION_URL=http://localhost:3200 UNION_DEMO_PASSWORD=<密码> node tools/seed-demo.mjs`（幂等，可重复跑；`--reset` 重建）。数据目录 `DATA_DIR`（默认 `./data`）。照片在 `tools/demo-assets/`。

## 3. 账号

| 昵称 | 账号 | 角色 |
|---|---|---|
| 小鱼 | `xiaoyu` | 管理员（红） |
| 阿哲 | `azhe` | 成员（蓝） |

两人已绑定，起始日期「今天减 365 天」。密码见口令文件，用完即轮换。

## 4. 页面清单

今天 `/` · 日历 `/calendar` · 工具箱 `/play` · 我们 `/us` · 我 `/me` · 广场 `/square` · 时间轴 `/feed` · 登录 `/login`。

## 5. 数据里有什么

7 天条目（2 图、1 胶囊、1 纪念日）、今日一问已揭晓 3 期、99 件小事 12/99、小应用 3 个。

## 6. 取图

用 Playwright 导出 Web 画面（手机 390×844、桌面 1440×900），用 adb 导出 Android 画面；图片文件不入库。

