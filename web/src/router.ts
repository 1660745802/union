import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useAuthStore } from './stores/auth.js';

const routes: RouteRecordRaw[] = [
  { path: '/setup', component: () => import('./views/SetupView.vue'), meta: { public: true, title: '初始化' } },
  { path: '/login', component: () => import('./views/LoginView.vue'), meta: { public: true, title: '登录' } },
  { path: '/register', component: () => import('./views/RegisterView.vue'), meta: { public: true, title: '注册' } },
  { path: '/', component: () => import('./views/HomeView.vue'), meta: { title: '今天' } },
  { path: '/me-space', component: () => import('./views/HomeView.vue'), props: { scope: 'me' }, meta: { title: '我的' } },
  { path: '/square', component: () => import('./views/HomeView.vue'), props: { scope: 'square' }, meta: { title: '广场' } },
  { path: '/calendar', component: () => import('./views/CalendarView.vue'), meta: { title: '日历' } },
  { path: '/play', component: () => import('./views/PlayView.vue'), meta: { title: '工具箱' } },
  { path: '/play/:slug', component: () => import('./views/PlayView.vue'), meta: { title: '工具箱' } },
  { path: '/search', component: () => import('./views/SearchView.vue'), meta: { title: '搜索' } },
  { path: '/connections', component: () => import('./views/ConnectionsView.vue'), meta: { title: '关系' } },
  { path: '/rituals', component: () => import('./views/RitualsView.vue'), meta: { title: '我们' } },
  { path: '/milestones', component: () => import('./views/MilestonesView.vue'), meta: { title: '里程碑' } },
  { path: '/u/:username', component: () => import('./views/ProfileView.vue'), meta: { public: true, title: '主页' } },
  { path: '/e/:uid', component: () => import('./views/EntryView.vue'), meta: { public: true, title: '条目' } },
  { path: '/me', component: () => import('./views/MeView.vue'), meta: { title: '我' } },
  { path: '/me/import-photos', component: () => import('./views/OldPhotosView.vue'), meta: { title: '旧照片导入' } },
  { path: '/admin', component: () => import('./views/AdminView.vue'), meta: { title: '管理' } },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  await auth.bootstrap();
  if (to.meta.public) return true;
  if (!auth.user) return { path: '/login', query: { next: to.fullPath } };
  if (to.path === '/admin' && auth.user.role !== 'admin') return { path: '/' };
  return true;
});

router.afterEach((to) => {
  const title = to.meta.title as string | undefined;
  document.title = title ? `${title} · 并集 Union` : '并集 Union';
});
