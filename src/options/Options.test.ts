// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Options } from './Options';
import { DEFAULT_SETTINGS } from '@shared/constants';
import { mimoProvider } from '@providers/mimo';
import { MSG } from '@shared/messages';
import type { ProviderConfig } from '@shared/types';
import { mountReact, stubChromeStorage } from '../test-utils';

vi.mock('@shared/theme', () => ({ useTheme: vi.fn() }));

let ui: ReturnType<typeof mountReact>;
let data: Record<string, unknown>;
let provider: ProviderConfig;

beforeEach(() => {
  provider = {
    id: 'mimo',
    providerId: 'mimo',
    name: 'Saved MiMo',
    apiKey: 'saved-test-key-at-least-16-chars',
  };
  data = {
    'ir-providers': [provider],
    'ir-settings': {
      ...DEFAULT_SETTINGS,
      activeProviderGroup: 'mimo',
      activeVoiceId: 'default_en',
    },
  };
  stubChromeStorage(data, {
    runtime: {
      sendMessage: vi.fn(async (m: { type?: string }) =>
        m.type === MSG.LIST_VOICES
          ? mimoProvider.listVoices(provider)
          : m.type === MSG.GET_PROVIDER_HEALTH
            ? {}
            : { ok: true },
      ),
    },
  });
  ui = mountReact();
});

afterEach(async () => {
  await ui.unmount();
  vi.unstubAllGlobals();
});

describe('MiMo settings compatibility', () => {
  it('uses the default MiMo model when converting a saved Custom configuration', async () => {
    provider = {
      ...provider,
      providerId: 'custom',
      name: 'Saved Custom',
      baseUrl: 'https://compatible.example/v1',
      extraParams: { model: 'tts-1' },
    };
    data['ir-providers'] = [provider];
    await ui.render(React.createElement(Options));
    await ui.click('Voice & keys');
    await ui.click('Edit');
    await act(async () =>
      ui.container.querySelector<HTMLInputElement>('input[name="provider"][value="mimo"]')!.click(),
    );
    await ui.click('Test and save');
    const saved = (data['ir-providers'] as ProviderConfig[])[0];
    expect(saved).toEqual({
      ...provider,
      providerId: 'mimo',
      baseUrl: undefined,
      extraParams: { model: 'mimo-v2.5-tts' },
    });
    await expect(mimoProvider.listVoices(saved)).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'Mia' })]),
    );
  });

  it.each([undefined, {}, { model: 'mimo-v2-tts', retained: true }, { model: 'mimo-v2.5-tts' }])(
    'edits and saves historical official config %j with only v2.5 available',
    async (extraParams) => {
      data['ir-providers'] = [{ ...provider, extraParams }];
      await ui.render(React.createElement(Options));
      await ui.click('Voice & keys');
      await ui.click('Edit');
      const model = [...ui.container.querySelectorAll('label')]
        .find((l) => l.textContent?.trim().startsWith('Model'))!
        .querySelector('select')!;
      expect(model.value).toBe('mimo-v2.5-tts');
      expect([...model.options].map((o) => o.value)).toEqual(['mimo-v2.5-tts']);
      await ui.click('Test and save');
      expect(data['ir-providers']).toEqual([
        {
          ...provider,
          baseUrl: undefined,
          extraParams: { ...extraParams, model: 'mimo-v2.5-tts' },
        },
      ]);
    },
  );

  it('preserves a compatible service model when editing and saving', async () => {
    provider = {
      ...provider,
      baseUrl: 'https://compatible.example/v1',
      extraParams: { model: 'mimo-v2-tts' },
    };
    data['ir-providers'] = [provider];
    await ui.render(React.createElement(Options));
    await ui.click('Voice & keys');
    await ui.click('Edit');
    expect(ui.container.querySelector<HTMLInputElement>('dialog input[type="url"]')!.value).toBe(
      provider.baseUrl,
    );
    const model = [...ui.container.querySelectorAll('label')]
      .find((l) => l.textContent?.trim().startsWith('Model'))!
      .querySelector('input')!;
    expect(model.value).toBe('mimo-v2-tts');
    await ui.click('Test and save');
    expect(data['ir-providers']).toEqual([provider]);
  });

  it('offers current voices and clears the reselection notice when a new voice is selected', async () => {
    await ui.render(React.createElement(Options));
    await ui.click('Voice & keys');
    expect(ui.container.querySelector('[role="alert"]')?.textContent).toContain('Choose a voice');
    expect(ui.container.textContent).not.toContain('English Female');
    await act(async () =>
      ui.container
        .querySelector<HTMLInputElement>('input[name="reading-voice"][value="Mia"]')!
        .click(),
    );
    expect(ui.container.querySelector('[role="alert"]')).toBeNull();
    expect(data['ir-settings']).toMatchObject({ activeVoiceId: 'Mia' });
  });
});
