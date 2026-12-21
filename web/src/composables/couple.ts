import { computed, ref } from 'vue';
import { apiGet } from '../api/client.js';
import type { CoupleState } from '../api/types.js';

// 全局共享的情侣状态：发布器、日历、引导共用一份，避免各自请求。
const state = ref<CoupleState | null>(null);
let inflight: Promise<void> | null = null;
// applyCoupleState 之后，之前发出的 /couple 回包就过期了，不能再覆盖新状态。
let generation = 0;

export function useCouple() {
  async function refresh(): Promise<void> {
    if (!inflight) {
      const gen = generation;
      const p: Promise<void> = apiGet<CoupleState>('/couple')
        .then((c) => {
          if (gen === generation) state.value = c;
        })
        .catch(() => {
          /* 失败时保留上一次的状态；服务端仍会兜底 */
        })
        .finally(() => {
          if (inflight === p) inflight = null;
        });
      inflight = p;
    }
    return inflight;
  }
  const bound = computed(() => state.value?.status === 'active');
  const partner = computed(() => state.value?.couple?.partner ?? null);
  return { state, bound, partner, refresh, loaded: computed(() => state.value !== null) };
}

// 自己发了绑定/解绑请求后把结果同步进共享状态，避免回到首页/仪式页时还读到旧值。
export function applyCoupleState(c: CoupleState | null): void {
  generation++;
  inflight = null;
  state.value = c;
}
