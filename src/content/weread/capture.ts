import type { CapturedRun, WereadCapture } from './model';
import type { WereadCaptureRequest, WereadCaptureResponse } from '@shared/messages';

/** Retain the chapter's DOM geometry just before WeRead converts it to Canvas. */
export function installWereadCapture(): () => void {
  const original = Element.prototype.getBoundingClientRect;
  let seen = new WeakMap<Element, string>();
  const empty = (width = 0): WereadCapture => ({
    url: location.href,
    runs: [],
    width,
    captureMs: 0,
    truncated: false,
  });
  let snapshot = empty();
  let capturing = false;
  const reqType: WereadCaptureRequest['type'] = 'recito:weread:request';
  const resType: WereadCaptureResponse<WereadCapture>['type'] = 'recito:weread:response';

  Element.prototype.getBoundingClientRect = function () {
    const rect = original.call(this);
    if (
      !capturing &&
      (this.id === 'preRenderContainer' || this.classList.contains('preRenderContainer')) &&
      rect.width > 0
    ) {
      capturing = true;
      try {
        const key = `${location.href}:${rect.width}:${rect.height}:${this.innerHTML}`;
        if (seen.get(this) !== key) {
          seen = new WeakMap();
          snapshot = empty(rect.width);
          const start = performance.now();
          const runs: CapturedRun[] = [];
          const walker = document.createTreeWalker(this, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          let truncated = false;
          let pendingSpace = false;
          for (let node = walker.nextNode(); node && !truncated; node = walker.nextNode()) {
            const parent = node.parentElement;
            if (
              !parent ||
              parent.closest('style, script, noscript, .chapterTitle, [data-wr-id="chapterTitle"]')
            )
              continue;
            const text = node.nodeValue ?? '';
            for (let off = 0; off < text.length; ) {
              const ch = String.fromCodePoint(text.codePointAt(off)!);
              range.setStart(node, off);
              range.setEnd(node, off + ch.length);
              const box = range.getBoundingClientRect();
              if (box.width > 0 && box.height > 0) {
                runs.push({
                  text: ch,
                  x: box.left - rect.left,
                  y: box.top - rect.top,
                  width: box.width,
                  height: box.height,
                  baseline: box.top - rect.top + box.height / 2,
                  ...(pendingSpace ? { spaceBefore: true } : {}),
                });
                pendingSpace = false;
              } else if (/\s/.test(ch)) pendingSpace = true;
              off += ch.length;
              if (runs.length >= 50000) {
                truncated = true;
                break;
              }
            }
          }
          snapshot = {
            url: location.href,
            runs,
            width: rect.width,
            captureMs: performance.now() - start,
            truncated,
          };
          if (runs.length > 0) seen.set(this, key);
        }
      } catch {
        seen = new WeakMap();
        snapshot = empty();
      } finally {
        capturing = false;
      }
    }
    return rect;
  };

  const onRequest = () => {
    const response: WereadCaptureResponse<WereadCapture> = { type: resType, payload: snapshot };
    document.dispatchEvent(new CustomEvent(resType, { detail: JSON.stringify(response) }));
  };
  document.addEventListener(reqType, onRequest);
  return () => {
    Element.prototype.getBoundingClientRect = original;
    document.removeEventListener(reqType, onRequest);
  };
}
