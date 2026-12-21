<script setup lang="ts">
// 行内加载失败（VISUAL-UPGRADE §7）：原位圆角外框 + 一句话 + 重试，不弹 toast、不冒充空态。
withDefaults(defineProps<{ text?: string; busy?: boolean }>(), { text: '没能加载，再试一次', busy: false });
defineEmits<{ (e: 'retry'): void }>();
</script>

<template>
  <div class="ie" role="alert">
    <span class="ie-t">{{ text }}</span>
    <button class="btn" type="button" :disabled="busy" @click="$emit('retry')">{{ busy ? '加载中…' : '重试' }}</button>
  </div>
</template>

<style scoped>
.ie {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-12);
  flex-wrap: wrap;
  padding: var(--sp-14) var(--sp-16);
  border: 1px solid var(--color-line);
  border-radius: var(--r-card);
  background: var(--color-card);
  color: var(--color-ink);
  font-size: var(--fs-body-s);
}
.ie-t { color: var(--color-ink-2); }
</style>
