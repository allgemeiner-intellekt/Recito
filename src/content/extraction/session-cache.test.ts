// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('chrome', { storage: { onChanged: { addListener: vi.fn() } } });

describe('extraction session cache', () => {
  it('reuses extraction while the source element is connected and length-stable', async () => {
    const { canReuseExtraction } = await import('../runtime');
    const sourceElement = { isConnected: true, textContent: 'Article text' } as Element;
    const entry = {
      key: 'k',
      title: 'T',
      wordCount: 2,
      totalChunks: 1,
      sourceElement,
      sourceTextLength: sourceElement.textContent!.length,
    };
    expect(canReuseExtraction(entry, 'k')).toBe(true);
    sourceElement.textContent = 'Article text changed';
    expect(canReuseExtraction(entry, 'k')).toBe(false);
  });
});
