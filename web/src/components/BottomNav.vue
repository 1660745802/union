<script setup lang="ts">
// 底栏方案 A（VISUAL-UPGRADE §3 底栏）：四项等分（今天·日历 | ＋ | 玩乐·我们），＋ 落在正中。
// 「我」收进顶栏头像（/me）；桌面 ≥1024 不显示底栏，用左侧导航。
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
const route = useRoute();
const router = useRouter();
interface NavItem {
  path: string;
  label: string;
  icon: string;
  active: boolean;
}
const items = computed<NavItem[]>(() => [
  { path: '/', label: '今天', icon: 'M4 10h16M4 6h16M4 14h10', active: ['/', '/me-space', '/feed', '/square'].includes(route.path) },
  { path: '/calendar', label: '日历', icon: 'M7 3v3m10-3v3M4 8h16M5 6h14v14H5z', active: route.path.startsWith('/calendar') },
  { path: '/play', label: '玩乐', icon: 'M6 12h4M8 10v4M15 13h.01M17 11h.01M6 7h12a3 3 0 013 3v5a3 3 0 01-3 3H6a3 3 0 01-3-3v-5a3 3 0 013-3z', active: route.path.startsWith('/play') },
  { path: '/rituals', label: '我们', icon: 'M9 12a4 4 0 100-.01M15 12a4 4 0 100-.01M9 8a4 4 0 110 8M15 8a4 4 0 110 8', active: route.path.startsWith('/rituals') },
]);
const left = computed(() => items.value.slice(0, 2));
const right = computed(() => items.value.slice(2));
function go(path: string): void {
  void router.push(path);
}
</script>

<template>
  <nav class="bottom-nav glass" aria-label="主导航">
    <button
      v-for="item in left"
      :key="item.path"
      class="nav-item"
      :class="{ active: item.active }"
      :aria-current="item.active ? 'page' : undefined"
      type="button"
      @click="go(item.path)"
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path :d="item.icon" />
      </svg>
      <span>{{ item.label }}</span>
    </button>
    <button class="compose-slot" type="button" aria-label="写一页" @click="go('/?compose=1')">
      <span class="compose">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </span>
    </button>
    <button
      v-for="item in right"
      :key="item.path"
      class="nav-item"
      :class="{ active: item.active }"
      :aria-current="item.active ? 'page' : undefined"
      type="button"
      @click="go(item.path)"
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path :d="item.icon" />
      </svg>
      <span>{{ item.label }}</span>
    </button>
  </nav>
</template>

<style scoped>
.bottom-nav {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  display: grid;
  grid-template-columns: 1fr 1fr 88px 1fr 1fr;
  align-items: center;
  min-height: 62px;
  padding: 0 4px env(safe-area-inset-bottom);
  background: var(--glass);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
  border-top: 1px solid var(--color-line);
  z-index: 50;
}
.nav-item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 56px;
  min-height: 56px;
  font-size: 12px;
  color: var(--color-ink-2);
  background: none;
  border: 0;
  padding: 4px 2px;
  cursor: pointer;
  transition: color 160ms var(--e-out);
}
.nav-item.active {
  color: var(--color-a-ink);
  font-weight: 600;
}
/* 选中：顶部 22×3 金色短条（不只靠颜色） */
.nav-item.active::before {
  content: '';
  position: absolute;
  top: 0;
  left: 50%;
  width: 22px;
  height: 3px;
  margin-left: -11px;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--color-a), var(--color-gold), var(--color-b));
}
.compose-slot {
  position: relative;
  display: grid;
  place-items: center;
  align-self: stretch;
  border: 0;
  background: none;
  padding: 0;
  cursor: pointer;
}
.compose {
  width: 58px;
  height: 58px;
  margin-top: -26px;
  display: grid;
  place-items: center;
  border-radius: var(--r-pill);
  background: var(--color-a-ink);
  color: var(--color-on-primary);
  box-shadow: 0 10px 24px color-mix(in srgb, var(--color-a-ink) 38%, transparent), 0 2px 6px rgba(38, 35, 31, 0.2);
  transition: transform 220ms var(--e-spring);
}
.compose-slot:active .compose {
  transform: scale(0.92);
}
@media (min-width: 1024px) {
  .bottom-nav {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .compose-slot:active .compose {
    transform: none;
  }
}
</style>
