import React from 'react';
import { createRoot } from 'react-dom/client';
import { FloatingToolbar } from './player/FloatingToolbar';
import styles from '@shared/design.css?inline';
import { getSettings } from '@shared/storage';
import { applyTheme } from '@shared/theme';

const ROOT_ID = 'recito-root';

export function mountToolbar(): void {
  if (document.getElementById(ROOT_ID)) return;
  const host = Object.assign(document.createElement('div'), { id: ROOT_ID });
  Object.assign(host.style, {
    position: 'fixed',
    inset: '0 auto auto 0',
    width: '0',
    height: '0',
    overflow: 'visible',
    zIndex: '2147483647',
    pointerEvents: 'none',
  });
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  const styleEl = Object.assign(document.createElement('style'), { textContent: styles });
  const container = Object.assign(document.createElement('div'), { className: 'rp-root' });
  container.style.pointerEvents = 'auto';
  shadow.append(styleEl, container);

  const sync = () => void getSettings().then((s) => applyTheme(s.theme, s.ink, container));
  sync();
  chrome.storage.onChanged.addListener((c) => {
    if (c['ir-settings']) sync();
  });

  createRoot(container).render(<FloatingToolbar />);
}
