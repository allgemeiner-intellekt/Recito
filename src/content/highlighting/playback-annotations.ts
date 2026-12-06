import type { ResolvedHighlightSettings, TextChunk, TextMapResult } from '@shared/types';
import { splitSentences } from '../extraction/sentence-splitter';
import type { WereadChapter } from '../weread/reader';
import { WereadHighlighter } from '../weread/highlighter';
import { WereadScrubber } from '../weread/scrubber';
import { HighlightManager, chunkSpans } from './highlight-manager';
import { initAutoScroll, destroyAutoScroll } from './auto-scroll';
import { createTextScrubber } from './text-scrubber';

interface Callbacks {
  isActive: () => boolean;
  onSeek: (chunkIndex: number) => void;
  onOutsideSelection?: (offset: number) => void;
  onInvalidated: () => void;
}

export class PlaybackAnnotations {
  private highlighter: HighlightManager | WereadHighlighter;
  private disposeScrubber: () => void;
  private destroyed = false;
  private scrollFrame = 0;
  private onScroll = () => {
    if (this.scrollFrame) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = 0;
      window.dispatchEvent(
        new CustomEvent('recito:reading-visibility', {
          detail: !this.highlighter.isReadingVisible(),
        }),
      );
    });
  };

  constructor(
    source: Element | WereadChapter,
    chunks: TextChunk[],
    settings: ResolvedHighlightSettings,
    cb: Callbacks,
    textMap?: TextMapResult,
  ) {
    if (source instanceof Element) {
      this.highlighter = new HighlightManager(settings);
      this.highlighter.init(source, textMap);
      this.disposeScrubber = createTextScrubber(
        this.highlighter,
        chunks,
        cb.isActive,
        cb.onSeek,
        cb.onOutsideSelection,
      );
    } else {
      this.highlighter = new WereadHighlighter(source, settings, () => {
        this.destroy();
        cb.onInvalidated();
      });
      const scrubber = new WereadScrubber(source, chunks, cb.isActive, cb.onSeek);
      this.disposeScrubber = () => scrubber.destroy();
    }
    if (settings.autoScroll) initAutoScroll();
    window.addEventListener('scroll', this.onScroll, { passive: true, capture: true });
  }

  getFullText = () => this.highlighter.getFullText();

  highlightProgress(chunk: TextChunk, currentTime: number, duration: number) {
    if (
      this.destroyed ||
      !/\p{Script=Han}/u.test(chunk.text) ||
      !Number.isFinite(currentTime) ||
      !Number.isFinite(duration) ||
      duration <= 0
    ) {
      return;
    }
    let off = Math.min(
      chunk.text.length - 1,
      Math.floor(Math.max(0, currentTime / duration) * chunk.text.length),
    );
    if (off > 0 && /[\uDC00-\uDFFF]/.test(chunk.text[off])) off--;
    const len = (chunk.text.codePointAt(off) ?? 0) > 0xffff ? 2 : 1;
    this.highlightSentence(chunk, 0, chunk.text.length);
    this.highlighter.highlightWord(...domSpan(chunk, off, off + len));
  }

  highlightWord(chunk: TextChunk, word: string, wordIndex: number) {
    if (this.destroyed) return;
    const start = findWordPos(chunk.text, word, wordIndex);
    if (start < 0) return;
    if (!/\p{Script=Han}/u.test(chunk.text)) {
      this.highlighter.highlightWord(...domSpan(chunk, start, start + word.length));
    }
    const sent = splitSentences(chunk.text).find(
      (s) => start >= s.startOffset && start < s.endOffset,
    );
    this.highlightSentence(chunk, sent?.startOffset ?? 0, sent?.endOffset ?? chunk.text.length);
    this.onScroll();
  }

  private highlightSentence(chunk: TextChunk, start: number, end: number) {
    const spans = chunkSpans(chunk, this.highlighter.getFullText(), start, end);
    if (this.highlighter instanceof HighlightManager)
      this.highlighter.highlightSentenceSpans(spans);
    else this.highlighter.highlightSentence(spans[0][0], spans[spans.length - 1][1]);
  }

  returnToReading = () => this.highlighter.returnToReading();
  clearAll = () => this.highlighter.clearAll();

  updateColors(settings: ResolvedHighlightSettings) {
    this.highlighter.updateColors(settings);
    if (settings.autoScroll) initAutoScroll();
    else destroyAutoScroll();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener('scroll', this.onScroll, true);
    cancelAnimationFrame(this.scrollFrame);
    this.disposeScrubber();
    destroyAutoScroll();
    this.highlighter.destroy();
  }
}

function domSpan(chunk: TextChunk, start: number, end: number): [number, number] {
  const offs = chunk.domOffsets;
  if (!offs?.length) return [chunk.startOffset + start, chunk.startOffset + end];
  const last = offs.length - 1;
  const from = offs[Math.min(Math.max(start, 0), last)];
  return [from, Math.max(from + 1, offs[Math.min(Math.max(end - 1, 0), last)] + 1)];
}

function findWordPos(text: string, word: string, wordIndex: number): number {
  let i = 0;
  for (const m of text.matchAll(/\S+/g)) if (i++ === wordIndex) return m.index!;
  return text.indexOf(word);
}
