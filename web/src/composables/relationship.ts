import { computed, ref, watch } from 'vue';
import { apiGet } from '../api/client.js';
import { applyCoupleState, useCouple } from './couple.js';
import { useAuthStore } from '../stores/auth.js';
import type { CoupleState, Entry, UserBrief } from '../api/types.js';
// 关系模块：/today + /couple 的唯一取数处，以及单人模式与「失败 ≠ 未绑定」的唯一判据。
// 之前 HomeHero / TodayMiniCards / RitualsView 各自 fetch 一份 /today、各写一套 solo 逻辑。
export interface TodayEvent {
  uid: string;
  title: string;
  date: string;
  days_left: number | null;
}
export interface GreetingDay {
  morning_at: number | null;
  night_at: number | null;
}
export interface TodayQuestion {
  text: string;
  answered: boolean;
  partner_answered: boolean;
  revealed: boolean;
}
/** 与 server TodaySummary 同形（GET /today）。 */
export interface TodayData {
  bound: boolean;
  partner: UserBrief | null;
  partner_name: string | null;
  together: { days: number; day_number: number; start_date: string | null } | null;
  next_event: TodayEvent | null;
  question: TodayQuestion | null;
  partner_latest: Entry | null;
  on_this_day: number;
  recorded_days: number;
  greetings: { me: GreetingDay; partner: GreetingDay | null };
}
export type RelationshipStatus =
  | 'loading'
  | 'failed'
  | 'bound'
  | 'pending-in'
  | 'pending-out'
  | 'unbound'
  | 'solo';
/** 单人模式落盘的键：按账号分开存；旧的全局键在首次读取时丢弃。 */
export function soloStorageKey(uid: string | null | undefined): string | null {
  return uid ? `union.solo_mode.${uid}` : null;
}
/**
 * 单人模式：本地意图（刚点了「先自己用」，PATCH 还没回来或失败）优先，
 * 否则以账号里的 solo_mode 为准（跨设备）。PATCH 成功后本地意图会被服务端值覆盖。
 */
export function resolveSolo(accountSolo: boolean | undefined, localSolo: boolean): boolean {
  return localSolo || accountSolo === true;
}
/**
 * 首页英雄区的六态推导（纯函数）。
 * 关键规则：`failed` 与 `unbound` 不是一回事——拿不到 /today 时不算「没绑定」，
 * 只有真的拿到 `bound: false` 才落到未绑定/单人模式。
 * couple 是绑定/解绑 mutation 后最先更新的那份状态，优先于可能过期的 today.bound。
 */
export function relationshipStatus(input: {
  failed: boolean;
  today: TodayData | null;
  couple: CoupleState | null;
  solo: boolean;
}): RelationshipStatus {
  const { failed, today, couple, solo } = input;
  if (!today) return failed ? 'failed' : 'loading';
  const coupleStatus = couple?.status;
  if (coupleStatus === 'active') return 'bound';
  if (today.bound && coupleStatus !== 'none') return 'bound';
  const c = couple?.couple;
  if (coupleStatus === 'pending' && c) {
    return c.requested_by_me ? 'pending-out' : 'pending-in';
  }
  return solo ? 'solo' : 'unbound';
}
// —— 共享状态：一份 /today，多处复用（按账号隔离：换账号/登出时清空） ——
const today = ref<TodayData | null>(null);
const todayFailed = ref(false);
let inflight: Promise<boolean> | null = null;
let accountUid: string | null | undefined;

function resetRelationship(): void {
  today.value = null;
  todayFailed.value = false;
  inflight = null;
}
function bindAccount(uid: string | null | undefined): void {
  if (uid === accountUid) return;
  accountUid = uid;
  resetRelationship();
  applyCoupleState(null);
}
/** 取（或复用在途的）/today。失败时保留上一次的数据并返回 false；成功返回 true。 */
export function refreshToday(): Promise<boolean> {
  if (!inflight) {
    inflight = apiGet<TodayData>('/today')
      .then((t) => {
        today.value = t;
        todayFailed.value = false;
        return true;
      })
      .catch(() => {
        todayFailed.value = true;
        return false;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}
/** 测试与登出清理用：归零共享的 today 状态。 */
export function resetRelationshipState(): void {
  resetRelationship();
  accountUid = undefined;
}
function readSolo(uid: string | null | undefined): boolean {
  try {
    localStorage.removeItem('union.solo_mode'); // 旧全局键：一次性清理
  } catch {
    /* 存储不可用时忽略 */
  }
  try {
    const k = soloStorageKey(uid);
    return k ? localStorage.getItem(k) === '1' : false;
  } catch {
    return false;
  }
}
function writeSolo(uid: string | null | undefined, v: boolean): void {
  try {
    const k = soloStorageKey(uid);
    if (!k) return;
    if (v) localStorage.setItem(k, '1');
    else localStorage.removeItem(k);
  } catch {
    /* 隐私模式下忽略 */
  }
}
export function useRelationship() {
  const auth = useAuthStore();
  const coupleApi = useCouple();
  bindAccount(auth.user?.uid);
  const localSolo = ref(readSolo(auth.user?.uid));
  watch(
    () => auth.user?.uid,
    (uid) => {
      bindAccount(uid);
      localSolo.value = readSolo(uid);
    },
  );
  const solo = computed(() => resolveSolo(auth.user?.solo_mode, localSolo.value));
  let soloSeq = 0;
  function setSolo(v: boolean): void {
    localSolo.value = v;
    writeSolo(auth.user?.uid, v);
    if (!auth.user) return;
    const seq = ++soloSeq;
    void auth
      .patchMe({ solo_mode: v })
      .then(() => {
        if (seq !== soloSeq) return; // 过期的回包不覆盖更新的选择
        const confirmed = auth.user?.solo_mode;
        if (confirmed === v) localSolo.value = confirmed;
      })
      .catch(() => {
        /* PATCH 失败：保留本地意图，等下次成功再对齐 */
      });
  }
  const status = computed<RelationshipStatus>(() =>
    relationshipStatus({
      failed: todayFailed.value,
      today: today.value,
      couple: coupleApi.state.value,
      solo: solo.value,
    }),
  );
  /** /today 与 /couple 一起刷新；返回 /today 是否成功（调用方各自决定失败怎么展示）。 */
  async function refresh(): Promise<boolean> {
    const [ok] = await Promise.all([refreshToday(), coupleApi.refresh()]);
    return ok;
  }
  return {
    today,
    todayFailed,
    refreshToday,
    refresh,
    couple: coupleApi.state,
    coupleBound: coupleApi.bound,
    couplePartner: coupleApi.partner,
    refreshCouple: coupleApi.refresh,
    solo,
    setSolo,
    status,
  };
}
