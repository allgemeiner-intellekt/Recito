import React, { useState } from 'react';
import { useTheme } from '@shared/theme';
import { getSettings, saveSettings } from '@shared/storage';
import { ProviderForm } from '../ui/ProviderForm';
import { VoiceGrid, useVoiceSample, SAMPLE_TEXT } from '../ui/VoiceGrid';
import { usePreferences, useVoices } from '../ui/usePreferences';
import { Icon } from '../ui/Icon';

const STEPS = [
  [
    'Connect a provider',
    'A voice for your reading',
    'Connect your own provider. Your key stays in this browser.',
  ],
  ['Pick a voice', 'Pick a voice', 'Try a few. You can change this any time.'],
  ['Listen', 'Hear it for yourself', 'Listen while your eyes follow the words.'],
] as const;

const Tips = () => (
  <div style={{ marginTop: 22 }} className="muted">
    <div className="row compact">
      <span>Start or pause from any page</span>
      <kbd>Alt Shift Space</kbd>
    </div>
    <div className="row compact">Click text while reading to jump there.</div>
    <div className="row compact">
      Pin Recito in Chrome's extensions menu to keep the icon close.
    </div>
  </div>
);

export function Onboarding() {
  useTheme();
  const [step, setStep] = useState(0);
  const [complete, setComplete] = useState(false);
  const { active, settings, update, refresh } = usePreferences();
  const { voices } = useVoices(active);
  const sample = useVoiceSample();
  const finish = async () => {
    sample.stop();
    await saveSettings({ ...(await getSettings()), onboardingComplete: true });
    setComplete(true);
  };
  const [, title, lede] = complete
    ? ['', "You're ready to read", 'Open an article and press the Recito icon to listen.']
    : STEPS[step];

  return (
    <div className="setup">
      <div>
        <span className="wm" style={{ fontSize: 24 }}>
          Recito
        </span>
        <ol className="steps" aria-label="Setup progress">
          {STEPS.map(([label], i) => (
            <li
              key={label}
              className={step > i ? 'done' : ''}
              aria-current={step === i ? 'step' : undefined}
            >
              {i + 1} · {label}
            </li>
          ))}
        </ol>
        <h1>{title}</h1>
        <p className="lede">{lede}</p>
        {complete ? (
          <>
            <Tips />
            <button
              className="btn primary"
              style={{ marginTop: 18 }}
              onClick={() => window.close()}
            >
              Done
            </button>
          </>
        ) : step === 0 ? (
          <>
            <ProviderForm
              allowSaveAnyway={false}
              onSaved={async () => {
                await refresh();
                setStep(1);
              }}
            />
            <div className="stack" style={{ marginTop: 22 }}>
              <button className="link" onClick={finish}>
                Skip for now
              </button>
            </div>
          </>
        ) : step === 1 ? (
          <>
            <div className="card">
              <VoiceGrid
                config={active}
                selected={settings.activeVoiceId}
                onSelect={(activeVoiceId) => update({ activeVoiceId })}
              />
            </div>
            <div className="stack" style={{ marginTop: 22 }}>
              <button className="btn" onClick={() => setStep(0)}>
                Back
              </button>
              <button
                className="btn primary"
                disabled={
                  !active ||
                  !voices.length ||
                  (!!settings.activeVoiceId && !voices.some((v) => v.id === settings.activeVoiceId))
                }
                onClick={() => setStep(2)}
              >
                Continue
              </button>
              <button className="link" onClick={finish}>
                Skip for now
              </button>
            </div>
          </>
        ) : (
          <>
            <div className={`preview sample ${sample.playing ? 'live' : ''}`}>
              {SAMPLE_TEXT.split(/\s+/).map((w, i) => (
                <React.Fragment key={i}>
                  <span className={sample.word === i ? 'w' : ''}>{w}</span>{' '}
                </React.Fragment>
              ))}
            </div>
            {sample.error && (
              <p role="alert" className="err">
                {sample.error}
              </p>
            )}
            <div className="stack" style={{ marginTop: 22 }}>
              <button
                className="btn"
                onClick={() => {
                  sample.stop();
                  setStep(1);
                }}
              >
                Back
              </button>
              <button
                className="btn primary"
                disabled={sample.busy || !active || !voices.length}
                onClick={() =>
                  sample.playing
                    ? sample.stop()
                    : active &&
                      void sample.play(
                        active,
                        voices.find((v) => v.id === settings.activeVoiceId) ?? voices[0],
                      )
                }
              >
                <Icon name={sample.playing ? 'pause' : 'play'} size={18} />
                {sample.busy
                  ? 'Preparing your voice…'
                  : sample.playing
                    ? 'Stop sample'
                    : 'Listen to a sample'}
              </button>
              <button className="btn" disabled={!sample.heard} onClick={finish}>
                Finish setup
              </button>
              <button className="link" onClick={finish}>
                Skip for now
              </button>
            </div>
            {sample.heard && <Tips />}
          </>
        )}
      </div>
    </div>
  );
}
