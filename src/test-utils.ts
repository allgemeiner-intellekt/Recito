import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, vi } from 'vitest';

export function stubChromeStorage(
  data: Record<string, unknown>,
  extras: Record<string, unknown> = {},
) {
  const chromeMock = {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: structuredClone(data[key]) })),
        set: vi.fn(async (values: Record<string, unknown>) => {
          Object.assign(data, structuredClone(values));
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          (Array.isArray(keys) ? keys : [keys]).forEach((k) => delete data[k]);
        }),
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    ...extras,
  };
  vi.stubGlobal('chrome', chromeMock);
  return chromeMock;
}

export function stubCssHighlights() {
  const highlights = new Map<string, Set<Range>>();
  vi.stubGlobal('CSS', { highlights });
  vi.stubGlobal(
    'Highlight',
    class extends Set<Range> {
      priority = 0;
    },
  );
  return (name = 'ir-word') => [...(highlights.get(name) ?? [])].map((r) => r.toString());
}

export function mountReact() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const button = (name: string) =>
    [...container.querySelectorAll('button')].find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name,
    )!;
  return {
    container,
    render: (el: React.ReactNode) => act(async () => root.render(el)),
    button,
    click: async (name: string) => {
      expect(button(name), name).toBeTruthy();
      await act(async () => button(name).click());
    },
    setValue: (input: HTMLInputElement, text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          text,
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}
