// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { MSG } from '@shared/messages';
import { DEFAULT_SETTINGS } from '@shared/constants';
import { stubChromeStorage, stubCssHighlights } from '../test-utils';

vi.mock('./mount', () => ({ mountToolbar: vi.fn() }));
vi.mock('./extraction/extractor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./extraction/extractor')>();
  const { buildTextNodeMap, collectBlocks } = await import('./extraction/blocks');
  return {
    ...actual,
    extractContent: () => {
      const article = document.querySelector('article')!;
      const textMap = buildTextNodeMap(document.body);
      const blocks = collectBlocks(textMap, { include: (n) => article.contains(n) });
      const textContent = blocks.map((b) => b.text).join('\n\n');
      return {
        title: 'Private title',
        include: (n: Text) => article.contains(n),
        blocks,
        textMap,
        textContent,
        wordCount: textContent.split(/\s+/).filter(Boolean).length,
        sourceElement: article,
      };
    },
  };
});

function stubEnv(getSkipRefs = () => false) {
  stubCssHighlights();
  stubChromeStorage(
    {},
    {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({
            [key]:
              key === 'ir-settings'
                ? {
                    ...DEFAULT_SETTINGS,
                    playback: { ...DEFAULT_SETTINGS.playback, skipReferences: getSkipRefs() },
                  }
                : undefined,
          })),
          set: vi.fn().mockResolvedValue(undefined),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      runtime: { sendMessage: vi.fn().mockResolvedValue({ ok: true }) },
    },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('seeks inside a selection and switches to page scope at the clicked text outside it', async () => {
  document.body.innerHTML = '<article><p>Outside passage.</p><p>Selected passage.</p></article>';
  stubEnv();
  const selected = document.querySelectorAll('p')[1].firstChild!;
  const outside = document.querySelector('p')!.firstChild!;
  const caret = vi.fn(() => ({ offsetNode: selected, offset: 2 }));
  Object.defineProperty(document, 'caretPositionFromPoint', { configurable: true, value: caret });
  const range = document.createRange();
  range.selectNodeContents(document.querySelectorAll('p')[1]);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);

  const { handleMessage } = await import('./runtime');
  const { useToolbarStore } = await import('./state/store');
  const selection = await handleMessage({ type: MSG.EXTRACT_CONTENT, fromSelection: true });
  expect(selection).toMatchObject({
    scope: { kind: 'selection', wordCount: 2 },
    excerpt: 'Selected passage.',
  });

  useToolbarStore.getState().setStatus('playing');
  selected.parentElement!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }),
  );
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
    type: MSG.SEEK_TO_CHUNK,
    chunkIndex: 0,
  });

  useToolbarStore.getState().setStatus('playing');
  caret.mockReturnValue({ offsetNode: outside, offset: 2 });
  outside.parentElement!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }),
  );
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
    type: MSG.PLAY,
    fromSelection: false,
    startOffset: 2,
  });

  const page = await handleMessage({
    type: MSG.EXTRACT_CONTENT,
    fromSelection: false,
    startOffset: 2,
  });
  expect(page).toMatchObject({ scope: { kind: 'page' }, startChunk: 0 });
  await handleMessage({ type: MSG.STOP });
});

it('refreshes cached page text when skipping references is enabled or disabled', async () => {
  document.body.innerHTML =
    '<article><p>Main words.</p><h2>References</h2><p>Reference words.</p></article>';
  window.getSelection()?.removeAllRanges();
  let skip = false;
  stubEnv(() => skip);
  const { handleMessage } = await import('./runtime');
  const read = async () => {
    const res = (await handleMessage({ type: MSG.EXTRACT_CONTENT, fromSelection: false })) as {
      chunks: Array<{ text: string }>;
    };
    return res.chunks.map((c) => c.text).join(' ');
  };
  expect(await read()).toContain('Reference words');
  skip = true;
  expect(await read()).not.toContain('Reference words');
  skip = false;
  expect(await read()).toContain('Reference words');
  await handleMessage({ type: MSG.STOP });
});

it('re-extracts on replay when visibility, text, or DOM order changes', async () => {
  document.body.innerHTML =
    '<article><p>Main summer text.</p><details><summary>Appendix</summary><p>Hidden detail.</p></details></article>';
  window.getSelection()?.removeAllRanges();
  stubEnv();
  const { handleMessage } = await import('./runtime');
  const read = async () => {
    const res = (await handleMessage({ type: MSG.EXTRACT_CONTENT, fromSelection: false })) as {
      chunks: Array<{ text: string }>;
      reused?: boolean;
    };
    await handleMessage({ type: MSG.STOP });
    return { text: res.chunks.map((c) => c.text).join(' '), reused: res.reused === true };
  };
  expect(await read()).toEqual({ text: 'Main summer text. Appendix', reused: false });
  expect(await read()).toEqual({ text: 'Main summer text. Appendix', reused: true });
  document.querySelector('details')!.open = true;
  expect(await read()).toEqual({
    text: 'Main summer text. Appendix Hidden detail.',
    reused: false,
  });
  document.querySelector('p')!.firstChild!.nodeValue = 'Main winter text.';
  expect(await read()).toEqual({
    text: 'Main winter text. Appendix Hidden detail.',
    reused: false,
  });
  const article = document.querySelector('article')!;
  article.prepend(article.lastElementChild!);
  expect(await read()).toEqual({
    text: 'Appendix Hidden detail. Main winter text.',
    reused: false,
  });
  expect(await read()).toEqual({ text: 'Appendix Hidden detail. Main winter text.', reused: true });
});

it('rejects superseded overlapping extractions without clobbering the newer one', async () => {
  document.body.innerHTML = '<article><p>First version.</p></article>';
  window.getSelection()?.removeAllRanges();
  let releaseFirst!: () => void;
  let calls = 0;
  stubCssHighlights();
  stubChromeStorage(
    {},
    {
      storage: {
        local: {
          get: vi.fn(async (key: string) => {
            if (key === 'ir-settings' && ++calls === 1) {
              await new Promise<void>((r) => {
                releaseFirst = r;
              });
            }
            return { [key]: key === 'ir-settings' ? DEFAULT_SETTINGS : undefined };
          }),
          set: vi.fn().mockResolvedValue(undefined),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      runtime: { sendMessage: vi.fn().mockResolvedValue({ ok: true }) },
    },
  );
  const { handleMessage } = await import('./runtime');
  const first = handleMessage({ type: MSG.EXTRACT_CONTENT, fromSelection: false });
  document.body.innerHTML = '<article><p>Second version.</p></article>';
  const second = await handleMessage({ type: MSG.EXTRACT_CONTENT, fromSelection: false });
  releaseFirst();
  expect(await first).toEqual({ error: 'Superseded extraction.' });
  expect(second).toMatchObject({ excerpt: 'Second version.' });
  await handleMessage({ type: MSG.STOP });
});

it('rejects extraction if the tab navigates during async settings lookup', async () => {
  window.history.replaceState({}, '', '/page-a');
  document.body.innerHTML = '<article><p>Page A text.</p></article>';
  window.getSelection()?.removeAllRanges();
  let release!: () => void;
  stubCssHighlights();
  stubChromeStorage(
    {},
    {
      storage: {
        local: {
          get: vi.fn(async (key: string) => {
            if (key === 'ir-settings')
              await new Promise<void>((r) => {
                release = r;
              });
            return { [key]: key === 'ir-settings' ? DEFAULT_SETTINGS : undefined };
          }),
          set: vi.fn().mockResolvedValue(undefined),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      runtime: { sendMessage: vi.fn().mockResolvedValue({ ok: true }) },
    },
  );
  const { handleMessage } = await import('./runtime');
  const pending = handleMessage({ type: MSG.EXTRACT_CONTENT, fromSelection: false });
  window.history.pushState({}, '', '/page-b');
  document.body.innerHTML = '<article><p>Page B text.</p></article>';
  release();
  expect(await pending).toEqual({ error: 'Superseded extraction.' });
});
