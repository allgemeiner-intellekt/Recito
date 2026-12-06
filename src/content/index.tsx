import { MSG, type ExtensionMessage } from '@shared/messages';

const accepted = new Set<string>([
  MSG.GET_PAGE_INFO,
  MSG.EXTRACT_CONTENT,
  MSG.PLAYBACK_STATE_CHANGED,
  MSG.PLAYBACK_PROGRESS,
  MSG.CHUNK_COMPLETE,
  MSG.WORD_TIMING,
  MSG.STOP,
]);
let runtime: Promise<typeof import('./runtime')> | undefined;

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, respond) => {
  if (!accepted.has(message.type)) return false;
  if (message.type === MSG.GET_PAGE_INFO && message.ping) {
    respond({ ok: true });
    return false;
  }
  (runtime ??= import('./runtime'))
    .then((m) => m.handleMessage(message))
    .then(respond)
    .catch((err) => respond({ error: err instanceof Error ? err.message : String(err) }));
  return true;
});
