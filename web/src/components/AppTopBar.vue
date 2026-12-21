<script setup lang="ts">
import logoMark from '../assets/art/logo-mark.webp';
// 移动顶栏（VISUAL-UPGRADE §2 布局）：sticky 毛玻璃，品牌 + 搜索 + 头像（/me）。≥1024 隐藏，用侧栏。
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import Avatar from './Avatar.vue';
const route = useRoute();
const auth = useAuthStore();
const scrolled = ref(false);
function onScroll(): void {
  scrolled.value = window.scrollY > 4;
}
onMounted(() => {
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
});
onBeforeUnmount(() => window.removeEventListener('scroll', onScroll));
</script>

<template>
  <header class="topbar glass" :class="{ scrolled }">
    <router-link to="/" class="brand serif" aria-label="并集 Union 首页">
      <img :src="logoMark" class="brand-mark" alt="" aria-hidden="true" /><span class="brand-a">并</span><span class="brand-b">集</span>
    </router-link>
    <span class="spacer" />
    <router-link to="/search" class="icon-btn" aria-label="搜索">
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <circle cx="11" cy="11" r="6" /><path d="M20 20l-4.2-4.2" />
      </svg>
    </router-link>
    <router-link to="/me" class="avatar-link" :class="{ on: route.path === '/me' }" :aria-current="route.path === '/me' ? 'page' : undefined" :aria-label="`我 · ${auth.user?.nickname ?? ''}`">
      <Avatar
        :name="auth.user?.nickname ?? '我'"
        :uid="auth.user?.avatar_attachment_uid"
        :seed="auth.user?.username"
        :size="36"
      />
    </router-link>
  </header>
</template>

<style scoped>
.brand-mark { width: 22px; height: 22px; object-fit: contain; flex: none; }
.topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  height: var(--topbar-h);
  padding: 0 var(--sp-8) 0 var(--sp-16);
  background: var(--glass);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
  transition: box-shadow 200ms var(--e-out), border-color 200ms var(--e-out);
  border-bottom: 1px solid transparent;
}
.topbar.scrolled {
  border-bottom-color: var(--color-line);
  box-shadow: 0 4px 18px rgba(38, 35, 31, 0.07);
}
.brand {
  font-size: var(--fs-22);
  font-weight: 800;
  letter-spacing: 2px;
  text-decoration: none;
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
.spacer {
  flex: 1;
}
.icon-btn {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 999px;
  color: var(--color-ink-2);
}
.icon-btn:hover {
  background: color-mix(in srgb, var(--color-ink) 6%, transparent);
}
.avatar-link {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 999px;
}
.avatar-link.on {
  box-shadow: 0 0 0 2px var(--color-b);
}
.avatar-link :deep(.avatar),
.avatar-link :deep(span) {
  border-radius: 999px;
}
@media (min-width: 1024px) {
  .topbar {
    display: none;
  }
}
</style>
