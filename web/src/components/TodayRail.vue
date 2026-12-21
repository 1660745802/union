<script setup lang="ts">
// 桌面右栏「今天」320（UI-REVIEW #15）：只留「今日一问」「下个纪念日」两张卡。
import { formatDateWd } from '../composables/time.js';
import TodayMiniCards from './TodayMiniCards.vue';

const dateLine = formatDateWd(new Date());
</script>

<template>
  <div class="rail">
    <header class="rail-head">
      <h2 class="serif">今天</h2>
      <span class="muted date">{{ dateLine }}</span>
    </header>
    <TodayMiniCards rail />
  </div>
</template>

<style scoped>
.rail {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.rail-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 0 2px;
}
.rail-head h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
}
.date {
  font-size: 13px;
  color: var(--color-ink-2);
}
</style>
