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
