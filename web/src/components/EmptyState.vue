<script setup lang="ts">
// 空态（VISUAL-UPGRADE §7）：插画 150px + 衬线标题 + 一句温柔说明 + 主操作（+ 次要文字按钮）。
// 插画来自 web/src/assets/art/（命名见 docs/design/ART-ASSETS.md），缺图时优雅降级为无图。
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import artEmptyMemories from '../assets/art/empty-memories.webp';
import artEmptyPlaza from '../assets/art/empty-plaza.webp';
import artEmptyTimeline from '../assets/art/empty-timeline.webp';
import artEmptyWishes from '../assets/art/empty-wishes.webp';
import artLogoMark from '../assets/art/logo-mark.webp';
import artQuestion from '../assets/art/question.webp';

const EMPTY_ARTS: Record<string, string> = {
  'empty-memories': artEmptyMemories,
  'empty-plaza': artEmptyPlaza,
  'empty-timeline': artEmptyTimeline,
  'empty-wishes': artEmptyWishes,
  'logo-mark': artLogoMark,
  question: artQuestion,
};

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
const artSrc = computed(() => (props.art ? EMPTY_ARTS[props.art] : undefined));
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
  gap: var(--sp-6);
  padding: var(--sp-28) var(--sp-20) var(--sp-24);
}
.art-plate {
  display: grid;
  place-items: center;
  border-radius: 24px;
  margin-bottom: var(--sp-6);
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
  padding: var(--sp-10);
}
.title {
  margin: 0;
  font-size: var(--fs-22);
  font-weight: 700;
  color: var(--color-ink);
}
.text {
  margin: 0;
  max-width: 30ch;
  font-size: var(--fs-body-s);
  line-height: 1.75;
  color: var(--color-ink-2);
}
.acts {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-4);
  margin-top: var(--sp-12);
}
.text-btn {
  min-height: 44px;
  padding: 0 var(--sp-12);
  border: 0;
  background: none;
  color: var(--color-a-ink);
  font-size: var(--fs-body-s);
  font-family: inherit;
  cursor: pointer;
}
.text-btn:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
