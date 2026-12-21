import { computed, ref } from 'vue';
import { apiGet } from '../api/client.js';
import type { CoupleState } from '../api/types.js';

// 全局共享的情侣状态：发布器、日历、引导共用一份，避免各自请求。
const state = ref<CoupleState | null>(null);
let inflight: Promise<void> | null = null;

export function useCouple() {
  async function refresh(): Promise<void> {
    if (!inflight) {
      inflight = apiGet<CoupleState>('/couple')
        .then((c) => {
          state.value = c;
        })
        .catch(() => {
          /* 失败时保持 null：按「未绑定」处理，服务端仍会兜底 */
        })
        .finally(() => {
          inflight = null;
        });
    }
    return inflight;
  }
  const bound = computed(() => state.value?.status === 'active');
  const partner = computed(() => state.value?.couple?.partner ?? null);
  return { state, bound, partner, refresh, loaded: computed(() => state.value !== null) };
}
