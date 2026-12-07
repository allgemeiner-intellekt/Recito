const PAD_X = 3;
const PAD_Y = 1;
const GLIDE = '160ms cubic-bezier(.25,.8,.3,1)';
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class MarkerOverlay {
  private host = document.createElement('recito-highlights');
  private sentenceLayer = document.createElement('div');
  private word = Object.assign(document.createElement('div'), { className: 'word' });
  private wordRest = document.createElement('div');
  private wordRange: Range | null = null;
  private sentenceRanges: Range[] = [];
  private wordLineY: number | null = null;
  private frame = 0;
  private onViewport = () => {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.placeWord(true);
        this.placeSentence();
      });
  };

  constructor(darkPage: boolean) {
    this.host.setAttribute('aria-hidden', 'true');
    Object.assign(this.host.style, {
      all: 'initial',
      position: 'fixed',
      inset: '0',
      pointerEvents: 'none',
      zIndex: '2147483646',
      mixBlendMode: darkPage ? 'screen' : 'multiply',
    });
    const style = document.createElement('style');
    style.textContent = `.sentence,.word,.part{position:absolute;left:0;top:0}.sentence{border-radius:5px;background:var(--sentence)}.part{border-radius:6px;background:var(--word)}.word{border-radius:6px;background:var(--word);opacity:0;transition:transform ${GLIDE},width ${GLIDE},height ${GLIDE},opacity 120ms ease}.word.snap{transition:opacity 120ms ease}@media(prefers-reduced-motion:reduce){.word{transition:none}}`;
    this.host
      .attachShadow({ mode: 'open' })
      .append(style, this.sentenceLayer, this.word, this.wordRest);
    document.documentElement.appendChild(this.host);
    window.addEventListener('scroll', this.onViewport, { capture: true, passive: true });
    window.addEventListener('resize', this.onViewport, { passive: true });
  }

  setColors(word: string, sentence: string): void {
    this.host.style.setProperty('--word', word);
    this.host.style.setProperty('--sentence', sentence);
  }
  setWord(range: Range | null): void {
    this.wordRange = range;
    this.placeWord(false);
  }
  setSentence(ranges: Range[]): void {
    this.sentenceRanges = ranges;
    this.placeSentence();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    window.removeEventListener('scroll', this.onViewport, { capture: true });
    window.removeEventListener('resize', this.onViewport);
    this.host.remove();
  }

  private placeWord(snap: boolean): void {
    const r = this.wordRange;
    const [box, ...rest] = r ? lineBoxes(r).filter((b) => visible(r, b)) : [];
    this.wordRest.replaceChildren(...rest.map((b) => makeShape('part', b)));
    if (!box) {
      this.word.style.opacity = '0';
      this.wordLineY = null;
      return;
    }
    const jump = snap || this.wordLineY === null || Math.abs(this.wordLineY - box.y) > box.h / 2;
    if (jump) this.word.classList.add('snap');
    place(this.word, box);
    this.word.style.opacity = '1';
    if (jump) {
      void this.word.offsetWidth;
      this.word.classList.remove('snap');
    }
    this.wordLineY = box.y;
  }

  private placeSentence(): void {
    this.sentenceLayer.replaceChildren(
      ...this.sentenceRanges.flatMap((r) =>
        lineBoxes(r)
          .filter((b) => visible(r, b))
          .map((b) => makeShape('sentence', b)),
      ),
    );
  }
}

function lineBoxes(range: Range): Box[] {
  if (typeof range.getClientRects !== 'function') return [];
  const lines: { left: number; right: number; top: number; bottom: number }[] = [];
  for (const r of range.getClientRects()) {
    if (r.width < 1) continue;
    const line = lines.find(
      (l) =>
        Math.min(l.bottom, r.bottom) - Math.max(l.top, r.top) >
        Math.min(l.bottom - l.top, r.height) / 2,
    );
    if (line) {
      line.left = Math.min(line.left, r.left);
      line.right = Math.max(line.right, r.right);
      line.top = Math.min(line.top, r.top);
      line.bottom = Math.max(line.bottom, r.bottom);
    } else lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  }
  return lines.map((l) => ({
    x: l.left - PAD_X,
    y: l.top - PAD_Y,
    w: l.right - l.left + PAD_X * 2,
    h: l.bottom - l.top + PAD_Y * 2,
  }));
}

function visible(range: Range, box: Box): boolean {
  const x = box.x + box.w / 2,
    y = box.y + box.h / 2;
  if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
  const hit = document.elementFromPoint(x, y);
  const owner =
    range.commonAncestorContainer instanceof Element
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
  return !!hit && !!owner && (owner.contains(hit) || hit.contains(owner));
}

const place = (el: HTMLElement, b: Box) => {
  el.style.transform = `translate(${b.x}px, ${b.y}px)`;
  el.style.width = `${b.w}px`;
  el.style.height = `${b.h}px`;
};
const makeShape = (className: string, b: Box) => {
  const el = Object.assign(document.createElement('div'), { className });
  place(el, b);
  return el;
};
