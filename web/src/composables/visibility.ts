import type { Visibility } from '../api/types.js';

export interface VisMeta {
  key: Visibility;
  label: string;
  hint: string;
  short: string;
  color: string;
}

// 三档，界面上都叫「谁能看到」：公开 / 情侣 / 私密。文案定稿见 docs/design/COPY.md，Android 与此一致。
export const VIS_META: Record<Visibility, VisMeta> = {
  public: { key: 'public', label: '公开', hint: '站里的朋友都能看到', short: '公开', color: 'var(--color-vis-public)' },
  couple: { key: 'couple', label: '情侣', hint: '只有我们俩', short: '情侣', color: 'var(--color-vis-couple)' },
  private: { key: 'private', label: '私密', hint: '只有自己', short: '私密', color: 'var(--color-vis-private)' },
};

/** 地球 / 双环 / 锁：徽标与菜单共用（24×24 描边图标） */
export const VIS_ICON: Record<Visibility, string> = {
  public: 'M12 3a9 9 0 100 18 9 9 0 000-18zm0 0c3 2.5 3 15 0 18m0-18c-3 2.5-3 15 0 18M3 12h18',
  couple: 'M9.5 15.5a4 4 0 110-8 4 4 0 010 8zm5 0a4 4 0 110-8 4 4 0 010 8z',
  private: 'M7 11h10v8H7zM9 11V8a3 3 0 016 0v3',
};

export const VIS_ORDER: Visibility[] = ['public', 'couple', 'private'];

export function visLabel(v: Visibility): string {
  return VIS_META[v]?.short ?? v;
}

// ── 可见性策略 ────────────────────────────────────────────────────────────
// 「谁能看到」的规则以前散落在 Composer / EntryCard / CalendarView / OldPhotosView / MeView 的
// 本地 computed 里（未绑定隐藏「情侣」、胶囊只能「情侣/私密」、默认值收敛），这里合成一个纯函数。
// 与 Android DefaultVisibilityPolicy / ComposerSheet.allowed 的规则一致。

export const CAPSULE_PUBLIC_REASON = '胶囊只能给 ta 或自己';
export const COUPLE_UNBOUND_REASON = '绑定情侣后才能选';

export interface VisibilityPolicyInput {
  /** 当前是否为活动情侣 */
  bound: boolean;
  /** 是否是（或正在编辑）时空胶囊；胶囊永远不能公开 */
  capsule?: boolean;
  /** 当前已选档位；不合法时会被收敛 */
  requested?: Visibility;
  /** 用户默认可见性偏好（default_visibility）；缺省 'couple' */
  preference?: Visibility;
  /** 只允许这些档位（例如旧照片导入 / 共享安排只给 couple、private） */
  only?: readonly Visibility[];
}

export interface VisibilityPolicy {
  /** 合法档位（按界面顺序） */
  allowed: Visibility[];
  /** 不进菜单的档位 */
  hidden: Visibility[];
  /** 菜单里置灰并给出理由的档位 */
  locked: Partial<Record<Visibility, string>>;
  /** 收敛后的合法可见性：requested 合法则保留，否则退回默认值 */
  effective: Visibility;
}

export function visibilityPolicy(input: VisibilityPolicyInput): VisibilityPolicy {
  const { bound, capsule = false, requested, preference, only } = input;
  const restricted = new Set<Visibility>();
  const locked: Partial<Record<Visibility, string>> = {};
  if (!bound) {
    restricted.add('couple');
    locked.couple = COUPLE_UNBOUND_REASON;
  }
  if (capsule) {
    restricted.add('public');
    locked.public = CAPSULE_PUBLIC_REASON;
  }
  if (only) {
    for (const v of VIS_ORDER) if (!only.includes(v)) restricted.add(v);
  }
  const hidden = VIS_ORDER.filter((v) => restricted.has(v));
  const allowed = VIS_ORDER.filter((v) => !restricted.has(v));
  const fallback = (): Visibility => {
    let d: Visibility = preference ?? 'couple';
    if (allowed.includes(d)) return d;
    if (capsule && allowed.includes('couple')) return 'couple';
    if (allowed.includes('private')) return 'private';
    return allowed[0] ?? 'private';
  };
  const effective = requested && allowed.includes(requested) ? requested : fallback();
  return { allowed, hidden, locked, effective };
}

/** 卡片上的可见性徽标：自己的条目都显示；伴侣的条目只在比「情侣」更广（public）时显示；helper 不显示。 */
export function visibilityBadgeVisible(input: { isMine: boolean; isHelper?: boolean; visibility: Visibility }): boolean {
  if (input.isHelper) return false;
  if (input.isMine) return true;
  return input.visibility !== 'couple' && input.visibility !== 'private';
}
