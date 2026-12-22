const THEME_COLOR_LIGHT = '#f6f1e7';
const THEME_COLOR_DARK = '#17161a';

export type ThemePref = 'system' | 'light' | 'dark';

export function resolveEffectiveTheme(pref: ThemePref): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function readStoredThemePref(): ThemePref {
  try {
    const v = window.localStorage.getItem('union.theme');
    return v === 'dark' || v === 'light' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function applyThemeDom(effective: 'light' | 'dark'): void {
  if (effective === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', effective === 'dark' ? THEME_COLOR_DARK : THEME_COLOR_LIGHT);
}

export function applyStoredTheme(): 'light' | 'dark' {
  const eff = resolveEffectiveTheme(readStoredThemePref());
  applyThemeDom(eff);
  return eff;
}

export function saveAndApplyThemePref(pref: ThemePref): 'light' | 'dark' {
  const eff = resolveEffectiveTheme(pref);
  applyThemeDom(eff);
  try {
    if (pref === 'system') window.localStorage.removeItem('union.theme');
    else window.localStorage.setItem('union.theme', pref);
  } catch {
    // ignore storage quota / privacy mode errors
  }
  return eff;
}
