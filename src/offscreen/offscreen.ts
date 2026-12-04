import { MSG, type ExtensionMessage } from '@shared/messages';
import { AudioPlayer } from './audio-player';
import { base64ToBytes } from '@shared/base64';

const player = new AudioPlayer();

function isOffscreenMessage(message: ExtensionMessage): boolean {
  return (
    message.type === MSG.OFFSCREEN_PLAY ||
    message.type === MSG.OFFSCREEN_SCHEDULE_NEXT ||
    message.type === MSG.OFFSCREEN_PAUSE ||
    message.type === MSG.OFFSCREEN_RESUME ||
    message.type === MSG.OFFSCREEN_STOP ||
    message.type === MSG.OFFSCREEN_SET_SPEED ||
    message.type === MSG.OFFSCREEN_SET_VOLUME
  );
}

chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage, _sender, sendResponse) => {
    if (!isOffscreenMessage(message)) {
      return false;
    }

    handleMessage(message).then(sendResponse).catch((err) => {
      sendResponse({ error: String(err) });
    });
    return true;
  },
);

async function handleMessage(message: ExtensionMessage): Promise<unknown> {
  switch (message.type) {
    case MSG.OFFSCREEN_PLAY: {
      await player.play(base64ToBytes(message.audioBase64).buffer as ArrayBuffer, message.chunkIndex);
      return { ok: true };
    }

    case MSG.OFFSCREEN_SCHEDULE_NEXT: {
      await player.scheduleNext(
        base64ToBytes(message.audioBase64).buffer as ArrayBuffer,
        message.chunkIndex,
      );
      return { ok: true };
    }

    case MSG.OFFSCREEN_PAUSE:
      player.pause();
      return { ok: true };

    case MSG.OFFSCREEN_RESUME:
      player.resume();
      return { ok: true };

    case MSG.OFFSCREEN_STOP:
      player.stop();
      return { ok: true };

    case MSG.OFFSCREEN_SET_SPEED:
      player.setSpeed(message.speed);
      return { ok: true };

    case MSG.OFFSCREEN_SET_VOLUME:
      player.setVolume(message.volume);
      return { ok: true };
  }
}
