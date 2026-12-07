import { playbackState } from './playback-state';
import { splitSentences } from '../content/extraction/sentence-splitter';
import { MSG, sendTabMessage } from '@shared/messages';
import type { SentenceBoundary, WordTiming } from '@shared/types';

let relay: {
  tabId: number;
  chunkIdx: number;
  text: string;
  tokens: { word: string; offset: number; frac: number }[];
  sentences: SentenceBoundary[];
  timings: WordTiming[] | null;
  idx: number;
  duration: number;
  excerpt: string;
} | null = null;

export function startWordTimingRelay(
  tabId: number,
  chunkIdx: number,
  text: string,
  timings?: WordTiming[],
): void {
  const raw = [...text.matchAll(/\S+/g)];
  const total = raw.reduce((s, m) => s + m[0].length, 0) || 1;
  let acc = 0;
  relay = {
    tabId,
    chunkIdx,
    text,
    tokens: raw.map((m) => ({ word: m[0], offset: m.index!, frac: (acc += m[0].length / total) })),
    sentences: splitSentences(text),
    timings: timings?.length ? timings : null,
    idx: 0,
    duration: 0,
    excerpt: '',
  };
}

export const stopWordTimingRelay = () => {
  relay = null;
};

export function onPlaybackProgress(
  chunkIndex: number,
  currentTime: number,
  duration: number,
): void {
  const r = relay;
  if (!r || chunkIndex !== r.chunkIdx || !r.tokens.length) return;
  if (duration > 0) r.duration = duration;
  const setExcerpt = (off: number) => {
    const s = r.sentences.find((b) => off >= b.startOffset && off < b.endOffset)?.text ?? r.text;
    if (s !== r.excerpt) playbackState.update({ excerpt: (r.excerpt = s) });
  };
  const emit = (i: number, word: string, startTime: number, endTime: number) => {
    setExcerpt(r.tokens[i]?.offset ?? 0);
    sendTabMessage(r.tabId, {
      type: MSG.WORD_TIMING,
      chunkIndex,
      wordIndex: i,
      word,
      startTime,
      endTime,
    }).catch(() => {});
  };
  if (/\p{Script=Han}/u.test(r.text) && r.duration > 0) {
    setExcerpt(Math.min(r.text.length - 1, Math.floor((currentTime / r.duration) * r.text.length)));
  }
  if (r.timings) {
    while (r.idx < r.timings.length && r.timings[r.idx].startTime <= currentTime) {
      const t = r.timings[r.idx];
      emit(r.idx++, t.word, t.startTime, t.endTime);
    }
  } else if (r.duration > 0) {
    const p = Math.min(currentTime / r.duration, 1);
    const hit = r.tokens.findIndex((t) => p < t.frac);
    const end = hit >= 0 ? hit : r.tokens.length - 1;
    while (r.idx <= end) {
      const prev = r.idx > 0 ? r.tokens[r.idx - 1].frac : 0;
      const cur = r.tokens[r.idx];
      emit(r.idx++, cur.word, prev * r.duration, cur.frac * r.duration);
    }
  }
}
