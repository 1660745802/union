import { describe, expect, it } from 'vitest';
import { CAPSULE_PUBLIC_REASON, COUPLE_UNBOUND_REASON, visibilityBadgeVisible, visibilityPolicy } from '../src/composables/visibility.js';

describe('visibilityPolicy', () => {
  it('已绑定、普通条目：三档都可选，保留当前选择，没有禁用理由', () => {
    const p = visibilityPolicy({ bound: true, requested: 'public', preference: 'couple' });
    expect(p.allowed).toEqual(['public', 'couple', 'private']);
    expect(p.hidden).toEqual([]);
    expect(p.locked).toEqual({});
    expect(p.effective).toBe('public');
  });

  it('未绑定：隐藏「情侣」并说明理由，couple 请求收敛为 private，public 仍可选', () => {
    const p = visibilityPolicy({ bound: false, requested: 'couple' });
    expect(p.allowed).toEqual(['public', 'private']);
    expect(p.hidden).toEqual(['couple']);
    expect(p.locked).toEqual({ couple: COUPLE_UNBOUND_REASON });
    expect(p.effective).toBe('private');

    expect(visibilityPolicy({ bound: false, requested: 'public' }).effective).toBe('public');
    // 偏好 couple 但未绑定 → 退回 private
    expect(visibilityPolicy({ bound: false }).effective).toBe('private');
    expect(visibilityPolicy({ bound: false, preference: 'public' }).effective).toBe('public');
  });

  it('胶囊（无论是否锁定）：公开永远不可选，公开请求收敛为 couple（已绑定）/ private（未绑定）', () => {
    const bound = visibilityPolicy({ bound: true, capsule: true, requested: 'public' });
    expect(bound.allowed).toEqual(['couple', 'private']);
    expect(bound.hidden).toEqual(['public']);
    expect(bound.locked).toEqual({ public: CAPSULE_PUBLIC_REASON });
    expect(bound.effective).toBe('couple');
    expect(visibilityPolicy({ bound: true, capsule: true, requested: 'private' }).effective).toBe('private');

    const unbound = visibilityPolicy({ bound: false, capsule: true, requested: 'public' });
    expect(unbound.allowed).toEqual(['private']);
    expect(unbound.hidden).toEqual(['public', 'couple']);
    expect(unbound.locked).toEqual({ couple: COUPLE_UNBOUND_REASON, public: CAPSULE_PUBLIC_REASON });
    expect(unbound.effective).toBe('private');
  });

  it('only：只保留给定档位且不额外给禁用理由（旧照片导入 / 共享安排）', () => {
    const bound = visibilityPolicy({ bound: true, only: ['couple', 'private'], requested: 'public' });
    expect(bound.allowed).toEqual(['couple', 'private']);
    expect(bound.hidden).toEqual(['public']);
    expect(bound.locked).toEqual({});
    expect(bound.effective).toBe('couple'); // 请求的 public 被隐藏，退回默认偏好 couple
    expect(visibilityPolicy({ bound: true, only: ['couple', 'private'], requested: 'public', preference: 'couple' }).effective).toBe('couple');

    const unbound = visibilityPolicy({ bound: false, only: ['couple', 'private'], requested: 'couple' });
    expect(unbound.allowed).toEqual(['private']);
    expect(unbound.hidden).toEqual(['public', 'couple']);
    expect(unbound.effective).toBe('private');
  });
});

describe('visibilityBadgeVisible', () => {
  it('自己的条目都显示；伴侣的只在 public 显示；helper 不显示', () => {
    expect(visibilityBadgeVisible({ isMine: true, visibility: 'private' })).toBe(true);
    expect(visibilityBadgeVisible({ isMine: true, visibility: 'couple' })).toBe(true);
    expect(visibilityBadgeVisible({ isMine: true, isHelper: true, visibility: 'couple' })).toBe(false);
    expect(visibilityBadgeVisible({ isMine: false, visibility: 'public' })).toBe(true);
    expect(visibilityBadgeVisible({ isMine: false, visibility: 'couple' })).toBe(false);
    expect(visibilityBadgeVisible({ isMine: false, visibility: 'private' })).toBe(false);
  });
});
