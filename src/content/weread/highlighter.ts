import type { ResolvedHighlightSettings } from '@shared/types';
import { scrollToHighlightRect } from '../highlighting/auto-scroll';
import { lowerBound } from './model';
import type { WereadChapter } from './reader';

export class WereadHighlighter {
  private overlay = Object.assign(document.createElement('div'), {
    className: 'recito-weread-highlights',
  });
  private word = Object.assign(document.createElement('div'), { className: 'recito-weread-word' });
  private sentence = Object.assign(document.createElement('div'), {
    className: 'recito-weread-sentence',
  });
  private observer: MutationObserver;
  private lastWord = '';
  private lastSent = '';
  private lastLine = -Infinity;
  private origPos: string;
  private invalidate: () => void;
  private dead = false;

  constructor(
    private chapter: WereadChapter,
    private settings: ResolvedHighlightSettings,
    onInvalidated: () => void,
  ) {
    this.origPos = chapter.root.style.position;
    if (getComputedStyle(chapter.root).position === 'static')
      chapter.root.style.position = 'relative';
    this.overlay.setAttribute('aria-hidden', 'true');
    Object.assign(this.overlay.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      zIndex: '5',
    });
    this.overlay.append(this.sentence, this.word);
    chapter.root.appendChild(this.overlay);

    const canvas = chapter.root.querySelector('.wr_canvasContainer');
    const reader = chapter.root.closest('.readerChapterContent');
    const title = reader?.querySelector('.chapterTitle');
    const url = location.href;
    this.invalidate = () => {
      if (this.dead) return;
      this.dead = true;
      this.observer.disconnect();
      window.removeEventListener('resize', this.invalidate);
      this.clearAll();
      onInvalidated();
    };
    this.observer = new MutationObserver((recs) => {
      if (
        !chapter.root.isConnected ||
        location.href !== url ||
        chapter.root.querySelector('.wr_canvasContainer') !== canvas ||
        reader?.querySelector('.chapterTitle') !== title ||
        recs.some((r) => canvas?.contains(r.target) || title?.contains(r.target))
      ) {
        this.invalidate();
      }
    });
    if (canvas)
      this.observer.observe(canvas, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['width', 'height', 'style'],
      });
    if (title)
      this.observer.observe(title, { childList: true, characterData: true, subtree: true });
    for (let el: Element | null = chapter.root; el; el = el.parentElement)
      this.observer.observe(el, { childList: true });
    window.addEventListener('resize', this.invalidate);
  }

  getFullText = () => this.chapter.text;

  private runAt(offset: number) {
    return this.chapter.runs[lowerBound(this.chapter.runs, (r) => r.endOffset <= offset)];
  }

  highlightWord(start: number, end: number) {
    if (this.dead) return;
    this.scrollToRun(start);
    const k = `${start}:${end}`;
    if (!this.settings.wordEnabled || this.lastWord === k) return;
    this.lastWord = k;
    this.paint(this.word, start, end, this.settings.wordColor);
  }

  highlightSentence(start: number, end: number) {
    const k = `${start}:${end}`;
    if (this.dead || this.lastSent === k) return;
    this.lastSent = k;
    if (this.settings.sentenceEnabled)
      this.paint(this.sentence, start, end, this.settings.sentenceColor);
    this.scrollToRun(start);
  }

  isReadingVisible() {
    const run = this.runAt(Number(this.lastSent.split(':')[0]));
    const top = this.chapter.root.getBoundingClientRect().top + (run?.y ?? 0);
    return !run || (top >= 0 && top + run.height <= window.innerHeight);
  }

  returnToReading() {
    const run = this.runAt(Number(this.lastSent.split(':')[0]));
    if (run)
      window.scrollBy({
        top: this.chapter.root.getBoundingClientRect().top + run.y - window.innerHeight / 2,
      });
  }

  clearAll() {
    this.word.replaceChildren();
    this.sentence.replaceChildren();
    this.lastWord = this.lastSent = '';
    this.lastLine = -Infinity;
  }

  updateColors(settings: ResolvedHighlightSettings) {
    this.settings = settings;
    this.clearAll();
  }

  destroy() {
    this.observer.disconnect();
    window.removeEventListener('resize', this.invalidate);
    this.overlay.remove();
    this.chapter.root.style.position = this.origPos;
  }

  private scrollToRun(offset: number) {
    if (!this.settings.autoScroll) return;
    const run = this.runAt(offset);
    if (!run || Math.abs(run.baseline - this.lastLine) < 3) return;
    this.lastLine = run.baseline;
    const top = this.chapter.root.getBoundingClientRect().top + run.y;
    scrollToHighlightRect({ top, bottom: top + run.height, height: run.height, width: run.width });
  }

  private paint(layer: HTMLElement, start: number, end: number, color: string) {
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    for (
      let i = lowerBound(this.chapter.runs, (r) => r.endOffset <= start);
      i < this.chapter.runs.length;
      i++
    ) {
      const r = this.chapter.runs[i];
      if (r.startOffset >= end) break;
      const x = r.x + (r.width * Math.max(0, start - r.startOffset)) / r.text.length;
      const right = r.x + (r.width * Math.min(r.text.length, end - r.startOffset)) / r.text.length;
      const b = boxes.at(-1);
      if (b && Math.abs(b.y - r.y) < r.height * 0.6 && x - b.x - b.w < r.height) {
        b.w = right - b.x;
        b.h = Math.max(b.h, r.y + r.height - b.y);
      } else boxes.push({ x, y: r.y, w: right - x, h: r.height });
    }
    const ul = layer === this.word && this.settings.style === 'underline';
    const bg = color.replace(/0\.7\)$/, '0.35)');
    layer.replaceChildren(
      ...boxes.map((b) => {
        const el = document.createElement('div');
        el.style.cssText = `position:absolute;left:${b.x}px;top:${ul ? b.y + b.h - 3 : b.y}px;width:${b.w}px;height:${ul ? 3 : b.h}px;background:${bg};border-radius:3px`;
        return el;
      }),
    );
  }
}
