import type { TextBlock, TextMapResult, TextNodeEntry } from '@shared/types';

export function buildTextNodeMap(root: Element): TextMapResult {
  const entries: TextNodeEntry[] = [];
  let offset = 0;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    const text = n.nodeValue ?? '';
    if (!text) continue;
    entries.push({ node: n, globalStart: offset, globalEnd: (offset += text.length) });
  }
  return { entries, text: entries.map((e) => e.node.nodeValue ?? '').join('') };
}

const NEVER_READ = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT']);
const HEADING = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
const isInline = (d: string) => !d || d.startsWith('inline') || d === 'contents' || d === 'ruby';
const isClosedDetails = (el: Element) =>
  el.tagName === 'DETAILS' && !(el as HTMLDetailsElement).open;

export function collectBlocks(
  map: TextMapResult,
  {
    include,
    range,
  }: { include?: (node: Text) => boolean; range?: { start: number; end: number } } = {},
): TextBlock[] {
  const memo = <T>(fn: (el: Element) => T) => {
    const c = new Map<Element, T>();
    return (el: Element): T => {
      if (!c.has(el)) c.set(el, fn(el));
      return c.get(el)!;
    };
  };
  const display = memo((el) => getComputedStyle(el).display);
  const laidOut: (el: Element) => boolean = memo((el) => {
    const p = el.parentElement;
    if (p && isClosedDetails(p) && el.tagName !== 'SUMMARY') return false;
    if (display(el) === 'contents') return !p || laidOut(p);
    if (typeof el.checkVisibility === 'function') return el.checkVisibility();
    return display(el) !== 'none' && !(el as HTMLElement).hidden && (!p || laidOut(p));
  });
  const rendered = memo((el) => laidOut(el) && getComputedStyle(el).visibility === 'visible');

  const breaksBefore = new Map<Text, number>();
  const body = map.entries[0]?.node.ownerDocument?.body;
  if (body) {
    const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let br = 0;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === Node.ELEMENT_NODE) {
        if ((n as Element).tagName === 'BR') br++;
      } else if ((n.nodeValue ?? '').trim()) {
        if (br > 0) breaksBefore.set(n as Text, br);
        br = 0;
      }
    }
  }

  const raw: { block: Element; heading: boolean; chars: string[]; offsets: number[] }[] = [];
  let lastEnd = -1;
  let lastBox: Element | null = null;
  let lastLayout: Element | null = null;

  for (const e of map.entries) {
    const parent = e.node.parentElement;
    if (!parent || NEVER_READ.has(parent.tagName)) continue;
    if (include && !include(e.node)) continue;
    if (range && (e.globalEnd <= range.start || e.globalStart >= range.end)) continue;

    const value = e.node.nodeValue ?? '';
    if (!value.trim()) {
      const cur = raw.at(-1);
      if (cur) {
        cur.chars.push(' ');
        cur.offsets.push(e.globalStart);
      }
      lastEnd = e.globalEnd;
      continue;
    }
    if (isClosedDetails(parent) || !rendered(parent)) continue;

    let layout = parent;
    while (isInline(display(layout)) && layout.parentElement) layout = layout.parentElement;
    const heading = parent.closest(HEADING);
    const block = heading ?? layout;
    const br = breaksBefore.get(e.node) ?? 0;
    let cur = raw.at(-1);
    if (!cur || cur.block !== block || (br >= 2 && !heading)) {
      raw.push((cur = { block, heading: heading !== null, chars: [], offsets: [] }));
    }

    let box: Element | null = null;
    for (let c: Element | null = parent; c && c !== layout; c = c.parentElement) {
      const d = display(c);
      if (d.startsWith('inline-') || d === 'table-cell') {
        box = c;
        break;
      }
    }
    if (
      cur.chars.length &&
      (e.globalStart !== lastEnd || br > 0 || box !== lastBox || layout !== lastLayout)
    ) {
      cur.chars.push(' ');
      cur.offsets.push(e.globalStart);
    }
    for (let i = 0; i < value.length; i++) {
      const off = e.globalStart + i;
      if (range && (off < range.start || off >= range.end)) continue;
      cur.chars.push(value[i]);
      cur.offsets.push(off);
    }
    lastBox = box;
    lastLayout = layout;
    lastEnd = e.globalEnd;
  }

  const blocks: TextBlock[] = [];
  for (const { heading, chars, offsets } of raw) {
    let text = '';
    const kept: number[] = [];
    for (let i = 0; i < chars.length; i++) {
      if (/\s/.test(chars[i])) {
        if (text && !text.endsWith(' ')) {
          text += ' ';
          kept.push(offsets[i]);
        }
      } else {
        text += chars[i];
        kept.push(offsets[i]);
      }
    }
    if (text.endsWith(' ')) {
      text = text.slice(0, -1);
      kept.pop();
    }
    if (text) blocks.push({ text, offsets: kept, heading });
  }
  return blocks;
}
