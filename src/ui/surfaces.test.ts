// @vitest-environment jsdom
import React, { act } from 'react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { Popup } from '../popup/Popup';
import { FloatingToolbar } from '../content/player/FloatingToolbar';
import { Onboarding } from '../onboarding/Onboarding';
import { Options } from '../options/Options';
import { useToolbarStore } from '../content/state/store';
import { MSG } from '@shared/messages';
import { DEFAULT_SETTINGS } from '@shared/constants';
import type { PlaybackState } from '@shared/types';
import { mountReact, stubChromeStorage } from '../test-utils';

vi.mock('@shared/theme', () => ({ useTheme: vi.fn() }));
let data: Record<string, unknown>;
let ui: ReturnType<typeof mountReact>;
let receive: (m: { state: PlaybackState }) => void;

const initial: PlaybackState = {
  status: 'idle',
  currentChunkIndex: 0,
  totalChunks: 4,
  chunkProgress: 0,
  currentTime: 0,
  duration: 0,
  speed: 1,
  volume: 1,
  tabId: 7,
  scope: { kind: 'page', wordCount: 200 },
  excerpt: 'A voice sets a pace.',
  providerName: 'OpenAI',
  providerId: 'openai',
};

const pushState = (partial: Partial<PlaybackState>) =>
  act(async () => receive({ state: { ...initial, ...partial } }));

beforeEach(() => {
  data = {
    'ir-settings': { ...DEFAULT_SETTINGS, activeProviderGroup: 'openai', activeVoiceId: 'alloy' },
    'ir-providers': [
      { id: 'key', providerId: 'openai', name: 'My key', apiKey: 'fixture-not-a-real-key' },
    ],
  };
  stubChromeStorage(data, {
    runtime: {
      connect: () => ({
        onMessage: {
          addListener: (fn: typeof receive) => {
            receive = fn;
          },
          removeListener: vi.fn(),
        },
        disconnect: vi.fn(),
      }),
      sendMessage: vi.fn(async (m: { type?: string }) =>
        m.type === MSG.GET_PAGE_INFO
          ? {
              scope: { kind: 'selection', wordCount: 60 },
              wordCount: 60,
              excerpt: 'Selected words to listen to.',
              readable: true,
              title: 'PRIVATE PAGE TITLE',
            }
          : m.type === MSG.LIST_VOICES
            ? [{ id: 'alloy', name: 'Alloy' }]
            : m.type === MSG.GET_PROVIDER_HEALTH
              ? {}
              : m.type === MSG.TEST_KEY
                ? { ok: false }
                : { ok: true },
      ),
      getURL: (p: string) => 'chrome-extension://test/' + p,
    },
    tabs: {
      query: vi.fn(async () => [{ id: 7, title: 'PRIVATE PAGE TITLE' }]),
      get: vi.fn(async () => ({ title: 'The other article' })),
      create: vi.fn(),
      update: vi.fn(async () => ({})),
    },
  });
  useToolbarStore.setState({
    toolbarVisible: true,
    expanded: false,
    toastMessage: null,
    snapshot: { ...initial, status: 'playing' },
  });
  ui = mountReact();
});

afterEach(async () => {
  await ui.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('confirms selection scope, focuses Listen to selection and can start the whole page', async () => {
  await ui.render(React.createElement(Popup));
  expect(ui.container.textContent).toContain('Selected text');
  expect(ui.container.textContent).toContain('Selected words to listen to.');
  expect(ui.container.textContent).not.toContain('PRIVATE PAGE TITLE');
  expect(document.activeElement).toBe(ui.button('Listen to selection'));
  await ui.click('Read the whole page instead');
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
    type: MSG.PLAY,
    fromSelection: false,
    startChunk: 0,
  });
});

it.each(['loading', 'playing', 'paused', 'error'] as const)(
  'renders popup %s state from background pushes',
  async (status) => {
    await ui.render(React.createElement(Popup));
    await pushState({
      status,
      error: status === 'error' ? { kind: 'network', chunkIndex: 2 } : undefined,
    });
    if (status === 'loading') expect(ui.container.textContent).toContain('Preparing your voice');
    if (status === 'playing') expect(ui.button('Pause')).toBeTruthy();
    if (status === 'paused') expect(ui.button('Resume')).toBeTruthy();
    if (status === 'error') {
      expect(ui.container.querySelector('[role="alert"]')?.textContent).toContain(
        "Can't reach OpenAI",
      );
      await ui.click('Try again');
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MSG.RETRY });
    }
  },
);

it('names only the other tab when playback is elsewhere', async () => {
  await ui.render(React.createElement(Popup));
  await pushState({ status: 'playing', tabId: 8 });
  expect(ui.container.textContent).toContain('Reading in another tab');
  expect(ui.container.textContent).toContain('The other article');
  expect(ui.button('Go to that tab')).toBeTruthy();
});

it('offers setup with no provider, saved-position Resume, page Listen, and unreadable explanation', async () => {
  data['ir-providers'] = [];
  await ui.render(React.createElement(Popup));
  expect(ui.button('Set up Recito')).toBeTruthy();

  data['ir-providers'] = [{ id: 'key', providerId: 'openai', name: 'My key', apiKey: 'fixture' }];
  vi.mocked(chrome.runtime.sendMessage).mockImplementation(async (raw: unknown) => {
    const m = raw as { type?: string };
    return m.type === MSG.GET_PAGE_INFO
      ? {
          scope: { kind: 'page', wordCount: 200 },
          wordCount: 200,
          excerpt: 'Page opening',
          readable: true,
          savedChunk: 2,
        }
      : m.type === MSG.LIST_VOICES
        ? [{ id: 'alloy', name: 'Alloy' }]
        : {};
  });
  await ui.unmount();
  ui = mountReact();
  await ui.render(React.createElement(Popup));
  expect(ui.container.textContent).toContain('Resume ·');
  await ui.click('Start from the top');
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
    type: MSG.PLAY,
    fromSelection: true,
    startChunk: 0,
  });

  vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ error: 'Cannot read chrome://' });
  await ui.unmount();
  ui = mountReact();
  await ui.render(React.createElement(Popup));
  expect(ui.container.textContent).toContain("This page can't be read");

  vi.mocked(chrome.runtime.sendMessage).mockImplementation(async (raw: unknown) =>
    (raw as { type?: string }).type === MSG.GET_PAGE_INFO
      ? {
          scope: { kind: 'page', wordCount: 200 },
          wordCount: 200,
          excerpt: 'Page opening',
          readable: true,
        }
      : [],
  );
  await ui.unmount();
  ui = mountReact();
  await ui.render(React.createElement(Popup));
  expect(ui.button('Listen')).toBeTruthy();
});

it('keeps Escape inside the player, opens the panel, and explains unavailable speed', async () => {
  data['ir-settings'] = { ...DEFAULT_SETTINGS, activeProviderGroup: 'mimo' };
  data['ir-providers'] = [{ id: 'key', providerId: 'mimo', name: 'MiMo', apiKey: 'fixture' }];
  useToolbarStore.setState({ snapshot: { ...initial, status: 'playing', providerId: 'mimo' } });
  await ui.render(React.createElement(FloatingToolbar));
  await ui.click('Player settings');
  expect(ui.container.textContent).toContain('Xiaomi MiMo does not support speed control.');
  expect(ui.button('Increase speed').disabled).toBe(true);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(useToolbarStore.getState().expanded).toBe(true);
  await act(async () =>
    ui
      .button('Player settings')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  );
  expect(useToolbarStore.getState().expanded).toBe(false);
});

it('uses the same error wording and retry action in the rail and routes setup without tabs API', async () => {
  useToolbarStore.setState({
    snapshot: { ...initial, status: 'error', error: { kind: 'network', chunkIndex: 2 } },
  });
  await ui.render(React.createElement(FloatingToolbar));
  expect(ui.container.querySelector('[role="alert"]')?.textContent).toContain("Can't reach OpenAI");
  await ui.click('Try again');
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MSG.RETRY });

  data['ir-providers'] = [];
  vi.stubGlobal('chrome', { ...chrome, tabs: undefined });
  useToolbarStore.setState({
    snapshot: {
      ...initial,
      status: 'error',
      providerId: undefined,
      error: { kind: 'no-provider', chunkIndex: 0 },
    },
  });
  await ui.render(React.createElement(FloatingToolbar));
  await ui.click('Set up Recito');
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MSG.OPEN_SETUP });
});

it('requires inline removal confirmation, retains keys on reset, and persists preferences immediately', async () => {
  await ui.render(React.createElement(Options));
  await ui.click('Remove');
  expect((data['ir-providers'] as unknown[]).length).toBe(1);
  await ui.click('Keep');
  await ui.click('Data');
  await ui.click('Reset…');
  await ui.click('Confirm reset');
  expect((data['ir-providers'] as unknown[]).length).toBe(1);
  expect(data['ir-settings']).toMatchObject({ activeProviderGroup: 'openai' });

  await ui.click('Appearance');
  await act(async () =>
    ui.container.querySelector<HTMLInputElement>('input[value="rose"]')!.click(),
  );
  await ui.click('Underline');
  expect(data['ir-settings']).toMatchObject({ ink: 'rose', highlightStyle: 'underline' });
  await ui.click('Playback');
  await ui.click('Left margin');
  await ui.click('Starts reading');
  expect(data['ir-settings']).toMatchObject({ playerPosition: 'rail-left', iconClick: 'read' });
});

it('blocks empty keys, explains failed tests, offers Save anyway in Options, and blocks Save anyway in Onboarding', async () => {
  await ui.render(React.createElement(Options));
  await ui.click('Add a key');
  expect(ui.button('Test and save').disabled).toBe(true);
  await ui.setValue(ui.container.querySelector('input[type="password"]')!, 'new-fixture-key');
  await act(async () =>
    ui.container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  );
  expect(ui.container.textContent).toContain('The provider did not accept this key');
  await ui.click('Save anyway');
  expect((data['ir-providers'] as unknown[]).length).toBe(2);

  await ui.unmount();
  ui = mountReact();
  await ui.render(React.createElement(Onboarding));
  await ui.setValue(ui.container.querySelector('input[type="password"]')!, 'fixture');
  await act(async () =>
    ui.container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  );
  expect(ui.container.textContent).toContain("Couldn't connect");
  expect(ui.container.querySelector('[aria-current="step"]')?.textContent).toContain(
    'Connect a provider',
  );
  expect(ui.button('Save anyway')).toBeUndefined();
  await ui.click('Skip for now');
  expect(data['ir-settings']).toMatchObject({ onboardingComplete: true });
});

it('does not mutate displayed text for sub-second progress updates and syncs store cleanly', async () => {
  await ui.render(React.createElement(FloatingToolbar));
  const records: MutationRecord[] = [];
  const obs = new MutationObserver((b) => records.push(...b));
  obs.observe(ui.container, { characterData: true, subtree: true });
  await act(async () =>
    useToolbarStore.getState()._syncPlaybackState({
      ...initial,
      status: 'playing',
      currentTime: 0.1,
      chunkProgress: 0.01,
      elapsedSeconds: 0.1,
    }),
  );
  await Promise.resolve();
  expect(records).toEqual([]);
  obs.disconnect();

  const before = useToolbarStore.getState();
  before._setProgress(0, 0.05, 0.2);
  expect(useToolbarStore.getState()).toBe(before);
  before._setProgress(0, 0.25, 1.2);
  expect(useToolbarStore.getState().snapshot.currentTime).toBe(1.2);

  await act(async () =>
    useToolbarStore.getState()._syncPlaybackState({ ...initial, status: 'idle', speed: 1.5 }),
  );
  expect(ui.button('Cycle reading speed').textContent).toBe('1x');
  await ui.click('Cycle reading speed');
  expect(data['ir-settings']).toMatchObject({ playback: { defaultSpeed: 1.25 } });
});

it.each([
  ['healthy', 'Ready'],
  ['cooldown', 'Resting'],
  ['failed', 'Refused'],
] as const)('shows %s key health in words', async (status, label) => {
  vi.mocked(chrome.runtime.sendMessage).mockImplementation(async (raw: unknown) => {
    const m = raw as { type?: string };
    return m.type === MSG.GET_PROVIDER_HEALTH
      ? {
          key: {
            status,
            failCount: 1,
            cooldownUntil: Date.now() + 60000,
            lastError: { message: 'Key refused by provider', status: 401, timestamp: Date.now() },
          },
        }
      : m.type === MSG.LIST_VOICES
        ? [{ id: 'alloy', name: 'Alloy' }]
        : {};
  });
  await ui.render(React.createElement(Options));
  expect(ui.container.textContent).toContain(label);
  if (status === 'failed') expect(ui.container.textContent).toContain('Key refused by provider');
});

it('keeps retired configurations visible and removable without offering editing', async () => {
  data['ir-providers'] = [
    { id: 'retired', providerId: 'groq', name: 'Old account', apiKey: 'saved-key' },
  ];
  await ui.render(React.createElement(Options));
  expect(ui.container.textContent).toContain('This provider is no longer supported');
  expect(ui.button('Edit')).toBeUndefined();
  await ui.click('Remove');
  await ui.click('Confirm remove');
  expect(data['ir-providers']).toEqual([]);
});

it.each(['popup', 'player'] as const)(
  'keeps %s controls on the session provider after default-provider changes',
  async (surface) => {
    data['ir-settings'] = {
      ...DEFAULT_SETTINGS,
      activeProviderGroup: 'mimo',
      activeVoiceId: 'Mia',
    };
    data['ir-providers'] = [
      { id: 'key', providerId: 'openai', name: 'Reading key', apiKey: 'fixture' },
      { id: 'mimo-key', providerId: 'mimo', name: 'MiMo default', apiKey: 'fixture' },
    ];
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(async (raw: unknown) => {
      const m = raw as { type?: string; providerId?: string };
      return m.type === MSG.GET_PAGE_INFO
        ? {
            scope: { kind: 'page', wordCount: 200 },
            wordCount: 200,
            readable: true,
            excerpt: 'Page opening.',
          }
        : m.type === MSG.LIST_VOICES
          ? m.providerId === 'key'
            ? [{ id: 'alloy', name: 'Alloy' }]
            : [{ id: 'Mia', name: 'Mia' }]
          : {};
    });
    const session = {
      ...initial,
      status: 'playing' as const,
      providerId: 'openai',
      providerGroup: 'openai',
      configId: 'key',
      voiceId: 'alloy',
    };
    if (surface === 'popup') {
      await ui.render(React.createElement(Popup));
      await pushState(session);
    } else {
      useToolbarStore.setState({ snapshot: session });
      await ui.render(React.createElement(FloatingToolbar));
      await ui.click('Player settings');
    }
    const select = ui.container.querySelector('select')!;
    expect([...select.options].map((o) => o.text)).toEqual(['Alloy']);
    expect(select.value).toBe('alloy');
    expect(ui.button('Increase speed').disabled).toBe(false);
    await ui.click('Increase speed');
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MSG.SET_SPEED, speed: 1.25 });
    expect(data['ir-settings']).toMatchObject({
      activeProviderGroup: 'mimo',
      activeVoiceId: 'Mia',
    });
  },
);
