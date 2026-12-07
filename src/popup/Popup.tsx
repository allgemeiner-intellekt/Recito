import React, { useEffect, useRef, useState } from 'react';
import { MSG, sendMessage } from '@shared/messages';
import { INITIAL_PLAYBACK_STATE } from '@shared/constants';
import type { PageInfo, PlaybackState } from '@shared/types';
import { useTheme } from '@shared/theme';
import { useSessionVoice } from '../ui/usePreferences';
import { Icon } from '../ui/Icon';
import { ErrorCard, TimeRow, VoiceSpeedRows } from '../ui/controls';
import { minutesLeft, readingTimes, progressFraction } from '@shared/playback-copy';

const empty = (title: string, body: string, children: React.ReactNode) => (
  <div className="tc" style={{ padding: '6px 12px 14px' }}>
    <h3 style={{ font: '600 17px/1.3 var(--serif)', margin: '6px 0 4px' }}>{title}</h3>
    <p className="muted" style={{ fontSize: 13, margin: '0 0 14px' }}>
      {body}
    </p>
    {children}
  </div>
);

export function Popup() {
  useTheme();
  const [state, setState] = useState<PlaybackState>(INITIAL_PLAYBACK_STATE);
  const [pg, setPg] = useState({
    info: null as (PageInfo & { readable?: boolean }) | null,
    tabId: undefined as number | undefined,
    other: '',
    loaded: false,
  });
  const main = useRef<HTMLDivElement>(null);

  const controlsSession = state.status !== 'idle' && state.tabId === pg.tabId;
  const { settings, active, footerSummary, voiceSpeedProps } = useSessionVoice(
    state,
    controlsSession,
  );
  const elsewhere =
    state.status !== 'idle' && state.tabId !== undefined && state.tabId !== pg.tabId;

  useEffect(() => {
    const port = chrome.runtime.connect({ name: 'recito-popup' });
    const onMsg = (m: { state?: PlaybackState }) => m.state && setState(m.state);
    port.onMessage.addListener(onMsg);
    (async () => {
      const [[tab], page] = await Promise.all([
        chrome.tabs.query({ active: true, currentWindow: true }),
        sendMessage<PageInfo & { error?: string; readable?: boolean }>({ type: MSG.GET_PAGE_INFO }),
      ]);
      setPg((p) => ({ ...p, tabId: tab?.id, info: page?.error ? null : page, loaded: true }));
    })().catch(() => setPg((p) => ({ ...p, loaded: true })));
    return () => {
      port.onMessage.removeListener(onMsg);
      port.disconnect();
    };
  }, []);

  useEffect(() => {
    if (elsewhere && state.tabId !== undefined) {
      chrome.tabs
        .get(state.tabId)
        .then((t) => setPg((p) => ({ ...p, other: t.title ?? 'Another tab' })))
        .catch(() => setPg((p) => ({ ...p, other: 'Another tab' })));
    }
  }, [elsewhere, state.tabId]);

  useEffect(() => {
    if (pg.loaded) main.current?.querySelector<HTMLButtonElement>('[data-primary]')?.focus();
  }, [pg.loaded, active?.id]);

  const playingHere = !elsewhere && state.status !== 'idle';
  const scope = playingHere ? state.scope : pg.info?.scope;
  const selected = scope?.kind === 'selection';
  const wordCount = scope?.wordCount ?? pg.info?.wordCount ?? 0;
  const readable = Boolean(pg.info && pg.info.readable !== false && pg.info.wordCount > 0);
  const times = readingTimes(
    playingHere
      ? state
      : {
          ...INITIAL_PLAYBACK_STATE,
          currentChunkIndex: pg.info?.savedChunk ?? 0,
          totalChunks: pg.info?.savedTotal ?? 0,
          scope,
          speed: settings.playback.defaultSpeed,
        },
  );
  const start = (fromSelection = true, startChunk?: number) =>
    void sendMessage({ type: MSG.PLAY, fromSelection, startChunk });

  const renderMain = () => {
    if (!pg.loaded)
      return (
        <button className="btn lg block" disabled>
          Finding readable text…
        </button>
      );
    if (!elsewhere && state.status === 'error' && state.error)
      return <ErrorCard error={state.error} providerName={state.providerName} />;
    if (!active && !playingHere) {
      return empty(
        'A voice for your reading',
        'Connect your own provider to start listening.',
        <button
          data-primary
          className="btn primary block lg"
          onClick={() =>
            chrome.tabs.create({ url: chrome.runtime.getURL('src/onboarding/index.html') })
          }
        >
          Set up Recito
        </button>,
      );
    }
    if (elsewhere) {
      return empty(
        'Reading in another tab',
        pg.other,
        <>
          <button
            data-primary
            className="btn primary block"
            onClick={() =>
              chrome.tabs.update(state.tabId!, { active: true }).then(async (tab) => {
                if (tab.windowId !== undefined)
                  await chrome.windows.update(tab.windowId, { focused: true });
                window.close();
              })
            }
          >
            Go to that tab
          </button>
          {readable && (
            <p className="muted">
              <button className="link" onClick={() => start()}>
                Read this page instead
              </button>
            </p>
          )}
        </>,
      );
    }
    if (!readable) {
      return empty(
        "This page can't be read",
        "Chrome doesn't let extensions read some pages. Try an article, email, or a selected passage.",
        <button data-primary className="btn" onClick={() => window.close()}>
          Got it
        </button>,
      );
    }
    if (state.status === 'loading') {
      return (
        <button data-primary className="btn primary lg block" disabled>
          <span className="spin" />
          Preparing your voice…
        </button>
      );
    }
    if (state.status === 'playing' || state.status === 'paused') {
      const on = state.status === 'playing';
      return (
        <div className="stack" style={{ justifyContent: 'center', gap: 14 }}>
          <button
            className="icon-btn"
            aria-label="Skip back"
            onClick={() => sendMessage({ type: MSG.SKIP_BACKWARD })}
          >
            <Icon name="back" />
          </button>
          <button
            data-primary
            className="btn primary round"
            aria-label={on ? 'Pause' : 'Resume'}
            onClick={() => sendMessage({ type: on ? MSG.PAUSE : MSG.RESUME })}
          >
            <Icon name={on ? 'pause' : 'play'} size={24} />
          </button>
          <button
            className="icon-btn"
            aria-label="Skip forward"
            onClick={() => sendMessage({ type: MSG.SKIP_FORWARD })}
          >
            <Icon name="fwd" />
          </button>
        </div>
      );
    }
    return (
      <>
        <button
          data-primary
          className="btn primary lg block"
          onClick={() => start(true, pg.info?.savedChunk)}
        >
          <Icon name="play" />
          {pg.info?.savedChunk
            ? `Resume · ${minutesLeft(times.remaining)}`
            : selected
              ? 'Listen to selection'
              : 'Listen'}
        </button>
        {selected && (
          <p className="muted tc">
            <button className="link" onClick={() => start(false, 0)}>
              Read the whole page instead
            </button>
          </p>
        )}
        {!!pg.info?.savedChunk && (
          <p className="muted tc">
            <button className="link" onClick={() => start(true, 0)}>
              Start from the top
            </button>
          </p>
        )}
      </>
    );
  };

  return (
    <div className="pp">
      <header className="between" style={{ padding: '10px 10px 10px 14px' }}>
        <span className="wm">Recito</span>
        <button
          className="icon-btn"
          aria-label="Settings"
          onClick={() => sendMessage({ type: MSG.OPEN_OPTIONS })}
        >
          <Icon name="sliders" />
        </button>
      </header>
      {readable && (
        <div className="card" style={{ margin: '0 12px', padding: 12 }}>
          <div className="between">
            <span className="pill">{selected ? 'Selected text' : 'Whole page'}</span>
            <span className="muted">
              {wordCount.toLocaleString()} words · ~{Math.max(1, Math.ceil(times.total / 60))} min
            </span>
          </div>
          <p className="pp-excerpt">
            {playingHere ? (state.excerpt ?? pg.info!.excerpt) : pg.info!.excerpt}
          </p>
          {playingHere && (
            <>
              <div
                className="bar"
                style={{ '--p': progressFraction(state) } as React.CSSProperties}
              />
              <TimeRow elapsed={times.elapsed} remaining={times.remaining} />
            </>
          )}
        </div>
      )}
      <div ref={main} style={{ padding: 12 }}>
        {renderMain()}
      </div>
      {state.notice && !elsewhere && (
        <div className="callout" role="status">
          {state.notice}
        </div>
      )}
      {readable && (active || playingHere) && (
        <div style={{ margin: '0 12px', borderBottom: '1px solid var(--line)' }}>
          <VoiceSpeedRows idPrefix="popup" {...voiceSpeedProps} />
        </div>
      )}
      <footer className="foot" style={{ padding: '10px 14px 12px' }}>
        <span>{active || playingHere ? footerSummary : 'Your keys stay in this browser'}</span>
        <span>Alt Shift Space</span>
      </footer>
    </div>
  );
}
