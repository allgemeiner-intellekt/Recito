import type { ContentScope, ExtractionResult } from '@shared/types';
import { buildTextNodeMap, collectBlocks } from './blocks';
import { commonAncestor, extractGeneric, wordCount } from './generic';

const CHAT_SITES: [RegExp, string][] = [
  [
    /(?:^|\.)claude\.ai$/,
    '[data-testid="user-message"],.font-claude-message,.font-claude-response',
  ],
  [/(?:^|\.)chatgpt\.com$|^chat\.openai\.com$/, '[data-message-author-role]'],
  [/^gemini\.google\.com$/, 'user-query,model-response'],
  [/^copilot\.microsoft\.com$/, '[data-content="user-message"],[data-content="ai-message"]'],
  [/^(?:www\.)?perplexity\.ai$/, '[data-testid="message"],.prose'],
  [/^chat\.deepseek\.com$/, '.ds-markdown,[class*="message"]'],
  [/(?:^|\.)kimi\.com$|^kimi\.moonshot\.cn$/, '.chat-content-item,[class*="segment-content"]'],
];

export function getSelectedText(): { text: string; range: Range } | null {
  const sel = window.getSelection();
  const text = sel && !sel.isCollapsed && sel.rangeCount ? sel.toString().trim() : '';
  return text ? { text, range: sel!.getRangeAt(0) } : null;
}

function extractGmail(): ContentScope | null {
  if (location.hostname !== 'mail.google.com') return null;
  const body =
    document.querySelector<HTMLElement>('.a3s.aiL') ??
    document.querySelector<HTMLElement>('.ii.gt');
  if (!body?.innerText.trim()) return null;
  const title =
    document.querySelector<HTMLElement>('h2[data-thread-perm-id]')?.innerText.trim() ??
    document.title;
  return { title, include: (n) => body.contains(n), sourceElement: body };
}

function extractChat(): ContentScope | null {
  const sel =
    CHAT_SITES.find(([re]) => re.test(location.hostname.toLowerCase()))?.[1] ??
    '[data-message-author-role]';
  const all = [...document.querySelectorAll<HTMLElement>(sel)].filter((n) => n.innerText?.trim());
  const msgs = all.filter((n) => !all.some((o) => o !== n && o.contains(n)));
  const root = msgs.length === 1 ? (msgs[0].parentElement ?? msgs[0]) : commonAncestor(msgs);
  if (
    !root ||
    ((root as HTMLElement).innerText?.trim() ?? '').split(/\s+/).filter(Boolean).length < 5
  )
    return null;
  const set = new Set<Element>(msgs);
  return {
    title: document.title,
    include: (n) => {
      for (let el = n.parentElement; el && el !== root.parentElement; el = el.parentElement)
        if (set.has(el)) return true;
      return false;
    },
    sourceElement: root,
  };
}

export function extractContent(): ExtractionResult | null {
  try {
    const scope = extractGmail() ?? extractChat() ?? extractGeneric();
    if (!scope) return null;
    const textMap = buildTextNodeMap(document.body);
    const blocks = collectBlocks(textMap, { include: scope.include });
    if (!blocks.length) return null;
    const textContent = blocks.map((b) => b.text).join('\n\n');
    return { ...scope, blocks, textMap, textContent, wordCount: wordCount(textContent) };
  } catch (err) {
    console.error('[Recito] Content extraction failed:', err);
    return null;
  }
}
