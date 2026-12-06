import { useEffect } from 'react';
import { getSettings } from './storage';
import { normalizeSettings } from './settings-model';
import type { InkColor, ThemeMode } from './types';

export function applyTheme(
  mode: ThemeMode,
  ink: InkColor,
  target = document.documentElement,
): void {
  target.dataset.theme = mode;
  target.dataset.ink = ink;
  if (target === document.documentElement) document.body.style.opacity = '1';
}

export function useTheme(): void {
  useEffect(() => {
    void getSettings().then((s) => applyTheme(s.theme, s.ink));
    const onChange = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes['ir-settings']?.newValue) {
        const s = normalizeSettings(changes['ir-settings'].newValue);
        applyTheme(s.theme, s.ink);
      }
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);
}
