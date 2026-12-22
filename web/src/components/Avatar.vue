<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { avatarUrl } from '../api/client.js';
import logoMark from '../assets/art/logo-mark.webp';
import { HELPER_NAME } from '../composables/helper.js';

const props = withDefaults(
  defineProps<{ name: string; uid?: string | null; size?: number; seed?: string; bot?: boolean }>(),
  { size: 36, uid: null, seed: '', bot: false },
);

const failed = ref(false);
// 站里的小助手用站标当头像
const rawSrc = computed(() => (props.bot || props.name === HELPER_NAME ? logoMark : avatarUrl(props.uid ?? null)));
watch(rawSrc, () => {
  failed.value = false;
});
const src = computed(() => (failed.value ? null : rawSrc.value));
const initial = computed(() => (props.name || '?').trim().slice(0, 1).toUpperCase());
// 采用与 --color-on-primary 在浅/深双色下均满足对比度的色阶
const palette = ['var(--color-a-ink)', 'var(--color-b)', 'var(--color-ok)', 'var(--color-gold-ink)', 'var(--color-vis-public)'];
const color = computed(() => {
  const s = props.seed || props.name || 'u';
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length] ?? palette[0]!;
});
</script>

<template>
  <span class="avatar" :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.42}px`, background: src ? 'transparent' : color }">
    <img v-if="src" :src="src" :alt="name" @error="failed = true" />
    <template v-else>{{ initial }}</template>
  </span>
</template>

<style scoped>
.avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  color: var(--color-on-primary);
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
