<script setup lang="ts">
import { computed } from 'vue';
import { avatarUrl } from '../api/client.js';
import logoMark from '../assets/art/logo-mark.webp';
import { HELPER_NAME } from '../composables/helper.js';

const props = withDefaults(
  defineProps<{ name: string; uid?: string | null; size?: number; seed?: string; bot?: boolean }>(),
  { size: 36, uid: null, seed: '', bot: false },
);

// 站里的小助手用站标当头像
const src = computed(() => (props.bot || props.name === HELPER_NAME ? logoMark : avatarUrl(props.uid ?? null)));
const initial = computed(() => (props.name || '?').trim().slice(0, 1).toUpperCase());
const palette = ['var(--color-a)', 'var(--color-b)', 'var(--color-ok)', 'var(--color-gold)', 'var(--color-vis-public)'];
const color = computed(() => {
  const s = props.seed || props.name || 'u';
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length] ?? palette[0]!;
});
</script>

<template>
  <span class="avatar" :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.42}px`, background: src ? 'transparent' : color }">
    <img v-if="src" :src="src" :alt="name" />
    <template v-else>{{ initial }}</template>
  </span>
</template>

<style scoped>
.avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  color: #fff;
  font-weight: 700;
  overflow: hidden;
  flex: none;
  user-select: none;
}
.avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
</style>
