<script setup lang="ts">
// 首页英雄区（VISUAL-UPGRADE §1 英雄区）：在一起第 N 天大衬线数字 + 双头像 + 渐变纸纹。
// 状态：bound（英雄）· loading（骨架）· failed（原位重试）· unbound（把 ta 请进来）· pending（接受/撤回）· solo（单人模式）。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { apiGet, apiPost } from '../api/client.js';
import type { CoupleState, UserBrief } from '../api/types.js';
import { useAuthStore } from '../stores/auth.js';
import { errorMessage, useToast } from '../composables/toast.js';
import { formatDateWd } from '../composables/time.js';
import heroWash from '../assets/art/empty-timeline.webp';
import bindStep1 from '../assets/art/bind-step1.webp';
import anniversaryArt from '../assets/art/anniversary.webp';
import logoMark from '../assets/art/logo-mark.webp';
import Avatar from './Avatar.vue';

interface EventView {
  uid: string;
  title: string;
  date: string;
  days_left: number | null;
}
interface GreetingDay { morning_at: number | null; night_at: number | null }
interface TodayData {
  bound: boolean;
  partner: UserBrief | null;
  together: { days: number; day_number: number; start_date: string | null } | null;
  greetings: { me: GreetingDay; partner: GreetingDay | null };
  next_event: EventView | null;
  recorded_days: number;
}
const emit = defineEmits<{ compose: [] }>();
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

// 早晚安打卡（P-C13）：点一下记今天这个时段，两人都能在英雄区看到回执
const myMorning = computed(() => data.value?.greetings.me.morning_at ?? null);
const myNight = computed(() => data.value?.greetings.me.night_at ?? null);
const partnerMorning = computed(() => data.value?.greetings.partner?.morning_at ?? null);
const partnerNight = computed(() => data.value?.greetings.partner?.night_at ?? null);
const isNight = computed(() => new Date().getHours() >= 18);
const greetingKind = computed<'morning' | 'night'>(() => (isNight.value ? 'night' : 'morning'));
const greetingDone = computed(() => (isNight.value ? myNight.value : myMorning.value) !== null);
const partnerGreetingDone = computed(() => (isNight.value ? partnerNight.value : partnerMorning.value) !== null);
const partnerNick = computed(() => data.value?.partner?.nickname ?? 'ta');
const greetingLabel = computed(() => (isNight.value ? '晚安' : '早安'));
const greetingText = computed(() => {
  if (greetingDone.value && partnerGreetingDone.value) return `${greetingLabel.value} · 你们都说了`;
  if (greetingDone.value) return `${greetingLabel.value} · 等 ta 也来一句`;
  if (partnerGreetingDone.value) return `${greetingLabel.value} · ${partnerNick.value} 说过了`;
  return greetingLabel.value;
});
async function sendGreeting(): Promise<void> {
  if (greetingBusy.value || greetingDone.value) return;
  greetingBusy.value = true;
  try {
    const res = await apiPost<{ created: boolean }>('/greetings', { kind: greetingKind.value });
    toast.success(res.created ? `${greetingLabel.value} · 已告诉 ${partnerNick.value}` : `今天已经说过${greetingLabel.value}啦`);
    await load();
  } catch (err) {
    toast.error(errorMessage(err, '没能发出去，再试一次'));
  } finally {
    greetingBusy.value = false;
  }
}
const data = ref<TodayData | null>(null);
const greetingBusy = ref(false);
const couple = ref<CoupleState | null>(null);
const loading = ref(true);
const failed = ref(false);
const busy = ref(false);
const localSolo = ref(readSolo());
const solo = computed(() => auth.user?.solo_mode ?? localSolo.value);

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
    const [t, c] = await Promise.all([apiGet<TodayData>('/today'), apiGet<CoupleState>('/couple').catch(() => null)]);
    data.value = t;
    couple.value = c;
    if (t.bound) setSolo(false);
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const now = new Date();
const dateLine = computed(() => formatDateWd(now));
const dayNumber = computed(() => data.value?.together?.day_number ?? 0);
const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
// 英雄数字滚动 0→N 缓出 900ms；减少动效时直接显示 N
const shown = ref(reduceMotion ? dayNumber.value : 0);
let raf = 0;
watch(dayNumber, (n) => {
  cancelAnimationFrame(raf);
  if (reduceMotion || !n) {
    shown.value = n;
    return;
  }
  const start = performance.now();
  const step = (t: number): void => {
    const p = Math.min(1, (t - start) / 900);
    const eased = 1 - Math.pow(1 - p, 3);
    shown.value = Math.round(n * eased);
    if (p < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}, { immediate: true });
onBeforeUnmount(() => cancelAnimationFrame(raf));

const pendingIn = computed(() => couple.value?.status === 'pending' && !couple.value.couple?.requested_by_me);
const pendingOut = computed(() => couple.value?.status === 'pending' && !!couple.value.couple?.requested_by_me);
const pendingPartner = computed(() => couple.value?.couple?.partner ?? null);
const eventText = computed(() => {
  const e = data.value?.next_event;
  if (!e || e.days_left === null) return '';
  return e.days_left === 0 ? `${e.title} · 就是今天` : `${e.title} · 还有 ${e.days_left} 天`;
});
const meColorClass = computed(() => (couple.value?.couple && !couple.value.couple.requested_by_me ? 'b' : 'a'));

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
    await apiPost(`/couple/requests/${uid}/decline`);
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
</script>

<template>
  <section class="hero-wrap" aria-label="今天">
    <!-- 加载中：与真实布局同尺寸的骨架 -->
    <div v-if="loading && !data" class="hero hero-sk" aria-busy="true" aria-label="加载中">
      <span class="skel" style="width: 34%; height: 14px" />
      <span class="skel" style="width: 58%; height: 64px; border-radius: 18px" />
      <span class="skel" style="width: 46%; height: 44px; border-radius: 999px" />
    </div>

    <!-- 加载失败：原位保留圆角外框 -->
    <div v-else-if="failed && !data" class="hero hero-fail">
      <span class="muted">今天没加载出来</span>
      <button type="button" class="retry" @click="load">重试</button>
    </div>

    <template v-else-if="data">
      <!-- 已绑定：英雄区 -->
      <div v-if="data.bound" class="hero hero-bound paper-grain">
        <img :src="heroWash" class="hero-wash" alt="" aria-hidden="true" />
        <div class="hero-top">
          <div class="pair" aria-hidden="true">
            <span class="ring" :class="meColorClass">
              <Avatar :name="auth.user?.nickname ?? '我'" :uid="auth.user?.avatar_attachment_uid" :seed="auth.user?.username" :size="44" />
            </span>
            <span class="ring other" :class="meColorClass === 'b' ? 'a' : 'b'">
              <Avatar v-if="data.partner" :name="data.partner.nickname" :uid="data.partner.avatar_attachment_uid" :seed="data.partner.username" :size="44" />
            </span>
          </div>
          <span class="date">{{ dateLine }}</span>
        </div>
        <button
          type="button"
          class="days-btn"
          :class="{ 'is-first': dayNumber <= 1 }"
          :aria-label="dayNumber <= 1 ? '今天开始记录' : `在一起第 ${dayNumber} 天`"
          @click="go('/rituals')"
        >
          <template v-if="dayNumber <= 1">
            <span class="together first serif">今天开始记录</span>
          </template>
          <template v-else>
            <span class="together">在一起第</span>
            <span class="num serif tabular">{{ shown }}</span>
            <span class="unit serif">天</span>
          </template>
        </button>
        <div class="hero-bottom">
          <router-link v-if="eventText" to="/rituals?tab=events" class="chip">
            <span class="chip-ic" aria-hidden="true">◆</span>
            <span class="chip-text">{{ eventText }}</span>
          </router-link>
          <router-link v-else to="/rituals?tab=events" class="chip chip-ghost">
            <span class="chip-text">还没有纪念日，添加一个</span>
            <span class="chip-act">添加 →</span>
          </router-link>
          <button
            type="button"
            class="chip chip-greet"
            :class="{ done: greetingDone }"
            :disabled="greetingBusy || greetingDone"
            :aria-label="greetingDone ? `今天已经说过${greetingLabel}` : `说一句${greetingLabel}`"
            @click="sendGreeting"
          >
            <span class="chip-ic" aria-hidden="true">{{ isNight ? '☾' : '☀' }}</span>
            <span class="chip-text">{{ greetingText }}</span>
            <span v-if="!greetingDone" class="chip-soon-tag">说一句</span>
            <span v-else class="chip-soon-tag">✓</span>
          </button>
        </div>
      </div>

      <!-- 待对方接受 -->
      <div v-else-if="pendingIn" class="hero hero-guide paper-grain">
        <p class="guide-title serif">{{ pendingPartner?.nickname ?? 'ta' }} 想和你在一起</p>
        <p class="guide-text">接受后，今天就是你们的第一天。</p>
        <div class="guide-acts">
          <button type="button" class="btn btn-primary" :disabled="busy" @click="accept">接受</button>
          <button type="button" class="btn btn-ghost" :disabled="busy" @click="withdraw">看看再说</button>
        </div>
      </div>

      <!-- 已发出邀请 -->
      <div v-else-if="pendingOut" class="hero hero-guide paper-grain">
        <p class="guide-title serif">已经邀请 {{ pendingPartner?.nickname ?? 'ta' }} 了</p>
        <p class="guide-text">等 ta 接受，这里就会变成你们的并集。</p>
        <div class="guide-acts">
          <button type="button" class="btn btn-ghost" :disabled="busy" @click="withdraw">撤回邀请</button>
        </div>
      </div>

      <!-- 未绑定：引导卡（P-C10 入口） -->
      <div v-else-if="!solo" class="hero hero-guide hero-unbound paper-grain">
        <img :src="bindStep1" class="guide-art" alt="" aria-hidden="true" />
        <div class="guide-main">
        <p class="guide-title serif">把 ta 请进来</p>
        <p class="guide-text">绑定后，你们写下的每一页会汇成同一条时间轴。</p>
        <div class="guide-acts">
          <button type="button" class="btn btn-primary" @click="go('/connections?guide=1')">开始绑定</button>
          <button type="button" class="btn btn-ghost" @click="setSolo(true)">先自己用</button>
        </div>
        </div>
      </div>

      <!-- 单人模式 -->
      <div v-else class="hero hero-solo hero-unbound paper-grain">
        <img :src="logoMark" class="guide-art guide-art-sm" alt="" aria-hidden="true" />
        <div class="guide-main">
        <p class="guide-title serif">一个人，也很好</p>
        <p class="guide-text">已记录 {{ data.recorded_days }} 天 · 私有日记，只有你能看到。</p>
        <div class="guide-acts">
          <button type="button" class="btn btn-primary" @click="emit('compose')">写一页</button>
          <button type="button" class="btn btn-ghost" @click="go('/connections?guide=1')">和 ta 一起用 · 绑定</button>
        </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>

.hero-wash {
  position: absolute;
  right: -10px;
  bottom: -66px;
  width: 300px;
  height: auto;
  pointer-events: none;
  opacity: 0.9;
  -webkit-mask-image: linear-gradient(to left, #000 55%, transparent 100%), linear-gradient(to bottom, transparent 0%, #000 32%);
  mask-image: linear-gradient(to left, #000 55%, transparent 100%), linear-gradient(to bottom, transparent 0%, #000 32%);
  -webkit-mask-composite: source-in;
  mask-composite: intersect;
  z-index: 0;
  mix-blend-mode: multiply;
}
@media (max-width: 640px) {
  .hero-wash {
    right: -30px;
    bottom: -22px;
    width: 320px;
  }
}
:root[data-theme='dark'] .hero-wash { opacity: 0.22; mix-blend-mode: screen; }
.hero-mark { position: absolute; right: 18px; top: 52px; width: 92px; height: auto; opacity: 0.92; pointer-events: none; }
:root[data-theme='dark'] .hero-mark { background: var(--color-art-plate); border-radius: 18px; padding: var(--sp-6); box-sizing: content-box; }
@media (max-width: 420px) { .hero-mark { width: 72px; top: 50px; } }
.days-btn.is-first { align-self: flex-start; }
.together.first { font-size: var(--fs-28); font-weight: 700; letter-spacing: 0.5px; }
.chip-greet {
  cursor: pointer;
}
.chip-greet:disabled {
  cursor: default;
}
.chip-greet.done {
  background: var(--color-gold-soft);
  border-color: color-mix(in srgb, var(--color-gold) 35%, transparent);
  color: var(--color-gold-ink);
}
.chip-soon {
  border: 0;
  cursor: pointer;
  background: color-mix(in srgb, var(--color-card) 55%, transparent);
}
.chip-soon-tag {
  font-size: var(--fs-13);
  padding: var(--sp-2) var(--sp-8);
  border-radius: 999px;
  background: var(--color-sunken);
  color: var(--color-ink-2);
}
.hero-unbound { display: flex; align-items: center; gap: var(--sp-14); }
.guide-art { width: 96px; height: 96px; flex: none; object-fit: contain; z-index: 1; position: relative; }
.guide-art-sm { width: 64px; height: 64px; }
.guide-main { flex: 1; min-width: 0; position: relative; z-index: 1; }
:root[data-theme='dark'] .guide-art { background: var(--color-art-plate); border-radius: 22px; padding: var(--sp-6); box-sizing: border-box; }
.hero {
  position: relative;
  border-radius: var(--r-sheet);
  padding: var(--sp-18) var(--sp-20) var(--sp-18);
  overflow: hidden;
  box-sizing: border-box;
}
.hero-bound,
.hero-guide,
.hero-solo {
  isolation: isolate;
  background: var(--grad-hero);
  background-color: var(--surface-hero-a);
  box-shadow: var(--sh-card);
}
/* 右上角金色径向光 */
.hero-bound::before,
.hero-guide::before,
.hero-solo::before {
  content: '';
  position: absolute;
  right: -60px;
  top: -80px;
  width: 260px;
  height: 260px;
  border-radius: 50%;
  background: radial-gradient(circle, color-mix(in srgb, var(--color-gold) 26%, transparent) 0%, transparent 68%);
  pointer-events: none;
}
.hero-bound {
  display: flex;
  flex-direction: column;
  gap: var(--sp-6);
  min-height: 218px;
}
.hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  position: relative;
  z-index: 1;
}
.pair {
  display: flex;
  align-items: center;
}
.ring {
  display: inline-flex;
  border-radius: 999px;
  padding: var(--sp-2);
  background: var(--color-card);
  box-shadow: 0 2px 8px rgba(38, 35, 31, 0.12);
  animation: heroIn 900ms var(--e-spring) both;
}
.ring.a {
  border: 2px solid var(--color-a);
}
.ring.b {
  border: 2px solid var(--color-b);
}
.ring.other {
  margin-left: -10px;
  animation-direction: reverse;
}
@keyframes heroIn {
  from {
    opacity: 0;
    transform: translateX(-10px) scale(0.9);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.date {
  font-size: var(--fs-13);
  color: var(--color-ink-2);
  background: color-mix(in srgb, var(--color-card) 78%, transparent);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  border-radius: 999px;
  padding: var(--sp-4) var(--sp-12);
  white-space: nowrap;
}
.days-btn {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: baseline;
  gap: var(--sp-8);
  border: 0;
  background: none;
  padding: 0;
  margin: var(--sp-2) 0 0;
  color: var(--color-ink);
  font-family: inherit;
  cursor: pointer;
  text-align: left;
  min-height: 44px;
}
.together {
  font-size: var(--fs-15);
  font-weight: 600;
  color: var(--color-ink-2);
  letter-spacing: 1px;
}
.num {
  font-size: var(--fs-84);
  line-height: 0.95;
  font-weight: 700;
  color: var(--color-a-ink);
  letter-spacing: -2px;
}
.unit {
  font-size: var(--fs-title-2);
  font-weight: 600;
}
.hero-bottom {
  position: relative;
  z-index: 1;
  margin-top: auto;
  display: flex;
  gap: var(--sp-8);
  flex-wrap: wrap;
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-6);
  min-height: 44px;
  padding: 0 var(--sp-14);
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-card) 78%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-gold) 40%, transparent);
  color: var(--color-ink);
  font-size: var(--fs-13);
  font-weight: 600;
  text-decoration: none;
  max-width: 100%;
}
.chip-ic {
  color: var(--color-gold-ink);
}
.chip-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chip-ghost {
  border-color: var(--color-line);
  font-weight: 500;
  color: var(--color-ink-2);
}
.chip-act {
  color: var(--color-a-ink);
  font-weight: 600;
  white-space: nowrap;
}
.hero-guide,
.hero-solo {
  display: flex;
  flex-direction: column;
  gap: var(--sp-6);
  padding: var(--sp-24) var(--sp-22);
}
.guide-title {
  margin: 0;
  font-size: var(--fs-28);
  font-weight: 700;
  position: relative;
  z-index: 1;
}
.guide-text {
  margin: 0 0 var(--sp-8);
  font-size: var(--fs-body-s);
  line-height: 1.7;
  color: var(--color-ink-2);
  position: relative;
  z-index: 1;
}
.guide-acts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-8);
  position: relative;
  z-index: 1;
}
.hero-sk {
  min-height: 218px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: var(--sp-16);
  background: var(--color-card);
  box-shadow: var(--sh-card);
}
.hero-fail {
  min-height: 140px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-10);
  background: var(--color-card);
  box-shadow: var(--sh-card);
  border: 1px dashed var(--color-line);
}
.retry {
  min-height: 44px;
  border: 0;
  background: none;
  color: var(--color-a-ink);
  font-weight: 600;
  cursor: pointer;
}
@media (min-width: 1024px) {
  .hero-bound {
    min-height: 248px;
    padding: var(--sp-24) var(--sp-28) var(--sp-22);
  }
  .num {
    font-size: var(--fs-96);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ring {
    animation: none;
  }
}
</style>
