import React, { useEffect, useRef, useState } from 'react';
import type { ProviderConfig, Voice } from '@shared/types';
import { getProvider } from '@providers/registry';
import { useVoices } from './usePreferences';
import { Icon } from './Icon';

export const SAMPLE_TEXT =
  'A voice sets a pace, and a pace is a kind of attention. Listen to the words while your eyes follow the sentence. This is your reading voice.';

export function useVoiceSample() {
  const [s, setS] = useState({ playing: false, heard: false, busy: false, word: -1, error: '' });
  const ref = useRef<{ audio?: HTMLAudioElement; url?: string; req?: AbortController }>({});

  const cleanup = () => {
    ref.current.req?.abort();
    ref.current.audio?.pause();
    if (ref.current.url) URL.revokeObjectURL(ref.current.url);
    ref.current = {};
  };
  const stop = () => {
    cleanup();
    setS((p) => ({ ...p, playing: false, busy: false, word: -1 }));
  };
  useEffect(() => cleanup, []);

  const play = async (config: ProviderConfig, voice: Voice) => {
    stop();
    const req = new AbortController();
    ref.current.req = req;
    setS((p) => ({ ...p, error: '', busy: true }));
    try {
      const result = await getProvider(config.providerId).synthesize(SAMPLE_TEXT, voice, config, {
        signal: req.signal,
      });
      if (req.signal.aborted) return;
      const url = URL.createObjectURL(
        new Blob([result.audioData], { type: 'audio/' + result.format }),
      );
      const audio = new Audio(url);
      ref.current = { audio, url, req };
      const words = SAMPLE_TEXT.match(/\S+/g) ?? [];
      const totalChars = words.reduce((n, w) => n + w.length, 0);
      audio.ontimeupdate = () => {
        const word = result.wordTimings?.length
          ? result.wordTimings.findIndex(
              (t) => audio.currentTime >= t.startTime && audio.currentTime < t.endTime,
            )
          : (() => {
              let left = (audio.currentTime / audio.duration) * totalChars;
              return words.findIndex((w) => (left -= w.length) <= 0);
            })();
        setS((p) => ({ ...p, word }));
      };
      audio.onended = stop;
      audio.onerror = () => {
        stop();
        setS((p) => ({ ...p, error: "Couldn't play the sample audio. Try again." }));
      };
      await audio.play();
      if (!req.signal.aborted) setS((p) => ({ ...p, playing: true, heard: true, busy: false }));
    } catch (e) {
      if (!req.signal.aborted)
        setS((p) => ({ ...p, busy: false, error: e instanceof Error ? e.message : String(e) }));
    }
  };
  return { ...s, play, stop };
}

export function VoiceGrid({
  config,
  selected,
  onSelect,
}: {
  config: ProviderConfig | null;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const { voices, error, loading } = useVoices(config);
  const sample = useVoiceSample();
  const [sampleId, setSampleId] = useState('');
  return (
    <>
      {loading && <p role="status">Loading voices…</p>}
      {error && (
        <p role="alert" className="err">
          {error}
        </p>
      )}
      {config?.providerId === 'mimo' &&
        selected &&
        voices.length > 0 &&
        !voices.some((v) => v.id === selected) && (
          <p role="alert" className="callout wait">
            Your saved MiMo voice is no longer listed. Choose a voice before playing.
          </p>
        )}
      <div className="grid-2" role="radiogroup" aria-label="Reading voice">
        {voices.map((v) => {
          const active = sampleId === v.id && sample.playing;
          return (
            <label className="rcard voice" key={v.id}>
              <input
                type="radio"
                name="reading-voice"
                checked={(selected ?? voices[0]?.id) === v.id}
                value={v.id}
                onChange={() => onSelect(v.id)}
              />
              <div className="t">
                <b>{v.name}</b>
                {v.language && <small>{v.language}</small>}
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label={active ? `Stop ${v.name} sample` : `Hear ${v.name} sample`}
                disabled={sample.busy}
                onClick={(e) => {
                  e.preventDefault();
                  setSampleId(v.id);
                  if (active) sample.stop();
                  else if (config) void sample.play(config, v);
                }}
              >
                <Icon name={active ? 'pause' : 'play'} size={16} />
              </button>
            </label>
          );
        })}
      </div>
      {sample.error && (
        <p role="alert" className="err">
          {sample.error}
        </p>
      )}
    </>
  );
}
