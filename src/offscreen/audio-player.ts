import { MSG } from '@shared/messages';
import { PROGRESS_REPORT_INTERVAL_MS } from '@shared/constants';

interface Queued {
  buffer: AudioBuffer;
  index: number;
  attemptId?: number;
  workerId?: string;
  source: AudioBufferSourceNode | null;
  startAt: number;
}

export class AudioPlayer {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private buffer: AudioBuffer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private startTime = 0;
  private pauseOffset = 0;
  private playing = false;
  private chunkIndex = -1;
  private attemptId?: number;
  private playWorkerId?: string;
  private workerId?: string;
  private retiredWorkers = new Set<string>();
  private lastAttemptId = 0;
  private rate = 1;
  private volume = 1;
  private next: Queued | null = null;
  private playVer = 0;
  private queueVer = 0;
  private pendingPlay: { ver: number; promise: Promise<void> } | null = null;

  private context() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private acceptAttempt(attemptId?: number, workerId?: string): boolean {
    if (workerId !== undefined) {
      if (this.retiredWorkers.has(workerId)) return false;
      if (this.workerId && workerId !== this.workerId) {
        this.retiredWorkers.add(this.workerId);
        this.workerId = workerId;
        this.lastAttemptId = 0;
      } else {
        this.workerId ??= workerId;
      }
    }
    if (attemptId !== undefined && attemptId < this.lastAttemptId) return false;
    if (attemptId !== undefined) this.lastAttemptId = attemptId;
    return true;
  }

  async play(audioData: ArrayBuffer, chunkIndex: number, attemptId?: number, workerId?: string) {
    if (!this.acceptAttempt(attemptId, workerId)) return;
    const promise = (async () => {
      this.stop(attemptId, workerId);
      const ver = this.playVer;
      const ctx = this.context();
      if (ctx.state === 'suspended') await ctx.resume();
      if (ver !== this.playVer) return;
      const buf = await ctx.decodeAudioData(audioData.slice(0));
      if (ver !== this.playVer) return;
      this.buffer = buf;
      this.chunkIndex = chunkIndex;
      this.attemptId = attemptId;
      this.playWorkerId = workerId;
      this.start();
    })();
    const pending = { ver: this.playVer, promise };
    this.pendingPlay = pending;
    try {
      await promise;
    } finally {
      if (this.pendingPlay === pending) this.pendingPlay = null;
    }
  }

  async scheduleNext(
    audioData: ArrayBuffer,
    chunkIndex: number,
    attemptId?: number,
    workerId?: string,
  ) {
    if (!this.acceptAttempt(attemptId, workerId)) return;
    const p = this.pendingPlay;
    if (p) {
      if (p.ver !== this.playVer) return;
      await p.promise;
      if (p.ver !== this.playVer) return;
    }
    if (!this.buffer) return this.play(audioData, chunkIndex, attemptId, workerId);

    const ver = ++this.queueVer;
    this.kill(this.next?.source);
    this.next = null;
    const buf = await this.context().decodeAudioData(audioData.slice(0));
    if (ver !== this.queueVer) return;

    if (!this.playing && this.source) {
      this.buffer = buf;
      this.chunkIndex = chunkIndex;
      this.attemptId = attemptId;
      this.playWorkerId = workerId;
      this.pauseOffset = 0;
      return this.start();
    }
    this.next = { buffer: buf, index: chunkIndex, attemptId, workerId, source: null, startAt: 0 };
    this.scheduleQueued();
  }

  private makeSource(buffer: AudioBuffer) {
    const s = this.ctx!.createBufferSource();
    s.buffer = buffer;
    s.playbackRate.value = this.rate;
    s.connect(this.gain!);
    s.onended = () => this.complete(s);
    return s;
  }

  private start() {
    this.source = this.makeSource(this.buffer!);
    this.startTime = this.ctx!.currentTime;
    this.source.start(0, this.pauseOffset);
    this.playing = true;
    this.scheduleQueued();
    clearInterval(this.timer ?? undefined);
    this.timer = setInterval(
      () =>
        this.send({
          type: MSG.PLAYBACK_PROGRESS,
          currentTime: this.getCurrentTime(),
          duration: this.getDuration(),
          chunkIndex: this.chunkIndex,
          ...(this.attemptId !== undefined && { attemptId: this.attemptId }),
          ...(this.playWorkerId !== undefined && { workerId: this.playWorkerId }),
        }),
      PROGRESS_REPORT_INTERVAL_MS,
    );
  }

  private scheduleQueued() {
    if (!this.next || !this.playing) return;
    this.kill(this.next.source);
    this.next.startAt =
      this.ctx!.currentTime +
      Math.max(0, (this.buffer!.duration - this.getCurrentTime()) / this.rate);
    this.next.source = this.makeSource(this.next.buffer);
    this.next.source.start(this.next.startAt);
  }

  private complete(source: AudioBufferSourceNode) {
    if (source !== this.source || !this.playing) return;
    const doneIndex = this.chunkIndex;
    const doneAttempt = this.attemptId;
    const doneWorker = this.playWorkerId;
    source.disconnect();
    if (this.next?.source) {
      ({
        source: this.source,
        buffer: this.buffer,
        index: this.chunkIndex,
        attemptId: this.attemptId,
        workerId: this.playWorkerId,
        startAt: this.startTime,
      } = this.next);
      this.pauseOffset = 0;
      this.next = null;
    } else {
      this.playing = false;
      clearInterval(this.timer ?? undefined);
      this.timer = null;
    }
    this.send({
      type: MSG.CHUNK_COMPLETE,
      chunkIndex: doneIndex,
      ...(doneAttempt !== undefined && { attemptId: doneAttempt }),
      ...(doneWorker !== undefined && { workerId: doneWorker }),
    });
  }

  private kill(source?: AudioBufferSourceNode | null) {
    if (!source) return;
    source.onended = null;
    source.stop();
    source.disconnect();
  }

  pause() {
    if (!this.playing) return;
    this.pauseOffset = this.getCurrentTime();
    this.playing = false;
    this.kill(this.source);
    this.source = null;
    this.kill(this.next?.source);
    if (this.next) this.next.source = null;
    clearInterval(this.timer ?? undefined);
    this.timer = null;
  }

  resume() {
    if (!this.playing && this.buffer) this.start();
  }

  stop(attemptId?: number, workerId?: string) {
    if (!this.acceptAttempt(attemptId, workerId)) return;
    this.playVer++;
    this.queueVer++;
    this.playing = false;
    clearInterval(this.timer ?? undefined);
    this.timer = null;
    this.kill(this.source);
    this.kill(this.next?.source);
    this.source = this.buffer = this.next = null;
    this.pauseOffset = 0;
    this.chunkIndex = -1;
    this.attemptId = undefined;
    this.playWorkerId = undefined;
  }

  setSpeed(rate: number) {
    this.pauseOffset = this.getCurrentTime();
    if (this.ctx) this.startTime = this.ctx.currentTime;
    this.rate = rate;
    if (this.source && this.playing) {
      this.source.playbackRate.value = rate;
      this.scheduleQueued();
    }
  }

  setVolume(level: number) {
    this.volume = Math.max(0, Math.min(1, level));
    if (this.gain) this.gain.gain.value = this.volume;
  }

  getCurrentTime = () =>
    !this.ctx || !this.playing
      ? this.pauseOffset
      : this.pauseOffset + (this.ctx.currentTime - this.startTime) * this.rate;

  getDuration = () => this.buffer?.duration ?? 0;

  private send(msg: Record<string, unknown>) {
    chrome.runtime.sendMessage(msg).catch((e) => {
      if (!e?.message?.includes('Receiving end does not exist')) console.debug('[audio-player]', e);
    });
  }
}
