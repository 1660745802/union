<script setup lang="ts">
import logoMark from '../assets/art/logo-mark.webp';
// 桌面左导航 232（VISUAL-UPGRADE §2 布局）：品牌 → 写一页 → 五项导航 → 底部当前用户。
// 只在 ≥1024 显示。
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import Avatar from './Avatar.vue';
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
interface Item {
  path: string;
  label: string;
  icon: string;
  active: boolean;
}
const items = computed<Item[]>(() => [
  { path: '/', label: '今天', icon: 'M4 10h16M4 6h16M4 14h10', active: ['/', '/me-space', '/feed', '/square'].includes(route.path) },
  { path: '/calendar', label: '日历', icon: 'M7 3v3m10-3v3M4 8h16M5 6h14v14H5z', active: route.path.startsWith('/calendar') },
  { path: '/play', label: '工具箱', icon: 'M3 9h18v10H3zM9 9V6h6v3M3 13h18', active: route.path.startsWith('/play') },
  { path: '/rituals', label: '我们', icon: 'M9 12a4 4 0 100-.01M15 12a4 4 0 100-.01M9 8a4 4 0 110 8M15 8a4 4 0 110 8', active: route.path.startsWith('/rituals') },
  { path: '/search', label: '搜索', icon: 'M11 19a8 8 0 100-16 8 8 0 000 16zm10 2l-4.35-4.35', active: route.path.startsWith('/search') },
  { path: '/me', label: '我', icon: 'M12 12a4 4 0 100-8 4 4 0 000 8zm-7 8a7 7 0 0114 0', active: route.path === '/me' || route.path.startsWith('/connections') || route.path.startsWith('/admin') },
]);
function go(path: string): void {
  void router.push(path);
}
function compose(): void {
  void router.push({ path: '/', query: { compose: '1' } });
}
</script>

<template>
  <nav class="sidebar" aria-label="主导航">
    <router-link to="/" class="brand serif" aria-label="并集 Union 首页">
      <img :src="logoMark" class="brand-mark" alt="" aria-hidden="true" /><span class="brand-a">并</span><span class="brand-b">集</span>
    </router-link>
    <button type="button" class="write" @click="compose">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
      写一页
    </button>
    <ul class="nav">
      <li v-for="item in items" :key="item.path">
        <button
          type="button"
          class="nav-item"
          :class="{ active: item.active }"
          :aria-current="item.active ? 'page' : undefined"
          @click="go(item.path)"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path :d="item.icon" />
          </svg>
          <span>{{ item.label }}</span>
        </button>
      </li>
    </ul>
    <div class="spacer" />
    <router-link to="/me" class="me">
      <Avatar
        :name="auth.user?.nickname ?? '我'"
        :uid="auth.user?.avatar_attachment_uid"
        :seed="auth.user?.username"
        :size="36"
      />
      <span class="me-text">
        <span class="me-name">{{ auth.user?.nickname ?? '' }}</span>
        <span class="me-sub">@{{ auth.user?.username ?? '' }}</span>
      </span>
    </router-link>
  </nav>
</template>

<style scoped>
.brand-mark { width: 26px; height: 26px; object-fit: contain; flex: none; }
.sidebar {
  display: none;
}
@media (min-width: 1024px) {
  .sidebar {
    display: flex;
    flex-direction: column;
    gap: var(--sp-14);
    box-sizing: border-box;
    height: 100vh;
    padding: var(--sp-22) var(--sp-16) var(--sp-18);
    background: var(--color-paper);
    border-right: 1px solid var(--color-line);
  }
}
.brand {
  font-size: var(--fs-28);
  font-weight: 800;
  letter-spacing: 3px;
  text-decoration: none;
  padding: var(--sp-4) var(--sp-10);
  display: inline-flex;
  align-items: center;
  min-height: 44px;
}
.brand-a {
  color: var(--color-a-ink);
}
.brand-b {
  color: var(--color-b);
}
.write {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-8);
  height: 48px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--color-a-ink);
  color: var(--color-on-primary);
  font-size: var(--fs-15);
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 8px 20px color-mix(in srgb, var(--color-a-ink) 30%, transparent);
  transition: transform 160ms var(--e-out);
}
.write:active {
  transform: scale(0.97);
}
.nav {
  list-style: none;
  margin: var(--sp-4) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}
.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--sp-12);
  width: 100%;
  height: 48px;
  padding: 0 var(--sp-14);
  border: 0;
  border-radius: 16px;
  background: transparent;
  color: var(--color-ink-2);
  font-size: var(--fs-15);
  font-family: inherit;
  cursor: pointer;
  transition: background-color 160ms var(--e-out), color 160ms var(--e-out);
}
.nav-item:hover {
  background: color-mix(in srgb, var(--color-ink) 6%, transparent);
  color: var(--color-ink);
}
.nav-item.active {
  background: var(--color-card);
  color: var(--color-ink);
  font-weight: 600;
  box-shadow: var(--sh-1);
}
.nav-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 10px;
  bottom: 10px;
  width: 3px;
  border-radius: 3px;
  background: var(--color-gold);
}
.spacer {
  flex: 1;
}
.me {
  display: flex;
  align-items: center;
  gap: var(--sp-10);
  padding: var(--sp-8) var(--sp-10);
  border-radius: 16px;
  text-decoration: none;
  color: inherit;
  min-height: 44px;
}
.me:hover {
  background: color-mix(in srgb, var(--color-ink) 6%, transparent);
}
.me-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.3;
}
.me-name {
  font-size: var(--fs-body-s);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.me-sub {
  font-size: var(--fs-caption);
  color: var(--color-ink-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
