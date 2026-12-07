export interface CapturedRun {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  baseline: number;
  spaceBefore?: boolean;
}

export interface WereadCapture {
  url: string;
  runs: CapturedRun[];
  width: number;
  captureMs: number;
  truncated: boolean;
}

export interface PositionedRun extends CapturedRun {
  startOffset: number;
  endOffset: number;
}

export function lowerBound<T>(items: T[], less: (item: T) => boolean): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (less(items[mid])) low = mid + 1;
    else high = mid;
  }
  return low;
}

const needsWordSeparator = (left: string, right: string) =>
  !!left &&
  !!right &&
  !/\s$/.test(left) &&
  !/^\s/.test(right) &&
  /[\p{Script=Latin}\p{N},.;:!?…)\]"”’]$/u.test(left) &&
  /^[\p{Script=Latin}\p{N}("“‘']/u.test(right);

export function assembleChapter(input: CapturedRun[]): { text: string; runs: PositionedRun[] } {
  const ordered = input
    .map((r) => ({ ...r, text: r.text.replace(/\u200b/g, '') }))
    .filter((r) => r.text.length > 0)
    .sort((a, b) => a.baseline - b.baseline || a.x - b.x);
  const lines: CapturedRun[][] = [];
  for (const run of ordered) {
    const line = lines.at(-1);
    if (line && Math.abs(line[0].baseline - run.baseline) < 3) line.push(run);
    else lines.push([run]);
  }
  const gaps = lines.slice(1).map((line, i) => line[0].baseline - lines[i][0].baseline);
  const normalGap = gaps.length
    ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 3)]
    : Infinity;
  let text = '';
  const runs: PositionedRun[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].sort((a, b) => a.x - b.x);
    if (i > 0 && gaps[i - 1] > normalGap * 1.35) text += '\n\n';
    else if (i > 0 && needsWordSeparator(text, line[0].text)) text += ' ';
    for (let j = 0; j < line.length; j++) {
      const run = line[j];
      const prev = line[j - 1];
      const sourceSpace =
        run.spaceBefore === true &&
        (/[\p{Script=Latin}\p{N}]$/u.test(text) || /^[\p{Script=Latin}\p{N}]/u.test(run.text));
      const layoutSpace =
        !!prev &&
        run.x - prev.x - prev.width > Math.min(run.height, prev.height) * 0.12 &&
        needsWordSeparator(text, run.text);
      if ((sourceSpace || layoutSpace) && text && !/\s$/.test(text) && !/^\s/.test(run.text))
        text += ' ';
      const startOffset = text.length;
      text += run.text;
      runs.push({ ...run, startOffset, endOffset: text.length });
    }
  }
  return { text, runs };
}
