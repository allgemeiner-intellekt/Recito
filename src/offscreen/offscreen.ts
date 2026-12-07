import { MSG, type ExtensionMessage } from '@shared/messages';
import { AudioPlayer } from './audio-player';
import { base64ToBytes } from '@shared/base64';

const player = new AudioPlayer();
const decode = (b64: string) => base64ToBytes(b64).buffer as ArrayBuffer;

const handlers: Partial<Record<ExtensionMessage['type'], (m: never) => Promise<void> | void>> = {
  [MSG.OFFSCREEN_PLAY]: (m: {
    audioBase64: string;
    chunkIndex: number;
    attemptId?: number;
    workerId?: string;
  }) => player.play(decode(m.audioBase64), m.chunkIndex, m.attemptId, m.workerId),
  [MSG.OFFSCREEN_SCHEDULE_NEXT]: (m: {
    audioBase64: string;
    chunkIndex: number;
    attemptId?: number;
    workerId?: string;
  }) => player.scheduleNext(decode(m.audioBase64), m.chunkIndex, m.attemptId, m.workerId),
  [MSG.OFFSCREEN_PAUSE]: () => player.pause(),
  [MSG.OFFSCREEN_RESUME]: () => player.resume(),
  [MSG.OFFSCREEN_STOP]: (m: { attemptId?: number; workerId?: string }) =>
    player.stop(m.attemptId, m.workerId),
  [MSG.OFFSCREEN_SET_SPEED]: (m: { speed: number }) => player.setSpeed(m.speed),
  [MSG.OFFSCREEN_SET_VOLUME]: (m: { volume: number }) => player.setVolume(m.volume),
};

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  const handler = handlers[message.type];
  if (!handler) return false;
  Promise.resolve(handler(message as never))
    .then(() => sendResponse({ ok: true }))
    .catch((err) => sendResponse({ error: String(err) }));
  return true;
});
