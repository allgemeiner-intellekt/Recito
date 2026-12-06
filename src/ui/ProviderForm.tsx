import React, { useEffect, useRef, useState } from 'react';
import type { ProviderConfig } from '@shared/types';
import {
  PROVIDER_LIST,
  MIMO_MODEL,
  isOfficialMimoEndpoint,
  normalizeMimoConfig,
  resolveMimoModel,
} from '@shared/constants';
import {
  generateId,
  saveProvider,
  getProviders,
  getSettings,
  setActiveProviderGroup,
  getProviderGroupKey,
} from '@shared/storage';
import { MSG, sendMessage } from '@shared/messages';
import { Icon } from './Icon';

const field = (label: string, ctl: React.ReactNode, hint?: React.ReactNode) => (
  <label className="field">
    <span>{label}</span>
    {ctl}
    {hint && <small>{hint}</small>}
  </label>
);

export function ProviderForm({
  existing,
  onSaved,
  allowSaveAnyway = true,
}: {
  existing?: ProviderConfig;
  onSaved: (config: ProviderConfig) => void;
  allowSaveAnyway?: boolean;
}) {
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  const [f, setF] = useState(() => ({
    id: existing?.id ?? generateId(),
    providerId: existing?.providerId ?? 'openai',
    name: existing?.name ?? '',
    key: existing?.apiKey ?? '',
    baseUrl: existing?.baseUrl ?? '',
    model:
      existing?.providerId === 'mimo'
        ? resolveMimoModel(existing)
        : ((existing?.extraParams?.model as string) ?? 'tts-1'),
    show: false,
    testing: false,
    failure: '',
    success: false,
  }));
  const set = (p: Partial<typeof f>) => setF((s) => ({ ...s, ...p }));
  const meta = PROVIDER_LIST.find((p) => p.id === f.providerId)!;
  const valid =
    f.key.trim().length > 0 && (f.providerId !== 'custom' || /^https?:\/\//.test(f.baseUrl.trim()));

  const build = (): ProviderConfig =>
    normalizeMimoConfig({
      ...existing,
      id: f.id,
      providerId: f.providerId,
      name: f.name.trim() || meta.name,
      apiKey: f.key.trim(),
      baseUrl: f.baseUrl.trim() || undefined,
      extraParams:
        f.providerId === 'mimo' || f.providerId === 'custom'
          ? { ...existing?.extraParams, model: f.model }
          : undefined,
    });

  const persist = async () => {
    const config = build();
    await saveProvider(config);
    const [settings, providers] = await Promise.all([getSettings(), getProviders()]);
    if (
      !settings.activeProviderGroup ||
      !providers.some((p) => getProviderGroupKey(p) === settings.activeProviderGroup)
    ) {
      await setActiveProviderGroup(getProviderGroupKey(config));
    }
    set({ success: true });
    onSaved(config);
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || f.testing) return;
    set({ testing: true, failure: '' });
    try {
      const res = await sendMessage<{ ok: boolean; error?: string }>({
        type: MSG.TEST_KEY,
        config: build(),
      });
      if (!live.current) return;
      if (!res?.ok) {
        return set({
          failure:
            res?.error ??
            'The provider did not accept this key. Check the key, endpoint and account permissions.',
        });
      }
      await persist();
    } catch (err) {
      set({ failure: err instanceof Error ? err.message : String(err) });
    } finally {
      set({ testing: false });
    }
  };

  return (
    <form onSubmit={onSubmit} onChange={() => set({ failure: '', success: false })}>
      <fieldset disabled={f.testing} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <div className="grid-3" role="radiogroup" aria-label="Provider">
          {PROVIDER_LIST.map((p) => (
            <label className="rcard" key={p.id}>
              <input
                type="radio"
                name="provider"
                value={p.id}
                checked={f.providerId === p.id}
                onChange={() =>
                  set({
                    providerId: p.id,
                    baseUrl: '',
                    model: p.id === 'mimo' ? MIMO_MODEL : 'tts-1',
                  })
                }
              />
              <b>{p.name}</b>
              <small>{p.description}</small>
            </label>
          ))}
        </div>
        {field(
          'Display name',
          <input
            className="inp"
            value={f.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder={meta.name}
          />,
        )}
        {field(
          'API key',
          <span className="inp-wrap">
            <input
              className="inp mono"
              aria-label="API key"
              required
              type={f.show ? 'text' : 'password'}
              value={f.key}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => set({ key: e.target.value })}
            />
            <button
              type="button"
              className="icon-btn"
              aria-label={f.show ? 'Hide API key' : 'Show API key'}
              onClick={() => set({ show: !f.show })}
            >
              <Icon name="eye" size={18} />
            </button>
          </span>,
          meta.website ? (
            <a href={meta.website} target="_blank" rel="noreferrer">
              Create a key at {meta.name}
            </a>
          ) : (
            'Use the API key issued by your compatible service.'
          ),
        )}
        {(f.providerId === 'mimo' || f.providerId === 'custom') && (
          <>
            {field(
              f.providerId === 'custom' ? 'Base URL' : 'Base URL (optional)',
              <input
                className="inp"
                type="url"
                required={f.providerId === 'custom'}
                value={f.baseUrl}
                placeholder={
                  f.providerId === 'mimo'
                    ? 'https://api.xiaomimimo.com/v1'
                    : 'https://your-service.example/v1'
                }
                onChange={(e) => set({ baseUrl: e.target.value })}
              />,
            )}
            {field(
              'Model',
              f.providerId === 'mimo' && isOfficialMimoEndpoint(f.baseUrl) ? (
                <select
                  className="inp"
                  value={f.model}
                  onChange={(e) => set({ model: e.target.value })}
                >
                  {f.model !== MIMO_MODEL && <option>{f.model}</option>}
                  <option value={MIMO_MODEL}>{MIMO_MODEL}</option>
                </select>
              ) : (
                <input
                  className="inp"
                  required
                  value={f.model}
                  onChange={(e) => set({ model: e.target.value })}
                />
              ),
            )}
          </>
        )}
        {f.failure && (
          <div className="callout bad" style={{ marginTop: 14 }} role="alert">
            <Icon name="alert" />
            <div>
              <b>Couldn't connect</b>
              <p>{f.failure}</p>
              {allowSaveAnyway && (
                <button
                  type="button"
                  className="link"
                  onClick={() => persist().catch((e) => set({ failure: String(e) }))}
                >
                  Save anyway
                </button>
              )}
            </div>
          </div>
        )}
        {f.success && <p role="status">Connected and saved.</p>}
        <div className="stack" style={{ marginTop: 18 }}>
          <button className="btn primary" type="submit" disabled={!valid || f.testing}>
            {f.testing ? (
              <>
                <span className="spin" />
                Testing…
              </>
            ) : (
              'Test and save'
            )}
          </button>
        </div>
        <p className="muted" style={{ marginTop: 14 }}>
          Your key is stored only in this browser and sent only to your provider. Recito has no
          account or server.
        </p>
      </fieldset>
    </form>
  );
}
