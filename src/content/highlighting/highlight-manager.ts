import type {
  TextChunk,
  TextMapResult,
  TextNodeEntry,
  ResolvedHighlightSettings,
} from '@shared/types';
import { buildTextNodeMap } from '../extraction/blocks';
import { MarkerOverlay } from './marker-overlay';
import { scrollToHighlight } from './auto-scroll';

const STYLE_ID = 'ir-highlight-styles';
const cssFor = (s: ResolvedHighlightSettings) =>
  `::highlight(ir-word){text-decoration:${s.style === 'underline' ? `underline solid ${s.wordColor}` : 'none'};text-decoration-thickness:3px}` +
  '::highlight(ir-scrub-hover){background-color:rgba(0,0,0,.06)}html.ir-scrub-active{cursor:pointer}';

export function createRangeFromOffsets(
  entries: TextNodeEntry[],
  start: number,
  end: number,
): Range | null {
  if (!entries.length || start >= end) return null;
  let sn: Text | null = null;
  let en: Text | null = null;
  let sl = 0;
  let el = 0;
  for (const e of entries) {
    if (!sn && start < e.globalEnd) {
      sn = e.node;
      sl = start - e.globalStart;
    }
    if (end <= e.globalEnd) {
      en = e.node;
      el = end - e.globalStart;
      break;
    }
  }
  if (!sn || !en) return null;
  try {
    const r = document.createRange();
    r.setStart(sn, Math.max(0, sl));
    r.setEnd(en, Math.min(el, en.length));
    return r;
  } catch {
    return null;
  }
}

export function chunkSpans(
  chunk: TextChunk,
  fullText: string,
  start = 0,
  end = chunk.text.length,
): [number, number][] {
  const offs = chunk.domOffsets;
  if (!offs?.length) return [[chunk.startOffset + start, chunk.startOffset + end]];
  const from = Math.max(0, Math.min(start, offs.length - 1));
  const to = Math.max(from + 1, Math.min(end, offs.length));
  const spans: [number, number][] = [];
  let s = offs[from];
  let prev = s;
  for (let i = from + 1; i < to; i++) {
    const off = offs[i];
    if (off > prev + 1 && /\S/.test(fullText.slice(prev + 1, off))) {
      spans.push([s, prev + 1]);
      s = off;
    }
    prev = Math.max(prev, off);
  }
  spans.push([s, prev + 1]);
  return spans;
}

export class HighlightManager {
  private lastRange: Range | null = null;
  private textMap: TextMapResult | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private hls: { word?: Highlight; sent?: Highlight; scrub?: Highlight } = {};
  private overlay: MarkerOverlay | null = null;
  private dark = false;

  constructor(private settings: ResolvedHighlightSettings) {}

  init(source: Element, textMap?: TextMapResult) {
    this.textMap = textMap ?? buildTextNodeMap(source);
    document.getElementById(STYLE_ID)?.remove();
    this.styleEl = Object.assign(document.createElement('style'), {
      id: STYLE_ID,
      textContent: cssFor(this.settings),
    });
    document.head.appendChild(this.styleEl);
    const rgb = getComputedStyle(document.body).color.match(/\d+/g)?.map(Number);
    this.dark = !!rgb && rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 > 160;
    this.overlay = new MarkerOverlay(this.dark);
    this.applyColors();
    if (typeof CSS !== 'undefined' && 'highlights' in CSS) {
      const reg = (name: string, p: number) => {
        const h = new Highlight();
        h.priority = p;
        CSS.highlights.set(name, h);
        return h;
      };
      this.hls = {
        word: reg('ir-word', 2),
        sent: reg('ir-sentence', 0),
        scrub: reg('ir-scrub-hover', 1),
      };
    }
  }

  highlightWord(start: number, end: number) {
    if (!this.textMap) return;
    const range = createRangeFromOffsets(this.textMap.entries, start, end);
    if (!this.settings.wordEnabled) {
      if (range && this.settings.autoScroll) scrollToHighlight(range);
      return;
    }
    this.hls.word?.clear();
    if (!range) return this.overlay?.setWord(null);
    this.hls.word?.add(range);
    this.overlay?.setWord(this.settings.style === 'underline' ? null : range);
    if (this.settings.autoScroll) scrollToHighlight(range);
  }

  highlightSentenceSpans(spans: [number, number][]) {
    if (!this.textMap || !this.settings.sentenceEnabled) return;
    this.hls.sent?.clear();
    const ranges = this.rangesFor(spans);
    this.overlay?.setSentence(ranges);
    if (!ranges.length) return;
    this.lastRange = ranges[0];
    ranges.forEach((r) => this.hls.sent?.add(r));
  }

  private rangesFor(spans: [number, number][]) {
    return this.textMap
      ? spans
          .map(([s, e]) => createRangeFromOffsets(this.textMap!.entries, s, e))
          .filter((r): r is Range => !!r)
      : [];
  }

  highlightScrubHover(spans: [number, number][]) {
    this.hls.scrub?.clear();
    this.rangesFor(spans).forEach((r) => this.hls.scrub?.add(r));
  }

  clearScrubHover() {
    this.hls.scrub?.clear();
  }

  getEntries = () => this.textMap?.entries ?? [];
  getFullText = () => this.textMap?.text ?? '';

  isReadingVisible() {
    const rect = this.lastRange?.getBoundingClientRect();
    return !rect || (rect.top >= 0 && rect.bottom <= window.innerHeight);
  }

  returnToReading() {
    const r = this.lastRange;
    if (!r) return;
    const rect = r.getBoundingClientRect();
    for (let p = r.startContainer.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) {
        return p.scrollBy({
          top: rect.top + rect.height / 2 - p.getBoundingClientRect().top - p.clientHeight / 2,
        });
      }
    }
    window.scrollBy({ top: rect.top + rect.height / 2 - window.innerHeight / 2 });
  }

  clearAll() {
    Object.values(this.hls).forEach((h) => h?.clear());
    this.overlay?.setWord(null);
    this.overlay?.setSentence([]);
  }

  updateColors(settings: ResolvedHighlightSettings) {
    this.clearAll();
    this.settings = settings;
    if (this.styleEl) this.styleEl.textContent = cssFor(settings);
    this.applyColors();
  }

  private applyColors() {
    const alpha =
      this.settings.style === 'sentence'
        ? this.dark
          ? '0.36'
          : '0.34'
        : this.dark
          ? '0.24'
          : '0.2';
    this.overlay?.setColors(
      this.dark ? this.settings.wordColor.replace(/0\.7\)$/, '0.55)') : this.settings.wordColor,
      this.settings.sentenceColor.replace(/0\.2\)$/, `${alpha})`),
    );
  }

  destroy() {
    this.clearAll();
    if (typeof CSS !== 'undefined' && 'highlights' in CSS) {
      ['ir-word', 'ir-sentence', 'ir-scrub-hover'].forEach((k) => CSS.highlights.delete(k));
    }
    this.hls = {};
    this.textMap = null;
    this.overlay?.destroy();
    this.overlay = null;
    this.styleEl?.remove();
    this.styleEl = null;
  }
}
