<script setup lang="ts">
// 「今天」迷你卡 ×4（VISUAL-UPGRADE §2 布局 · 右栏）：纪念日倒计时 · 今日一问 · N 年前的今天 · 99 件小事环。
// 移动端放在英雄区下方的横向滚动组；桌面端放在右侧 320 侧栏。
import { computed, onMounted, ref } from 'vue';
import { apiGet } from '../api/client.js';
import type { Entry } from '../api/types.js';

/** rail：桌面右栏只放「今日一问」「下个纪念日」两张（UI-REVIEW #15） */
const props = withDefaults(defineProps<{ rail?: boolean }>(), { rail: false });

interface MiniEvent {
  uid: string;
  title: string;
  date: string;
  days_left: number | null;
}
interface TodayMini {
  bound: boolean;
  partner: { nickname: string } | null;
  next_event: MiniEvent | null;
  question: { text: string; answered: boolean; partner_answered: boolean; revealed: boolean } | null;
  on_this_day: number;
  partner_latest: Entry | null;
}
interface OnThisDay {
  years: { year: number; items: { uid: string; title: string | null; content: string | null }[] }[];
}

const partnerNick = computed(() => today.value?.partner?.nickname ?? 'ta');
const latestText = computed(() => {
  const e = today.value?.partner_latest;
  if (!e) return '';
  return (e.title || e.content || '').trim();
});
const loading = ref(true);
const failed = ref(false);
const today = ref<TodayMini | null>(null);
const wishes = ref<{ total: number; done: number } | null>(null);
const otd = ref<OnThisDay | null>(null);

async function load(): Promise<void> {
  loading.value = true;
  failed.value = false;
  try {
    const t = await apiGet<TodayMini>('/today');
    today.value = t;
    if (t.bound) {
      const [w, o] = await Promise.all([
        apiGet<{ total: number; done: number }>('/wishes').catch(() => null),
        apiGet<OnThisDay>('/on-this-day').catch(() => null),
      ]);
      wishes.value = w;
      otd.value = o;
    }
    failed.value = false;
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const otdMemory = computed(() => {
  const y = otd.value?.years?.find((x) => x.items.length > 0);
  return y ? { year: y.year, item: y.items[0]! } : null;
});
const otdText = computed(() => {
  const m = otdMemory.value;
  if (!m) return '';
  return (m.item.title || m.item.content || '').replace(/^#\S+\s*/, '').trim();
});
const qAction = computed(() => {
  const q = today.value?.question;
  if (!q) return '';
  if (q.revealed) return '看看彼此的答案';
  if (!q.answered) return '回答';
  return '查看';
});
const qBadge = computed(() => {
  const q = today.value?.question;
  if (!q) return '';
  if (q.revealed) return '已揭晓';
  if (!q.answered) return q.partner_answered ? 'ta 已答' : '待我答';
  return '等 ta';
});
// 99 件小事进度环
const R = 15;
const CIRC = 2 * Math.PI * R;
// 分母是上限 99，不是当前清单条数（清单只有 2 件时显示 0/2 会让人以为只剩 2 件）
const WISH_LIMIT = 99;
const ratio = computed(() => {
  const w = wishes.value;
  return w ? Math.min(1, w.done / WISH_LIMIT) : 0;
});
const dash = computed(() => `${(ratio.value * CIRC).toFixed(1)} ${CIRC.toFixed(1)}`);
defineExpose({ reload: load });
</script>

<template>
  <div class="minis" :class="{ rail: props.rail }" aria-label="今天的小卡片">
    <template v-if="loading && !today">
      <div v-for="n in 4" :key="n" class="mini sk" aria-hidden="true">
        <span class="skel" style="width: 40%; height: 12px" />
        <span class="skel" style="width: 70%; height: 22px" />
        <span class="skel" style="width: 55%; height: 12px" />
      </div>
    </template>
    <div v-else-if="failed && !today" class="mini mini-fail">
      <span class="muted">没加载出来</span>
      <button type="button" class="retry" @click="load">重试</button>
    </div>
    <template v-else-if="today">
      <!-- ta 的最新（P-C1：只放最新一条，正文两行截断） -->
      <router-link v-if="!props.rail && today.partner_latest" :to="`/e/${today.partner_latest.uid}`" class="mini mini-latest">
        <span class="cap">{{ partnerNick }} 的最新</span>
        <span class="latest-text serif">{{ latestText }}</span>
        <span class="cta">去看看 →</span>
      </router-link>
      <router-link v-else-if="!props.rail && today.bound" to="/" class="mini mini-latest">
        <span class="cap">{{ partnerNick }} 的最新</span>
        <span class="latest-text serif muted">{{ partnerNick }} 还没写过，不急。</span>
      </router-link>
      <!-- 纪念日倒计时（金卡） -->
      <router-link to="/rituals?tab=events" class="mini mini-gold paper-grain">
        <span class="cap">纪念日</span>
        <template v-if="today.next_event && today.next_event.days_left !== null">
          <span class="big serif tabular">
            {{ today.next_event.days_left === 0 ? '今天' : today.next_event.days_left }}
          </span>
          <span class="sub">{{ today.next_event.days_left === 0 ? today.next_event.title : `还有 ${today.next_event.days_left} 天 · ${today.next_event.title}` }}</span>
        </template>
        <template v-else>
          <span class="sub">还没有纪念日</span>
          <span class="cta">添加一个 →</span>
        </template>
      </router-link>

      <!-- 今日一问 -->
      <router-link to="/rituals?tab=question" class="mini mini-q">
        <span class="cap">今日一问 <em v-if="qBadge" class="badge" :class="{ gold: today.question?.revealed }">{{ qBadge }}</em></span>
        <template v-if="today.question">
          <span class="qtext serif">{{ today.question.text }}</span>
          <span class="cta">{{ qAction }} →</span>
        </template>
        <span v-else class="sub">{{ today.bound ? '今天的题还没准备好' : '绑定后，每天一道题，慢慢认识彼此' }}</span>
      </router-link>

      <!-- N 年前的今天 -->
      <router-link v-if="!props.rail" to="/rituals?tab=memories" class="mini mini-otd">
        <span class="cap">{{ otdMemory ? `${otdMemory.year} 年前的今天` : '回忆' }}</span>
        <template v-if="otdMemory">
          <span class="qtext">{{ otdText || '那天留下了一页' }}</span>
          <span class="cta">翻回去看看 →</span>
        </template>
        <span v-else class="sub">今天还没有往事。日子久了，这里会长出回忆。</span>
      </router-link>

      <!-- 99 件小事 -->
      <router-link v-if="!props.rail" to="/rituals?tab=wishes" class="mini mini-wish">
        <span class="cap">99 件小事</span>
        <span class="ring-row">
          <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
            <circle cx="20" cy="20" :r="R" fill="none" stroke="var(--color-sunken)" stroke-width="4" />
            <circle
              cx="20"
              cy="20"
              :r="R"
              fill="none"
              stroke="var(--color-gold)"
              stroke-width="4"
              stroke-linecap="round"
              :stroke-dasharray="dash"
              transform="rotate(-90 20 20)"
            />
          </svg>
          <span class="ring-text">
            <b class="serif tabular">{{ wishes ? wishes.done : '—' }}</b>
            <span class="muted"> / {{ WISH_LIMIT }} 件</span>
          </span>
        </span>
        <span class="cta">{{ wishes && wishes.total ? '再挑一件一起做 →' : '挑一件小事 →' }}</span>
      </router-link>
    </template>
  </div>
</template>

<style scoped>
.minis {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(200px, 74%);
  gap: var(--sp-12);
  overflow-x: auto;
  padding: var(--sp-2) var(--sp-26) var(--sp-8) var(--sp-2);
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
}
.minis::-webkit-scrollbar {
  display: none;
}
.mini {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
  min-height: 128px;
  box-sizing: border-box;
  padding: var(--sp-14) var(--sp-16);
  border-radius: var(--r-card);
  background: var(--color-card);
  box-shadow: var(--sh-card);
  color: inherit;
  text-decoration: none;
  overflow: hidden;
  scroll-snap-align: start;
  transition: transform 220ms var(--e-out), box-shadow 220ms var(--e-out);
}
@media (hover: hover) {
  .mini:hover {
    transform: translateY(-2px);
    box-shadow: var(--sh-hover);
  }
}
.cap {
  font-size: var(--fs-13);
  font-weight: 600;
  color: var(--color-ink-2);
  letter-spacing: 0.4px;
  display: flex;
  align-items: center;
  gap: var(--sp-6);
}
.badge {
  font-style: normal;
  font-size: var(--fs-13);
  padding: var(--sp-2) var(--sp-8);
  border-radius: 999px;
  background: var(--color-a-soft);
  color: var(--color-a-ink);
}
.badge.gold {
  background: var(--color-gold-soft);
  color: var(--color-gold-ink);
}
.sub {
  font-size: var(--fs-13);
  color: var(--color-ink-2);
}
.cta {
  margin-top: auto;
  font-size: var(--fs-13);
  font-weight: 600;
  color: var(--color-a-ink);
}
.latest-text { font-size: var(--fs-15); line-height: 1.6; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap; word-break: break-word; }
.mini-latest .cta { color: var(--color-b); }
.qtext {
  font-size: var(--fs-15);
  line-height: 1.55;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.mini-gold {
  background: linear-gradient(135deg, var(--color-gold-soft) 0%, var(--color-card) 70%);
}
.big {
  font-size: var(--fs-40);
  line-height: 1.05;
  font-weight: 700;
  color: var(--color-gold-ink);
}
.ring-row {
  display: flex;
  align-items: center;
  gap: var(--sp-10);
  margin-top: var(--sp-2);
}
.ring-text b {
  font-size: var(--fs-22);
}
.ring-text .muted {
  font-size: var(--fs-13);
  color: var(--color-ink-2);
}
.mini.sk {
  gap: var(--sp-10);
  justify-content: center;
}
.mini-fail {
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: var(--sp-10);
}
.retry {
  min-height: 44px;
  border: 0;
  background: none;
  color: var(--color-a-ink);
  font-weight: 600;
  cursor: pointer;
}
/* 桌面右栏：竖向两列网格（4 张） */
@media (min-width: 1024px) {
  .minis {
    display: grid;
    grid-auto-flow: row;
    grid-template-columns: 1fr 1fr;
    grid-auto-rows: 1fr;
    align-items: stretch;
    overflow: visible;
    padding: 0;
  }
  .minis.rail {
    grid-template-columns: 1fr;
    grid-auto-rows: auto;
  }
  /* 99 件小事：整行，不留半行空白 */
  .mini-wish {
    grid-column: 1 / -1;
  }
  .mini {
    min-height: 112px;
    padding: var(--sp-12) var(--sp-14);
  }
  .big {
    font-size: var(--fs-34);
  }
}
</style>
