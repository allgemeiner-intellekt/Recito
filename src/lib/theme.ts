import type { InkColor, ThemeMode } from './types';

export function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') {
    if (typeof window === 'undefined') return 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return mode;
}

export function applyTheme(mode: ThemeMode, ink: InkColor): void {
  document.documentElement.dataset.theme = resolveTheme(mode);
  document.documentElement.dataset.ink = ink;
  document.body.style.opacity = '1';
}

export function watchTheme(mode: ThemeMode, callback: () => void): () => void {
  if (mode !== 'system' || typeof window === 'undefined') return () => {};
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  mql.addEventListener('change', callback);
  return () => mql.removeEventListener('change', callback);
}
