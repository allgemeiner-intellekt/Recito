import type { TextChunk } from '@shared/types';
import { lowerBound, type PositionedRun } from './model';
import type { WereadChapter } from './reader';

const INTERACTIVE =
  'a, button, input, select, textarea, summary, [role="button"], [role="link"], [contenteditable], [data-wr-role="note"]';

export class WereadScrubber {
  private dispose: () => void;

  constructor(
    chapter: WereadChapter,
    chunks: TextChunk[],
    isActive: () => boolean,
    onSeek: (index: number) => void,
  ) {
    const lines: { baseline: number; runs: PositionedRun[] }[] = [];
    for (const run of chapter.runs) {
      const line = lines.at(-1);
      if (line && Math.abs(line.baseline - run.baseline) < 3) line.runs.push(run);
      else lines.push({ baseline: run.baseline, runs: [run] });
    }
    let gesture: { x: number; y: number; id: number; moved: boolean; ended: boolean } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cancel = () => {
      gesture = null;
      clearTimeout(timer);
      timer = undefined;
    };
    const ok = (e: MouseEvent) =>
      isActive() &&
      chapter.root.isConnected &&
      e.button === 0 &&
      !(e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) &&
      e.target instanceof Element &&
      chapter.root.contains(e.target) &&
      !e.target.closest(INTERACTIVE);

    const onDown = (e: PointerEvent) => {
      cancel();
      if (ok(e))
        gesture = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false, ended: false };
    };
    const onMove = (e: PointerEvent) => {
      if (
        gesture &&
        !gesture.ended &&
        e.pointerId === gesture.id &&
        Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) > 5
      ) {
        gesture.moved = true;
      }
    };
    const onUp = (e: PointerEvent) => {
      onMove(e);
      if (gesture && e.pointerId === gesture.id) gesture.ended = true;
    };
    const onClick = (e: MouseEvent) => {
      const g = gesture;
      gesture = null;
      if (!g?.ended || g.moved || e.detail !== 1 || e.defaultPrevented || !ok(e)) return;
      const rect = chapter.root.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const low = lowerBound(lines, (l) => l.baseline < y);
      let idx = -1;
      for (const line of [lines[low], lines[low - 1]]) {
        const run = line?.runs.find(
          (r) => r.text.trim() && x >= r.x && x < r.x + r.width && y >= r.y && y <= r.y + r.height,
        );
        if (!run) continue;
        const c = chunks[lowerBound(chunks, (ch) => ch.endOffset <= run.startOffset)];
        if (c && run.startOffset >= c.startOffset) {
          idx = c.index;
          break;
        }
      }
      if (idx < 0) return;
      e.preventDefault();
      e.stopPropagation();
      timer = setTimeout(() => {
        timer = undefined;
        if (isActive() && chapter.root.isConnected && window.getSelection()?.isCollapsed !== false)
          onSeek(idx);
      }, 300);
    };

    const evs: [string, EventListener, AddEventListenerOptions | boolean][] = [
      ['pointerdown', onDown as EventListener, true],
      ['pointermove', onMove as EventListener, { capture: true, passive: true }],
      ['pointerup', onUp as EventListener, true],
      ['pointercancel', cancel, true],
      ['dblclick', cancel, true],
      ['click', onClick as EventListener, true],
    ];
    evs.forEach(([t, fn, o]) => document.addEventListener(t, fn, o));
    this.dispose = () => {
      cancel();
      evs.forEach(([t, fn]) => document.removeEventListener(t, fn, true));
    };
  }

  destroy() {
    this.dispose();
  }
}
