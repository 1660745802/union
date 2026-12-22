import { onBeforeUnmount, ref, watch, type Ref } from 'vue';
import { apiBlob } from '../api/client.js';

// 附件需要 Authorization，<img src> 带不了，所以 fetch 成 blob 再给 objectURL。
// 缓存按 uid：仍被组件使用的不会被回收；没人用的最多留 MAX_IDLE 张，超出按最旧先 revoke。
const MAX_IDLE = 100;
const MAX_PARALLEL = 6;

interface Slot {
  url: string;
  refs: number;
}
const slots = new Map<string, Slot>(); // Map 保持插入顺序，用作 LRU
const inflight = new Map<string, Promise<string>>();
let running = 0;
const waiting: Array<() => void> = [];

function acquireTurn(): Promise<void> {
  if (running < MAX_PARALLEL) {
    running++;
    return Promise.resolve();
  }
  return new Promise((resolve) => waiting.push(() => { running++; resolve(); }));
}
function releaseTurn(): void {
  running--;
  waiting.shift()?.();
}
function trimIdle(): void {
  let idle = 0;
  for (const s of slots.values()) if (s.refs === 0) idle++;
  if (idle <= MAX_IDLE) return;
  for (const [uid, s] of slots) {
    if (idle <= MAX_IDLE) break;
    if (s.refs === 0) {
      URL.revokeObjectURL(s.url);
      slots.delete(uid);
      idle--;
    }
  }
}
function load(uid: string): Promise<string> {
  const hit = slots.get(uid);
  if (hit) {
    slots.delete(uid); // 刷新 LRU 位置
    slots.set(uid, hit);
    return Promise.resolve(hit.url);
  }
  let p = inflight.get(uid);
  if (!p) {
    p = (async () => {
      await acquireTurn();
      try {
        const url = URL.createObjectURL(await apiBlob(`/attachments/${uid}`));
        slots.set(uid, { url, refs: 0 });
        return url;
      } finally {
        releaseTurn();
        inflight.delete(uid);
      }
    })();
    inflight.set(uid, p);
  }
  return p;
}

/** 退出登录或会话失效时彻底清空所有私有附件的 ObjectURL 缓存。 */
export function clearMediaCache(): void {
  for (const s of slots.values()) URL.revokeObjectURL(s.url);
  slots.clear();
  inflight.clear();
}

/** 响应式地拿到某个附件的 objectURL；失败时 state='error'，由调用方显示占位。 */
export function useMediaUrl(uid: Ref<string>) {
  const url = ref<string | null>(null);
  const state = ref<'loading' | 'ready' | 'error'>('loading');
  let held: string | null = null;
  let unmounted = false;
  function release(): void {
    if (held) {
      const s = slots.get(held);
      if (s) s.refs = Math.max(0, s.refs - 1);
      held = null;
      trimIdle();
    }
  }
  async function run(): Promise<void> {
    release();
    url.value = null;
    state.value = 'loading';
    const id = uid.value;
    try {
      const u = await load(id);
      if (unmounted || id !== uid.value) {
        trimIdle();
        return; // 组件已卸载或 uid 已变
      }
      const s = slots.get(id);
      if (!s) throw new Error('evicted');
      s.refs++;
      held = id;
      url.value = u;
      state.value = 'ready';
    } catch {
      if (!unmounted && id === uid.value) state.value = 'error';
    }
  }
  watch(uid, run, { immediate: true });
  onBeforeUnmount(() => {
    unmounted = true;
    release();
  });
  return { url, state, retry: run };
}
