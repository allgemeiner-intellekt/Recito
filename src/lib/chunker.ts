import type { TextBlock, TextChunk } from '@shared/types';
import { splitSentenceStrings } from '../content/extraction/sentence-splitter';

interface ChunkConfig {
  splitThreshold: number;
  maxWords: number;
}
const DEFAULT_CONFIG: ChunkConfig = { maxWords: 50, splitThreshold: 80 };
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

function splitAtClauseBoundary(text: string, maxWords: number): string[] {
  const parts = text.split(/(?<=[,;\u2014])\s+/);
  if (parts.length <= 1) return [text];
  const merged: string[] = [];
  let current = '';
  for (const part of parts) {
    const combined = current ? `${current} ${part}` : part;
    if (countWords(combined) > maxWords && current) {
      merged.push(current.trim());
      current = part;
    } else current = combined;
  }
  if (current.trim()) merged.push(current.trim());
  return merged;
}

function splitParagraph(paragraph: string, config: ChunkConfig): string[] {
  return splitSentenceStrings(paragraph.trim())
    .flatMap((s) =>
      countWords(s) > config.splitThreshold ? splitAtClauseBoundary(s, config.maxWords) : [s],
    )
    .map((s) => s.trim())
    .filter(Boolean);
}

export function chunkText(text: string, config: ChunkConfig = DEFAULT_CONFIG): TextChunk[] {
  if (!text.trim()) return [];
  const raw = text
    .split(/\n\s*\n/)
    .filter((p) => p.trim())
    .flatMap((p) => splitParagraph(p, config));
  const chunks: TextChunk[] = [];
  let cursor = 0;
  for (const piece of raw) {
    const idx = text.indexOf(piece, cursor);
    const startOffset = idx >= 0 ? idx : cursor;
    const endOffset = startOffset + piece.length;
    chunks.push({
      index: chunks.length,
      text: piece,
      startOffset,
      endOffset,
      wordCount: countWords(piece),
    });
    if (idx >= 0) cursor = endOffset;
  }
  return chunks;
}

export function chunkBlocks(
  blocks: TextBlock[],
  config: ChunkConfig = DEFAULT_CONFIG,
): TextChunk[] {
  const chunks: TextChunk[] = [];
  for (const block of blocks) {
    const pieces = block.heading ? [block.text] : splitParagraph(block.text, config);
    let cursor = 0;
    for (const piece of pieces) {
      const at = block.text.indexOf(piece, cursor);
      if (at < 0) continue;
      cursor = at + piece.length;
      const domOffsets = block.offsets.slice(at, cursor);
      chunks.push({
        index: chunks.length,
        text: piece,
        startOffset: domOffsets[0],
        endOffset: domOffsets[domOffsets.length - 1] + 1,
        wordCount: countWords(piece),
        domOffsets,
      });
    }
  }
  return chunks;
}
