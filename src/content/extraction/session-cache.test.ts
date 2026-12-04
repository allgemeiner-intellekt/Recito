import { describe, expect, it } from 'vitest';
import {
  canReuseExtraction,
  createExtractionCacheEntry,
} from './session-cache';

describe('extraction session cache helpers', () => {
  it('reuses document extraction while the source element is connected and length-stable', () => {
    const sourceElement = {
      isConnected: true,
      textContent: 'Article text',
    } as Pick<Element, 'isConnected' | 'textContent'> as Element;
    const entry = createExtractionCacheEntry({
      key: 'cache-key',
      title: 'Title',
      wordCount: 2,
      totalChunks: 1,
      sourceElement,
    });

    expect(canReuseExtraction(entry, 'cache-key')).toBe(true);

    sourceElement.textContent = 'Article text changed';
    expect(canReuseExtraction(entry, 'cache-key')).toBe(false);
  });
});
