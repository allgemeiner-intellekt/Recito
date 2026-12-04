import { useEffect } from 'react';
import { getSettings } from './storage';
import { normalizeSettings } from './settings-model';
import { applyTheme, watchTheme } from './theme';
import type { AppSettings } from './types';

const SETTINGS_KEY = 'ir-settings';

export function useTheme(): void {
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    const apply = ({ theme, ink }: AppSettings) => {
      applyTheme(theme, ink);
      cleanup?.();
      cleanup = watchTheme(theme, () => applyTheme(theme, ink));
    };
    getSettings().then(apply);

    const handler = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if (changes[SETTINGS_KEY]?.newValue) apply(normalizeSettings(changes[SETTINGS_KEY].newValue));
    };
    chrome.storage.onChanged.addListener(handler);

    return () => {
      cleanup?.();
      chrome.storage.onChanged.removeListener(handler);
    };
  }, []);
}
