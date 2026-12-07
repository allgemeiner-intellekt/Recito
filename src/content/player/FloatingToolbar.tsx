/* eslint-disable jsx-a11y/no-noninteractive-element-interactions -- The region delegates Escape and hover; native controls receive keyboard focus. */
import React, { useEffect, useRef, useState } from 'react';
import { useToolbarStore } from '../state/store';
import { useSessionVoice } from '../../ui/usePreferences';
import { Icon } from '../../ui/Icon';
import { ErrorCard, TimeRow, VoiceSpeedRows } from '../../ui/controls';
import { getProviderSpeedRange, SPEED_PRESETS, formatSpeed } from '@shared/constants';
import { readingTimes, progressFraction } from '@shared/playback-copy';
import { MSG, sendMessage } from '@shared/messages';
import { useDrag } from './useDrag';

const PLAY_LABELS: Record<string, string> = {
  loading: 'Preparing voice',
  playing: 'Pause',
  error: 'Try again',
};

export function FloatingToolbar() {
  const store = useToolbarStore();
  const state = store.snapshot;
  const { settings, providerId, footerSummary, voiceSpeedProps, update } = useSessionVoice(
    state,
    state.status !== 'idle',
  );
  const [ui, setUi] = useState({
    hover: false,
    focus: false,
    tucked: false,
    away: false,
    slow: false,
  });
  const ref = useRef<HTMLDivElement>(null);
  const { style, onPointerDown } = useDrag(settings, update);
  const notice = store.toastMessage ?? state.notice;

  useEffect(() => {
    const onVis = (e: Event) => setUi((s) => ({ ...s, away: (e as CustomEvent<boolean>).detail }));
    window.addEventListener('recito:reading-visibility', onVis);
    return () => window.removeEventListener('recito:reading-visibility', onVis);
  }, []);

  useEffect(() => {
    const canTuck =
      (state.status === 'playing' || state.status === 'loading') &&
      !store.expanded &&
      !notice &&
      !ui.slow &&
      !ui.hover &&
      !ui.focus &&
      settings.tuckWhilePlaying;
    if (!canTuck) {
      if (ui.tucked) setUi((s) => ({ ...s, tucked: false }));
      return;
    }
    if (ui.tucked) return;
    const t = setTimeout(() => setUi((s) => ({ ...s, tucked: true })), 2600);
    return () => clearTimeout(t);
  }, [
    state.status,
    store.expanded,
    notice,
    ui.slow,
    ui.hover,
    ui.focus,
    ui.tucked,
    settings.tuckWhilePlaying,
  ]);

  useEffect(() => {
    setUi((s) => ({ ...s, slow: false }));
    if (state.status !== 'loading') return;
    const t = setTimeout(() => setUi((s) => ({ ...s, slow: true })), 2500);
    return () => clearTimeout(t);
  }, [state.status]);

  if (!store.toolbarVisible) return null;
  const times = readingTimes(state);
  const range = getProviderSpeedRange(providerId);
  const tucked =
    ui.tucked &&
    !ui.slow &&
    !notice &&
    !store.expanded &&
    (state.status === 'playing' || state.status === 'loading');

  const primary = () => {
    if (state.status === 'error') return void sendMessage({ type: MSG.RETRY });
    const next =
      state.status === 'playing'
        ? [MSG.PAUSE, 'paused']
        : state.status === 'paused'
          ? [MSG.RESUME, 'playing']
          : [MSG.PLAY, 'loading'];
    void sendMessage({ type: next[0] as typeof MSG.PLAY | typeof MSG.PAUSE | typeof MSG.RESUME });
    store.setStatus(next[1] as typeof state.status);
  };

  return (
    <div
      role="region"
      aria-label="Recito player"
      ref={ref}
      className="rp"
      data-side={settings.playerPosition === 'rail-left' ? 'left' : 'right'}
      data-status={state.status}
      data-tucked={tucked}
      style={style}
      onMouseEnter={() => setUi((s) => ({ ...s, hover: true }))}
      onMouseLeave={() => setUi((s) => ({ ...s, hover: false }))}
      onFocusCapture={() => setUi((s) => ({ ...s, focus: true }))}
      onBlurCapture={(e) =>
        !e.currentTarget.contains(e.relatedTarget) && setUi((s) => ({ ...s, focus: false }))
      }
      onKeyDown={(e) => {
        if (e.key === 'Escape' && store.expanded) {
          useToolbarStore.setState({ expanded: false });
          e.stopPropagation();
          ref.current?.querySelector<HTMLButtonElement>('.rp-more')?.focus();
        }
      }}
    >
      <div
        className="rp-bar"
        role="toolbar"
        aria-label="Text-to-speech controls"
        aria-orientation="vertical"
        onPointerDown={onPointerDown}
      >
        <button
          className="rp-play"
          disabled={state.status === 'loading'}
          aria-label={PLAY_LABELS[state.status] ?? 'Play'}
          style={{ '--p': progressFraction(state) } as React.CSSProperties}
          onClick={primary}
        >
          <i>
            <Icon name={state.status === 'playing' ? 'pause' : 'play'} />
          </i>
        </button>
        <span className="muted" style={{ fontSize: 11, fontWeight: 600, margin: '3px 0 4px' }}>
          {Math.max(1, Math.ceil(times.remaining / 60))} min
        </span>
        <div
          className="rp-extra"
          {...({ inert: ui.tucked ? '' : undefined } as React.HTMLAttributes<HTMLDivElement>)}
        >
          <div>
            <button
              className="icon-btn rp-btn"
              aria-label="Skip back"
              onClick={() => void sendMessage({ type: MSG.SKIP_BACKWARD })}
            >
              <Icon name="back" />
            </button>
            <button
              className="icon-btn rp-btn"
              aria-label="Skip forward"
              onClick={() => void sendMessage({ type: MSG.SKIP_FORWARD })}
            >
              <Icon name="fwd" />
            </button>
            <button
              className="icon-btn rp-btn"
              aria-label="Cycle reading speed"
              disabled={!range}
              title={range ? 'Change speed' : 'Xiaomi MiMo does not support speed control'}
              onClick={() => {
                const presets = SPEED_PRESETS.filter((n) => n >= range!.min && n <= range!.max);
                voiceSpeedProps.onSpeed(
                  presets[(presets.indexOf(voiceSpeedProps.speed) + 1) % presets.length],
                );
              }}
            >
              {formatSpeed(voiceSpeedProps.speed)}
            </button>
            <button
              className="icon-btn rp-btn rp-more"
              aria-label="Player settings"
              aria-expanded={store.expanded}
              onClick={() => useToolbarStore.setState((s) => ({ expanded: !s.expanded }))}
            >
              <Icon name="chev" />
            </button>
            <button className="icon-btn rp-btn" aria-label="Close player" onClick={store.stop}>
              <Icon name="close" />
            </button>
          </div>
        </div>
      </div>
      {ui.away && (state.status === 'playing' || state.status === 'paused') && (
        <button
          className="btn sm rp-return"
          onClick={() => window.dispatchEvent(new Event('recito:return'))}
        >
          Back to the sentence being read
        </button>
      )}
      <div className="rp-fly">
        {state.error && <ErrorCard player error={state.error} providerName={state.providerName} />}
        {!state.error && (notice || ui.slow) && (
          <div className="callout card float" role="status">
            <Icon name="info" />
            <div>
              <b>{ui.slow ? 'Preparing your voice' : notice}</b>
              {ui.slow && <p>Your provider is taking a little longer. Your place is saved.</p>}
            </div>
          </div>
        )}
        {store.expanded && (
          <section className="card float" style={{ padding: 14 }} aria-label="Player settings">
            <div style={{ font: '600 15px/1.3 var(--serif)' }}>
              {state.scope?.kind === 'selection'
                ? 'Reading selected text'
                : 'Reading the whole page'}
            </div>
            <div className="muted" style={{ marginTop: 2 }}>
              {state.scope?.wordCount ?? 0} words · about {Math.max(1, Math.ceil(times.total / 60))}{' '}
              min
            </div>
            <input
              style={{ margin: '12px 0 2px' }}
              aria-label="Reading position"
              type="range"
              min="0"
              max={Math.max(0, state.totalChunks - 1)}
              value={state.currentChunkIndex}
              onChange={(e) => store.seekToChunk(+e.target.value)}
            />
            <TimeRow elapsed={times.elapsed} remaining={times.remaining} />
            <div style={{ marginTop: 10 }}>
              <VoiceSpeedRows idPrefix="rail" presets {...voiceSpeedProps} />
            </div>
            <div className="row compact">
              <label htmlFor="rail-volume">Volume</label>
              <input
                id="rail-volume"
                type="range"
                min="0"
                max="1"
                step=".05"
                value={state.volume}
                onChange={(e) =>
                  void sendMessage({ type: MSG.SET_VOLUME, volume: +e.target.value })
                }
              />
            </div>
            <div className="row compact">
              <label htmlFor="rail-follow">Follow along</label>
              <input
                id="rail-follow"
                className="sw"
                type="checkbox"
                checked={settings.followAlong}
                onChange={(e) => update({ followAlong: e.target.checked })}
              />
            </div>
            <div className="foot" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
              <span>{footerSummary}</span>
              <button className="link" onClick={() => sendMessage({ type: MSG.OPEN_OPTIONS })}>
                Settings
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
