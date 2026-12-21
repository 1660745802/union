<script setup lang="ts">
// P-C2 共享日历：两人记录双色点（橘=A 蓝=B）、安排（plan）、纪念日角标；可加一条共享安排。
import { computed, onMounted, ref, watch } from 'vue';
import { api, apiGet } from '../api/client.js';
import type { Entry, ListPage } from '../api/types.js';
import { dayKey, dayKeyOf, formatDateWd, formatDayKeyWd, monthDays, startOfDaySec, endOfDaySec } from '../composables/time.js';
import { useCouple } from '../composables/couple.js';
import { useAuthStore } from '../stores/auth.js';
import { errorMessage, useToast } from '../composables/toast.js';
import { visibilityPolicy } from '../composables/visibility.js';
import EntryCard from '../components/EntryCard.vue';

interface EventView {
  uid: string;
  title: string;
}
interface DayMark {
  me: number;
  partner: number;
  plan: boolean;
}

const toast = useToast();
const auth = useAuthStore();
const { state: coupleState, bound, partner, refresh: refreshCouple } = useCouple();

const today = new Date();
const year = ref(today.getFullYear());
const month = ref(today.getMonth());
const marks = ref<Record<string, DayMark>>({});
const eventTitles = ref<Record<string, string[]>>({});
const selected = ref<string | null>(dayKeyOf(today));
const dayItems = ref<Entry[]>([]);
const loadingMonth = ref(false);
const loadingDay = ref(false);
const loadFailed = ref(false);

const cells = computed(() => monthDays(year.value, month.value));
const title = computed(() => `${year.value} 年 ${month.value + 1} 月`);
// 颜色按关系固定：发起绑定的一方是 A（橘），另一方是 B（蓝）；未绑定时我是 A。
const iAmA = computed(() => !coupleState.value?.couple || coupleState.value.couple.requested_by_me);
const meClass = computed(() => (iAmA.value ? 'a' : 'b'));
const partnerClass = computed(() => (iAmA.value ? 'b' : 'a'));
const partnerName = computed(() => partner.value?.nickname ?? 'ta');

function keyOf(d: Date): string {
  return dayKeyOf(d);
}
function eventsOn(d: Date): EventView[] {
  const k = keyOf(d);
  return (eventTitles.value[k] ?? []).map((t, i) => ({ uid: `${k}-${i}`, title: t }));
}
function shift(delta: number): void {
  const d = new Date(year.value, month.value + delta, 1);
  year.value = d.getFullYear();
  month.value = d.getMonth();
  selected.value = null;
  dayItems.value = [];
}
function goToday(): void {
  year.value = today.getFullYear();
  month.value = today.getMonth();
  void pick(today);
}

interface CalendarData {
  month: string;
  bound: boolean;
  days: Record<string, { mine: number; partner: number; plans: number; events: string[] }>;
}
async function loadMonth(): Promise<void> {
  loadingMonth.value = true;
  loadFailed.value = false;
  try {
    const data = await apiGet<CalendarData>('/calendar', { month: `${year.value}-${String(month.value + 1).padStart(2, '0')}` });
    const map: Record<string, DayMark> = {};
    const ev: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(data.days)) {
      map[k] = { me: v.mine, partner: v.partner, plan: v.plans > 0 };
      if (v.events.length) ev[k] = v.events;
    }
    marks.value = map;
    eventTitles.value = ev;
  } catch {
    loadFailed.value = true;
  } finally {
    loadingMonth.value = false;
  }
}
async function pick(d: Date | null): Promise<void> {
  if (!d) return;
  selected.value = keyOf(d);
  loadingDay.value = true;
  try {
    const page = await apiGet<ListPage<Entry>>('/entries', {
      scope: bound.value ? 'couple' : 'me',
      from: startOfDaySec(d),
      to: endOfDaySec(d),
      limit: 50,
    });
    dayItems.value = page.items;
  } catch (err) {
    toast.error(errorMessage(err, '这一天没加载出来'));
  } finally {
    loadingDay.value = false;
  }
}

const plans = computed(() => dayItems.value.filter((e) => e.is_plan).sort((a, b) => a.occurred_at - b.occurred_at));
const notes = computed(() => dayItems.value.filter((e) => !e.is_plan));
const selectedEvents = computed(() => {
  if (!selected.value) return [];
  const [y, m, d] = selected.value.split('-').map(Number);
  return eventsOn(new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1));
});

// ---- 添加共享安排 ----
const adding = ref(false);
const planText = ref('');
const planTime = ref('20:00');
const planVis = ref<'couple' | 'private'>('couple');
const saving = ref(false);
// 共享安排只允许「我们俩 / 只有我」；未绑定时只能「只有我」，规则由 visibilityPolicy 决定。
const planVisPolicy = computed(() => visibilityPolicy({ bound: bound.value, only: ['couple', 'private'], requested: planVis.value }));
const planVisAllowed = computed(() => planVisPolicy.value.allowed as Array<'couple' | 'private'>);
function openAdd(): void {
  planText.value = '';
  planTime.value = '20:00';
  planVis.value = planVisPolicy.value.effective as 'couple' | 'private';
  adding.value = true;
}
async function savePlan(): Promise<void> {
  if (!planText.value.trim() || !selected.value || saving.value) return;
  saving.value = true;
  try {
    const at = Math.floor(new Date(`${selected.value}T${planTime.value}:00`).getTime() / 1000);
    const vis = planVisPolicy.value.effective as 'couple' | 'private';
    planVis.value = vis;
    await api<Entry>('/entries', {
      method: 'POST',
      body: { kind: 'plan', is_plan: true, content: planText.value.trim(), visibility: vis, occurred_at: at },
    });
    adding.value = false;
    toast.success(vis === 'couple' ? `已加入，${partnerName.value} 也能看到` : '已加入，只有你能看到');
    const [y, m, d] = selected.value.split('-').map(Number);
    await Promise.all([loadMonth(), pick(new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1))]);
  } catch (err) {
    toast.error(errorMessage(err, '没能加上，稍后再试'));
  } finally {
    saving.value = false;
  }
}
function timeOf(e: Entry): string {
  const d = new Date(e.occurred_at * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function cellLabel(d: Date): string {
  const m = marks.value[keyOf(d)];
  const ev = eventsOn(d);
  const parts = [`${d.getMonth() + 1} 月 ${d.getDate()} 日`];
  if (m?.me) parts.push(`我 ${m.me} 页`);
  if (m?.partner) parts.push(`${partnerName.value} ${m.partner} 页`);
  if (m?.plan) parts.push('有安排');
  for (const e of ev) parts.push(e.title);
  return parts.join('，');
}

watch([year, month], () => void loadMonth());
onMounted(async () => {
  await refreshCouple();
  await loadMonth();
  if (selected.value) void pick(today);
});
</script>

<template>
  <div class="page">
    <header class="head">
      <button class="btn btn-ghost nav" type="button" aria-label="上个月" @click="shift(-1)">‹</button>
      <h1 class="h serif">{{ title }}</h1>
      <button class="btn btn-ghost nav" type="button" aria-label="下个月" @click="shift(1)">›</button>
      <button class="btn btn-ghost" type="button" @click="goToday">今天</button>
    </header>

    <div v-if="bound" class="legend" aria-hidden="true">
      <span><i class="dot" :class="meClass" /> 我</span>
      <span><i class="dot" :class="partnerClass" /> {{ partnerName }}</span>
      <span><i class="flag">▲</i> 安排</span>
      <span><i class="gem">◆</i> 纪念日</span>
    </div>

    <div class="card calendar" :aria-busy="loadingMonth">
      <div class="week">
        <span v-for="w in ['日', '一', '二', '三', '四', '五', '六']" :key="w" class="muted w">{{ w }}</span>
      </div>
      <div class="grid">
        <button
          v-for="(d, i) in cells"
          :key="i"
          class="cell"
          :class="{ blank: !d, on: d && keyOf(d) === selected, today: d && keyOf(d) === keyOf(today) }"
          type="button"
          :disabled="!d"
          :aria-label="d ? cellLabel(d) : undefined"
          :aria-pressed="d ? keyOf(d) === selected : undefined"
          @click="pick(d)"
        >
          <template v-if="d">
            <span class="num">{{ d.getDate() }}</span>
            <span class="marks">
              <i v-if="marks[keyOf(d)]?.me" class="dot" :class="meClass" />
              <i v-if="marks[keyOf(d)]?.partner" class="dot" :class="partnerClass" />
              <i v-if="marks[keyOf(d)]?.plan" class="flag" aria-hidden="true">▲</i>
              <i v-if="eventsOn(d).length" class="gem" aria-hidden="true">◆</i>
            </span>
          </template>
        </button>
      </div>
    </div>
    <p v-if="loadFailed" class="muted hint" role="alert">
      这个月没加载出来。<button class="link" type="button" @click="loadMonth">重试</button>
    </p>

    <section v-if="selected" class="day" aria-live="polite">
      <div class="day-head">
        <h2 class="t serif">{{ formatDayKeyWd(selected) }}</h2>
        <button class="btn btn-sm" type="button" @click="openAdd">＋ 加一条安排</button>
      </div>

      <div v-if="adding" class="card add">
        <label class="label" for="plan-text">安排</label>
        <input id="plan-text" v-model="planText" class="field" maxlength="80" placeholder="比如：周六一起看电影" />
        <div class="add-row">
          <label class="label" for="plan-time" style="margin: 0">时间</label>
          <input id="plan-time" v-model="planTime" class="field time" type="time" />
        </div>
        <div v-if="planVisAllowed.includes('couple')" class="add-row" role="radiogroup" aria-label="谁能看到">
          <button class="chip" type="button" role="radio" :aria-checked="planVis === 'couple'" :class="{ on: planVis === 'couple' }" @click="planVis = 'couple'">
            我们俩
          </button>
          <button class="chip" type="button" role="radio" :aria-checked="planVis === 'private'" :class="{ on: planVis === 'private' }" @click="planVis = 'private'">
            只有我
          </button>
        </div>
        <p v-else class="muted hint">还没绑定 ta，这条安排只有你能看到。</p>
        <div class="add-row">
          <button class="btn btn-primary" type="button" :disabled="!planText.trim() || saving" @click="savePlan">加入日历</button>
          <button class="btn btn-ghost" type="button" @click="adding = false">取消</button>
        </div>
      </div>

      <div v-if="selectedEvents.length" class="events">
        <p v-for="e in selectedEvents" :key="e.uid" class="event"><i class="gem">◆</i> {{ e.title }}</p>
      </div>

      <div v-if="loadingDay" class="skel-box" aria-busy="true" />
      <template v-else>
        <div v-if="plans.length" class="list">
          <h3 class="sub">安排</h3>
          <div v-for="e in plans" :key="e.uid" class="plan">
            <span class="ptime tabular">{{ timeOf(e) }}</span>
            <div class="grow"><EntryCard :entry="e" :me-uid="auth.user?.uid ?? null" @changed="(c) => (dayItems = dayItems.map((x) => (x.uid === c.uid ? c : x)))" @deleted="(u) => { dayItems = dayItems.filter((x) => x.uid !== u); void loadMonth(); }" /></div>
          </div>
        </div>
        <div v-if="notes.length" class="list">
          <h3 class="sub">{{ plans.length ? '记录' : `${notes.length} 页` }}</h3>
          <EntryCard
            v-for="e in notes"
            :key="e.uid"
            :entry="e"
            :me-uid="auth.user?.uid ?? null"
            @changed="(c) => (dayItems = dayItems.map((x) => (x.uid === c.uid ? c : x)))"
            @deleted="(u) => { dayItems = dayItems.filter((x) => x.uid !== u); void loadMonth(); }"
          />
        </div>
        <p v-if="!plans.length && !notes.length && !selectedEvents.length" class="muted empty">
          这一天还空着。{{ selected === keyOf(today) ? '想到什么再写。' : '' }}
        </p>
      </template>
    </section>
    <p v-else class="muted hint">点一个日期看当天的内容。{{ formatDateWd(today) }} 是今天。</p>
  </div>
</template>

<style scoped>
.page {
  max-width: 620px;
  margin: 0 auto;
  padding: var(--sp-16) var(--sp-14) var(--sp-30);
  display: flex;
  flex-direction: column;
  gap: var(--sp-12);
}
.head {
  display: flex;
  align-items: center;
  gap: var(--sp-4);
}
.head .h {
  flex: 1;
  text-align: center;
  margin: 0;
}
.nav {
  min-width: 44px;
  padding: 0;
  font-size: var(--fs-title-2);
}
.legend {
  display: flex;
  gap: var(--sp-14);
  font-size: var(--fs-13);
  color: var(--color-ink-2);
  justify-content: center;
  flex-wrap: wrap;
}
.dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 999px;
  vertical-align: middle;
}
.dot.a {
  background: var(--color-a);
}
.dot.b {
  background: var(--color-b);
}
.gem {
  color: var(--color-gold);
  font-style: normal;
  font-size: var(--fs-13);
  line-height: 1;
}
.flag {
  color: var(--color-ink-2);
  font-style: normal;
  font-size: var(--fs-9);
  line-height: 1;
}
/* 标记统一排在数字下方一行：成员色点 → ▲ 安排 → ◆ 纪念日 */
.marks {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-4);
  min-height: 8px;
}
.cell {
  position: relative;
  min-height: 44px;
}
.cell.today .num {
  font-weight: 700;
  text-decoration: underline;
  text-decoration-color: var(--color-gold);
  text-underline-offset: 3px;
}
.cell.on .gem,
.cell.on .flag {
  color: var(--color-gold);
}
.day-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--sp-8);
}
.day-head .t {
  margin: 0;
}
.btn-sm {
  font-size: var(--fs-13);
  padding: 0 var(--sp-14);
}
.add {
  padding: var(--sp-14);
  display: flex;
  flex-direction: column;
  gap: var(--sp-10);
  margin-bottom: var(--sp-10);
}
.add-row {
  display: flex;
  align-items: center;
  gap: var(--sp-8);
  flex-wrap: wrap;
}
.field.time {
  width: auto;
}
.chip {
  min-height: 44px;
  padding: 0 var(--sp-16);
  border-radius: 999px;
  border: 1px solid var(--color-line-ctl);
  background: var(--color-card);
  color: var(--color-ink);
  font: inherit;
  font-size: var(--fs-body-s);
  cursor: pointer;
}
.chip.on {
  background: var(--color-ink);
  color: var(--color-paper);
  border-color: var(--color-ink);
}
.events {
  background: var(--color-gold-soft);
  color: var(--color-gold-ink);
  border-radius: var(--r-sm);
  padding: var(--sp-4) var(--sp-12);
  margin-bottom: var(--sp-10);
}
.event {
  margin: var(--sp-6) 0;
  font-size: var(--fs-body-s);
}
.sub {
  font-size: var(--fs-13);
  color: var(--color-ink-2);
  margin: var(--sp-6) 0 0;
  font-weight: 600;
}
.plan {
  display: flex;
  gap: var(--sp-8);
  align-items: flex-start;
}
.ptime {
  width: 44px;
  flex: none;
  padding-top: var(--sp-14);
  font-size: var(--fs-13);
  color: var(--color-ink-2);
}
.grow {
  flex: 1;
  min-width: 0;
}
.link {
  color: var(--color-a-ink);
  text-decoration: underline;
  background: none;
  border: 0;
  min-height: 44px;
  font: inherit;
  cursor: pointer;
}
.skel-box {
  height: 96px;
  border-radius: var(--r-md);
  background: var(--color-sunken);
}
.empty {
  text-align: center;
  padding: var(--sp-18) 0;
}
.calendar {
  padding: var(--sp-12);
}
.week,
.grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: var(--sp-4);
}
.w {
  text-align: center;
  font-size: var(--fs-13);
  padding: var(--sp-4) 0;
}
.cell {
  aspect-ratio: 1;
  border: 0;
  background: none;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-4);
  cursor: pointer;
  color: var(--color-ink);
}
.cell.blank {
  cursor: default;
}
.cell.on {
  background: var(--color-ink);
  color: var(--color-paper);
}
.num {
  font-size: var(--fs-13);
}
.mark {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--color-a);
}
.mark[data-n='2'] {
  width: 10px;
}
.mark[data-n='3'] {
  width: 14px;
}
.t {
  font-size: var(--fs-15);
  margin: 0 0 var(--sp-8);
}
.list {
  display: flex;
  flex-direction: column;
  gap: var(--sp-10);
}
.hint {
  font-size: var(--fs-caption);
}
</style>
