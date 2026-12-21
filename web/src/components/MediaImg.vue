<script setup lang="ts">
// 图片：模糊占位（同图 18px 模糊 + scale 1.2）→ 清晰 0.55s 渐显；多图可给 delay 依次错开 160ms。
import { ref, toRef, watch } from 'vue';
import { useMediaUrl } from '../composables/media.js';

const props = withDefaults(defineProps<{ uid: string; alt: string; delay?: number }>(), { delay: 0 });
const { url, state, retry } = useMediaUrl(toRef(props, 'uid'));
const loaded = ref(false);
watch(
  () => props.uid,
  () => {
    loaded.value = false;
  },
);
defineExpose({ url });
</script>

<template>
  <span v-if="url" class="media-box" :style="{ '--d': `${delay}ms` }">
    <img :src="url" alt="" aria-hidden="true" class="blur" :class="{ ready: loaded }" />
    <img :src="url" :alt="alt" class="media" :class="{ ready: loaded }" @load="loaded = true" />
  </span>
  <span v-else-if="state === 'error'" class="media-box ph" role="img" :aria-label="`${alt}（没加载出来）`">
    <button type="button" class="again" @click.stop.prevent="retry">没加载出来 · 点此重试</button>
  </span>
  <span v-else class="media-box ph skel" role="img" :aria-label="`${alt}（加载中）`" />
</template>

<style scoped>
.media-box {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  min-height: inherit;
  overflow: hidden;
  background: var(--color-sunken);
}
.blur {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: blur(18px);
  transform: scale(1.2);
  opacity: 1;
  transition: opacity 0.55s var(--e-out);
}
.blur.ready {
  opacity: 0;
}
.media {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  opacity: 0;
  transition: opacity 0.55s var(--e-out);
  transition-delay: var(--d, 0ms);
}
.media.ready {
  opacity: 1;
}
.ph {
  min-height: 72px;
  min-width: 72px;
  background: var(--color-sunken);
  display: flex;
  align-items: center;
  justify-content: center;
}
.again {
  min-height: 44px;
  padding: 0 var(--sp-8);
  font-size: var(--fs-caption);
  color: var(--color-ink-2);
  background: none;
  border: 0;
  cursor: pointer;
}
@media (prefers-reduced-motion: reduce) {
  .blur,
  .media {
    transition: none;
    transition-delay: 0ms;
  }
  .blur {
    display: none;
  }
  .media {
    opacity: 1;
  }
}
</style>
