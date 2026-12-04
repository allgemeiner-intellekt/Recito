export interface ExtractionCacheEntry {
  key: string;
  title: string;
  wordCount: number;
  totalChunks: number;
  sourceElement: Pick<Element, 'isConnected' | 'textContent'> | null;
  sourceTextLength: number | null;
}

export function createExtractionCacheEntry(input: {
  key: string;
  title: string;
  wordCount: number;
  totalChunks: number;
  sourceElement: Element | null;
}): ExtractionCacheEntry {
  return {
    key: input.key,
    title: input.title,
    wordCount: input.wordCount,
    totalChunks: input.totalChunks,
    sourceElement: input.sourceElement,
    sourceTextLength: input.sourceElement?.textContent?.length ?? null,
  };
}

export function canReuseExtraction(entry: ExtractionCacheEntry | null, key: string): boolean {
  if (!entry || entry.key !== key || entry.totalChunks <= 0) return false;
  if (!entry.sourceElement) return true;
  if (!entry.sourceElement.isConnected) return false;
  return (entry.sourceElement.textContent?.length ?? null) === entry.sourceTextLength;
}
