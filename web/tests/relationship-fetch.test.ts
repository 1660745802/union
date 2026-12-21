import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const calls: string[] = [];
let resolveNext: ((v: unknown) => void) | null = null;
let rejectNext: ((e: unknown) => void) | null = null;

vi.mock('../src/api/client.js', () => ({
  apiGet: (path: string) => {
    calls.push(path);
    return new Promise((resolve, reject) => {
      resolveNext = resolve as (v: unknown) => void;
      rejectNext = reject as (e: unknown) => void;
    });
  },
  apiPost: () => Promise.resolve({}),
  apiPatch: () => Promise.resolve({}),
  apiDelete: () => Promise.resolve({}),
}));

const { refreshToday, useRelationship, resetRelationshipState } = await import('../src/composables/relationship.js');
const { applyCoupleState, useCouple } = await import('../src/composables/couple.js');

function todayPayload(bound: boolean) {
  return {
    bound,
    partner: null,
    partner_name: null,
    together: null,
    next_event: null,
    question: null,
    partner_latest: null,
    on_this_day: 0,
    recorded_days: 1,
    greetings: { me: { morning_at: null, night_at: null }, partner: null },
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  resetRelationshipState();
  applyCoupleState(null);
  calls.length = 0;
  resolveNext = null;
  rejectNext = null;
});

describe('共享取数', () => {
  it('同一时刻多个组件只发一次 /today', async () => {
    const p1 = refreshToday();
    const p2 = refreshToday();
    expect(calls).toEqual(['/today']);
    resolveNext!(todayPayload(true));
    await expect(Promise.all([p1, p2])).resolves.toEqual([true, true]);
    expect(useRelationship().today.value?.bound).toBe(true);
  });

  it('刷新失败时返回 false、保留旧数据（失败 ≠ 未绑定）', async () => {
    const first = refreshToday();
    resolveNext!(todayPayload(true));
    await expect(first).resolves.toBe(true);

    const second = refreshToday();
    rejectNext!(new Error('offline'));
    await expect(second).resolves.toBe(false);
    const rel = useRelationship();
    expect(rel.todayFailed.value).toBe(true);
    expect(rel.today.value?.bound).toBe(true); // 旧数据还在
  });

  it('换账号（auth.user.uid 变化）会清空共享的 today 数据', async () => {
    const { useAuthStore } = await import('../src/stores/auth.js');
    const auth = useAuthStore();
    const first = refreshToday();
    resolveNext!(todayPayload(true));
    await first;
    const rel = useRelationship();
    expect(rel.today.value?.bound).toBe(true);
    auth.user = { uid: 'u2' } as never;
    await Promise.resolve();
    expect(rel.today.value).toBeNull();
  });
});

describe('couple 共享状态', () => {
  it('applyCoupleState 让所有 useCouple() 调用方看到同一份最新结果', () => {
    applyCoupleState({
      status: 'active',
      couple: {
        uid: 'c1',
        partner: { uid: 'u2', username: 'bob', nickname: 'Bob', avatar_attachment_uid: null } as never,
        requested_by_me: false,
        start_date: '2026-01-01',
        unbind_requested_by_me: false,
        unbind_requested_at: null,
        created_at: 1,
        accepted_at: 2,
      },
      history_count: 0,
    });
    expect(useCouple().bound.value).toBe(true);
  });

  it('applyCoupleState 之后，之前发出的 /couple 回包不会覆盖新状态', async () => {
    const { useCouple: uc } = await import('../src/composables/couple.js');
    const c = uc();
    const pending = c.refresh();
    applyCoupleState({
      status: 'none',
      couple: null,
      history_count: 0,
    });
    resolveNext!({
      status: 'active',
      couple: null,
      history_count: 0,
    });
    await pending;
    expect(c.state.value?.status).toBe('none');
  });
});
