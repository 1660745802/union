<script setup lang="ts">
// 空态（VISUAL-UPGRADE §7）：插画 150px + 衬线标题 + 一句温柔说明 + 主操作（+ 次要文字按钮）。
// 插画来自 web/src/assets/art/（命名见 docs/design/ART-ASSETS.md），缺图时优雅降级为无图。
import { computed } from 'vue';
import { useRouter } from 'vue-router';

const props = withDefaults(
  defineProps<{
    art?: string;
    title: string;
    text?: string;
    actionLabel?: string;
    actionTo?: string;
    secondaryLabel?: string;
    secondaryTo?: string;
    size?: 'md' | 'lg';
  }>(),
  { art: '', text: '', actionLabel: '', actionTo: '', secondaryLabel: '', secondaryTo: '', size: 'md' },
);
const emit = defineEmits<{ action: []; secondary: [] }>();
const router = useRouter();
const arts = import.meta.glob('../assets/art/*.webp', { eager: true, import: 'default' }) as Record<string, string>;
const artSrc = computed(() => (props.art ? arts[`../assets/art/${props.art}.webp`] : undefined));
function onAction(): void {
  if (props.actionTo) void router.push(props.actionTo);
  emit('action');
}
function onSecondary(): void {
  if (props.secondaryTo) void router.push(props.secondaryTo);
  emit('secondary');
}
</script>

<template>
  <div class="empty-state" :class="size">
    <span v-if="artSrc" class="art-plate"><img :src="artSrc" alt="" aria-hidden="true" class="art" /></span>
    <p class="title serif">{{ title }}</p>
    <p v-if="text" class="text">{{ text }}</p>
    <div v-if="actionLabel || secondaryLabel" class="acts">
      <button v-if="actionLabel" type="button" class="btn btn-primary" @click="onAction">{{ actionLabel }}</button>
      <button v-if="secondaryLabel" type="button" class="text-btn" @click="onSecondary">{{ secondaryLabel }}</button>
    </div>
  </div>
</template>

<style scoped>
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 6px;
  padding: 28px 20px 24px;
}
.art-plate {
  display: grid;
  place-items: center;
  border-radius: 24px;
  margin-bottom: 6px;
  transition: background-color 220ms var(--e-out), padding 220ms var(--e-out);
}
.art {
  width: 150px;
  height: 150px;
  object-fit: contain;
  display: block;
  animation: rise 420ms var(--e-out) both;
}
/* 深色主题：透明底插画直接叠在墨色上会发脏，垫一块纸色圆角小板（ART-ASSETS.md）。 */
:global(:root[data-theme='dark'] .art-plate) {
  background: var(--color-art-plate);
  padding: 10px;
}
.title {
  margin: 0;
  font-size: 21px;
  font-weight: 700;
  color: var(--color-ink);
}
.text {
  margin: 0;
  max-width: 30ch;
  font-size: 14px;
  line-height: 1.75;
  color: var(--color-ink-2);
}
.acts {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  margin-top: 12px;
}
.text-btn {
  min-height: 44px;
  padding: 0 12px;
  border: 0;
  background: none;
  color: var(--color-a-ink);
  font-size: 14px;
  font-family: inherit;
  cursor: pointer;
}
.text-btn:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
