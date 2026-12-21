<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { apiDelete, apiGet, apiPatch, apiPost } from '../api/client.js';
import type { Entry } from '../api/types.js';
import { errorMessage, useToast } from '../composables/toast.js';
import { formatDateWd, formatDayKeyWd } from '../composables/time.js';
import EntryCard from '../components/EntryCard.vue';
import Avatar from '../components/Avatar.vue';
import MediaImg from '../components/MediaImg.vue';
import InlineError from '../components/InlineError.vue';
import { useCouple } from '../composables/couple.js';
import { WISH_CATS, WISH_TEMPLATES, pickRandom, type WishCat, type WishTemplate } from '../composables/wishTemplates.js';

const toast = useToast();
const route = useRoute();
const auth = useAuthStore();
const tab = ref<'question' | 'wishes' | 'events' | 'memories'>('question');
const loading = ref(false);

// 页头：两个人 + 在一起第 N 天（复用 /today，与首页同一口径）
interface TodayPair {
  bound: boolean;
  partner: { nickname: string; avatar_attachment_uid: string | null; username: string } | null;
  together: { day_number: number } | null;
}
const { refresh: refreshCouple, bound: coupleBound } = useCouple();
const today = ref<TodayPair | null>(null);
const todayErr = ref(false);
async function loadToday(): Promise<void> {
  await refreshCouple();
  try {
    today.value = await apiGet<TodayPair>('/today');
    todayErr.value = false;
  } catch {
    today.value = null;
    todayErr.value = true; // 取失败 ≠ 未绑定：不能落到「还没有绑定」
  }
}
// 各区块各自的失败态，互不牵连
const tabErr = ref<Record<'question' | 'wishes' | 'events' | 'memories', boolean>>({ question: false, wishes: false, events: false, memories: false });
async function guard(k: 'question' | 'wishes' | 'events' | 'memories', fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    tabErr.value[k] = false;
  } catch {
    tabErr.value[k] = true;
  }
}
const partner = computed(() => today.value?.partner ?? null);
const dayNumber = computed(() => today.value?.together?.day_number ?? 0);
const togetherText = computed(() => {
  if (todayErr.value) return '没能读到你们的信息';
  if (!today.value?.bound) return coupleBound.value ? '今天开始记录' : '还没绑定 ta';
  return dayNumber.value > 1 ? `在一起第 ${dayNumber.value} 天` : '今天开始记录';
});
// 未绑定（单人模式）：用单人引导代替四个需要两个人才能用的子页，不再弹「还没有绑定情侣」
const unbound = computed(() => today.value !== null && today.value.bound === false);
// 日期显示与其它页 / Android 同一口径：12 月 21 日 · 周日
function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return day;
  return formatDateWd(new Date(y, m - 1, d));
}
// 输入框随内容长高，不出现浏览器缩放把手
function growArea(e: Event): void {
  const el = e.target as HTMLTextAreaElement;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

// 今日一问
const question = ref<null | {
  uid: string;
  text: string;
  day: string;
  my_answer: string | null;
  partner_answer: string | null;
  answered: boolean;
  partner_answered: boolean;
  revealed: boolean;
}>(null);
const replay = ref<null | { day: string; text: string; mine: string | null; partner: string | null }>(null);
const answer = ref('');
const answering = ref(false);

// 99 件小事
const wishes = ref<{ items: any[]; total: number; done: number }>({ items: [], total: 0, done: 0 });
const wishTitle = ref('');
const wishNote = ref('');
const wishMenu = ref<string | null>(null);
const confirmWish = ref<string | null>(null);
const showDone = ref(false);
const completing = ref<string | null>(null);
const completeText = ref('');

// 纪念日
const events = ref<any[]>([]);
const together = ref<{ days: number; day_number?: number; start_date: string | null }>({ days: 0, start_date: null });
const evMemories = ref<Record<string, { year: number; date: string; entries: Entry[] }[] | 'loading' | 'error'>>({});
// 纪念日新增 / 编辑（P-C5）：公历/农历、提前提醒、双方都能改
interface EventForm { title: string; date: string; repeat: boolean; calendar: 'solar' | 'lunar'; remind7: boolean; remind1: boolean }
const evOpen = ref(false);
const evEditingUid = ref<string | null>(null);
const evSaving = ref(false);
const evForm = ref<EventForm>({ title: '', date: '', repeat: true, calendar: 'solar', remind7: true, remind1: true });
const evCanSave = computed(() => evForm.value.title.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(evForm.value.date));
const evEditing = computed(() => events.value.find((e) => e.uid === evEditingUid.value) ?? null);
const evMenuUid = ref<string | null>(null);
const evConfirmUid = ref<string | null>(null);
function onEvDocClick(): void {
  if (evMenuUid.value !== null) evMenuUid.value = null;
  if (wishMenu.value !== null) wishMenu.value = null;
}
watch(evMenuUid, (v) => {
  if (typeof document === 'undefined') return;
  if (v !== null) document.addEventListener('click', onEvDocClick);
  else document.removeEventListener('click', onEvDocClick);
});
async function confirmRemoveEvent(): Promise<void> {
  const uid = evConfirmUid.value;
  if (!uid) return;
  evConfirmUid.value = null;
  await removeEvent(uid);
}
function md(day: string): string {
  return formatDayKeyWd(day);
}
function evCadence(e: any): string {
  if (!e.repeat) return '仅一次';
  if (e.calendar === 'lunar') return e.lunar_label ? `每年 · ${e.lunar_label}` : '每年 · 农历';
  return '每年 · 公历';
}
function evAuthor(e: any): string {
  return e?.created_by ? (e.created_by.uid === auth.user?.uid ? '你' : e.created_by.nickname) : '';
}
function openAddEvent(): void {
  evTrigger.value = (document.activeElement as HTMLElement | null) ?? null;
  evEditingUid.value = null;
  evForm.value = { title: '', date: '', repeat: true, calendar: 'solar', remind7: true, remind1: true };
  evOpen.value = true;
}
function openEditEvent(e: any): void {
  evTrigger.value = (document.activeElement as HTMLElement | null) ?? null;
  evEditingUid.value = e.uid;
  evForm.value = {
    title: e.title,
    date: e.date,
    repeat: e.repeat !== false,
    calendar: e.calendar === 'lunar' ? 'lunar' : 'solar',
    remind7: e.remind_7 !== false,
    remind1: e.remind_1 !== false,
  };
  evOpen.value = true;
}
const evTrigger = ref<HTMLElement | null>(null);
function closeEventDialog(): void {
  if (evSaving.value) return;
  evOpen.value = false;
}
function onDocKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && evOpen.value) closeEventDialog();
}
watch(evOpen, (v) => {
  if (typeof document === 'undefined') return;
  if (v) {
    document.addEventListener('keydown', onDocKey);
    document.body.style.overflow = 'hidden';
    void nextTick(() => (document.getElementById('ev-f-title') as HTMLInputElement | null)?.focus());
  } else {
    document.removeEventListener('keydown', onDocKey);
    document.body.style.overflow = '';
    evTrigger.value?.focus();
  }
});

// 回忆
const onThisDay = ref<{ day: string; years: { year: string; items: any[] }[] }>({ day: '', years: [] });
const randomEntry = ref<Entry | null>(null);
const recap = ref<any | null>(null);
// P-C9 年度回顾
const yearRecap = ref<any | null>(null);
const yearRecapLoading = ref(false);
const yearRecapError = ref('');
const shareBusy = ref(false);
const showWatermark = ref(true);
const monthPosterBusy = ref(false);
const monthWatermark = ref(true);
const yrEventsExpanded = ref(false);
const currentYear = String(new Date().getFullYear());

const yrPhotos = computed<string[]>(() => {
  const raw = (yearRecap.value?.photos ?? []) as string[];
  return [...new Set(raw)].slice(0, 9);
});

const yrEventsVisible = computed(() => {
  const evs = yearRecap.value?.events ?? [];
  return yrEventsExpanded.value ? evs : evs.slice(0, 5);
});

const doneRatio = computed(() => Math.min(100, Math.round((wishes.value.done / 99) * 100)));

// P-C8：累计「一起答过」天数，断签不清零。优先用 GET /questions/stats（服务端口径，不限近 100 天）；未绑定或出错时退到本地估算
const qStreak = ref<{ total: number; run: number; missed: boolean } | null>(null);
async function loadStreak(): Promise<void> {
  try {
    const st = await apiGet<{ total_days: number; current_run: number }>('/questions/stats');
    qStreak.value = { total: st.total_days, run: st.current_run, missed: st.current_run === 0 && st.total_days > 0 };
    return;
  } catch {
    /* 未绑定等：用下面的估算 */
  }
  try {
    const r = await apiGet<{ items: { day: string; mine: string | null; partner: string | null }[] }>('/questions/history', { limit: 100 });
    const both = r.items.filter((i) => i.mine && i.partner);
    let run = 0;
    for (const i of r.items) {
      if (i.mine && i.partner) run++;
      else if (run === 0 && i === r.items[0]) continue; // 今天还没答完不算断
      else break;
    }
    qStreak.value = { total: both.length, run, missed: run === 0 && both.length > 0 };
  } catch {
    qStreak.value = null;
  }
}
async function loadQuestion(): Promise<void> {
  const data = await apiGet<{ question: any; replay: any }>('/questions/today');
  question.value = data.question;
  replay.value = data.replay;
}

async function submitAnswer(): Promise<void> {
  if (!answer.value.trim() || answering.value) return;
  answering.value = true;
  try {
    const r = await apiPost<{ question: any; revealed: boolean; entry_uid: string | null }>('/questions/today/answer', {
      answer: answer.value.trim(),
    });
    question.value = r.question;
    answer.value = '';
    toast.success(r.revealed ? '双方都答完了，答案已揭晓' : '已提交，等 ta 作答');
    void loadStreak();
  } catch (err) {
    toast.error(errorMessage(err, '没提交上，再试一次'));
  } finally {
    answering.value = false;
  }
}

// P-C7：模板库 / 随机抽 / 一键加 10 条
const showLib = ref(false);
const libCat = ref<WishCat>('eat');
const drawn = ref<WishTemplate | null>(null);
const bulkBusy = ref(false);
const existingTitles = computed(() => new Set(wishes.value.items.map((w) => w.title)));
const undoneWishes = computed(() => wishes.value.items.filter((w) => !w.done));
const doneWishes = computed(() => wishes.value.items.filter((w) => w.done));
/** 删除确认弹层：目标愿望 + Esc 关闭 */
const confirmWishTarget = computed(() => wishes.value.items.find((w) => w.uid === confirmWish.value) ?? null);
function onWishConfirmKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') confirmWish.value = null;
}
watch(confirmWish, (v) => {
  if (typeof document === 'undefined') return;
  if (v !== null) document.addEventListener('keydown', onWishConfirmKey);
  else document.removeEventListener('keydown', onWishConfirmKey);
});
const templates = ref<WishTemplate[]>(WISH_TEMPLATES);
async function loadTemplates(): Promise<void> {
  try {
    const r = await apiGet<{ items: WishTemplate[] }>('/wishes/templates');
    if (Array.isArray(r.items) && r.items.length) templates.value = r.items;
  } catch {
    /* 离线或未登录：用内置清单 */
  }
}
const freeTemplates = computed(() => templates.value.filter((t) => !existingTitles.value.has(t.title)));
const libList = computed(() => templates.value.filter((t) => t.cat === libCat.value));
function drawOne(): void {
  const pool = freeTemplates.value.filter((t) => t.title !== drawn.value?.title);
  drawn.value = pool.length ? pickRandom(pool, 1)[0]! : null;
  if (!pool.length) toast.info('模板里的都在你们的清单里了');
}
async function addTemplate(t: WishTemplate): Promise<void> {
  try {
    await apiPost('/wishes', { title: t.title });
    if (drawn.value?.title === t.title) drawn.value = null;
    await loadWishes();
    toast.success('已加入清单');
  } catch (err) {
    toast.error(errorMessage(err, '没加上，再试一次'));
  }
}
async function addTen(): Promise<void> {
  if (bulkBusy.value) return;
  const picks = pickRandom(freeTemplates.value, 10);
  if (!picks.length) {
    toast.info('模板里的都在你们的清单里了');
    return;
  }
  bulkBusy.value = true;
  try {
    // 一次 10 件：服务端按标题去重（含已有清单），超过 99 件上限的部分跳过
    const r = await apiPost<{ items: unknown[]; skipped: string[] }>('/wishes/batch', { titles: picks.map((t) => t.title) });
    const n = r.items.length;
    if (!n) toast.info('清单里已有这些，或已经到 99 件上限');
    else if (r.skipped.length) toast.success(`已加入 ${n} 件，${r.skipped.length} 件没加（已有或到 99 件上限）`);
    else toast.success(`已加入 ${n} 件，不想要的可以随时删`);
  } catch (err) {
    toast.error(errorMessage(err, '没加上，再试一次'));
  } finally {
    bulkBusy.value = false;
    await loadWishes();
  }
}

async function loadWishes(): Promise<void> {
  wishes.value = await apiGet('/wishes');
}

async function addWish(): Promise<void> {
  if (!wishTitle.value.trim()) return;
  try {
    await apiPost('/wishes', { title: wishTitle.value.trim(), note: wishNote.value.trim() || undefined });
    wishTitle.value = '';
    wishNote.value = '';
    await loadWishes();
    toast.success('愿望已加入清单');
  } catch (err) {
    toast.error(errorMessage(err, '没加上，再试一次'));
  }
}

async function completeWish(uid: string): Promise<void> {
  try {
    await apiPost(`/wishes/${uid}/complete`, { content: completeText.value.trim() || undefined });
    completing.value = null;
    completeText.value = '';
    await loadWishes();
    toast.success('已标记完成，生成了一条里程碑');
  } catch (err) {
    toast.error(errorMessage(err, '没成功，再试一次'));
  }
}

async function removeWish(uid: string): Promise<void> {
  confirmWish.value = null;
  wishMenu.value = null;
  try {
    await apiDelete(`/wishes/${uid}`);
    await loadWishes();
    toast.success('已删除');
  } catch (err) {
    toast.error(errorMessage(err, '没删掉，再试一次'));
  }
}
function startCompleteWish(uid: string): void {
  wishMenu.value = null;
  completing.value = uid;
  completeText.value = '';
}
function askRemoveWish(uid: string): void {
  wishMenu.value = null;
  confirmWish.value = uid;
}
/** 行首圆圈：未完成 → 直接完成（生成里程碑）；已完成 → 放回清单 */
async function toggleWish(w: { uid: string; done: boolean }): Promise<void> {
  if (w.done) {
    await uncompleteWish(w.uid);
    return;
  }
  completing.value = null;
  completeText.value = '';
  await completeWish(w.uid);
}
async function uncompleteWish(uid: string): Promise<void> {
  wishMenu.value = null;
  try {
    await apiPatch(`/wishes/${uid}`, { done: false });
    await loadWishes();
    toast.success('已放回清单');
  } catch (err) {
    toast.error(errorMessage(err, '没成功，再试一次'));
  }
}

async function loadEvents(): Promise<void> {
  const [e, t] = await Promise.all([apiGet<{ items: any[] }>('/events'), apiGet<any>('/together')]);
  events.value = e.items;
  together.value = t;
}

async function saveEvent(): Promise<void> {
  if (!evCanSave.value || evSaving.value) return;
  const wasEdit = evEditingUid.value !== null;
  evSaving.value = true;
  const payload = {
    title: evForm.value.title.trim(),
    date: evForm.value.date,
    repeat: evForm.value.repeat,
    calendar: evForm.value.calendar,
    remind_7: evForm.value.remind7,
    remind_1: evForm.value.remind1,
  };
  try {
    if (evEditingUid.value) await apiPatch(`/events/${evEditingUid.value}`, payload);
    else await apiPost('/events', payload);
    evOpen.value = false;
    evEditingUid.value = null;
    await loadEvents();
    toast.success(wasEdit ? '纪念日已更新' : '纪念日已添加');
  } catch (err) {
    toast.error(errorMessage(err, wasEdit ? '没保存上，再试一次' : '没加上，再试一次'));
  } finally {
    evSaving.value = false;
  }
}

async function toggleEventMemories(uid: string): Promise<void> {
  if (evMemories.value[uid]) {
    const { [uid]: _gone, ...rest } = evMemories.value;
    evMemories.value = rest;
    return;
  }
  evMemories.value = { ...evMemories.value, [uid]: 'loading' };
  try {
    const r = await apiGet<{ items: { year: number; date: string; entries: Entry[] }[] }>(`/events/${uid}/memories`);
    evMemories.value = { ...evMemories.value, [uid]: r.items };
  } catch {
    evMemories.value = { ...evMemories.value, [uid]: 'error' };
  }
}

async function removeEvent(uid: string): Promise<void> {
  try {
    await apiDelete(`/events/${uid}`);
    await loadEvents();
  } catch (err) {
    toast.error(errorMessage(err, '没删掉，再试一次'));
  }
}

async function loadMemories(): Promise<void> {
  onThisDay.value = await apiGet('/on-this-day');
  const month = new Date().toISOString().slice(0, 7);
  recap.value = (await apiGet<{ recap: any }>(`/recap/${month}`)).recap;
}

// P-C9 年度回顾
async function loadYearRecap(): Promise<void> {
  yearRecapLoading.value = true;
  yearRecapError.value = '';
  try {
    yearRecap.value = (await apiGet<{ recap: any }>(`/recap/year/${currentYear}`)).recap;
  } catch (e) {
    yearRecapError.value = errorMessage(e, '没加载出来，再试一次');
  } finally {
    yearRecapLoading.value = false;
  }
}

function monthLabel(m: number): string {
  return `${m}月`;
}

function photoUrl(uid: string): string {
  return `/api/v1/attachments/${uid}`;
}

async function makeShareImage(): Promise<void> {
  if (!yearRecap.value || shareBusy.value) return;
  shareBusy.value = true;
  try {
    const r = yearRecap.value;
    const W = 1080, H = 1920;
    const M = 72; // 统一左右边距
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d')!;
    const isDark = document.documentElement.dataset.theme === 'dark';
    const bg = isDark ? '#17161A' : '#F6F1E7';
    const ink = isDark ? '#EDE7DC' : '#17161A';
    const ink2 = isDark ? '#A39A8E' : '#6B6359';
    const accent = isDark ? '#E07A52' : '#AE4824';
    const line = isDark ? '#3A3630' : '#E5DDD0';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // 封面
    ctx.fillStyle = accent;
    ctx.font = 'bold 96px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(r.year), W / 2, 130);
    ctx.fillStyle = ink2;
    ctx.font = '30px sans-serif';
    const cover = r.together_days != null ? `${r.year} 年里一起走过 ${Math.min(r.together_days, 365)} 天` : '我们的一年';
    ctx.fillText(cover, W / 2, 182);

    // 12 个月柱状图
    const chartY = 214, chartH = 120, chartW = W - M * 2, barW = chartW / 12 - 8;
    const maxCount = Math.max(1, ...r.months.map((m: any) => m.count));
    ctx.textAlign = 'center';
    for (let i = 0; i < 12; i++) {
      const m = r.months[i];
      const h = Math.max(4, (m.count / maxCount) * chartH);
      const x = M + i * (barW + 8);
      ctx.fillStyle = accent;
      ctx.fillRect(x, chartY + chartH - h, barW, h);
      ctx.fillStyle = ink2;
      ctx.font = '22px sans-serif';
      ctx.fillText(`${m.month}`, x + barW / 2, chartY + chartH + 32);
    }

    // 数字卡
    const statsY = 390;
    const stats = [
      { n: r.entry_count, label: '条记录' },
      { n: r.photo_count, label: '张照片' },
      { n: r.wishes_done, label: '完成小事' },
      { n: r.question_days, label: '一起答题' },
    ];
    const cardW = (W - M * 2 - 24 * 3) / 4, cardH = 104, gapS = 24;
    let cx = M;
    for (const s of stats) {
      ctx.fillStyle = isDark ? '#232227' : '#FFFFFF';
      ctx.strokeStyle = line;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cx, statsY, cardW, cardH, 14);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = accent;
      ctx.font = 'bold 44px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(s.n), cx + cardW / 2, statsY + 52);
      ctx.fillStyle = ink2;
      ctx.font = '22px sans-serif';
      ctx.fillText(s.label, cx + cardW / 2, statsY + 86);
      cx += cardW + gapS;
    }

    // 两人各一句（自动换行，最多 2 行）
    let quoteY = statsY + cardH + 46;
    const quotes = [r.quote_a, r.quote_b].filter(Boolean);
    const maxTextW = W - M * 2;
    for (const q of quotes) {
      ctx.fillStyle = ink2;
      ctx.font = '24px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${q.name}：`, M, quoteY);
      ctx.fillStyle = ink;
      ctx.font = 'italic 28px sans-serif';
      const text = `「${q.text}」`;
      const lines: string[] = [];
      let cur = '';
      let overflow = false;
      for (const ch of text) {
        if (ctx.measureText(cur + ch).width > maxTextW) {
          if (lines.length === 1) { overflow = true; break; }
          lines.push(cur);
          cur = ch;
        } else {
          cur += ch;
        }
      }
      if (cur && lines.length < 2) lines.push(cur);
      if (overflow && lines.length === 2) lines[1] = lines[1]!.slice(0, -1) + '…';
      for (let li = 0; li < lines.length; li++) {
        ctx.fillText(lines[li]!, M, quoteY + 32 + li * 32);
      }
      quoteY += 32 + lines.length * 32 + 10;
    }

    // 纪念日（最多 4 行列表）
    if (r.events?.length) {
      ctx.fillStyle = ink2;
      ctx.font = '24px sans-serif';
      ctx.textAlign = 'left';
      const evs = r.events.slice(0, 4);
      for (let i = 0; i < evs.length; i++) {
        ctx.fillText(`${evs[i].title}  ${formatDayKeyWd(evs[i].date)}`, M, quoteY + 2 + i * 28);
      }
      quoteY += 2 + evs.length * 28 + 6;
    }

    // 照片墙（3×3）：宽度对齐数字卡（同 72px 边距），格间距 = 数字卡间距 24px
    const wallTop = quoteY + 14;
    const wallSize = W - M * 2;
    const gapW = 24;
    const cell = (wallSize - gapW * 2) / 3;
    const photoUids = yrPhotos.value.slice(0, 9);
    const photoLog: string[] = [];
    for (let idx = 0; idx < 9; idx++) {
      const row = Math.floor(idx / 3), col = idx % 3;
      const px = (W - wallSize) / 2 + col * (cell + gapW);
      const py = wallTop + row * (cell + gapW);
      // 先画格子底色
      ctx.fillStyle = isDark ? '#232227' : '#EFE8DA';
      ctx.beginPath();
      ctx.roundRect(px, py, cell, cell, 8);
      ctx.fill();
      const uid = photoUids[idx];
      let status = 0, bytes = 0, bmpOk = false;
      if (uid) {
        try {
          status = 401;
          const token = localStorage.getItem('union.access_token') || '';
          const res = await fetch(`/api/v1/attachments/${uid}`, {
            headers: token ? { authorization: `Bearer ${token}` } : {},
          });
          status = res.status;
          if (res.ok) {
            const blob = await res.blob();
            bytes = blob.size;
            try {
              const bmp = await createImageBitmap(blob);
              ctx.save();
              ctx.beginPath();
              ctx.roundRect(px, py, cell, cell, 8);
              ctx.clip();
              ctx.drawImage(bmp, px, py, cell, cell);
              ctx.restore();
              bmp.close();
              bmpOk = true;
            } catch (e) {
              bmpOk = false;
            }
          }
        } catch (e) {
          bmpOk = false;
        }
      }
      const center = ctx.getImageData(Math.round(px + cell / 2), Math.round(py + cell / 2), 1, 1).data;
      const bgRgb = isDark ? [0x17, 0x16, 0x1a] : [0xf6, 0xf1, 0xe7];
      const [br, bgc, bb] = bgRgb as [number, number, number];
      const notBg = Math.abs(center[0]! - br) + Math.abs(center[1]! - bgc) + Math.abs(center[2]! - bb) > 18;
      const li = `[share] cell=${idx} uid=${uid ?? '-'} status=${status} bytes=${bytes} bitmap=${bmpOk ? 'ok' : 'fail'} center=rgba(${center[0]},${center[1]},${center[2]},${center[3]}) notBg=${notBg}`;
      photoLog.push(li);
      console.log(li);
    }
    (window as any).__shareLog = photoLog;

    // 水印
    if (showWatermark.value) {
      ctx.fillStyle = ink2;
      ctx.font = '24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('并集 Union', W / 2, H - 20);
    }

    // 下载
    const a = document.createElement('a');
    a.download = `union-${r.year}.png`;
    a.href = cv.toDataURL('image/png');
    a.click();
    toast.success('分享图已保存');
  } catch (e) {
    toast.error(errorMessage(e, '生成失败'));
  } finally {
    shareBusy.value = false;
  }
}

/** 月刊海报（1080×1920）：本月天数、记录数、一问一答、一句话（置顶优先，其次最长），照片 3×3。 */
/** 中文禁则：这些标点不能落在行首 */
const NO_LINE_START = new Set('，。、；：？！）」』》…·—～、,.!?;:)]}');

/** 按宽度换行；标点不落行首（挂到上一行末尾），超出 maxLines 截断并补「…」 */
function wrapQuote(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const lines: string[] = [];
  let cur = '';
  let overflow = false;
  for (const ch of text) {
    if (cur && ctx.measureText(cur + ch).width > maxW) {
      if (NO_LINE_START.has(ch)) {
        lines.push(cur + ch);
        cur = '';
      } else {
        lines.push(cur);
        cur = ch;
      }
      if (lines.length >= maxLines) { overflow = true; break; }
    } else {
      cur += ch;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  const out = lines.slice(0, maxLines);
  if (overflow || out.join('').length < text.length) {
    const last = out.length - 1;
    let s = out[last] ?? '';
    while (s && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    out[last] = s + '…';
  }
  return out;
}

/** 等比裁切填满目标框（不拉伸） */
function drawCover(ctx: CanvasRenderingContext2D, bmp: ImageBitmap, dx: number, dy: number, dw: number, dh: number): void {
  const scale = Math.max(dw / bmp.width, dh / bmp.height);
  const sw = dw / scale;
  const sh = dh / scale;
  ctx.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, dx, dy, dw, dh);
}

async function makeMonthPoster(): Promise<void> {
  if (!recap.value || monthPosterBusy.value) return;
  monthPosterBusy.value = true;
  try {
    const r = recap.value;
    const W = 1080, H = 1920;
    const M = 72;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d')!;
    const isDark = document.documentElement.dataset.theme === 'dark';
    const bg = isDark ? '#17161A' : '#F6F1E7';
    const ink = isDark ? '#EDE7DC' : '#17161A';
    const ink2 = isDark ? '#A39A8E' : '#6B6359';
    const accent = isDark ? '#E07A52' : '#AE4824';
    const line = isDark ? '#3A3630' : '#E5DDD0';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const [yy, mm] = String(r.month ?? '').split('-');

    // 引语：只取本月 memo 正文（问答带「问：」「我：」前缀，不适合当海报引语）
    const pq = (r as { poster_quote?: { text: string; name: string } | null }).poster_quote ?? null;
    const quoteSrc = pq?.text ?? r.pinned_text ?? '';
    const quote = quoteSrc.length > 31 ? `${quoteSrc.slice(0, 30)}…` : quoteSrc;
    const quoteWho = pq?.name ?? '';
    ctx.font = 'italic 34px sans-serif';
    const quoteLines = quote ? wrapQuote(ctx, `「${quote}」`, W - M * 2, 2) : [];

    const statsY = 250, cardH = 120, gapS = 24;
    const quoteY0 = statsY + cardH + 70;
    const quoteBlock = quoteLines.length ? quoteLines.length * 42 + (quoteWho ? 34 : 10) : 0;
    const gapW = 24;
    const cellW = (W - M * 2 - gapW * 2) / 3;
    const uids = [...new Set((r.photos ?? []) as string[])].slice(0, 9);
    const bottom = H - 60;
    const wallTop0 = quoteY0 + quoteBlock + 24;
    const leftover = bottom - (wallTop0 + cellW * 3 + gapW * 2);
    // 有照片：格子拉高填满画面；没照片：整体垂直居中，底部品牌贴底
    const fill = uids.length > 0 && leftover > 40;
    const cellH = fill ? (bottom - wallTop0 - gapW * 2) / 3 : cellW;
    const offset = fill ? 0 : Math.max(0, leftover / 2);

    ctx.fillStyle = accent;
    ctx.font = 'bold 88px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${yy ?? ''} 年 ${Number(mm ?? 0)} 月`, W / 2, 140 + offset);
    ctx.fillStyle = ink2;
    ctx.font = '30px sans-serif';
    ctx.fillText(`这个月一起写了 ${r.entry_count ?? 0} 条`, W / 2, 196 + offset);

    // 四张数字卡
    const stats = [
      { n: r.days_written ?? 0, label: '写过天数' },
      { n: r.entry_count ?? 0, label: '条记录' },
      { n: r.photo_count ?? 0, label: '张照片' },
      { n: r.question_days ?? 0, label: '一起答题' },
    ];
    const cardW = (W - M * 2 - gapS * 3) / 4;
    let cx = M;
    for (const st of stats) {
      const y = statsY + offset;
      ctx.fillStyle = isDark ? '#232227' : '#FFFFFF';
      ctx.strokeStyle = line;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cx, y, cardW, cardH, 14);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = accent;
      ctx.font = 'bold 48px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(st.n), cx + cardW / 2, y + 58);
      ctx.fillStyle = ink2;
      ctx.font = '22px sans-serif';
      ctx.fillText(st.label, cx + cardW / 2, y + 96);
      cx += cardW + gapS;
    }

    // 一句话引语
    let quoteY = quoteY0 + offset;
    if (quoteLines.length) {
      ctx.fillStyle = ink;
      ctx.font = 'italic 34px sans-serif';
      ctx.textAlign = 'left';
      for (let li = 0; li < quoteLines.length; li++) ctx.fillText(quoteLines[li]!, M, quoteY + li * 42);
      if (quoteWho) {
        ctx.fillStyle = ink2;
        ctx.font = '24px sans-serif';
        ctx.fillText(`—— ${quoteWho}`, M, quoteY + quoteLines.length * 42 + 16);
      }
    }

    // 照片墙 3×3
    const wallTop = fill ? wallTop0 : quoteY0 + offset + quoteBlock + 24;
    for (let idx = 0; idx < 9; idx++) {
      const row = Math.floor(idx / 3), col = idx % 3;
      const px = M + col * (cellW + gapW);
      const py = wallTop + row * (cellH + gapW);
      ctx.fillStyle = isDark ? '#232227' : '#EFE8DA';
      ctx.beginPath();
      ctx.roundRect(px, py, cellW, cellH, 10);
      ctx.fill();
      const uid = uids[idx];
      if (!uid) continue;
      try {
        const token = localStorage.getItem('union.access_token') || '';
        const res = await fetch(`/api/v1/attachments/${uid}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
        if (!res.ok) continue;
        const bmp = await createImageBitmap(await res.blob());
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(px, py, cellW, cellH, 10);
        ctx.clip();
        drawCover(ctx, bmp, px, py, cellW, cellH);
        ctx.restore();
        bmp.close();
      } catch { /* 单张失败不影响整张海报 */ }
    }
    if (monthWatermark.value) {
      ctx.fillStyle = ink2;
      ctx.font = '24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('并集 Union', W / 2, H - 20);
    }
    const a = document.createElement('a');
    a.download = 'month-poster-image.png';
    a.href = cv.toDataURL('image/png');
    a.click();
    toast.success('本月海报已保存');
  } catch (e) {
    toast.error(errorMessage(e, '生成失败'));
  } finally {
    monthPosterBusy.value = false;
  }
}

async function flipRandom(): Promise<void> {
  const r = await apiGet<{ entry: Entry | null }>('/entries/random');
  randomEntry.value = r.entry;
  if (!r.entry) toast.info('还没有可以翻的页');
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    await loadToday();
    if (todayErr.value || unbound.value) return;
    await Promise.all([
      guard('question', async () => {
        await loadQuestion();
        void loadStreak();
      }),
      guard('wishes', loadWishes),
      guard('events', loadEvents),
      guard('memories', async () => {
        await loadMemories();
        void loadYearRecap();
      }),
    ]);
  } finally {
    loading.value = false;
  }
}
async function retryTab(k: 'question' | 'wishes' | 'events' | 'memories'): Promise<void> {
  loading.value = true;
  const fn = { question: async () => { await loadQuestion(); void loadStreak(); }, wishes: loadWishes, events: loadEvents, memories: async () => { await loadMemories(); void loadYearRecap(); } }[k];
  await guard(k, fn);
  loading.value = false;
}

onMounted(() => {
  const t = route.query.tab;
  if (t === 'question' || t === 'wishes' || t === 'events' || t === 'memories') tab.value = t;
  void load();
  void loadTemplates();
});
</script>

<template>
  <div class="page">
    <h1 class="h">我们</h1>
    <router-link class="pair card" to="/connections" :aria-label="partner ? '你们的关系' : '去绑定 ta'">
      <span class="pair-av" aria-hidden="true">
        <Avatar :name="auth.user?.nickname ?? '我'" :uid="auth.user?.avatar_attachment_uid" :seed="auth.user?.username" :size="44" />
        <Avatar v-if="partner" :name="partner.nickname" :uid="partner.avatar_attachment_uid" :seed="partner.username" :size="44" class="p2" />
      </span>
      <span class="pair-txt">
        <span class="pair-names serif">{{ auth.user?.nickname ?? '我' }}<template v-if="partner"> &amp; {{ partner.nickname }}</template></span>
        <span class="pair-sub muted">{{ togetherText }}<template v-if="!partner && !todayErr"> · 去绑定 →</template></span>
      </span>
    </router-link>
    <div v-if="!unbound" class="row" style="margin: 8px 0">
      <router-link class="btn btn-ghost" to="/milestones">里程碑回顾</router-link>
    </div>
    <!-- 未绑定：单人引导（P-C10） -->
    <section v-if="unbound" class="card section solo-guide">
      <p class="sg-title serif">一个人，也很好</p>
      <p class="muted sub">还没绑定 ta。现在写下的每一页，只有你自己能看到。</p>
      <p class="muted sub">和 ta 绑定后，今日一问、99 件小事、纪念日与回忆会出现在这里。</p>
      <div class="row sg-acts">
        <router-link class="btn btn-primary" to="/connections?guide=1">和 ta 一起用</router-link>
        <router-link class="btn btn-ghost" to="/?compose=1">写一页</router-link>
      </div>
      <p class="muted sub sg-hint">发邀请，ta 接受后就绑定。</p>
    </section>

    <InlineError v-if="todayErr" :busy="loading" @retry="load" />

    <div v-if="!unbound && !todayErr" class="tabs">
      <button v-for="t in [
        { k: 'question', label: '今日一问' },
        { k: 'wishes', label: '99 件小事' },
        { k: 'events', label: '纪念日' },
        { k: 'memories', label: '回忆' },
      ]" :key="t.k" class="tab" :class="{ on: tab === t.k }" type="button" @click="tab = t.k as any">
        {{ t.label }}
      </button>
    </div>

    <p v-if="loading && !todayErr" class="muted sub">加载中…</p>

    <!-- 今日一问 -->
    <InlineError v-if="!unbound && !todayErr && tab === 'question' && tabErr.question" :busy="loading" @retry="retryTab('question')" />
    <section v-else-if="!unbound && !todayErr && tab === 'question'" class="card section">
      <template v-if="question">
        <p class="muted sub">{{ dayLabel(question.day) }}</p>
        <h2 class="q">{{ question.text }}</h2>
        <template v-if="question.revealed">
          <div class="ans">
            <p class="who">我</p>
            <p class="txt">{{ question.my_answer }}</p>
          </div>
          <div class="ans partner">
            <p class="who">ta</p>
            <p class="txt">{{ question.partner_answer }}</p>
          </div>
          <p class="muted sub">答案已揭晓，并生成了一条共享条目。</p>
        </template>
        <template v-else-if="question.answered">
          <div class="ans">
            <p class="who">我</p>
            <p class="txt">{{ question.my_answer }}</p>
          </div>
          <p class="muted sub">已提交，等 ta 作答后一起揭晓。</p>
        </template>
        <template v-else>
          <p v-if="question.partner_answered" class="muted sub">ta 已经答了，等你答完就一起揭晓。</p>
          <textarea v-model="answer" class="field area" rows="3" placeholder="写下你的答案（最多 500 字）" @input="growArea" />
          <div class="row">
            <button class="btn btn-primary wide-btn" type="button" :disabled="answering" @click="submitAnswer">提交答案</button>
          </div>
        </template>
      </template>
      <p v-else class="muted sub">还没有绑定情侣，绑定后每天会一起答一道题。</p>
      <p v-if="question && qStreak && qStreak.total > 0" class="streak muted sub">
        你们一起答过 <strong class="num">{{ qStreak.total }}</strong> 天
        <template v-if="qStreak.run >= 2"> · 最近连着 {{ qStreak.run }} 天</template>
        <template v-else-if="qStreak.missed"> · 隔了几天也没关系，累计的都还在</template>
      </p>

      <template v-if="replay">
        <p class="muted label-2">往年的今天</p>
        <p class="q">{{ replay.text }}</p>
        <div class="ans">
          <p class="who">我</p>
          <p class="txt">{{ replay.mine ?? '（未作答）' }}</p>
        </div>
        <div class="ans partner">
          <p class="who">ta</p>
          <p class="txt">{{ replay.partner ?? '（未作答）' }}</p>
        </div>
      </template>
    </section>

    <!-- 99 件小事 -->
    <InlineError v-if="!unbound && !todayErr && tab === 'wishes' && tabErr.wishes" :busy="loading" @retry="retryTab('wishes')" />
    <section v-else-if="!unbound && !todayErr && tab === 'wishes'" class="card section">
      <div class="row">
        <div class="ring" :style="{ background: `conic-gradient(var(--color-a) ${doneRatio}%, var(--color-line) 0)` }">
          <span>{{ wishes.done }}/99</span>
        </div>
        <div>
          <p class="muted sub">一起做的 99 件小事</p>
          <p class="muted sub">完成一件会自动生成一条里程碑。</p>
        </div>
      </div>
      <div class="row">
        <input v-model="wishTitle" class="field" placeholder="想一起做的事" @keyup.enter="addWish" />
        <button class="btn btn-primary" type="button" @click="addWish">加入</button>
      </div>
      <input v-model="wishNote" class="field" placeholder="备注（可选）" />
      <div class="row lib-actions">
        <button class="btn btn-primary" type="button" @click="drawOne">抽一张</button>
        <button class="btn btn-ghost" type="button" :disabled="bulkBusy" @click="addTen">{{ bulkBusy ? '正在加…' : '随机加 10 件' }}</button>
        <button class="btn btn-ghost" type="button" :aria-expanded="showLib" @click="showLib = !showLib">{{ showLib ? '收起模板' : '模板库' }}</button>
      </div>
      <div v-if="drawn" class="drawn" role="status">
        <p class="serif dt">{{ drawn.title }}</p>
        <div class="row">
          <button class="btn btn-primary" type="button" @click="addTemplate(drawn)">加入清单</button>
          <button class="btn" type="button" @click="drawOne">换一张</button>
        </div>
      </div>
      <div v-if="showLib" class="lib">
        <div class="cats" role="tablist">
          <button v-for="c in WISH_CATS" :key="c.k" class="chipc" :class="{ on: libCat === c.k }" type="button" role="tab" :aria-selected="libCat === c.k" @click="libCat = c.k">{{ c.label }}</button>
        </div>
        <ul class="wishes">
          <li v-for="t in libList" :key="t.title" class="wish">
            <span class="body"><span class="name">{{ t.title }}</span></span>
            <button v-if="!existingTitles.has(t.title)" class="btn" type="button" @click="addTemplate(t)">加入</button>
            <span v-else class="muted sub">已在清单</span>
          </li>
        </ul>
      </div>
      <p v-if="!wishes.items.length" class="muted sub">清单还是空的。抽一张，或者一次加 10 件，不喜欢的随时删。</p>
      <ul class="wishes">
        <li v-for="w in undoneWishes" :key="w.uid" class="wish">
          <button class="wish-toggle" type="button" :aria-label="`标记完成：${w.title}`" @click="toggleWish(w)"><span class="dot" /></button>
          <div class="body">
            <p class="name">{{ w.title }}</p>
            <p v-if="w.note" class="muted sub">{{ w.note }}</p>
            <div v-if="completing === w.uid" class="row">
              <input v-model="completeText" class="field" placeholder="补一句话（可选）" @keyup.enter="completeWish(w.uid)" />
              <button class="btn btn-primary" type="button" @click="completeWish(w.uid)">完成</button>
              <button class="btn btn-ghost" type="button" @click="completing = null">取消</button>
            </div>
          </div>
          <span class="spacer" />
          <div class="ev-more">
            <button class="btn ev-more-btn" type="button" :aria-expanded="wishMenu === w.uid" aria-label="更多操作" @click="wishMenu = wishMenu === w.uid ? null : w.uid">⋯</button>
            <div v-if="wishMenu === w.uid" class="ev-menu" role="menu">
              <button class="ev-menu-item" type="button" role="menuitem" @click="startCompleteWish(w.uid)">补一句话完成</button>
              <button class="ev-menu-item danger" type="button" role="menuitem" @click="askRemoveWish(w.uid)">删除</button>
            </div>
          </div>
        </li>
      </ul>
      <div v-if="doneWishes.length" class="done-fold">
        <button class="btn btn-ghost fold-btn" type="button" :aria-expanded="showDone" @click="showDone = !showDone">
          {{ showDone ? '收起' : '已完成' }} {{ doneWishes.length }} 件
        </button>
        <ul v-if="showDone" class="wishes">
          <li v-for="w in doneWishes" :key="w.uid" class="wish done">
            <button class="wish-toggle on" type="button" aria-pressed="true" :aria-label="`已完成：${w.title}，点击放回清单`" @click="toggleWish(w)"><span class="dot" /></button>
            <div class="body">
              <p class="name">{{ w.title }}</p>
              <p v-if="w.note" class="muted sub">{{ w.note }}</p>
            </div>
            <span class="spacer" />
            <div class="ev-more">
              <button class="btn ev-more-btn" type="button" :aria-expanded="wishMenu === w.uid" aria-label="更多操作" @click="wishMenu = wishMenu === w.uid ? null : w.uid">⋯</button>
              <div v-if="wishMenu === w.uid" class="ev-menu" role="menu">
                <button class="ev-menu-item" type="button" role="menuitem" @click="uncompleteWish(w.uid)">放回清单</button>
                <button class="ev-menu-item danger" type="button" role="menuitem" @click="askRemoveWish(w.uid)">删除</button>
              </div>
            </div>
          </li>
        </ul>
      </div>
      <!-- 删除确认：居中弹层（与时间线删除确认同一套文案/语义），行布局不变 -->
      <Teleport to="body">
        <div v-if="confirmWishTarget" class="ev-scrim" @click.self="confirmWish = null">
          <div class="ev-dialog wish-confirm" role="alertdialog" aria-modal="true" aria-label="删除这件小事">
            <header class="ev-head">
              <h2 class="ev-h serif">删除这件小事？</h2>
            </header>
            <p class="muted sub">删除「{{ confirmWishTarget.title }}」？一起做过的那条记录还在。</p>
            <div class="ev-foot">
              <button class="btn" type="button" @click="confirmWish = null">取消</button>
              <button class="btn btn-danger" type="button" @click="removeWish(confirmWishTarget.uid)">删除</button>
            </div>
          </div>
        </div>
      </Teleport>
    </section>

    <!-- 纪念日 -->
    <InlineError v-if="!unbound && !todayErr && tab === 'events' && tabErr.events" :busy="loading" @retry="retryTab('events')" />
    <section v-else-if="!unbound && !todayErr && tab === 'events'" class="card section">
      <p class="muted sub">
        <template v-if="together.start_date">
          在一起第 <strong>{{ together.day_number ?? together.days + 1 }}</strong> 天 · 从 {{ formatDayKeyWd(together.start_date) }} 起
        </template>
        <template v-else>还没有绑定情侣。</template>
      </p>
      <div class="row">
        <button class="btn btn-primary" type="button" @click="openAddEvent">＋ 添加纪念日</button>
      </div>
      <p v-if="!events.length" class="muted sub">
        还没有纪念日。把在一起的日子、对方的生日记下来，临近时我们会轻轻提醒。
      </p>
      <ul v-else class="events">
        <li v-for="e in events" :key="e.uid" class="event">
          <div class="when">
            <span class="big">{{ e.days_left === null ? '已过' : e.days_left === 0 ? '今天' : `${e.days_left} 天` }}</span>
            <span class="muted sub">{{ md(e.next_date ?? e.date) }}</span>
          </div>
          <div class="body">
            <p class="name">{{ e.title }}</p>
            <p class="muted sub">
              {{ evCadence(e) }}
              <template v-if="e.years"> · 第 {{ e.years }} 个年头</template>
              <template v-else-if="e.passed_days"> · 已 {{ e.passed_days }} 天</template>
            </p>
            <p v-if="e.remind_7 || e.remind_1" class="muted sub">
              提醒：{{ e.remind_7 ? '提前 7 天' : '' }}{{ e.remind_7 && e.remind_1 ? '、' : '' }}{{ e.remind_1 ? '提前 1 天' : '' }}
            </p>
            <p v-if="e.reminder_due" class="remind-due">
              {{ e.reminder_due === 'today' ? '就是今天' : e.reminder_due === '1d' ? '明天就到了' : '一周后到' }}
            </p>
            <p v-if="e.created_by" class="muted sub">{{ evAuthor(e) }} 添加 · 你们俩都能改</p>
            <template v-if="Array.isArray(evMemories[e.uid])">
              <p v-if="!(evMemories[e.uid] as any[]).length" class="muted sub">往年这一天还没有留下记录。</p>
              <div v-for="m in (evMemories[e.uid] as any[])" :key="m.year" class="muted sub">
                <strong>{{ m.year }}</strong> · {{ m.entries.map((x: Entry) => x.content || '（图片）').join(' / ').slice(0, 60) }}
              </div>
            </template>
            <p v-else-if="evMemories[e.uid] === 'error'" class="muted sub">没加载出来，再点一次试试。</p>
          </div>
          <div class="ev-acts">
            <button class="btn btn-ghost" type="button" :aria-label="`编辑「${e.title}」`" @click="openEditEvent(e)">编辑</button>
            <div class="ev-more">
              <button
                class="btn btn-ghost ev-more-btn"
                type="button"
                :aria-expanded="evMenuUid === e.uid"
                :aria-label="`更多「${e.title}」的操作`"
                @click.stop="evMenuUid = evMenuUid === e.uid ? null : e.uid"
              >⋯</button>
              <div v-if="evMenuUid === e.uid" class="ev-menu" role="menu" aria-label="更多操作">
                <button v-if="e.repeat" type="button" role="menuitem" class="ev-menu-item" @click="evMenuUid = null; toggleEventMemories(e.uid)">
                  {{ evMemories[e.uid] ? '收起往年' : '往年' }}
                </button>
                <button type="button" role="menuitem" class="ev-menu-item danger" @click="evMenuUid = null; evConfirmUid = e.uid">删除</button>
              </div>
            </div>
          </div>
          <div v-if="evConfirmUid === e.uid" class="ev-confirm" role="alertdialog" :aria-label="`确认删除「${e.title}」`">
            <span>删除这个纪念日？不再倒数，往年的记录还在。</span>
            <span class="spacer"></span>
            <button type="button" class="link" @click="evConfirmUid = null">取消</button>
            <button type="button" class="link danger" @click="confirmRemoveEvent">删除</button>
          </div>
        </li>
      </ul>
    </section>

    <!-- 纪念日：新增 / 编辑（P-C5） -->
    <Teleport to="body">
      <div v-if="evOpen" class="ev-scrim" @click.self="closeEventDialog">
        <div class="ev-dialog" role="dialog" aria-modal="true" :aria-label="evEditingUid ? '编辑纪念日' : '添加纪念日'">
          <span class="ev-handle" aria-hidden="true" />
          <header class="ev-head">
            <h2 class="ev-h serif">{{ evEditingUid ? '编辑纪念日' : '添加纪念日' }}</h2>
            <button class="ev-x" type="button" aria-label="关闭" @click="closeEventDialog">✕</button>
          </header>
          <label class="ev-lbl" for="ev-f-title">名称</label>
          <input id="ev-f-title" v-model="evForm.title" class="field" maxlength="30" placeholder="例如：我们的周年" autocomplete="off" />
          <label class="ev-lbl" for="ev-f-date">日期</label>
          <input id="ev-f-date" v-model="evForm.date" class="field" type="date" />
          <p class="muted sub ev-hint">
            {{ evForm.calendar === 'lunar' ? '选当年公历的那一天，我们会换算成农历月日，之后每年按农历重复。' : '每年这一天都会倒数；也可以关掉「每年重复」只记这一次。' }}
          </p>
          <div class="ev-field">
            <span class="ev-lbl" id="ev-lbl-cal">日历</span>
            <div class="ev-seg" role="radiogroup" aria-labelledby="ev-lbl-cal">
              <button type="button" role="radio" :aria-checked="evForm.calendar === 'solar'" class="ev-seg-btn" :class="{ on: evForm.calendar === 'solar' }" @click="evForm.calendar = 'solar'">公历</button>
              <button type="button" role="radio" :aria-checked="evForm.calendar === 'lunar'" class="ev-seg-btn" :class="{ on: evForm.calendar === 'lunar' }" @click="evForm.calendar = 'lunar'">农历</button>
            </div>
          </div>
          <label class="ev-switch"><input v-model="evForm.repeat" type="checkbox" /><span>每年重复</span></label>
          <div class="ev-field">
            <span class="ev-lbl" id="ev-lbl-remind">提前提醒</span>
            <div class="ev-chips" role="group" aria-labelledby="ev-lbl-remind">
              <button type="button" class="ev-chip" :class="{ on: evForm.remind7 }" :aria-pressed="evForm.remind7" @click="evForm.remind7 = !evForm.remind7">提前 7 天</button>
              <button type="button" class="ev-chip" :class="{ on: evForm.remind1 }" :aria-pressed="evForm.remind1" @click="evForm.remind1 = !evForm.remind1">提前 1 天</button>
            </div>
          </div>
          <p v-if="evEditingUid" class="muted sub ev-hint">
            {{ evEditing && evEditing.created_by ? `${evAuthor(evEditing)} 添加的` : '你们共同记下的' }}，你们俩都可以改。
          </p>
          <div class="ev-foot">
            <button class="btn btn-ghost" type="button" @click="closeEventDialog">取消</button>
            <button class="btn btn-primary" type="button" :disabled="!evCanSave || evSaving" @click="saveEvent">
              {{ evSaving ? '保存中…' : evEditingUid ? '保存' : '添加' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 回忆 -->
    <InlineError v-if="!unbound && !todayErr && tab === 'memories' && tabErr.memories" :busy="loading" @retry="retryTab('memories')" />
    <section v-else-if="!unbound && !todayErr && tab === 'memories'" class="card section">
      <h2 class="t">那年今日</h2>
      <template v-if="onThisDay.years.length">
        <div v-for="y in onThisDay.years" :key="y.year" class="year">
          <p class="muted sub">{{ y.year }} 年的今天</p>
          <div v-for="m in y.items" :key="m.uid" class="mem">
            <p class="txt">{{ m.title || m.content.slice(0, 40) }}</p>
            <p class="muted sub">{{ m.author_name }}</p>
          </div>
        </div>
      </template>
      <p v-else class="muted sub">去年的今天还没有记录。</p>

      <div class="row">
        <button class="btn" type="button" @click="flipRandom">随机翻开一页</button>
      </div>
      <EntryCard v-if="randomEntry" :entry="randomEntry" @changed="flipRandom" @deleted="flipRandom" />

      <template v-if="recap">
        <h2 class="t">这个月的我们</h2>
        <div class="stats">
          <div class="stat"><span class="num">{{ recap.entry_count }}</span><span class="muted sub">条记录</span></div>
          <div class="stat"><span class="num">{{ recap.photo_count }}</span><span class="muted sub">张照片</span></div>
          <div class="stat"><span class="num">{{ recap.days_written }}</span><span class="muted sub">天写过</span></div>
          <div class="stat"><span class="num">{{ recap.wishes_done }}</span><span class="muted sub">完成小事</span></div>
        </div>
        <p v-if="recap.tags?.length" class="muted sub">高频标签：{{ recap.tags.map((t: any) => `#${t.tag}`).join(' ') }}</p>
        <p v-if="recap.locations?.length" class="muted sub">一起去过：{{ recap.locations.join('、') }}</p>
        <div v-if="recap.quote_a || recap.quote_b" class="quotes">
          <p v-if="recap.quote_a" class="quote a">{{ recap.quote_a.name }}：「{{ recap.quote_a.text }}」</p>
          <p v-if="recap.quote_b" class="quote b">{{ recap.quote_b.name }}：「{{ recap.quote_b.text }}」</p>
        </div>
        <!-- 月刊海报 -->
        <div class="row" style="align-items: center; gap: var(--sp-12); min-height: 48px">
          <button type="button" role="switch" class="sw" :aria-checked="monthWatermark" aria-label="海报显示水印" @click="monthWatermark = !monthWatermark" />
          <span class="muted sub">显示水印</span>
          <button class="btn" type="button" :disabled="monthPosterBusy" @click="makeMonthPoster">
            {{ monthPosterBusy ? '生成中…' : '生成本月海报' }}
          </button>
        </div>
      </template>

      <!-- P-C9 年度回顾 -->
      <h2 class="t">{{ currentYear }} 年度回顾</h2>
      <p v-if="yearRecapLoading" class="muted sub">正在加载…</p>
      <p v-else-if="yearRecapError" class="muted sub">
        {{ yearRecapError }}
        <button class="btn btn-ghost" type="button" @click="loadYearRecap">重试</button>
      </p>
      <template v-else-if="yearRecap">
        <div class="yr-cover">
          <p class="yr-year">{{ yearRecap.year }}</p>
          <p v-if="yearRecap.together_days != null" class="muted sub">{{ yearRecap.year }} 年里一起走过 {{ Math.min(yearRecap.together_days, 365) }} 天</p>
          <p v-else class="muted sub">我们的一年</p>
        </div>
        <!-- 12 个月柱状图 -->
        <div class="yr-chart" role="img" :aria-label="`${yearRecap.year} 年每月记录数`">
          <div v-for="m in yearRecap.months" :key="m.month" class="yr-bar-col">
            <div class="yr-bar" :style="{ height: Math.max(4, (m.count / Math.max(1, ...yearRecap.months.map((x: any) => x.count))) * 60) + 'px' }" />
            <span class="yr-bar-label">{{ m.month }}</span>
          </div>
        </div>
        <!-- 照片墙 3×3 -->
        <div v-if="yrPhotos.length" class="yr-wall">
          <div v-for="(uid, i) in yrPhotos" :key="uid" class="yr-photo-cell">
            <MediaImg :uid="uid" :alt="`照片 ${i + 1}`" :delay="i * 60" />
          </div>
        </div>
        <!-- 数字卡 -->
        <div class="stats">
          <div class="stat"><span class="num">{{ yearRecap.entry_count }}</span><span class="muted sub">条记录</span></div>
          <div class="stat"><span class="num">{{ yearRecap.photo_count }}</span><span class="muted sub">张照片</span></div>
          <div class="stat"><span class="num">{{ yearRecap.wishes_done }}</span><span class="muted sub">完成小事</span></div>
          <div class="stat"><span class="num">{{ yearRecap.question_days }}</span><span class="muted sub">一起答题</span></div>
        </div>
        <!-- 纪念日列表 -->
        <div v-if="yearRecap.events?.length" class="yr-events">
          <p class="muted sub">纪念日</p>
          <ul class="yr-event-list">
            <li v-for="(e, i) in yrEventsVisible" :key="i" class="yr-event-row">
              <span class="yr-event-title">{{ e.title }}</span>
              <span class="muted sub">{{ formatDayKeyWd(e.date) }}</span>
            </li>
          </ul>
          <button v-if="yearRecap.events.length > 5" type="button" class="btn btn-ghost yr-event-toggle" @click="yrEventsExpanded = !yrEventsExpanded">
            {{ yrEventsExpanded ? '收起' : `还有 ${yearRecap.events.length - 5} 条` }}
          </button>
        </div>
        <!-- 高频标签 -->
        <p v-if="yearRecap.tags?.length" class="muted sub">高频标签：{{ yearRecap.tags.map((t: any) => `#${t.tag}`).join(' ') }}</p>
        <!-- 两人各一句 -->
        <div v-if="yearRecap.quote_a || yearRecap.quote_b" class="quotes">
          <p v-if="yearRecap.quote_a" class="quote a">{{ yearRecap.quote_a.name }}：「{{ yearRecap.quote_a.text }}」</p>
          <p v-if="yearRecap.quote_b" class="quote b">{{ yearRecap.quote_b.name }}：「{{ yearRecap.quote_b.text }}」</p>
        </div>
        <!-- 分享图 -->
        <div class="row" style="align-items: center; gap: var(--sp-12); min-height: 48px">
          <button type="button" role="switch" class="sw" :aria-checked="showWatermark" aria-label="显示水印" @click="showWatermark = !showWatermark" />
          <span class="muted sub">显示水印</span>
          <button class="btn" type="button" :disabled="shareBusy" @click="makeShareImage">
            {{ shareBusy ? '生成中…' : '生成分享图' }}
          </button>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.section { padding: var(--sp-14); display: flex; flex-direction: column; gap: var(--sp-10); }
.solo-guide { display: flex; flex-direction: column; gap: var(--sp-6); }
.solo-guide .sg-title { font-size: var(--fs-title-2); font-weight: 700; margin: 0; }
.solo-guide .sg-acts { margin-top: var(--sp-8); flex-wrap: wrap; }
.pair { display: flex; align-items: center; gap: var(--sp-12); padding: var(--sp-14) var(--sp-16); margin-bottom: var(--sp-14); color: inherit; text-decoration: none; }
.pair-av { display: inline-flex; }
.pair-av .p2 { margin-left: -12px; }
.pair-txt { display: flex; flex-direction: column; min-width: 0; line-height: 1.4; }
.pair-names { font-size: var(--fs-title-3); font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pair-sub { font-size: var(--fs-13); }
.tabs { display: flex; gap: var(--sp-6); margin-bottom: var(--sp-14); overflow-x: auto; }
.tab { display: inline-flex; align-items: center; min-height: 44px; border: 1px solid var(--color-line); background: transparent; border-radius: 999px; padding: 0 var(--sp-14); font-size: var(--fs-13); white-space: nowrap; }
.tab.on { background: var(--color-ink); color: var(--color-paper); border-color: var(--color-ink); }
.q { font-family: var(--font-display, inherit); font-size: var(--fs-title-2); line-height: 1.45; margin: var(--sp-6) 0 var(--sp-12); }
.ans { border-left: 3px solid var(--color-a); padding: var(--sp-6) 0 var(--sp-6) var(--sp-12); margin-bottom: var(--sp-10); }
.ans.partner { border-left-color: var(--color-b); }
.ans .who { font-size: var(--fs-13); color: var(--color-ink-2); margin: 0 0 var(--sp-2); }
.ans .txt { margin: 0; white-space: pre-wrap; }
.area { width: 100%; box-sizing: border-box; min-height: 90px; padding: var(--sp-10); border: 1px solid var(--color-line); border-radius: 12px; background: transparent; color: inherit; font: inherit; line-height: 1.5; resize: none; overflow-y: auto; }
.sg-hint { margin: 0; }
.ring { width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; flex: none; }
.ring span { background: var(--color-paper); border-radius: 50%; width: 42px; height: 42px; display: grid; place-items: center; font-size: var(--fs-13); }
.wishes { list-style: none; margin: var(--sp-12) 0 0; padding: 0; }
.wish { display: flex; align-items: center; gap: var(--sp-10); padding: var(--sp-10) 0; border-bottom: 1px solid var(--color-line); }
.wish-toggle { display: grid; place-items: center; width: 44px; height: 44px; margin-left: -10px; border: 0; border-radius: 50%; background: none; cursor: pointer; flex: none; }
.wish-toggle .dot { width: 13px; height: 13px; border-radius: 50%; border: 2px solid var(--color-line-ctl); background: transparent; transition: background var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease); }
.wish-toggle:hover .dot { border-color: var(--color-a-ink); }
.wish-toggle.on .dot { background: var(--color-a); border-color: var(--color-a); }
.wish.done .name { text-decoration: line-through; color: var(--color-ink-2); }
.done-fold { margin-top: var(--sp-10); }
.fold-btn { padding-left: 0; }
.wish-confirm .ev-foot { justify-content: flex-end; gap: var(--sp-8); }
.wish-confirm .btn { min-height: 44px; min-width: 72px; }
/* 删除确认在手机上也要居中（不做成底部抽屉） */
@media (max-width: 640px) {
  .ev-scrim:has(.wish-confirm) { align-items: center; padding: var(--sp-24); }
  .wish-confirm { width: calc(100% - 48px); max-width: 360px; max-height: none; border-radius: var(--r-card); padding: var(--sp-16) var(--sp-18); }
  .wish-confirm .ev-foot .btn { flex: 1; }
}
.body .name { margin: 0; font-size: var(--fs-15); }
.events { list-style: none; margin: var(--sp-12) 0 0; padding: 0; }
.event { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: var(--sp-4) var(--sp-12); padding: var(--sp-12) 0; border-bottom: 1px solid var(--color-line); }
.event .body { min-width: 0; }
.ev-acts { grid-column: 2; display: flex; align-items: center; gap: var(--sp-2); margin-left: -10px; }
.ev-acts .btn { min-height: 44px; }
.ev-more { position: relative; }
.ev-more-btn { width: 44px; min-width: 44px; padding: 0; font-size: var(--fs-18); line-height: 1; }
.ev-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 20; min-width: 120px; padding: var(--sp-6); border-radius: var(--r-in); background: var(--color-card); box-shadow: var(--sh-pop); animation: evMenuIn 160ms var(--e-out) both; }
@keyframes evMenuIn { from { opacity: 0; transform: translateY(6px) scale(0.96); } }
.ev-menu-item { display: flex; align-items: center; width: 100%; min-height: 44px; padding: 0 var(--sp-12); border: 0; border-radius: 10px; background: none; color: var(--color-ink); font: inherit; font-size: var(--fs-body-s); text-align: left; cursor: pointer; }
.ev-menu-item:hover { background: var(--color-sunken); }
.ev-menu-item.danger { color: var(--color-danger); }
.ev-confirm { grid-column: 1 / -1; display: flex; align-items: center; gap: var(--sp-6); flex-wrap: wrap; margin: var(--sp-4) 0 0; padding: var(--sp-8) var(--sp-12); border-radius: var(--r-in); background: var(--color-danger-soft, color-mix(in srgb, var(--color-danger) 10%, transparent)); font-size: var(--fs-13); }
.ev-confirm .spacer { flex: 1 1 auto; }
.ev-dialog input[type='date'] { color-scheme: light; }
:root[data-theme='dark'] .ev-dialog input[type='date'] { color-scheme: dark; }
.ev-dialog input[type='date']::-webkit-datetime-edit { color: var(--color-ink-2); }
.ev-dialog input[type='date']::-webkit-calendar-picker-indicator { opacity: 0.8; cursor: pointer; }
@media (prefers-reduced-motion: reduce) { .ev-menu { animation: none; } }
.remind-due { margin: var(--sp-2) 0 0; font-size: var(--fs-13); font-weight: 600; color: var(--color-a-ink); }
.ev-scrim { position: fixed; inset: 0; z-index: 100; display: flex; align-items: center; justify-content: center; padding: var(--sp-24); background: var(--scrim); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); animation: evScrimIn 220ms ease both; }
@keyframes evScrimIn { from { opacity: 0; } }
.ev-dialog { position: relative; display: flex; flex-direction: column; gap: var(--sp-6); width: 440px; max-width: 100%; max-height: calc(100vh - 48px); overflow: auto; box-sizing: border-box; padding: var(--sp-18) var(--sp-20) var(--sp-20); background: var(--color-card); border-radius: var(--r-sheet); box-shadow: var(--sh-pop); animation: evDialogIn 300ms var(--e-out) both; }
@keyframes evDialogIn { from { transform: translateY(12px) scale(0.98); opacity: 0; } }
.ev-handle { display: none; width: 40px; height: 5px; border-radius: 3px; background: var(--color-line-ctl); margin: 0 auto var(--sp-6); flex: none; }
.ev-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); }
.ev-h { margin: 0; font-size: var(--fs-title-2); font-weight: 700; }
.ev-x { width: 44px; height: 44px; border: 0; background: transparent; color: var(--color-ink-2); font-size: var(--fs-body); cursor: pointer; border-radius: 999px; }
.ev-lbl { font-size: var(--fs-13); color: var(--color-ink-2); margin-top: var(--sp-6); }
.ev-hint { margin: 0 0 var(--sp-2); }
.ev-field { display: flex; flex-direction: column; gap: var(--sp-6); margin-top: var(--sp-6); }
.wide-btn { width: 100%; min-height: 48px; }
.ev-seg { display: inline-flex; padding: var(--sp-4); gap: var(--sp-2); border-radius: 999px; background: var(--color-sunken, var(--color-paper)); border: 1px solid var(--color-line); align-self: flex-start; }
.ev-seg-btn { min-height: 44px; padding: 0 var(--sp-18); border: 0; border-radius: 999px; background: transparent; color: var(--color-ink-2); font: inherit; font-size: var(--fs-body-s); cursor: pointer; }
.ev-seg-btn.on { background: var(--color-ink); color: var(--color-paper); font-weight: 600; }
.ev-switch { display: inline-flex; align-items: center; gap: var(--sp-8); min-height: 44px; cursor: pointer; }
.ev-chips { display: flex; flex-wrap: wrap; gap: var(--sp-8); }
.ev-chip { min-height: 44px; padding: 0 var(--sp-16); border-radius: 999px; border: 1px solid var(--color-line-ctl); background: var(--color-card); color: var(--color-ink-2); font: inherit; font-size: var(--fs-body-s); cursor: pointer; }
.ev-chip.on { border-color: transparent; background: var(--color-ink); color: var(--color-paper); font-weight: 600; }
.ev-foot { display: flex; justify-content: flex-end; gap: var(--sp-8); margin-top: var(--sp-14); }
@media (max-width: 640px) {
  .ev-scrim { align-items: flex-end; padding: 0; }
  .ev-dialog { width: 100%; max-height: 88vh; border-radius: var(--r-sheet) var(--r-sheet) 0 0; padding: var(--sp-10) var(--sp-18) calc(var(--sp-16) + env(safe-area-inset-bottom)); animation: evDrawerUp 300ms var(--e-out) both; }
  @keyframes evDrawerUp { from { transform: translateY(40px); opacity: 0.6; } }
  .ev-handle { display: block; }
  .ev-foot .btn { flex: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .ev-scrim, .ev-dialog { animation: none; }
}
.when { display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-2); white-space: nowrap; }
.when .sub { font-size: var(--fs-13); }
.when .big { font-size: var(--fs-15); font-weight: 700; color: var(--color-a-ink); }
.date { max-width: 160px; }
.check { margin-top: var(--sp-8); }
.year { margin-bottom: var(--sp-10); }
.mem { padding: var(--sp-6) 0; }
.mem .txt { margin: 0; }
.stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--sp-8); margin: var(--sp-10) 0; }
.stat { display: flex; flex-direction: column; align-items: center; }
.stat .num { font-size: var(--fs-22); font-weight: 700; font-family: var(--font-mono, monospace); }
.quotes { margin-top: var(--sp-8); }
.quote { font-size: var(--fs-13); padding-left: var(--sp-10); border-left: 3px solid var(--color-a); margin: var(--sp-6) 0; }
.quote.b { border-left-color: var(--color-b); }
.streak { margin: var(--sp-10) 0 0; }
.lib-actions { flex-wrap: wrap; }
.drawn { margin: var(--sp-10) 0; padding: var(--sp-14); border-radius: 14px; background: var(--color-gold-soft, var(--color-paper)); border: 1px solid var(--color-line); }
.dt { font-size: var(--fs-18); margin: 0 0 var(--sp-10); }
.cats { display: flex; gap: var(--sp-6); flex-wrap: wrap; margin: var(--sp-8) 0; }
.chipc { min-height: 44px; padding: 0 var(--sp-14); border-radius: 999px; border: 1px solid var(--color-line-ctl); background: var(--color-paper); color: var(--color-ink-2); cursor: pointer; }
.chipc.on { background: var(--color-ink); color: var(--color-paper); border-color: var(--color-ink); }

/* P-C9 年度回顾 */
.yr-cover { text-align: center; padding: var(--sp-18) 0 var(--sp-8); margin-top: var(--topbar-h); scroll-margin-top: var(--topbar-h); }
.yr-year { font-size: var(--fs-44); font-weight: 800; letter-spacing: 2px; color: var(--color-a-ink); margin: 0; line-height: 1.1; }
.yr-chart { display: flex; align-items: flex-end; gap: var(--sp-4); height: 90px; margin: var(--sp-12) 0; }
.yr-bar-col { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%; }
.yr-bar { width: 100%; min-height: 4px; border-radius: 3px 3px 0 0; background: var(--color-a); opacity: .85; }
.yr-bar-label { font-size: var(--fs-13); color: var(--color-ink-2); margin-top: var(--sp-2); }
.yr-wall { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--sp-4); margin: var(--sp-12) 0; }
.yr-photo-cell { aspect-ratio: 1; border-radius: 8px; overflow: hidden; }
.yr-photo-cell :deep(.media-box) { width: 100%; height: 100%; }
.yr-events { margin: var(--sp-8) 0; }
.yr-event-list { list-style: none; padding: 0; margin: var(--sp-4) 0; }
.yr-event-row { display: flex; justify-content: space-between; align-items: center; padding: var(--sp-4) 0; border-bottom: 1px solid var(--color-line); font-size: var(--fs-13); }
.yr-event-row:last-child { border-bottom: none; }
.yr-event-title { font-weight: 500; }
.yr-event-toggle { font-size: var(--fs-13); padding: var(--sp-4) var(--sp-8); min-height: 44px; }
.sw::before { content: ''; position: absolute; inset: -9px -3px; }
.sw { position: relative; width: 44px; height: 26px; border-radius: 999px; border: 1px solid var(--color-line-ctl); background: var(--color-sunken); cursor: pointer; flex-shrink: 0; }
.sw[aria-checked="true"] { background: var(--color-a); border-color: var(--color-a); }
.sw::after { content: ''; position: absolute; top: 2px; left: 2px; width: 20px; height: 20px; border-radius: 50%; background: #fff; transition: transform 0.15s; }
.sw[aria-checked="true"]::after { transform: translateX(18px); }
@media (min-width: 768px) {
  .yr-chart { height: 120px; }
  .yr-bar-label { font-size: var(--fs-13); }
}
</style>
