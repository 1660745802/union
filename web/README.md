# 并集 Union — Web 前端

Vue 3.5 + Vite + TypeScript + Tailwind CSS 4 + Pinia + vue-router。移动优先，可加到手机主屏（PWA）。

## 页面

| 路径 | 说明 |
|---|---|
| `/setup` `/login` `/register` | 首次初始化、登录、注册（邀请码） |
| `/` | 并集时间轴（情侣两人）+ 撰写（图片/时空胶囊/三档可见性） |
| `/me-space` | 我的全部条目 |
| `/square` | 广场（本站公开内容，需登录） |
| `/calendar` | 双色日历 |
| `/rituals` | 我们：今日一问 / 99 件小事 / 纪念日 / 那年今日 / 随机翻页 / 月刊 |
| `/play` | 玩乐：H5 小应用列表 + iframe 宿主（`window.union` 桥 + SSE） |
| `/connections` | 关系：情侣绑定、屏蔽、搜索 |
| `/u/:username` | 个人主页 |
| `/e/:uid` | 条目详情与评论 |
| `/me` | 资料、默认可见性、改密、回收站、主题 |
| `/admin` | 邀请码、用户管理 |

## 开发

```bash
cd web
npm install
npm run dev        # http://localhost:5173，/api 代理到 VITE_API_TARGET（默认 http://localhost:3100）
npm run typecheck  # vue-tsc --noEmit
npm run build      # 产物 dist/，生产由服务端静态托管（同源，无跨域）
```

## 结构

```
src/api/          fetch 封装（自动刷新令牌）+ 类型
src/stores/       Pinia：auth
src/composables/  toast / time / visibility
src/components/   Avatar、EntryCard、Composer、VisibilityPicker、BottomNav…
src/views/        页面
src/styles.css    Tailwind 主题变量与公共样式
```

## 约定

- 所有请求走 `src/api/client.ts`：401 自动刷新一次；`{error}` 转成 `ApiError(code)` 供 UI 文案映射。
- 五级可见性的展示色与文案集中在 `src/composables/visibility.ts`，组件不得各自硬编码。
- 小应用宿主见 `src/views/PlayView.vue`：iframe + postMessage，实时通道用 fetch 流式解析 SSE。
