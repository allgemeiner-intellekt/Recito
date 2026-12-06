import React, { useEffect, useRef, useState } from 'react';
import type { AppSettings, ProviderConfig } from '@shared/types';
import { DEFAULT_SETTINGS, getProviderMeta, isSupportedProvider } from '@shared/constants';
import {
  deleteProvider,
  getProviderGroupKey,
  maskKey,
  saveSettings,
  getSettings,
} from '@shared/storage';
import { INKS, normalizeSettings } from '@shared/settings-model';
import { MSG, sendMessage } from '@shared/messages';
import { useTheme } from '@shared/theme';
import { usePreferences, useHealth, readyKeyCount } from '../ui/usePreferences';
import { VoiceGrid } from '../ui/VoiceGrid';
import { ProviderForm } from '../ui/ProviderForm';
import { Icon } from '../ui/Icon';
import { ConfirmButton, SpeedControl } from '../ui/controls';

const SECTIONS = [
  [
    'voice',
    'Voice & keys',
    'wave',
    'Recito reads with your own provider account. Keys stay in this browser.',
  ],
  ['look', 'Appearance', 'lines', 'How Recito looks, and how it marks the text it is reading.'],
  [
    'play',
    'Playback',
    'circleplay',
    'Defaults for new reading sessions, and where the player sits.',
  ],
  ['keys', 'Shortcuts', 'kbd', 'These work on any page, even when the player is tucked away.'],
  ['data', 'Data', 'data', 'Everything Recito stores lives in this browser profile.'],
] as const;

type SegKey = 'highlightStyle' | 'theme' | 'playerPosition' | 'iconClick';
const SEGS: Record<SegKey, [string, string, string, [string, string][]]> = {
  highlightStyle: [
    'Style',
    'What marks the word being spoken',
    'Highlight style',
    [
      ['marker', 'Marker'],
      ['underline', 'Underline'],
      ['sentence', 'Sentence only'],
    ],
  ],
  theme: [
    "Recito's own surfaces",
    'Player, popup and settings. Web pages are never restyled.',
    'Theme',
    [
      ['system', 'System'],
      ['light', 'Light'],
      ['dark', 'Dark'],
    ],
  ],
  playerPosition: [
    'Position',
    'You can also drag the player on any page',
    'Player position',
    [
      ['rail-right', 'Right margin'],
      ['rail-left', 'Left margin'],
    ],
  ],
  iconClick: [
    'Clicking the toolbar icon',
    'The shortcut always starts reading directly',
    'Toolbar icon click',
    [
      ['popup', 'Opens the popup'],
      ['read', 'Starts reading'],
    ],
  ],
};

const row = (title: string, ctl: React.ReactNode, detail?: string) => (
  <div className="row" key={title}>
    <div className="t">
      <b>{title}</b>
      {detail && <small>{detail}</small>}
    </div>
    <div className="ctl">{ctl}</div>
  </div>
);

const segEl = (
  label: string,
  value: string,
  values: readonly (readonly [string, string])[],
  onChange: (v: string) => void,
) => (
  <div className="seg" role="group" aria-label={label}>
    {values.map(([id, text]) => (
      <button key={id} aria-pressed={value === id} onClick={() => onChange(id)}>
        {text}
      </button>
    ))}
  </div>
);

const swRow = (title: string, detail: string, checked: boolean, onChange: (v: boolean) => void) =>
  row(
    title,
    <input
      aria-label={title}
      className="sw"
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />,
    detail,
  );

export function Options() {
  useTheme();
  const { settings, providers, active, update, refresh, saved } = usePreferences();
  const { health, now } = useHealth();
  const [section, setSection] = useState<(typeof SECTIONS)[number][0]>('voice');
  const [editing, setEditing] = useState<ProviderConfig | null | undefined>();
  const [ui, setUi] = useState({ msg: '', testing: '', flash: '' });
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const flash = new URLSearchParams(location.hash.slice(1)).get('key');
    if (!flash) return;
    setSection('voice');
    setUi((s) => ({ ...s, flash }));
    const t = setTimeout(() => setUi((s) => ({ ...s, flash: '' })), 2500);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (editing !== undefined && !dialog.current?.open) dialog.current?.showModal();
  }, [editing]);

  const groups = new Map<string, ProviderConfig[]>();
  providers.forEach((p) => {
    const g = getProviderGroupKey(p);
    groups.set(g, [...(groups.get(g) ?? []), p]);
  });
  const supported = [...groups].filter(([, es]) => isSupportedProvider(es[0].providerId));
  const titleOf = (id: string, fb = id) => getProviderMeta(id)?.name ?? fb;
  const setPlay = (p: Partial<AppSettings['playback']>) =>
    update({ playback: { ...settings.playback, ...p } });
  const segRow = (k: SegKey) => {
    const [title, detail, label, vals] = SEGS[k];
    return row(
      title,
      segEl(label, settings[k], vals, (v) => update({ [k]: v } as Partial<AppSettings>)),
      detail,
    );
  };
  const [, heading, , lede] = SECTIONS.find(([id]) => id === section)!;

  const testKey = async (config: ProviderConfig) => {
    setUi((s) => ({ ...s, testing: config.id }));
    try {
      const res = await sendMessage<{ ok: boolean; error?: string }>({
        type: MSG.TEST_KEY,
        config,
      });
      if (res?.ok) await sendMessage({ type: MSG.RESET_PROVIDER_HEALTH, configId: config.id });
      setUi((s) => ({
        ...s,
        msg: res?.ok
          ? `${config.name}: Ready`
          : `${config.name}: Refused. ${res?.error ?? 'Check the key, endpoint and account permissions.'}`,
      }));
    } catch (e) {
      setUi((s) => ({ ...s, msg: String(e) }));
    } finally {
      setUi((s) => ({ ...s, testing: '' }));
    }
  };

  const exportData = () => {
    const href = URL.createObjectURL(
      new Blob([JSON.stringify({ version: 1, providers, settings }, null, 2)], {
        type: 'application/json',
      }),
    );
    Object.assign(document.createElement('a'), { href, download: 'recito-settings.json' }).click();
    URL.revokeObjectURL(href);
  };

  const importData = () => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json' });
    input.onchange = async () => {
      try {
        if (!input.files?.[0]) return;
        const d = JSON.parse(await input.files[0].text());
        if (
          !d.settings ||
          !Array.isArray(d.providers) ||
          !d.providers.every((p: ProviderConfig) =>
            [p.id, p.providerId, p.apiKey, p.name].every((x) => typeof x === 'string'),
          )
        ) {
          throw new Error('Invalid settings file.');
        }
        await chrome.storage.local.set({ 'ir-providers': d.providers });
        await saveSettings(normalizeSettings(d.settings));
        await refresh();
        setUi((s) => ({ ...s, msg: 'Imported.' }));
      } catch (e) {
        setUi((s) => ({ ...s, msg: `Could not import: ${String(e)}` }));
      }
    };
    input.click();
  };

  const body: Record<typeof section, React.ReactNode> = {
    voice: (
      <>
        <h2>Reading voice</h2>
        <div className="card">
          {row(
            'Provider in use',
            segEl(
              'Provider in use',
              settings.activeProviderGroup ?? '',
              supported.map(([k, es]) => [k, titleOf(es[0].providerId, es[0].name)]),
              (g) => update({ activeProviderGroup: g, activeVoiceId: null }),
            ),
            active
              ? `${readyKeyCount(providers, settings.activeProviderGroup, health)} keys ready`
              : 'Add a key to get started',
          )}
          <div className="sub">
            <VoiceGrid
              config={active}
              selected={settings.activeVoiceId}
              onSelect={(activeVoiceId) => update({ activeVoiceId })}
            />
          </div>
        </div>
        <h2>Providers and keys</h2>
        {[...groups].map(([group, entries]) => {
          const retired = !isSupportedProvider(entries[0].providerId);
          return (
            <div className="card" key={group}>
              <div className="row grp-head">
                <div>
                  <b>{titleOf(entries[0].providerId)}</b>{' '}
                  <small className="muted">
                    {entries.length} {entries.length === 1 ? 'key' : 'keys'} · failover order
                  </small>
                </div>
                {settings.activeProviderGroup === group && (
                  <span className="pill strong">In use</span>
                )}
              </div>
              {retired && (
                <div className="row">
                  <p>
                    This provider is no longer supported. Your saved keys are kept so you can remove
                    or export them. Choose MiMo, OpenAI, or a custom compatible service.
                  </p>
                </div>
              )}
              {entries.map((c, i) => {
                const h = health[c.id];
                const resting = h?.status === 'cooldown' && (h.cooldownUntil ?? 0) > now;
                const failed = h?.status === 'failed';
                const badge = retired
                  ? 'Retired'
                  : failed
                    ? 'Refused'
                    : resting
                      ? `Resting · ${Math.ceil(((h.cooldownUntil ?? 0) - now) / 1000)}s`
                      : 'Ready';
                return (
                  <div
                    className={`row ${ui.flash === c.id ? 'flash' : ''}`}
                    key={c.id}
                    id={`key-${c.id}`}
                  >
                    <div className="t">
                      <b>
                        {i + 1}. {c.name}
                      </b>
                      <span className="mono muted">{maskKey(c.apiKey)}</span>
                      {failed && (
                        <span className="err" style={{ display: 'block', fontSize: 13 }}>
                          {h.lastError?.message ?? 'The provider refused this key.'}
                        </span>
                      )}
                    </div>
                    <div className="ctl" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      <span className={`pill ${failed ? 'bad' : resting ? 'wait' : 'ok'}`}>
                        {badge}
                      </span>
                      {!retired && (failed || resting) && (
                        <button
                          className="btn sm quiet"
                          disabled={ui.testing === c.id}
                          onClick={() => testKey(c)}
                        >
                          {ui.testing === c.id ? 'Testing…' : 'Test again'}
                        </button>
                      )}
                      {!retired && (
                        <button className="btn sm quiet" onClick={() => setEditing(c)}>
                          Edit
                        </button>
                      )}
                      <ConfirmButton
                        sm
                        label="Remove"
                        prompt="Remove this key?"
                        confirmLabel="Confirm remove"
                        cancelLabel="Keep"
                        className="btn sm quiet danger"
                        onConfirm={async () => {
                          await deleteProvider(c.id);
                          await refresh();
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
        <div className="stack" style={{ marginTop: 18 }}>
          <button className="btn primary" onClick={() => setEditing(null)}>
            <Icon name="key" size={16} />
            Add a key
          </button>
          <span className="muted">
            Add more than one key per provider and Recito switches to the next when one is
            rate-limited.
          </span>
        </div>
      </>
    ),
    look: (
      <>
        <h2>Highlight</h2>
        <div className="card">
          <div
            className="preview"
            data-style={settings.highlightStyle}
            aria-label="Highlight preview"
          >
            Rhythm does part of the remembering for you.{' '}
            <span className="s">
              A voice sets a <span className="w">pace</span>, and a pace is a kind of attention.
            </span>{' '}
            When a sentence is spoken you cannot slide past it.
          </div>
          {segRow('highlightStyle')}
          {row(
            'Ink',
            <div className="stack" role="radiogroup" aria-label="Ink colour">
              {Object.entries(INKS).map(([ink, color]) => (
                <label
                  key={ink}
                  className="rcard swatch"
                  style={{ '--c': color } as React.CSSProperties}
                >
                  <input
                    type="radio"
                    name="ink"
                    aria-label={ink}
                    value={ink}
                    checked={settings.ink === ink}
                    onChange={() => update({ ink: ink as AppSettings['ink'] })}
                  />
                </label>
              ))}
            </div>,
            'Also the accent colour across Recito',
          )}
        </div>
        <h2>Theme</h2>
        <div className="card">{segRow('theme')}</div>
      </>
    ),
    play: (
      <>
        <h2>Listening</h2>
        <div className="card">
          {row(
            'Speed',
            <SpeedControl
              speed={settings.playback.defaultSpeed}
              providerId={active?.providerId ?? 'openai'}
              onChange={(defaultSpeed) => setPlay({ defaultSpeed })}
            />,
            'Applies to OpenAI and custom endpoints',
          )}
          {row(
            'Volume',
            <input
              aria-label="Default volume"
              type="range"
              min="0"
              max="1"
              step=".05"
              value={settings.playback.defaultVolume}
              onChange={(e) => setPlay({ defaultVolume: +e.target.value })}
            />,
          )}
          {swRow(
            'Follow along',
            'Scroll to keep the spoken sentence in view. Pauses for 5 seconds when you scroll yourself.',
            settings.followAlong,
            (followAlong) => update({ followAlong }),
          )}
          {swRow(
            'Skip references',
            'Stop before bibliography and footnote sections',
            settings.playback.skipReferences,
            (skipReferences) => setPlay({ skipReferences }),
          )}
        </div>
        <h2>Player</h2>
        <div className="card">
          {segRow('playerPosition')}
          {swRow(
            'Tuck away while playing',
            'Shrinks to the play button and time left until you point at it.',
            settings.tuckWhilePlaying,
            (tuckWhilePlaying) => update({ tuckWhilePlaying }),
          )}
          {segRow('iconClick')}
        </div>
      </>
    ),
    keys: (
      <>
        <div className="card">
          {[
            ['Play or pause', 'Space'],
            ['Skip forward', '→'],
            ['Skip back', '←'],
          ].map(([t, k]) =>
            row(
              t,
              <>
                <kbd>Alt</kbd>
                <kbd>Shift</kbd>
                <kbd>{k}</kbd>
              </>,
            ),
          )}
          {row(
            'Jump to a passage',
            <kbd>Click</kbd>,
            'While reading, click readable text on the page',
          )}
        </div>
        <p>
          Chrome owns these bindings.{' '}
          <button
            className="link"
            onClick={() => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}
          >
            Change them in Chrome's shortcut settings
          </button>
        </p>
      </>
    ),
    data: (
      <>
        <div className="card">
          {row(
            'Export settings',
            <button className="btn" onClick={exportData}>
              Export
            </button>,
            'A JSON file with your preferences and provider keys. Treat it like a password.',
          )}
          {row(
            'Import settings',
            <button className="btn" onClick={importData}>
              Import…
            </button>,
            'Replaces current preferences and keys',
          )}
          {row(
            'Run setup again',
            <button
              className="btn"
              onClick={() =>
                chrome.tabs.create({ url: chrome.runtime.getURL('src/onboarding/index.html') })
              }
            >
              Open setup
            </button>,
          )}
        </div>
        <h2>Reset</h2>
        <div className="card">
          {row(
            'Reset preferences',
            <ConfirmButton
              label="Reset…"
              confirmLabel="Confirm reset"
              cancelLabel="Cancel"
              onConfirm={async () => {
                const cur = await getSettings();
                await update({
                  ...DEFAULT_SETTINGS,
                  activeProviderGroup: cur.activeProviderGroup,
                  activeVoiceId: cur.activeVoiceId,
                  onboardingComplete: cur.onboardingComplete,
                });
              }}
            />,
            'Keys and saved reading positions are kept',
          )}
        </div>
      </>
    ),
  };

  return (
    <div className="st">
      <nav className="st-nav" aria-label="Settings sections">
        <span
          className="wm"
          style={{ margin: '0 10px 20px', display: 'inline-block', fontSize: 22 }}
        >
          Recito
        </span>
        {SECTIONS.map(([id, title, icon]) => (
          <button
            key={id}
            aria-current={section === id ? 'page' : undefined}
            onClick={() => setSection(id)}
          >
            <Icon name={icon} size={18} />
            {title}
          </button>
        ))}
        <div className="stack muted" style={{ margin: '18px 10px 0' }} role="status">
          <Icon name="check" size={14} />
          <span>{saved}</span>
        </div>
      </nav>
      <main className="st-main">
        {ui.msg && (
          <div className="callout" role="status">
            {ui.msg}{' '}
            <button className="link" onClick={() => setUi((s) => ({ ...s, msg: '' }))}>
              Dismiss
            </button>
          </div>
        )}
        <h1>{heading}</h1>
        <p className="lede">{lede}</p>
        {body[section]}
      </main>
      <dialog
        className="sheet"
        ref={dialog}
        aria-labelledby="key-sheet-title"
        onClose={() => setEditing(undefined)}
      >
        <div className="between" style={{ marginBottom: 14 }}>
          <h3 id="key-sheet-title" style={{ margin: 0 }}>
            {editing ? 'Edit key' : 'Add a key'}
          </h3>
          <button className="icon-btn" aria-label="Close" onClick={() => dialog.current?.close()}>
            <Icon name="close" />
          </button>
        </div>
        {editing !== undefined && (
          <ProviderForm
            key={editing?.id ?? 'new'}
            existing={editing ?? undefined}
            onSaved={async () => {
              dialog.current?.close();
              setEditing(undefined);
              await refresh();
            }}
          />
        )}
      </dialog>
    </div>
  );
}
