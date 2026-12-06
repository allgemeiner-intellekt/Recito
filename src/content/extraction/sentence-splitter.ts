import type { SentenceBoundary } from '@shared/types';

const ABBREVIATIONS = new Set(
  'mr mrs ms dr prof sr jr st ave blvd gen gov sgt cpl pvt capt lt col maj cmdr adm rev hon pres rep reps sen sens dept univ assn bros inc ltd co corp jan feb mar apr jun jul aug sep oct nov dec mon tue wed thu fri sat sun vol vs etc approx appt est min max div fig no op pp para'.split(
    ' ',
  ),
);
const MULTI_DOT = /^(?:e\.g|i\.e|a\.m|p\.m|u\.s|u\.k|u\.n)$/i;
const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

const CLOSERS = /['""\u201C\u201D\u2018\u2019)}\]\u00BB」』）】》]+$/;

function continuesSentence(raw: string): boolean {
  const core = raw.trimEnd().replace(CLOSERS, '');
  if (/(?:\.\.\.|\u2026)$/.test(core)) return true;
  const token = core.endsWith('.') ? core.match(/([A-Za-z.]+)\.$/)?.[1] : undefined;
  if (
    token &&
    (ABBREVIATIONS.has(token.toLowerCase()) || MULTI_DOT.test(token) || /^[A-Z]$/.test(token))
  )
    return true;
  if (/[\r\n]\s*$/.test(raw)) return !/[.!?。！？]$/.test(core);
  return false;
}

export function splitSentences(text: string): SentenceBoundary[] {
  if (!text.trim()) return [];
  const ranges: Array<[number, number]> = [];
  for (const { segment, index } of segmenter.segment(text)) {
    const end = index + segment.length;
    const prev = ranges.at(-1);
    if (prev && continuesSentence(text.slice(prev[0], prev[1]))) prev[1] = end;
    else ranges.push([index, end]);
  }
  return ranges.flatMap(([s, e]) => {
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    return s < e ? [{ text: text.slice(s, e), startOffset: s, endOffset: e }] : [];
  });
}

export const splitSentenceStrings = (text: string): string[] =>
  splitSentences(text).map((b) => b.text);
