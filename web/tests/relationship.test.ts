import { describe, expect, it } from 'vitest';
import { relationshipStatus, resolveSolo, soloStorageKey, type TodayData } from '../src/composables/relationship.js';
import type { CoupleState } from '../src/api/types.js';

function today(patch: Partial<TodayData> = {}): TodayData {
  return {
    bound: false,
    partner: null,
    partner_name: null,
    together: null,
    next_event: null,
    question: null,
    partner_latest: null,
    on_this_day: 0,
    recorded_days: 3,
    greetings: { me: { morning_at: null, night_at: null }, partner: null },
    ...patch,
  };
}

function couple(patch: Partial<CoupleState> = {}): CoupleState {
  return { status: 'none', couple: null, history_count: 0, ...patch };
}

function coupleWith(status: CoupleState['status'], requestedByMe: boolean): CoupleState {
  return couple({
    status,
    couple: {
      uid: 'c1',
      partner: { uid: 'u2', username: 'bob', nickname: 'Bob', avatar_attachment_uid: null } as never,
      requested_by_me: requestedByMe,
      start_date: null,
      unbind_requested_by_me: false,
      unbind_requested_at: null,
      created_at: 1,
      accepted_at: null,
    },
  });
}

describe('relationshipStatus', () => {
  it('拿不到 /today 时是 failed，不是 unbound（取失败 ≠ 未绑定）', () => {
    expect(relationshipStatus({ failed: true, today: null, couple: null, solo: false })).toBe('failed');
    expect(relationshipStatus({ failed: true, today: null, couple: null, solo: true })).toBe('failed');
  });

  it('首次加载（无数据、未失败）是 loading', () => {
    expect(relationshipStatus({ failed: false, today: null, couple: null, solo: false })).toBe('loading');
  });

  it('刷新失败但已有旧数据时继续显示旧数据，不退回错误态', () => {
    expect(relationshipStatus({ failed: true, today: today({ bound: true }), couple: null, solo: false })).toBe('bound');
  });

  it('已绑定优先于其它一切', () => {
    expect(relationshipStatus({ failed: false, today: today({ bound: true }), couple: coupleWith('pending', false), solo: true })).toBe('bound');
  });

  it('待接受（对方发起）与已发出邀请按 requested_by_me 区分', () => {
    expect(relationshipStatus({ failed: false, today: today(), couple: coupleWith('pending', false), solo: false })).toBe('pending-in');
    expect(relationshipStatus({ failed: false, today: today(), couple: coupleWith('pending', true), solo: false })).toBe('pending-out');
  });

  it('真的拿到 bound: false 才落到 unbound / solo', () => {
    expect(relationshipStatus({ failed: false, today: today(), couple: couple(), solo: false })).toBe('unbound');
    expect(relationshipStatus({ failed: false, today: today(), couple: couple(), solo: true })).toBe('solo');
  });

  it('couple 取失败（null）不影响已绑定/未绑定的判断', () => {
    expect(relationshipStatus({ failed: false, today: today({ bound: true }), couple: null, solo: false })).toBe('bound');
    expect(relationshipStatus({ failed: false, today: today(), couple: null, solo: false })).toBe('unbound');
  });

  it('couple 刚接受请求（active）时，即使 /today 还是旧的 bound:false 也显示 bound', () => {
    expect(relationshipStatus({ failed: false, today: today(), couple: coupleWith('active', false), solo: true })).toBe('bound');
  });

  it('couple 刚解绑（none）时，即使 /today 还是旧的 bound:true 也不显示 bound', () => {
    expect(relationshipStatus({ failed: false, today: today({ bound: true }), couple: couple(), solo: false })).toBe('unbound');
  });
});

describe('solo 规则', () => {
  it('本地意图优先（PATCH 还没回来/失败时点了「先自己用」也算数），否则以账号为准', () => {
    expect(resolveSolo(false, true)).toBe(true);
    expect(resolveSolo(true, false)).toBe(true);
    expect(resolveSolo(false, false)).toBe(false);
    expect(resolveSolo(undefined, true)).toBe(true);
    expect(resolveSolo(undefined, false)).toBe(false);
  });

  it('本地标记按账号分开，未登录不落盘', () => {
    expect(soloStorageKey('u1')).toBe('union.solo_mode.u1');
    expect(soloStorageKey(null)).toBeNull();
    expect(soloStorageKey(undefined)).toBeNull();
  });
});
