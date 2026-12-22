<script setup lang="ts">
// 回顾里的数字卡：固定四列、数字等宽居中、标签统一 4 字左右
defineProps<{ items: { n: number | string | null | undefined; label: string }[] }>();
</script>

<template>
  <dl class="stat-grid">
    <div v-for="s in items" :key="s.label" class="stat">
      <dd class="num">{{ s.n ?? 0 }}</dd>
      <dt class="lbl">{{ s.label }}</dt>
    </div>
  </dl>
</template>

<style scoped>
.stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-8); margin: var(--sp-10) 0; }
.stat { display: flex; flex-direction: column-reverse; align-items: center; gap: var(--sp-2); text-align: center; }
.num { margin: 0; font-family: var(--font-mono, monospace); font-size: var(--fs-22); font-weight: 700; font-variant-numeric: tabular-nums; }
.lbl { margin: 0; font-size: var(--fs-13); color: var(--color-ink-2); white-space: nowrap; }
</style>
