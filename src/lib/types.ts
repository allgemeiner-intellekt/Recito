export interface ProviderConfig {
  id: string;
  providerId: string;
  name: string;
  apiKey: string;
  baseUrl?: string;
  extraParams?: Record<string, unknown>;
}
export interface Voice {
  id: string;
  name: string;
  language?: string;
}
export interface WordTiming {
  word: string;
  startTime: number;
  endTime: number;
  charStart?: number;
  charEnd?: number;
}
export interface SynthesisResult {
  audioData: ArrayBuffer;
  format: 'mp3' | 'wav';
  wordTimings?: WordTiming[];
}
export interface SynthesisOptions {
  speed?: number;
  signal?: AbortSignal;
}
export interface TTSProvider {
  id: string;
  name: string;
  listVoices(config: ProviderConfig): Promise<Voice[]>;
  synthesize(
    text: string,
    voice: Voice,
    config: ProviderConfig,
    options?: SynthesisOptions,
  ): Promise<SynthesisResult>;
  resolveVoiceId?(voiceId: string, config: ProviderConfig): string;
}

export interface ContentScope {
  title: string;
  include: (node: Text) => boolean;
  sourceElement: Element | null;
}
export interface TextBlock {
  text: string;
  offsets: number[];
  heading: boolean;
}
export interface TextNodeEntry {
  node: Text;
  globalStart: number;
  globalEnd: number;
}
export interface TextMapResult {
  entries: TextNodeEntry[];
  text: string;
}
export interface ExtractionResult {
  title: string;
  include: (node: Text) => boolean;
  blocks: TextBlock[];
  textMap: TextMapResult;
  textContent: string;
  wordCount: number;
  sourceElement: Element | null;
}
export interface TextChunk {
  index: number;
  text: string;
  startOffset: number;
  endOffset: number;
  wordCount: number;
  domOffsets?: number[];
}
export interface SentenceBoundary {
  text: string;
  startOffset: number;
  endOffset: number;
}

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';
export interface PlaybackError {
  kind: 'no-provider' | 'auth' | 'rate-limited' | 'network' | 'provider' | 'extraction';
  httpStatus?: number;
  configNames?: string[];
  configIds?: string[];
  retryAt?: number;
  chunkIndex: number;
}
export interface ReadingScope {
  kind: 'page' | 'selection';
  wordCount: number;
}
export interface PlaybackState {
  status: PlaybackStatus;
  currentChunkIndex: number;
  totalChunks: number;
  chunkProgress: number;
  currentTime: number;
  duration: number;
  speed: number;
  volume: number;
  error?: PlaybackError;
  scope?: ReadingScope;
  excerpt?: string;
  tabId?: number;
  providerId?: string;
  providerGroup?: string;
  configId?: string;
  providerName?: string;
  voiceId?: string;
  notice?: string;
  estimatedSeconds?: number;
  elapsedSeconds?: number;
  chunkWordCounts?: number[];
}

export type InkColor = 'blue' | 'amber' | 'rose' | 'mint';
export type HighlightStyle = 'marker' | 'underline' | 'sentence';
export type ThemeMode = 'system' | 'light' | 'dark';
export interface ResolvedHighlightSettings {
  style: HighlightStyle;
  wordColor: string;
  sentenceColor: string;
  wordEnabled: boolean;
  sentenceEnabled: boolean;
  autoScroll: boolean;
}
export interface PlaybackSettings {
  defaultSpeed: number;
  defaultVolume: number;
  skipReferences: boolean;
}
export interface AppSettings {
  activeProviderId?: string | null;
  activeProviderGroup: string | null;
  activeVoiceId: string | null;
  playback: PlaybackSettings;
  theme: ThemeMode;
  ink: InkColor;
  highlightStyle: HighlightStyle;
  followAlong: boolean;
  playerPosition: 'rail-right' | 'rail-left';
  playerOffset: number;
  tuckWhilePlaying: boolean;
  iconClick: 'popup' | 'read';
  onboardingComplete: boolean;
}
export interface PageInfo {
  scope?: ReadingScope;
  excerpt?: string;
  savedChunk?: number;
  savedTotal?: number;
  wordCount: number;
  title: string;
  isPlaying: boolean;
  currentChunk: number;
  totalChunks: number;
}
