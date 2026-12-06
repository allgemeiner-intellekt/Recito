import type { TextChunk } from '@shared/types';
import { chunkSpans, type HighlightManager } from './highlight-manager';

const INTERACTIVE = 'a, button, input, select, textarea, [role="button"], [role="link"]';

function caretAt(x: number, y: number): { node: Text; offset: number } | null {
  if ('caretPositionFromPoint' in document) {
    const p = document.caretPositionFromPoint(x, y);
    if (p?.offsetNode instanceof Text) return { node: p.offsetNode, offset: p.offset };
  }
  if ('caretRangeFromPoint' in document) {
    const r = document.caretRangeFromPoint(x, y);
    if (r?.startContainer instanceof Text) return { node: r.startContainer, offset: r.startOffset };
  }
  return null;
}

export function createTextScrubber(
  hl: HighlightManager,
  chunks: TextChunk[],
  isActive: () => boolean,
  onSeek: (index: number) => void,
  onOutside?: (offset: number) => void,
): () => void {
  const nodeMap = new WeakMap(hl.getEntries().map((e) => [e.node, e]));
  const spansCache = new Map<TextChunk, [number, number][]>();
  let hovered = -1;
  let raf = 0;

  const spansOf = (c: TextChunk) => {
    let s = spansCache.get(c);
    if (!s) spansCache.set(c, (s = chunkSpans(c, hl.getFullText())));
    return s;
  };
  const offsetAt = (x: number, y: number) => {
    const c = caretAt(x, y);
    const e = c && nodeMap.get(c.node);
    return e ? e.globalStart + c!.offset : -1;
  };
  const chunkAt = (off: number) =>
    off < 0
      ? -1
      : (chunks.find(
          (c) =>
            off >= c.startOffset &&
            off < c.endOffset &&
            spansOf(c).some(([s, e]) => off >= s && off < e),
        )?.index ?? -1);
  const clearHover = () => {
    if (hovered < 0) return;
    hl.clearScrubHover();
    document.documentElement.classList.remove('ir-scrub-active');
    hovered = -1;
  };

  const onMove = (e: MouseEvent) => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const idx = isActive() ? chunkAt(offsetAt(e.clientX, e.clientY)) : -1;
      if (idx < 0) return clearHover();
      if (idx === hovered) return;
      hovered = idx;
      if (chunks[idx]) {
        hl.highlightScrubHover(spansOf(chunks[idx]));
        document.documentElement.classList.add('ir-scrub-active');
      }
    });
  };
  const onClick = (e: MouseEvent) => {
    if (!isActive() || e.defaultPrevented || (e.target as Element | null)?.closest(INTERACTIVE))
      return;
    const off = offsetAt(e.clientX, e.clientY);
    const idx = chunkAt(off);
    if (idx < 0) {
      if (off >= 0) onOutside?.(off);
      return;
    }
    e.preventDefault();
    clearHover();
    onSeek(idx);
  };

  document.addEventListener('mousemove', onMove, { passive: true });
  document.addEventListener('click', onClick, true);
  return () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('click', onClick, true);
    cancelAnimationFrame(raf);
    clearHover();
  };
}
