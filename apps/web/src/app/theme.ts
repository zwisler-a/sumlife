/**
 * Light/dark theme (ADR-0073). The choice is per device (localStorage), default "light".
 * "system" follows prefers-color-scheme live. The effective theme is set as data-theme on <html>
 * (theme.css) and as the browser's theme-color.
 */
export type ThemeChoice = 'light' | 'dark' | 'system';
export const THEME_CHOICES: readonly ThemeChoice[] = ['light', 'dark', 'system'];

const STORAGE_KEY = 'sumlife.theme';
const THEME_COLOR: Record<'light' | 'dark', string> = { light: '#f4f6f8', dark: '#111418' };

export function readThemeChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch {
    // storage blocked: fall through to the default
  }
  return 'light';
}

function systemDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

export function effectiveTheme(choice: ThemeChoice): 'light' | 'dark' {
  if (choice === 'system') return systemDark() ? 'dark' : 'light';
  return choice;
}

export function applyTheme(choice: ThemeChoice = readThemeChoice()): void {
  const theme = effectiveTheme(choice);
  document.documentElement.dataset.theme = theme;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
  }
  meta.content = THEME_COLOR[theme];
}

export function saveThemeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // not persisted; still applied for this session
  }
  applyTheme(choice);
}

/** Applies the stored theme and keeps "system" in sync with the OS setting. Call once at start. */
export function initTheme(): void {
  applyTheme();
  if (typeof matchMedia !== 'function') return;
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (readThemeChoice() === 'system') applyTheme('system');
  });
}
