import { Readability } from '@mozilla/readability';
import type { ContentScope } from '@shared/types';

const NOISE =
  'nav,footer,header,aside,[role="banner"],[role="navigation"],[role="complementary"],.cookie-banner,.cookie-notice,.ad,.ads,.advertisement,.sidebar,.social-share,.related-posts,.comments,#comments,.newsletter-signup,.promo,script,style,noscript,iframe';
const HIGH_CONFIDENCE = ['.mw-parser-output', '[itemprop="articleBody"]', '[data-article-body]'];
const CANDIDATES = [
  'article',
  '[role="main"]',
  'main',
  '.article-body',
  '.article-content',
  '.post-content',
  '.post-body',
  '.entry-content',
  '.story-body',
  '.content-body',
  '.page-content',
  '#article-body',
  '#content',
  '.content',
];
const MARKER = 'data-recito-';
const wordSeg = new Intl.Segmenter(undefined, { granularity: 'word' });

export function wordCount(text: string): number {
  let count = 0;
  for (const s of wordSeg.segment(text)) if (s.isWordLike) count++;
  return count;
}

export function commonAncestor(nodes: Iterable<Node>): Element | null {
  let first: Node | null = null;
  let last: Node | null = null;
  for (const node of nodes) {
    if (!first || first.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING)
      first = node;
    if (!last || last.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) last = node;
  }
  let el: Element | null = first instanceof Element ? first : (first?.parentElement ?? null);
  while (el && last && !el.contains(last)) el = el.parentElement;
  return el;
}

function scoreCandidate(el: Element): number {
  const words = wordCount((el as HTMLElement).innerText ?? el.textContent ?? '');
  const tag = el.tagName.toLowerCase();
  const sig = `${el.className} ${el.id}`.toLowerCase();
  let score =
    words +
    (tag === 'article' ? 25 : tag === 'main' ? 15 : 0) +
    (/article|post|entry|story|content/.test(sig) ? 20 : 0) -
    (/comment|sidebar|footer|header|nav|menu|ad/.test(sig) ? 30 : 0);
  if (words > 0) {
    const pWords = wordCount([...el.querySelectorAll('p')].map((p) => p.textContent).join(' '));
    const aWords = wordCount([...el.querySelectorAll('a')].map((a) => a.textContent).join(' '));
    score += (pWords / words) * 30 - (aWords / words > 0.5 ? 50 : aWords / words > 0.3 ? 20 : 0);
  }
  return score;
}

function findArticleRoot(): Element | null {
  for (const sel of HIGH_CONFIDENCE) {
    for (const el of document.querySelectorAll(sel)) {
      if (wordCount(el.textContent ?? '') > 50) return el;
    }
  }
  let best: Element | null = null;
  let bestScore = 50;
  for (const sel of CANDIDATES) {
    for (const el of document.querySelectorAll(sel)) {
      const s = scoreCandidate(el);
      if (s > bestScore) {
        bestScore = s;
        best = el;
      }
    }
  }
  return best;
}

function readabilityScope(): ContentScope | null {
  const live = document.getElementsByTagName('*');
  const clone = document.cloneNode(true) as Document;
  const cloned = clone.getElementsByTagName('*');
  if (live.length !== cloned.length) return null;
  for (let i = 0; i < cloned.length; i++) cloned[i].setAttribute(`${MARKER}${i}`, '');

  const liveOf = new Map<Node, Text>();
  const lw = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);
  const cw = clone.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
  for (let o = lw.nextNode(), c = cw.nextNode(); o && c; o = lw.nextNode(), c = cw.nextNode()) {
    liveOf.set(c, o as Text);
  }

  const article = new Readability<Element>(clone, { serializer: (n) => n as Element }).parse();
  if (!article?.textContent || wordCount(article.textContent) <= 30 || !article.content) {
    return null;
  }

  const cursors = new Map<Element, { nodes: Text[]; next: number }>();
  const matchRecreated = (node: Text): Text | null => {
    let owner: Element | null = null;
    for (let el = node.parentElement; el && !owner; el = el.parentElement) {
      let idx = -1;
      for (const a of el.attributes) {
        if (a.name.startsWith(MARKER)) idx = Math.max(idx, Number(a.name.slice(MARKER.length)));
      }
      if (idx >= 0) owner = live[idx] ?? null;
    }
    if (!owner) return null;
    let cursor = cursors.get(owner);
    if (!cursor) {
      const nodes: Text[] = [];
      const w = document.createTreeWalker(owner, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n as Text);
      cursors.set(owner, (cursor = { nodes, next: 0 }));
    }
    for (let i = cursor.next; i < cursor.nodes.length; i++) {
      if (cursor.nodes[i].nodeValue === node.nodeValue) {
        cursor.next = i + 1;
        return cursor.nodes[i];
      }
    }
    return null;
  };

  const kept = new Set<Text>();
  const walker = clone.createTreeWalker(article.content, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue?.trim()) continue;
    const orig = liveOf.get(node) ?? matchRecreated(node as Text);
    if (orig) kept.add(orig);
  }
  return kept.size
    ? {
        title: article.title || document.title,
        include: (n) => kept.has(n),
        sourceElement: commonAncestor(kept),
      }
    : null;
}

export function extractGeneric(): ContentScope | null {
  try {
    const scope = readabilityScope();
    if (scope) return scope;
  } catch {
    /* fall through to heuristic */
  }
  const root = findArticleRoot();
  if (!root) return null;
  const clean = root.cloneNode(true) as Element;
  clean.querySelectorAll(NOISE).forEach((el) => el.remove());
  const text = (clean as HTMLElement).innerText?.trim() ?? clean.textContent?.trim() ?? '';
  if (!text || wordCount(text) < 30) return null;

  return {
    title: document.title,
    include: (node) => {
      const parent = node.parentElement;
      if (!parent || !root.contains(parent)) return false;
      const noisy = parent.closest(NOISE);
      return !noisy || noisy === root || !root.contains(noisy);
    },
    sourceElement: root,
  };
}
