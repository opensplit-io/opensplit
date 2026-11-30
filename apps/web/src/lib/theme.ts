export type Theme = 'light' | 'dark' | 'system';

const KEY = 'os-theme';

/** Dark by default: banana yellow on black, like the app icon. Light and System stay available. */
export const DEFAULT_THEME: Theme = 'dark';

export function getTheme(): Theme {
  const value = localStorage.getItem(KEY);
  return value === 'light' || value === 'dark' || value === 'system' ? value : DEFAULT_THEME;
}

export function applyTheme(theme: Theme): void {
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

export function setTheme(theme: Theme): void {
  localStorage.setItem(KEY, theme);
  applyTheme(theme);
}

/** Follow the system setting while the theme is "system". */
export function watchSystemTheme(): () => void {
  const media = matchMedia('(prefers-color-scheme: dark)');
  const listener = () => {
    if (getTheme() === 'system') applyTheme('system');
  };
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}
