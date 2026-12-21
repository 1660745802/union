<script setup lang="ts">
import { computed } from 'vue';
import type { Visibility } from '../api/types.js';
import { VIS_META, VIS_ORDER } from '../composables/visibility.js';

// hidden：不展示的档位（未绑定时不含 couple；胶囊时只留 couple/private）。
const props = defineProps<{ modelValue: Visibility; compact?: boolean; hidden?: Visibility[] }>();
const emit = defineEmits<{ 'update:modelValue': [Visibility] }>();
const shown = computed(() => VIS_ORDER.filter((v) => !props.hidden?.includes(v)));
</script>

<template>
  <div class="vis" role="radiogroup" aria-label="谁能看到">
    <button
      v-for="v in shown"
      :key="v"
      type="button"
      role="radio"
      :aria-checked="modelValue === v"
      class="vis-item"
      :class="{ on: modelValue === v }"
      :style="modelValue === v ? { borderColor: VIS_META[v].color, color: VIS_META[v].color } : {}"
      :title="VIS_META[v].hint"
      @click="emit('update:modelValue', v)"
    >
      <i class="dot" :style="{ background: VIS_META[v].color }" />
      <span>{{ VIS_META[v].short }}</span>
    </button>
  </div>
</template>

<style scoped>
.vis {
  /* 三档一行等分 */
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-8);
}
.vis-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-6);
  min-height: 44px;
  border: 1px solid var(--color-line-ctl);
  background: var(--color-paper);
  color: var(--color-ink-2);
  border-radius: 999px;
  padding: 0 var(--sp-10);
  font-size: var(--fs-body-s);
  cursor: pointer;
  white-space: nowrap;
}
.vis-item.on {
  background: color-mix(in srgb, currentColor 10%, var(--color-paper));
  font-weight: 600;
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: none;
}
</style>
