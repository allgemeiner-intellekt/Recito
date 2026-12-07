import { MSG, sendTabMessage, type ExtensionMessage } from '@shared/messages';
import type { PlaybackError, ProviderConfig, WordTiming } from '@shared/types';
import { getProvider, getCachedVoices, setCachedVoices } from '@providers/registry';
import * as storage from '@shared/storage';
import { playbackState } from './playback-state';
import { startWordTimingRelay, stopWordTimingRelay, onPlaybackProgress } from './word-timing';
import { LOOKAHEAD_BUFFER_SIZE, clampProviderSpeed } from '@shared/constants';
import { ApiError } from '@shared/api-error';
import { bytesToBase64 } from '@shared/base64';
import { markFailed, clearHealth, getNextCandidate, type PlaybackSession } from './failover';

interface ChunkPayload {
  text: string;
  wordCount: number;
}
interface SynthChunk extends ChunkPayload {
  chunkIndex: number;
  audioBase64: string;
  wordTimings?: WordTiming[];
  speed: number;
}

const MAX_CACHE = 6;
const MAX_CHARS = 24 * 1024 * 1024;
const MAX_FAILOVER = 3;

let offscreenPending: Promise<void> | null = null;
export async function ensureOffscreenDocument(): Promise<void> {
  const ctxs = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (ctxs.length) return;
  offscreenPending ??= chrome.offscreen
    .createDocument({
      url: 'src/offscreen/offscreen.html',
      reasons: [chrome.offscreen.Reason.AUDIO_PLAYBACK, chrome.offscreen.Reason.BLOBS],
      justification: 'Playing TTS audio via Web Audio API',
    })
    .finally(() => (offscreenPending = null));
  await offscreenPending;
}

export function evictAudioCache<T extends { audioBase64: string }>(
  cache: Map<number, T>,
  cur: number,
  maxEntries = MAX_CACHE,
  maxChars = MAX_CHARS,
): void {
  let chars = 0;
  cache.forEach((e) => (chars += e.audioBase64.length));
  if (cache.size <= maxEntries && chars <= maxChars) return;
  const keys = [...cache.keys()].sort((a, b) => Math.abs(b - cur) - Math.abs(a - cur) || a - b);
  for (const k of keys) {
    if (cache.size <= maxEntries && chars <= maxChars) break;
    chars -= cache.get(k)!.audioBase64.length;
    cache.delete(k);
  }
}

export function waitForChunkComplete(
  chunkIndex: number,
  signal?: AbortSignal,
  attemptId?: number,
): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      chrome.runtime.onMessage.removeListener(onMsg);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const onMsg = (m: ExtensionMessage) =>
      m.type === MSG.CHUNK_COMPLETE &&
      m.chunkIndex === chunkIndex &&
      (attemptId === undefined || (m.attemptId === attemptId && m.workerId === WORKER_ID)) &&
      done();
    chrome.runtime.onMessage.addListener(onMsg);
    signal?.addEventListener('abort', done, { once: true });
  });
}

const WORKER_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
let gen = 0;
let startReq = 0;
let attemptSeq = 0;
const fresh = () => ({
  tabId: null as number | null,
  attemptId: 0,
  url: undefined as string | undefined,
  chunks: [] as ChunkPayload[],
  cache: new Map<number, SynthChunk>(),
  pending: new Map<number, { p: Promise<SynthChunk>; failover: boolean }>(),
  abort: null as AbortController | null,
  primed: null as number | null,
  session: null as PlaybackSession | null,
  chunkWords: 0,
  elapsed: 0,
  obsWords: 0,
  obsBaseSec: 0,
  chunkSpeed: 1,
  failed: new Map<string, string>(),
});
let run = fresh();

export const getActiveTab = () => run.tabId;
export const getCurrentAttempt = () => run.attemptId;
export const isCurrentAttempt = (id?: number, workerId?: string) =>
  run.attemptId > 0 && id === run.attemptId && workerId === WORKER_ID;

async function offscreen(msg: Record<string, unknown>, ensureDoc = true) {
  if (ensureDoc) await ensureOffscreenDocument();
  const res = await chrome.runtime.sendMessage(msg);
  if (res?.error) throw new Error(res.error);
}

export async function ensureContentScript(tabId: number): Promise<void> {
  const ping = () => chrome.tabs.sendMessage(tabId, { type: MSG.GET_PAGE_INFO, ping: true });
  try {
    return void (await ping());
  } catch {
    /* inject below */
  }
  const files = chrome.runtime
    .getManifest()
    .content_scripts?.find(
      (s) =>
        (!('world' in s) || s.world !== 'MAIN') &&
        s.matches?.includes('<all_urls>') &&
        s.js?.length,
    )?.js;
  if (!files?.length)
    throw new Error('No generic content script entry found in the extension manifest.');
  await chrome.scripting.executeScript({ target: { tabId }, files });
  for (let i = 0; i < 20; i++) {
    try {
      return void (await ping());
    } catch (cause) {
      if (i === 19)
        throw new Error('Content script did not initialize after injection.', { cause });
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

async function initSession(req: number, cfgOverride?: ProviderConfig, voiceOverride?: string) {
  const config = cfgOverride ?? (await storage.getActiveProvider());
  if (!config) throw new Error('No TTS provider configured. Please add one in Settings.');
  const settings = await storage.getSettings();
  const provider = getProvider(config.providerId);
  let voices = getCachedVoices(config);
  if (!voices) setCachedVoices(config, (voices = await provider.listVoices(config)));
  const saved = voiceOverride ?? settings.activeVoiceId;
  const voiceId = saved && provider.resolveVoiceId ? provider.resolveVoiceId(saved, config) : saved;
  const selected = voices.find((v) => v.id === voiceId);
  if (selected && voiceId !== saved && saved === settings.activeVoiceId) {
    await storage.saveSettings({ ...settings, activeVoiceId: selected.id });
  }
  if (config.providerId === 'mimo' && voiceId && !selected) {
    throw new Error(
      'Your saved MiMo voice is no longer listed. Choose a voice in Settings > Voices before playing.',
    );
  }
  const voice = selected ?? voices[0];
  if (!voice) throw new Error('No voice available for this provider.');
  if (req !== startReq) throw new DOMException('Superseded reading request', 'AbortError');
  run.session = { config, voice, providerId: config.providerId, generation: ++gen };
  playbackState.update({
    providerId: config.providerId,
    providerGroup: storage.getProviderGroupKey(config),
    configId: config.id,
    providerName: provider.name,
    voiceId: voice.id,
  });
}

export async function startPlayback(
  tabId: number,
  fromSelection = true,
  startChunk?: number,
  startOffset?: number,
) {
  if (run.tabId !== null && run.tabId !== tabId)
    sendTabMessage(run.tabId, { type: MSG.STOP }).catch(() => {});
  stopPlayback(true);
  const req = ++startReq;
  const myAttempt = (run.attemptId = ++attemptSeq);
  run.tabId = tabId;
  run.abort = new AbortController();
  playbackState.update({ status: 'loading', error: undefined, tabId });

  try {
    await ensureContentScript(tabId);
  } catch (e) {
    if (req !== startReq) return;
    return failPlayback(e, 'extraction');
  }
  if (req !== startReq) return;

  try {
    await initSession(req);
  } catch (e) {
    if (req !== startReq) return;
    console.error('Session init failed:', e);
    const hasProvider = await storage.getActiveProvider().catch(() => null);
    if (req !== startReq) return;
    return failPlayback(e, hasProvider ? 'provider' : 'no-provider');
  }

  let playback: Awaited<ReturnType<typeof storage.getSettings>>['playback'];
  try {
    ({ playback } = await storage.getSettings());
  } catch (e) {
    if (req === startReq) failPlayback(e, 'provider');
    return;
  }
  if (req !== startReq) return;
  setSpeed(clampProviderSpeed(run.session?.providerId, playback.defaultSpeed));
  setVolume(playback.defaultVolume);

  let ext: {
    url?: string;
    wordCount?: number;
    totalChunks?: number;
    chunks?: ChunkPayload[];
    error?: string;
    scope?: { kind: 'page' | 'selection'; wordCount: number };
    excerpt?: string;
    startChunk?: number;
    chunkWordCounts?: number[];
  };
  try {
    ext = await sendTabMessage(tabId, { type: MSG.EXTRACT_CONTENT, fromSelection, startOffset });
  } catch (e) {
    if (req !== startReq) return;
    return failPlayback(e, 'extraction');
  }
  if (req !== startReq) return;

  const total = ext.chunks?.length ?? ext.totalChunks ?? 0;
  if (ext.error || !total) return failPlayback(new Error(ext.error ?? 'No content'), 'extraction');

  run.chunks = ext.chunks ?? [];
  run.url = ext.scope?.kind === 'selection' ? undefined : ext.url;
  let idx = Math.max(0, startChunk ?? ext.startChunk ?? 0);
  if (run.url && startChunk === undefined && startOffset === undefined) {
    const saved = await storage.getProgress(run.url).catch(() => null);
    if (req !== startReq) return;
    if (saved && saved.chunkIndex > 0 && saved.chunkIndex < total) {
      idx = saved.chunkIndex;
      playbackState.update({ notice: 'Resuming from where you left off.' });
    }
  }
  idx = Math.max(0, Math.min(total - 1, Number.isFinite(idx) ? Math.floor(idx) : 0));
  playbackState.update({
    totalChunks: total,
    currentChunkIndex: idx,
    chunkWordCounts: ext.chunkWordCounts ?? run.chunks.map((c) => c.wordCount),
    scope: ext.scope ?? { kind: 'page', wordCount: ext.wordCount ?? 0 },
    excerpt: ext.excerpt ?? run.chunks[0]?.text,
    tabId,
    error: undefined,
  });
  try {
    await ensureOffscreenDocument();
  } catch (e) {
    if (req === startReq) failPlayback(e, 'provider', idx);
    return;
  }
  if (req !== startReq) return;
  await playLoop(tabId, idx, total, run.url, myAttempt);
}

export async function resumePlayback() {
  if (playbackState.getStatus() !== 'paused') return;
  const myRun = run;
  const myAttempt = myRun.attemptId;
  playbackState.setStatus('playing');
  try {
    await offscreen({ type: MSG.OFFSCREEN_RESUME });
  } catch (e) {
    if (run === myRun && myRun.attemptId === myAttempt) failPlayback(e);
  }
}

export function pausePlayback() {
  if (playbackState.getStatus() !== 'playing') return;
  playbackState.setStatus('paused');
  offscreen({ type: MSG.OFFSCREEN_PAUSE }).catch(() => {});
}

export function stopPlayback(preserveProgress = false) {
  startReq++;
  gen++;
  const stopAttempt = ++attemptSeq;
  run.abort?.abort();
  if (run.url && !preserveProgress) storage.clearProgress(run.url).catch(() => {});
  const tabId = run.tabId;
  run = fresh();
  run.tabId = tabId;
  stopWordTimingRelay();
  playbackState.reset();
  offscreen({ type: MSG.OFFSCREEN_STOP, attemptId: stopAttempt, workerId: WORKER_ID }, false).catch(
    () => {},
  );
}

export async function skipForward() {
  const s = playbackState.getState();
  if (s.status === 'idle') return;
  if (s.currentChunkIndex + 1 >= s.totalChunks) stopPlayback();
  else await skipToChunk(s.currentChunkIndex + 1);
}

export async function skipBackward() {
  const s = playbackState.getState();
  if (s.status !== 'idle') await skipToChunk(Math.max(0, s.currentChunkIndex - 1));
}

export async function skipToChunk(chunkIndex: number) {
  const s = playbackState.getState();
  if (!run.tabId || s.status === 'idle') return;
  const myRun = run;
  const myAttempt = (myRun.attemptId = ++attemptSeq);
  myRun.abort?.abort();
  myRun.abort = new AbortController();
  myRun.pending.clear();
  myRun.primed = null;
  stopWordTimingRelay();
  evictAudioCache(myRun.cache, chunkIndex);
  const target = Math.max(0, Math.min(s.totalChunks - 1, chunkIndex));
  playbackState.update({
    currentChunkIndex: target,
    status: 'loading',
    error: undefined,
    chunkProgress: 0,
  });
  try {
    await ensureOffscreenDocument();
    if (run !== myRun || myRun.attemptId !== myAttempt || myRun.abort.signal.aborted) return;
    await offscreen({ type: MSG.OFFSCREEN_STOP, attemptId: myAttempt, workerId: WORKER_ID }, false);
  } catch (err) {
    if (run === myRun && myRun.attemptId === myAttempt && !myRun.abort.signal.aborted)
      failPlayback(err, 'provider', target);
    return;
  }
  if (run !== myRun || myRun.attemptId !== myAttempt || myRun.abort.signal.aborted) return;
  await playLoop(myRun.tabId!, target, s.totalChunks, myRun.url, myAttempt);
}

export function setSpeed(speed: number) {
  playbackState.update({ speed });
  offscreen({
    type: MSG.OFFSCREEN_SET_SPEED,
    speed: run.chunkSpeed ? speed / run.chunkSpeed : speed,
  }).catch(() => {});
}

export function setVolume(volume: number) {
  playbackState.update({ volume });
  offscreen({ type: MSG.OFFSCREEN_SET_VOLUME, volume }).catch(() => {});
}

async function playLoop(
  tabId: number,
  startIdx: number,
  total: number,
  url: string | undefined,
  attemptId: number,
) {
  const myRun = run;
  const signal = myRun.abort?.signal;
  const stale = () => Boolean(signal?.aborted || run !== myRun || myRun.attemptId !== attemptId);
  for (let i = startIdx; i < total; i++) {
    if (stale()) return;
    const cached = myRun.cache.get(i);
    playbackState.update({
      currentChunkIndex: i,
      status: cached ? 'playing' : 'loading',
      currentTime: 0,
      chunkProgress: 0,
    });
    let synth: SynthChunk;
    try {
      synth = cached ?? (await fetchChunk(i, signal, true));
    } catch (err) {
      if (!stale()) failPlayback(err, 'provider', i);
      return;
    }
    if (stale()) return;

    myRun.cache.set(i, synth);
    evictAudioCache(myRun.cache, i);
    const completion = waitForChunkComplete(i, signal, attemptId);
    playbackState.setStatus('playing');
    myRun.chunkSpeed = synth.speed;
    const sp = playbackState.getState().speed;
    try {
      await offscreen(
        { type: MSG.OFFSCREEN_SET_SPEED, speed: myRun.chunkSpeed ? sp / myRun.chunkSpeed : sp },
        false,
      );
      if (stale()) return;
      if (myRun.primed === i) myRun.primed = null;
      else
        await offscreen(
          {
            type: MSG.OFFSCREEN_PLAY,
            audioBase64: synth.audioBase64,
            chunkIndex: i,
            attemptId,
            workerId: WORKER_ID,
          },
          false,
        );
    } catch (err) {
      if (!stale()) failPlayback(err, 'provider', i);
      return;
    }
    if (stale()) return;

    const myGen = gen;
    for (let j = 1; j <= LOOKAHEAD_BUFFER_SIZE; j++) {
      const idx = i + j;
      if (idx >= total || myRun.cache.has(idx)) continue;
      fetchChunk(idx, signal, false)
        .then(async (res) => {
          if (stale() || gen !== myGen) return;
          myRun.cache.set(idx, res);
          evictAudioCache(myRun.cache, i);
          const s = playbackState.getState();
          if (
            j === 1 &&
            s.status === 'playing' &&
            s.currentChunkIndex === i &&
            myRun.primed !== idx &&
            res.speed === myRun.chunkSpeed
          ) {
            await offscreen(
              {
                type: MSG.OFFSCREEN_SCHEDULE_NEXT,
                audioBase64: res.audioBase64,
                chunkIndex: idx,
                attemptId,
                workerId: WORKER_ID,
              },
              false,
            );
            if (!stale() && gen === myGen) myRun.primed = idx;
          }
        })
        .catch(() => {});
    }
    if (stale()) return;

    myRun.chunkWords = synth.wordCount;
    playbackState.update({ excerpt: synth.text });
    startWordTimingRelay(tabId, i, synth.text, synth.wordTimings);
    await completion;
    if (stale()) return;

    const done = playbackState.getState();
    myRun.obsWords += myRun.chunkWords;
    myRun.obsBaseSec += done.duration * myRun.chunkSpeed;
    myRun.elapsed = done.elapsedSeconds ?? myRun.elapsed;
    if (url)
      storage
        .saveProgress({ url, chunkIndex: i + 1, totalChunks: total, timestamp: Date.now() })
        .catch(() => {});
  }
  if (url) storage.clearProgress(url).catch(() => {});
  stopPlayback();
  playbackState.update({ notice: 'Finished. Thanks for listening.' });
}

function fetchChunk(
  idx: number,
  signal: AbortSignal | undefined,
  failover: boolean,
): Promise<SynthChunk> {
  const cached = run.cache.get(idx);
  if (cached) return Promise.resolve(cached);
  const ex = run.pending.get(idx);
  const track = (p: Promise<SynthChunk>) => {
    const w = p.finally(() => run.pending.get(idx)?.p === w && run.pending.delete(idx));
    run.pending.set(idx, { p: w, failover });
    return w;
  };
  if (ex) {
    if (!failover || ex.failover) return ex.p;
    return track(
      ex.p.catch((e) => (signal?.aborted ? Promise.reject(e) : synthesize(idx, signal, true))),
    );
  }
  return track(synthesize(idx, signal, failover));
}

async function synthesize(
  idx: number,
  signal: AbortSignal | undefined,
  failover: boolean,
): Promise<SynthChunk> {
  const myRun = run;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= (failover ? MAX_FAILOVER : 1); attempt++) {
    const active = myRun.session;
    const chunk = myRun.chunks[idx];
    if (!active || !chunk)
      throw new Error(!active ? 'No active playback session.' : `Failed to get chunk ${idx}`);
    if (signal?.aborted || run !== myRun)
      throw new DOMException('Playback synthesis aborted.', 'AbortError');
    try {
      const speed = clampProviderSpeed(active.config.providerId, playbackState.getState().speed);
      const res = await getProvider(active.config.providerId).synthesize(
        chunk.text,
        active.voice,
        active.config,
        { speed, signal },
      );
      if (!signal?.aborted && run === myRun && myRun.session?.generation === active.generation)
        clearHealth(active.config.id);
      return {
        chunkIndex: idx,
        audioBase64: bytesToBase64(res.audioData),
        text: chunk.text,
        wordCount: chunk.wordCount || chunk.text.split(/\s+/).length,
        wordTimings: res.wordTimings,
        speed,
      };
    } catch (err) {
      if (signal?.aborted || !failover || run !== myRun || myRun.session !== active) throw err;
      lastErr = err;
      myRun.failed.set(active.config.id, active.config.name);
      if (!(err instanceof ApiError) || !err.retryable) {
        if (err instanceof ApiError) markFailed(active.config.id, err);
        throw err;
      }
      if ((err.status >= 500 || err.status === 0) && attempt === 1) {
        await new Promise((r) => setTimeout(r, 1000));
        if (signal?.aborted || run !== myRun || myRun.session !== active)
          throw new DOMException('Playback synthesis aborted.', 'AbortError');
        continue;
      }
      markFailed(active.config.id, err);
      const next = await getNextCandidate(active, active.config.id);
      if (signal?.aborted || run !== myRun || myRun.session !== active)
        throw new DOMException('Playback synthesis aborted.', 'AbortError');
      if (!next) throw err;
      myRun.cache.clear();
      myRun.pending.clear();
      myRun.primed = null;
      myRun.session = { ...active, config: next, generation: ++gen };
      playbackState.update({
        configId: next.id,
        providerGroup: storage.getProviderGroupKey(next),
        notice: `${active.config.name} is resting. Switched to ${next.name}.`,
      });
    }
  }
  throw lastErr ?? new Error('Max failover attempts exceeded.');
}

export function handlePlaybackProgress(
  currentTime: number,
  duration: number,
  chunkIndex: number,
  attemptId?: number,
  workerId?: string,
): boolean {
  const s = playbackState.getState();
  if (!isCurrentAttempt(attemptId, workerId) || s.currentChunkIndex !== chunkIndex) return false;
  playbackState.update({
    currentTime,
    duration,
    chunkProgress: duration > 0 ? currentTime / duration : 0,
    elapsedSeconds: run.elapsed + currentTime / (s.speed / run.chunkSpeed),
    estimatedSeconds:
      run.obsWords > 0 && run.obsBaseSec > 0
        ? (((s.scope?.wordCount ?? 0) / run.obsWords) * run.obsBaseSec) / s.speed
        : undefined,
  });
  onPlaybackProgress(chunkIndex, currentTime, duration);
  return true;
}

export function failPlayback(
  error: unknown,
  fallback: PlaybackError['kind'] = 'provider',
  chunkIndex = playbackState.getState().currentChunkIndex,
) {
  const httpStatus = error instanceof ApiError ? error.status : undefined;
  const kind: PlaybackError['kind'] =
    httpStatus === 401 || httpStatus === 403
      ? 'auth'
      : httpStatus === 429
        ? 'rate-limited'
        : httpStatus === 0 || error instanceof TypeError
          ? 'network'
          : fallback;
  run.abort?.abort();
  stopWordTimingRelay();
  playbackState.update({
    status: 'error',
    error: {
      kind,
      httpStatus,
      chunkIndex,
      retryAt:
        error instanceof ApiError && error.retryAfterMs
          ? Date.now() + error.retryAfterMs
          : undefined,
      configNames: run.failed.size
        ? [...run.failed.values()]
        : run.session
          ? [run.session.config.name]
          : undefined,
      configIds: run.failed.size
        ? [...run.failed.keys()]
        : run.session
          ? [run.session.config.id]
          : undefined,
    },
  });
  offscreen(
    { type: MSG.OFFSCREEN_STOP, attemptId: run.attemptId, workerId: WORKER_ID },
    false,
  ).catch(() => {});
  if (run.url)
    storage
      .saveProgress({
        url: run.url,
        chunkIndex,
        totalChunks: playbackState.getState().totalChunks,
        timestamp: Date.now(),
      })
      .catch(() => {});
}

export async function retryPlayback() {
  const s = playbackState.getState();
  const myRun = run;
  const myAttempt = myRun.attemptId;
  const prev = myRun.session;
  if (s.status !== 'error' || myRun.tabId === null) return;
  if (!prev || !s.totalChunks)
    return startPlayback(myRun.tabId, s.scope?.kind === 'selection', s.error?.chunkIndex);
  playbackState.update({ status: 'loading', error: undefined });
  const req = startReq;
  const stillOwns = () => req === startReq && run === myRun && myRun.attemptId === myAttempt;
  let providers: ProviderConfig[];
  let settings: Awaited<ReturnType<typeof storage.getSettings>>;
  let config: ProviderConfig | null;
  try {
    [providers, settings] = await Promise.all([storage.getProviders(), storage.getSettings()]);
    if (!stillOwns() || myRun.session !== prev) return;
    const group = storage.getProviderGroupKey(prev.config);
    const same = settings.activeProviderGroup === group;
    config =
      (same
        ? providers.find((c) => c.id === prev.config.id && storage.getProviderGroupKey(c) === group)
        : undefined) ?? (await storage.getActiveProvider());
    if (!stillOwns() || myRun.session !== prev) return;
    if (!config)
      return failPlayback(new Error('No provider configured'), 'no-provider', s.error?.chunkIndex);
    await initSession(
      req,
      config,
      same && config.providerId === prev.providerId ? prev.voice.id : undefined,
    );
  } catch (e) {
    if (stillOwns()) failPlayback(e, 'provider', s.error?.chunkIndex);
    return;
  }
  if (!stillOwns()) return;
  setSpeed(clampProviderSpeed(config.providerId, s.speed));
  myRun.cache.clear();
  await skipToChunk(s.error?.chunkIndex ?? s.currentChunkIndex);
}

export async function changeVoice(voiceId: string) {
  const myRun = run;
  const myAttempt = myRun.attemptId;
  const stillOwns = () => run === myRun && myRun.attemptId === myAttempt;
  let settings: Awaited<ReturnType<typeof storage.getSettings>>;
  try {
    settings = await storage.getSettings();
  } catch (e) {
    if (stillOwns() && myRun.session) failPlayback(e);
    return;
  }
  if (!stillOwns()) return;
  if (!myRun.session || myRun.tabId === null)
    return storage.saveSettings({ ...settings, activeVoiceId: voiceId });
  const active = myRun.session;
  let voice;
  try {
    voice = (await getProvider(active.providerId).listVoices(active.config)).find(
      (v) => v.id === voiceId,
    );
  } catch (e) {
    if (stillOwns() && myRun.session === active) failPlayback(e);
    return;
  }
  if (!stillOwns() || myRun.session !== active) return;
  if (!voice)
    return playbackState.update({
      notice: 'That voice is no longer available. Your current voice is still playing.',
    });
  if (settings.activeProviderGroup === storage.getProviderGroupKey(active.config)) {
    try {
      await storage.saveSettings({ ...settings, activeVoiceId: voiceId });
    } catch (e) {
      if (stillOwns() && myRun.session === active) failPlayback(e);
      return;
    }
    if (!stillOwns() || myRun.session !== active) return;
  }
  myRun.abort?.abort();
  myRun.session = { ...active, voice, generation: ++gen };
  myRun.cache.clear();
  playbackState.update({ voiceId });
  await skipToChunk(playbackState.getState().currentChunkIndex);
}
