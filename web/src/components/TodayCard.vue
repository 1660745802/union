<script setup lang="ts">
// P-C1 首页「今天」聚合卡（SCREENS §1）。一次 GET /today；未绑定时置顶绑定引导（P-C10 入口）。
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, apiGet, apiPost } from '../api/client.js';
import type { CoupleState, Entry, UserBrief } from '../api/types.js';
import { useAuthStore } from '../stores/auth.js';
import { errorMessage, useToast } from '../composables/toast.js';
import { formatDateWd, formatWhen } from '../composables/time.js';
import Avatar from './Avatar.vue';

interface EventView {
  uid: string;
  title: string;
  date: string;
  days_left: number | null;
}
interface MilestoneItem {
  key: string;
  type: string;
  title: string;
  date: string;
  days_until: number;
  reached: boolean;
  is_today: boolean;
}
interface TodayData {
  bound: boolean;
  partner: UserBrief | null;
  together: { days: number; day_number: number; start_date: string | null } | null;
  next_event: EventView | null;
  question: { text: string; answered: boolean; partner_answered: boolean; revealed: boolean } | null;
  partner_latest: Entry | null;
  on_this_day: number;
  recorded_days: number;
}

// 本地标记按账号分开存；旧的全局键直接丢弃
const soloKey = (): string | null => (auth.user?.uid ? `union.solo_mode.${auth.user.uid}` : null);
try {
  localStorage.removeItem('union.solo_mode');
} catch {
  /* 存储不可用时忽略 */
}
const auth = useAuthStore();
const router = useRouter();
const toast = useToast();

const data = ref<TodayData | null>(null);
const milestones = ref<MilestoneItem[]>([]);
const couple = ref<CoupleState | null>(null);
const loading = ref(true);
const failed = ref(false);
const localSolo = ref(readSolo());
// 服务端 solo_mode 为准（多端一致）；旧版本地标记作兜底。
const solo = computed(() => auth.user?.solo_mode ?? localSolo.value);
const busy = ref(false);

function readSolo(): boolean {
  try {
    const k = soloKey();
    return k ? localStorage.getItem(k) === '1' : false;
  } catch {
    return false;
  }
}
function setSolo(v: boolean): void {
  localSolo.value = v;
  void auth.patchMe({ solo_mode: v }).catch(() => undefined);
  try {
    const k = soloKey();
    if (k) {
      if (v) localStorage.setItem(k, '1');
      else localStorage.removeItem(k);
    }
  } catch {
    /* 隐私模式下忽略 */
  }
}

async function load(): Promise<void> {
  loading.value = true;
  failed.value = false;
  try {
    const [t, c, m] = await Promise.all([
      apiGet<TodayData>('/today'),
      apiGet<CoupleState>('/couple').catch(() => null),
      apiGet<{ items: MilestoneItem[] }>('/milestones').catch(() => null),
    ]);
    data.value = t;
    couple.value = c;
    milestones.value = m?.items ?? [];
    if (t.bound) setSolo(false);
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

const now = new Date();
const dateLine = computed(() => formatDateWd(now));

const pendingOut = computed(
  () => couple.value?.status === 'pending' && couple.value.couple?.requested_by_me,
);
const pendingIn = computed(
  () => couple.value?.status === 'pending' && !couple.value.couple?.requested_by_me,
);
const pendingPartner = computed(() => couple.value?.couple?.partner ?? null);

const eventLine = computed(() => {
  const e = data.value?.next_event;
  if (!e || e.days_left === null) return null;
  return e.days_left === 0 ? `${e.title} · 就是今天` : `${e.title} · 还有 ${e.days_left} 天`;
});

const milestoneLine = computed(() => {
  const items = milestones.value;
  const today = items.find((i) => i.is_today);
  if (today) return `${today.title} · 就是今天`;
  const next = items.filter((i) => i.days_until > 0).sort((a, b) => a.days_until - b.days_until)[0];
  return next ? `${next.title} · 还有 ${next.days_until} 天` : null;
});

const qState = computed(() => {
  const q = data.value?.question;
  if (!q) return null;
  if (q.revealed) return { badge: '已揭晓', action: '看看彼此的答案' };
  if (!q.answered) return { badge: q.partner_answered ? 'ta 已答' : '待我答', action: '回答' };
  return { badge: '等 ta', action: '查看' };
});

const latestSnippet = computed(() => {
  const e = data.value?.partner_latest;
  if (!e) return null;
  if (e.locked) return '一封封存中的信';
  return (e.content ?? '').trim() || (e.attachments.length ? `${e.attachments.length} 张照片` : '');
});

async function accept(): Promise<void> {
  const uid = couple.value?.couple?.uid;
  if (!uid || busy.value) return;
  busy.value = true;
  try {
    await apiPost(`/couple/requests/${uid}/accept`);
    toast.success('绑定好了，今天是你们的第 1 天');
    await load();
  } catch (err) {
    toast.error(errorMessage(err, '没能接受，稍后再试'));
  } finally {
    busy.value = false;
  }
}
async function withdraw(): Promise<void> {
  const uid = couple.value?.couple?.uid;
  if (!uid || busy.value) return;
  busy.value = true;
  try {
    await api(`/couple/requests/${uid}/decline`, { method: 'POST' });
    toast.info('已撤回');
    await load();
  } catch (err) {
    toast.error(errorMessage(err, '没能撤回，稍后再试'));
  } finally {
    busy.value = false;
  }
}
function go(path: string): void {
  void router.push(path);
}

defineExpose({ reload: load });
onMounted(load);
</script>

<template>
  <section class="today" aria-label="今天">
    <!-- loading：与真实高度接近的骨架 -->
    <div v-if="loading && !data" class="card sk" aria-busy="true" aria-label="加载中">
      <span class="skel" style="width: 40%; height: 18px" />
      <span class="skel" style="width: 70%; height: 34px" />
      <span class="skel" style="width: 100%; height: 44px" />
      <span class="skel" style="width: 100%; height: 56px" />
    </div>

    <!-- 整块失败：只在这里提示，不影响下方时间轴 -->
    <div v-else-if="failed && !data" class="card fail">
      <span class="muted">今天卡没加载出来</span>
      <button class="btn btn-ghost" type="button" @click="load">重试</button>
    </div>

    <template v-else-if="data">
      <!-- 已绑定：一张卡四个分区 -->
      <div v-if="data.bound" class="card bound">
        <button class="zone head" type="button" @click="go('/rituals')">
          <span class="date serif">{{ dateLine }}</span>
          <span class="days serif tabular">
            在一起第 <b>{{ data.together?.day_number ?? '—' }}</b> 天
          </span>
          <span class="pair" aria-hidden="true">
            <Avatar :name="auth.user?.nickname ?? '我'" :uid="auth.user?.avatar_attachment_uid" :size="32" />
            <Avatar v-if="data.partner" :name="data.partner.nickname" :uid="data.partner.avatar_attachment_uid" :size="32" />
          </span>
        </button>

        <button class="zone event" type="button" @click="go('/rituals')">
          <template v-if="eventLine">
            <span class="ev-ic" aria-hidden="true">◆</span>
            <span class="grow">{{ eventLine }}</span>
          </template>
          <template v-else>
            <span class="grow muted">还没有纪念日。添加一个，倒数就会出现在这里</span>
            <span class="link-ish">添加</span>
          </template>
        </button>

        <button v-if="milestoneLine" class="zone event" type="button" @click="go('/milestones')">
          <span class="ev-ic" aria-hidden="true">★</span>
          <span class="grow">{{ milestoneLine }}</span>
          <span class="link-ish">回顾</span>
        </button>

        <button v-if="data.question && qState" class="zone q" type="button" @click="go('/rituals')">
          <span class="grow">
            <span class="cap">今日一问</span>
            <span class="qtext serif">{{ data.question.text }}</span>
          </span>
          <span class="badge" :class="{ gold: data.question.revealed }">{{ qState.badge }}</span>
          <span class="act">{{ qState.action }}</span>
        </button>

        <button
          v-if="data.partner_latest"
          class="zone latest"
          type="button"
          :aria-label="`${data.partner?.nickname ?? 'ta'} 的最新一页`"
          @click="go(`/e/${data.partner_latest.uid}`)"
        >
          <span class="ribbon" aria-hidden="true" />
          <span class="grow">
            <span class="cap">{{ data.partner?.nickname ?? 'ta' }} 的最新一页 · {{ formatWhen(data.partner_latest.occurred_at) }}</span>
            <span class="snip">{{ latestSnippet }}</span>
          </span>
        </button>
        <div v-else class="zone latest static">
          <span class="muted">ta 还没发新的</span>
        </div>
      </div>


      <!-- 未绑定：收到请求 / 已发请求 / 强引导 / 单人细条 -->
      <div v-if="!data.bound" class="card guide" :class="{ slim: solo && !pendingIn && !pendingOut }">
        <template v-if="pendingIn">
          <p class="gt">{{ pendingPartner?.nickname ?? 'ta' }} 想和你绑定</p>
          <div class="gbtn">
            <button class="btn btn-primary" type="button" :disabled="busy" @click="accept">接受</button>
            <button class="btn" type="button" @click="go('/connections')">看看再说</button>
          </div>
        </template>
        <template v-else-if="pendingOut">
          <p class="gt">已向 {{ pendingPartner?.nickname ?? 'ta' }} 发出请求 · 等 ta 接受</p>
          <div class="gbtn">
            <button class="btn" type="button" :disabled="busy" @click="withdraw">撤回</button>
          </div>
        </template>
        <template v-else-if="solo">
          <span class="grow">和 ta 一起用</span>
          <button class="btn btn-ghost" type="button" @click="go('/connections?guide=1')">绑定</button>
        </template>
        <template v-else>
          <p class="gt serif">和 ta 一起用 · 3 步</p>
          <p class="gd muted">绑定后，这里会变成你们的「今天」：在一起第几天、纪念日、今日一问。</p>
          <div class="steps" aria-hidden="true"><i /><i /><i /></div>
          <div class="gbtn">
            <button class="btn btn-primary" type="button" @click="go('/connections?guide=1')">开始绑定</button>
            <button class="btn" type="button" @click="setSolo(true)">先自己用</button>
          </div>
        </template>
      </div>

      <!-- 单人精简卡 -->
      <div v-if="!data.bound" class="card solo-card">
        <div class="date serif">{{ dateLine }}</div>
        <div class="muted">
          {{ data.recorded_days > 0 ? `已记录 ${data.recorded_days} 天` : '今天还没写，想写就写' }} · 私有日记
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.today {
  display: flex;
  flex-direction: column;
  gap: var(--sp-10);
}
.sk,
.fail {
  padding: var(--sp-16);
  display: flex;
  flex-direction: column;
  gap: var(--sp-10);
}
.fail {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}
.skel {
  display: block;
  border-radius: 8px;
  background: linear-gradient(90deg, var(--color-sunken), var(--color-card), var(--color-sunken));
  background-size: 200% 100%;
  animation: sk 1.4s linear infinite;
}
@keyframes sk {
  to {
    background-position: -200% 0;
  }
}
.bound {
  overflow: hidden;
}
.zone {
  display: flex;
  align-items: center;
  gap: var(--sp-10);
  width: 100%;
  min-height: 56px;
  padding: var(--sp-10) var(--sp-16);
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.zone + .zone {
  border-top: 1px solid var(--color-line);
}
.zone.static {
  cursor: default;
}
.grow {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.head {
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-areas: 'd p' 'n p';
  row-gap: var(--sp-2);
  padding-top: var(--sp-14);
  padding-bottom: var(--sp-14);
}
.date {
  grid-area: d;
  font-size: var(--fs-body-s);
  color: var(--color-ink-2);
}
.days {
  grid-area: n;
  font-size: var(--fs-title-3);
}
.days b {
  font-size: var(--fs-display);
  font-weight: 600;
  color: var(--color-a-ink);
  margin: 0 var(--sp-2);
}
.pair {
  grid-area: p;
  display: inline-flex;
}
.pair > :deep(*) + :deep(*) {
  margin-left: -8px;
}
.event {
  background: var(--color-gold-soft);
  color: var(--color-gold-ink);
}
.ev-ic {
  color: var(--color-gold);
}
.event .muted {
  color: var(--color-gold-ink);
}
.link-ish {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.cap {
  font-size: var(--fs-13);
  color: var(--color-ink-2);
}
.qtext {
  font-size: var(--fs-body);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.act {
  font-size: var(--fs-body-s);
  font-weight: 600;
  color: var(--color-a-ink);
  white-space: nowrap;
}
.badge {
  font-size: var(--fs-13);
  font-weight: 600;
  padding: var(--sp-2) var(--sp-10);
  border-radius: 999px;
  background: var(--color-sunken);
  color: var(--color-ink-2);
  white-space: nowrap;
}
.badge.gold {
  background: var(--color-gold-soft);
  color: var(--color-gold-ink);
}
.latest .ribbon {
  align-self: stretch;
  width: 3px;
  border-radius: 3px;
  background: var(--color-b);
}
.snip {
  font-size: var(--fs-15);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.memory {
  display: flex;
  align-items: center;
  min-height: 56px;
  padding: 0 var(--sp-16);
  border: 1px solid var(--color-line);
  border-radius: var(--r-md);
  background: var(--color-card);
  color: inherit;
  font: inherit;
  font-size: var(--fs-body-s);
  cursor: pointer;
  text-align: left;
}
.memory.in {
  border: 0;
  border-top: 1px solid var(--color-line);
  border-radius: 0;
  margin: var(--sp-8) -16px -16px;
  background: none;
  width: calc(100% + 32px);
}
.guide {
  padding: var(--sp-16);
}
.guide.slim {
  display: flex;
  align-items: center;
  min-height: 44px;
  padding: 0 var(--sp-8) 0 var(--sp-16);
  font-size: var(--fs-body-s);
}
.guide.slim .grow {
  flex: 1;
}
.gt {
  margin: 0 0 var(--sp-4);
  font-size: var(--fs-title-3);
  font-weight: 600;
}
.gd {
  margin: 0 0 var(--sp-10);
  font-size: var(--fs-body-s);
}
.steps {
  display: flex;
  gap: var(--sp-6);
  margin-bottom: var(--sp-12);
}
.steps i {
  width: 22px;
  height: 4px;
  border-radius: 4px;
  background: var(--color-line);
}
.steps i:first-child {
  background: var(--color-gold);
  opacity: 1;
}
.gbtn {
  display: flex;
  gap: var(--sp-8);
  flex-wrap: wrap;
}
.solo-card {
  padding: var(--sp-14) var(--sp-16) var(--sp-16);
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.solo-card .date {
  font-size: var(--fs-title-2);
  color: var(--color-ink);
}
</style>
