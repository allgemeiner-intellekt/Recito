import React, { useState } from 'react';
import { getProviderSpeedRange, SPEED_PRESETS, formatSpeed } from '@shared/constants';
import { errorCopy, formatTime } from '@shared/playback-copy';
import type { PlaybackError, Voice } from '@shared/types';
import { MSG, sendMessage } from '@shared/messages';
import { Icon } from './Icon';

export function SpeedControl({
  speed,
  providerId,
  onChange,
}: {
  speed: number;
  providerId: string | null;
  onChange: (n: number) => void;
}) {
  const range = getProviderSpeedRange(providerId);
  const step = (d: number) =>
    onChange(Math.max(range!.min, Math.min(range!.max, Math.round((speed + d) * 100) / 100)));
  return (
    <span
      className="stepper"
      title={range ? 'Reading speed' : 'This provider does not support speed control'}
    >
      <button
        className="icon-btn"
        aria-label="Decrease speed"
        disabled={!range || speed <= range.min}
        onClick={() => step(-0.25)}
      >
        −
      </button>
      <output aria-label="Reading speed">{formatSpeed(range ? speed : 1)}</output>
      <button
        className="icon-btn"
        aria-label="Increase speed"
        disabled={!range || speed >= range.max}
        onClick={() => step(0.25)}
      >
        +
      </button>
    </span>
  );
}

export function VoiceSpeedRows({
  idPrefix,
  voices,
  voiceId,
  voiceDisabled,
  onVoice,
  speed,
  providerId,
  onSpeed,
  presets,
}: {
  idPrefix: string;
  voices: Voice[];
  voiceId: string;
  voiceDisabled: boolean;
  onVoice: (id: string) => void;
  speed: number;
  providerId: string | null;
  onSpeed: (n: number) => void;
  presets?: boolean;
}) {
  const range = getProviderSpeedRange(providerId);
  return (
    <>
      <div className="row compact">
        <label htmlFor={`${idPrefix}-voice`}>Voice</label>
        <select
          id={`${idPrefix}-voice`}
          className="sel"
          disabled={voiceDisabled}
          value={voiceId}
          onChange={(e) => onVoice(e.target.value)}
        >
          {voices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </div>
      <div className="row compact">
        <span>Speed</span>
        <SpeedControl speed={speed} providerId={providerId} onChange={onSpeed} />
      </div>
      {presets && range && (
        <div className="seg full">
          {SPEED_PRESETS.filter((n) => n >= range.min && n <= range.max).map((n) => (
            <button key={n} aria-pressed={speed === n} onClick={() => onSpeed(n)}>
              {formatSpeed(n)}
            </button>
          ))}
        </div>
      )}
      {providerId === 'mimo' && (
        <div className="muted" style={{ paddingBottom: 10 }}>
          Xiaomi MiMo does not support speed control.
        </div>
      )}
    </>
  );
}

export const TimeRow = ({ elapsed, remaining }: { elapsed: number; remaining: number }) => (
  <div className="between times">
    <span>{formatTime(elapsed)}</span>
    <span>−{formatTime(remaining)}</span>
  </div>
);

export function ConfirmButton({
  label,
  prompt,
  confirmLabel,
  cancelLabel,
  className = 'btn danger',
  sm,
  onConfirm,
}: {
  label: string;
  prompt?: string;
  confirmLabel: string;
  cancelLabel: string;
  className?: string;
  sm?: boolean;
  onConfirm: () => Promise<void> | void;
}) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button className={className} onClick={() => setArmed(true)}>
        {label}
      </button>
    );
  }
  const sz = sm ? 'btn sm' : 'btn';
  return (
    <>
      {prompt && <span>{prompt}</span>}
      <button
        className={`${sz} danger`}
        onClick={async () => {
          await onConfirm();
          setArmed(false);
        }}
      >
        {confirmLabel}
      </button>
      <button className={sz} onClick={() => setArmed(false)}>
        {cancelLabel}
      </button>
    </>
  );
}

export function ErrorCard({
  error,
  providerName,
  player = false,
}: {
  error: PlaybackError;
  providerName?: string;
  player?: boolean;
}) {
  const copy = errorCopy(error, providerName);
  const auth = error.kind === 'auth';
  const fixBtn = (
    <button
      data-primary={auth || undefined}
      className={auth ? 'btn sm primary' : 'btn sm'}
      onClick={() => sendMessage({ type: MSG.OPEN_OPTIONS, configId: error.configIds?.[0] })}
    >
      Fix keys
    </button>
  );
  return (
    <div className={player ? 'callout card float bad' : 'callout bad'} role="alert">
      <Icon name="alert" />
      <div>
        <b>{copy.title}</b>
        <p>{copy.body}</p>
        <div className="stack" style={{ marginTop: 8 }}>
          {auth && fixBtn}
          <button
            data-primary={!auth || undefined}
            className={auth ? 'btn sm' : 'btn sm primary'}
            onClick={() =>
              sendMessage({ type: error.kind === 'no-provider' ? MSG.OPEN_SETUP : MSG.RETRY })
            }
          >
            {copy.action}
          </button>
          {error.kind === 'provider' && fixBtn}
        </div>
      </div>
    </div>
  );
}
