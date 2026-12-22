<script setup lang="ts">
// 壳（VISUAL-UPGRADE §2 布局 / §3 底栏）：<1024 顶栏毛玻璃 + 底栏方案 A；≥1024 三栏 = 左导航 232 + 主栏 + 右「今天」侧栏 320。
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from './stores/auth.js';
import AppSidebar from './components/AppSidebar.vue';
import AppTopBar from './components/AppTopBar.vue';
import BottomNav from './components/BottomNav.vue';
import TodayRail from './components/TodayRail.vue';
import ToastHost from './components/ToastHost.vue';
const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
// 快捷键（ACCESSIBILITY §7）：N 写一页、/ 搜索；在输入框、弹层里或带修饰键时不触发
function onShortcut(e: KeyboardEvent): void {
  if (!auth.user || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (document.querySelector('[aria-modal="true"]')) return;
  if (e.key === 'n' || e.key === 'N') {
    e.preventDefault();
    void router.push('/?compose=1');
  } else if (e.key === '/') {
    e.preventDefault();
    void router.push('/search');
  }
}
onMounted(() => document.addEventListener('keydown', onShortcut));
onBeforeUnmount(() => document.removeEventListener('keydown', onShortcut));
const showNav = computed(() => {
  if (!auth.user) return false;
  return !route.path.startsWith('/e/') && route.path !== '/login' && route.path !== '/register' && route.path !== '/setup';
});
// 我们页 / 日历页桌面不放右栏，主区 max 720 居中（UI-REVIEW #23）
const wide = computed(() => route.path.startsWith('/rituals') || route.path.startsWith('/calendar'));
</script>

<template>
  <div class="app-shell" :class="{ 'with-nav': showNav, 'no-rail': wide }">
    <a class="skip-link" href="#main-content">跳到主要内容</a>
    <AppSidebar v-if="showNav" class="shell-side" />
    <main id="main-content" class="app-main" tabindex="-1">
      <AppTopBar v-if="showNav" />
      <router-view v-slot="{ Component }">
        <transition name="page" mode="out-in">
          <component :is="Component" />
        </transition>
      </router-view>
    </main>
    <aside v-if="showNav && !wide" class="shell-rail" aria-label="今天侧栏">
      <TodayRail />
    </aside>
    <BottomNav v-if="showNav" />
    <ToastHost />
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100%;
}
.shell-rail {
  display: none;
}
.app-main {
  min-width: 0;
}
@media (max-width: 1023px) {
  .app-shell.with-nav .app-main {
    padding-bottom: calc(78px + env(safe-area-inset-bottom));
  }
}
@media (min-width: 1024px) {
  .app-shell {
    max-width: 1440px;
    margin: 0 auto;
  }
  .app-shell.with-nav {
    display: grid;
    grid-template-columns: 232px minmax(0, 1fr) 320px;
    align-items: start;
  }
  .app-shell.with-nav.no-rail {
    grid-template-columns: 232px minmax(0, 1fr);
  }
  .app-shell.no-rail .app-main > :deep(.page) {
    max-width: 720px;
  }
  .shell-side {
    position: sticky;
    top: 0;
    height: 100vh;
  }
  .shell-rail {
    display: block;
    position: sticky;
    top: 0;
    height: 100vh;
    overflow-y: auto;
    box-sizing: border-box;
    padding: var(--sp-22) var(--sp-16) var(--sp-24);
    scrollbar-width: thin;
  }
}
</style>
<style>
.skip-link { position: fixed; left: 12px; top: -60px; z-index: 200; padding: var(--sp-10) var(--sp-14); border-radius: var(--r-md); background: var(--color-card); color: var(--color-ink); border: 1px solid var(--color-line-ctl); text-decoration: none; }
.skip-link:focus { top: 10px; outline: 2px solid var(--color-a-ink); outline-offset: 2px; }
</style>
