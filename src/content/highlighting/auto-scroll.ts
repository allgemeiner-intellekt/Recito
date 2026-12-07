const MANUAL_SCROLL_PAUSE_MS = 5000;
let enabled = true;
let paused = false;
let pauseTimer: ReturnType<typeof setTimeout> | null = null;

function onManualScroll(): void {
  if (!enabled) return;
  paused = true;
  if (pauseTimer !== null) clearTimeout(pauseTimer);
  pauseTimer = setTimeout(() => {
    paused = false;
    pauseTimer = null;
  }, MANUAL_SCROLL_PAUSE_MS);
}

export function initAutoScroll(): void {
  destroyAutoScroll();
  enabled = true;
  window.addEventListener('wheel', onManualScroll, { passive: true });
  window.addEventListener('touchmove', onManualScroll, { passive: true });
}

export const scrollToHighlight = (range: Range): void => {
  if (enabled && !paused) scrollToHighlightRect(range.getBoundingClientRect());
};

export function scrollToHighlightRect(
  rect: Pick<DOMRect, 'top' | 'bottom' | 'height' | 'width'>,
): void {
  if (!enabled || paused || !rect || (rect.width === 0 && rect.height === 0)) return;
  const h = window.innerHeight;
  if (rect.top >= h * 0.2 && rect.bottom <= h * 0.8) return;
  window.scrollTo({ top: window.scrollY + rect.top - h / 2 + rect.height / 2, behavior: 'smooth' });
}

export function destroyAutoScroll(): void {
  window.removeEventListener('wheel', onManualScroll);
  window.removeEventListener('touchmove', onManualScroll);
  if (pauseTimer !== null) {
    clearTimeout(pauseTimer);
    pauseTimer = null;
  }
  paused = false;
  enabled = false;
}
