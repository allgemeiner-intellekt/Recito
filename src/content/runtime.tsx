import { MSG, type ExtensionMessage } from '@shared/messages';
import type { TextBlock, TextChunk, TextMapResult } from '@shared/types';
import { extractContent, getSelectedText } from './extraction/extractor';
import { chunkBlocks, chunkText } from '@shared/chunker';
import { buildTextNodeMap, collectBlocks } from './extraction/blocks';
import { wordCount as countWords } from './extraction/generic';
import { mountToolbar } from './mount';
import { useToolbarStore } from './state/store';
import { getSettings, getProgress } from '@shared/storage';
import { normalizeSettings, resolveHighlightSettings } from '@shared/settings-model';
import { PlaybackAnnotations } from './highlighting/playback-annotations';
import { extractWeread, isWeread, type WereadChapter } from './weread/reader';

interface CacheEntry {
  key: string;
  title: string;
  wordCount: number;
  totalChunks: number;
  sourceElement: Pick<Element, 'isConnected' | 'textContent'> | null;
  sourceTextLength: number | null;
}

const ctx = {
  extractSeq: 0,
  mediaCleanup: null as (() => void) | null,
  chunks: [] as TextChunk[],
  textMap: null as TextMapResult | null,
  include: null as ((node: Text) => boolean) | null,
  spokenText: '',
  selectionScope: false,
  cache: null as CacheEntry | null,
  annotations: null as PlaybackAnnotations | null,
};

export function canReuseExtraction(entry: CacheEntry | null, key: string): boolean {
  if (!entry || entry.key !== key || entry.totalChunks <= 0) return false;
  if (!entry.sourceElement) return true;
  return (
    entry.sourceElement.isConnected &&
    (entry.sourceElement.textContent?.length ?? null) === entry.sourceTextLength
  );
}

window.addEventListener('recito:return', () => ctx.annotations?.returnToReading());
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && c['ir-settings']?.newValue && ctx.annotations) {
    ctx.annotations.updateColors(
      resolveHighlightSettings(normalizeSettings(c['ir-settings'].newValue)),
    );
  }
});

function setupMediaDetection() {
  ctx.mediaCleanup?.();
  let wasVisible = false;
  const onPlay = () => {
    const s = useToolbarStore.getState();
    if (s.toolbarVisible) {
      wasVisible = true;
      useToolbarStore.setState({ toolbarVisible: false, expanded: false });
    }
  };
  const onEnd = () => {
    if (wasVisible) {
      wasVisible = false;
      useToolbarStore.setState({ toolbarVisible: true });
    }
  };
  const evs: [string, EventListener][] = [
    ['play', onPlay],
    ['pause', onEnd],
    ['ended', onEnd],
  ];
  evs.forEach(([t, fn]) => document.addEventListener(t, fn, true));
  ctx.mediaCleanup = () => {
    evs.forEach(([t, fn]) => document.removeEventListener(t, fn, true));
    ctx.mediaCleanup = null;
  };
}

const skipRefs = (blocks: TextBlock[], on: boolean) => {
  const end = on
    ? blocks.findIndex((b) => /^(?:References|Bibliography|Footnotes)$/i.test(b.text))
    : -1;
  return end >= 0 ? blocks.slice(0, end) : blocks;
};
const joinBlocks = (blocks: TextBlock[]) => blocks.map((b) => b.text).join('\n\n');
const bodyOffset = (node: Node, off: number) => {
  const r = document.createRange();
  r.selectNodeContents(document.body);
  r.setEnd(node, off);
  return r.toString().length;
};
const isMapIntact = (map: TextMapResult) => {
  const live = buildTextNodeMap(document.body);
  return (
    live.text === map.text &&
    live.entries.length === map.entries.length &&
    live.entries.every(
      (e, i) => e.node === map.entries[i].node && e.globalEnd === map.entries[i].globalEnd,
    )
  );
};

function installAnnotations(
  req: number,
  source: Element | WereadChapter,
  chunks: TextChunk[],
  selectionScope: boolean,
  highlight: ReturnType<typeof resolveHighlightSettings>,
  textMap?: TextMapResult,
) {
  ctx.annotations?.destroy();
  ctx.annotations = new PlaybackAnnotations(
    source,
    chunks,
    highlight,
    {
      isActive: () => ['playing', 'paused'].includes(useToolbarStore.getState().snapshot.status),
      onSeek: (i) => useToolbarStore.getState().seekToChunk(i),
      onOutsideSelection: selectionScope
        ? (off) =>
            chrome.runtime.sendMessage({ type: MSG.PLAY, fromSelection: false, startOffset: off })
        : undefined,
      onInvalidated: () => {
        if (req !== ctx.extractSeq) return;
        ctx.annotations = null;
        useToolbarStore.getState().stop();
        useToolbarStore.getState()._showToast('章节或排版已变化，请重新启动朗读。');
      },
    },
    textMap,
  );
}

export async function handleMessage(message: ExtensionMessage): Promise<unknown> {
  const store = useToolbarStore.getState();
  if (message.type === MSG.EXTRACT_CONTENT || message.type === MSG.PLAYBACK_STATE_CHANGED) {
    mountToolbar();
    setupMediaDetection();
  }

  switch (message.type) {
    case MSG.EXTRACT_CONTENT: {
      const req = ++ctx.extractSeq;
      const url = location.href;
      const sel = getSelectedText();
      const fromSelection = Boolean(!isWeread() && sel && message.fromSelection !== false);
      const settings = await getSettings();
      if (req !== ctx.extractSeq || location.href !== url)
        return { error: 'Superseded extraction.' };
      const { playback } = settings;
      const highlight = resolveHighlightSettings(settings);
      const key = `${url}|${playback.skipReferences}`;
      const reply = (
        title: string,
        wordCount: number,
        chunks: TextChunk[],
        extra: Record<string, unknown> = {},
      ) => ({
        title,
        url,
        wordCount,
        totalChunks: chunks.length,
        chunks: chunks.map(({ text, wordCount: wc }) => ({ text, wordCount: wc })),
        chunkWordCounts: chunks.map((c) => c.wordCount),
        scope: { kind: fromSelection ? 'selection' : 'page', wordCount },
        excerpt: chunks[0]?.text,
        ...extra,
      });

      if (
        message.startOffset === undefined &&
        !fromSelection &&
        !isWeread() &&
        canReuseExtraction(ctx.cache, key) &&
        ctx.chunks.length === ctx.cache?.totalChunks &&
        ctx.textMap &&
        ctx.include &&
        isMapIntact(ctx.textMap) &&
        joinBlocks(
          skipRefs(collectBlocks(ctx.textMap, { include: ctx.include }), playback.skipReferences),
        ) === ctx.spokenText
      ) {
        ctx.selectionScope = false;
        useToolbarStore.setState({ toolbarVisible: true });
        if (!ctx.annotations)
          installAnnotations(req, document.body, ctx.chunks, false, highlight, ctx.textMap);
        return reply(ctx.cache.title, ctx.cache.wordCount, ctx.chunks, { reused: true });
      }

      let title: string;
      let wordCount: number;
      let chunks: TextChunk[];
      let spokenText = '';
      let include: ((n: Text) => boolean) | null = null;
      let sourceElement: Element | null = null;
      let source: Element | WereadChapter = document.body;
      let textMap: TextMapResult | undefined;

      if (isWeread()) {
        const chapter = await extractWeread();
        if (req !== ctx.extractSeq || location.href !== url)
          return { error: 'Superseded extraction.' };
        title = chapter.title;
        wordCount = chapter.text.length;
        const text = playback.skipReferences
          ? chapter.text.split(/(?:\n|^)(?:References|Bibliography|Footnotes)\s*(?:\n|$)/i)[0]
          : chapter.text;
        chunks = chunkText(text);
        sourceElement = chapter.root;
        source = chapter;
      } else {
        let blocks: TextBlock[];
        if (fromSelection && sel) {
          textMap = buildTextNodeMap(document.body);
          blocks = collectBlocks(textMap, {
            range: {
              start: bodyOffset(sel.range.startContainer, sel.range.startOffset),
              end: bodyOffset(sel.range.endContainer, sel.range.endOffset),
            },
          });
          title = document.title;
        } else {
          const res = extractContent();
          if (!res) return { error: 'Could not extract content from this page.' };
          ({ title, textMap, include, sourceElement } = res);
          blocks = skipRefs(res.blocks, playback.skipReferences);
        }
        if (!blocks.length) return { error: 'There is no visible text to read here.' };
        spokenText = joinBlocks(blocks);
        wordCount = countWords(spokenText);
        chunks = chunkBlocks(blocks);
      }

      if (req !== ctx.extractSeq || location.href !== url)
        return { error: 'Superseded extraction.' };
      ctx.selectionScope = fromSelection;
      ctx.spokenText = spokenText;
      ctx.chunks = chunks;
      ctx.textMap = textMap ?? null;
      ctx.include = include;
      ctx.cache = {
        key,
        title,
        wordCount,
        totalChunks: chunks.length,
        sourceElement,
        sourceTextLength: sourceElement?.textContent?.length ?? null,
      };
      useToolbarStore.setState({ toolbarVisible: true });
      installAnnotations(req, source, chunks, fromSelection, highlight, textMap);
      const startChunk =
        message.startOffset === undefined
          ? undefined
          : Math.max(
              0,
              chunks.findIndex((c) => c.endOffset > message.startOffset!),
            );
      return reply(title, wordCount, chunks, { startChunk });
    }
    case MSG.GET_PAGE_INFO: {
      const weread = isWeread() ? await extractWeread() : null;
      const sel = weread ? null : getSelectedText();
      const res = sel || weread ? null : extractContent();
      const text = weread?.text ?? sel?.text ?? res?.textContent ?? '';
      const wordCount = weread ? text.length : text.split(/\s+/).filter(Boolean).length;
      const saved = await getProgress(location.href);
      return {
        wordCount,
        scope: { kind: sel ? 'selection' : 'page', wordCount },
        excerpt: text.slice(0, 300),
        savedChunk: sel ? undefined : saved?.chunkIndex,
        savedTotal: sel ? undefined : saved?.totalChunks,
        isPlaying: store.snapshot.status === 'playing',
        currentChunk: store.snapshot.currentChunkIndex,
        totalChunks: ctx.chunks.length,
        readable: text.trim().length > 0,
      };
    }
    case MSG.PLAYBACK_PROGRESS: {
      store._setProgress(
        message.chunkIndex,
        message.duration > 0 ? message.currentTime / message.duration : 0,
        message.currentTime,
      );
      const c = ctx.chunks[message.chunkIndex];
      if (c) ctx.annotations?.highlightProgress(c, message.currentTime, message.duration);
      if (store.snapshot.status === 'loading' || store.snapshot.status === 'idle')
        store.setStatus('playing');
      return { ok: true };
    }
    case MSG.PLAYBACK_STATE_CHANGED:
      store._syncPlaybackState(message.state);
      return { ok: true };
    case MSG.CHUNK_COMPLETE:
      ctx.annotations?.clearAll();
      return { ok: true };
    case MSG.WORD_TIMING: {
      const c = ctx.chunks[message.chunkIndex];
      if (c) ctx.annotations?.highlightWord(c, message.word, message.wordIndex);
      return { ok: true };
    }
    case MSG.STOP:
      ctx.extractSeq++;
      ctx.annotations?.destroy();
      ctx.annotations = null;
      ctx.mediaCleanup?.();
      store.setStatus('idle');
      return { ok: true };
  }
}
