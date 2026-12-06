import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, getProviderMeta } from '@shared/constants';
import { getProviders, getSettings, saveSettings, getProviderGroupKey } from '@shared/storage';
import { normalizeSettings } from '@shared/settings-model';
import type { AppSettings, PlaybackState, ProviderConfig, Voice } from '@shared/types';
import { MSG, sendMessage } from '@shared/messages';
import type { ConfigHealth } from '../background/failover';

export function usePreferences() {
  const [state, setState] = useState({
    settings: DEFAULT_SETTINGS,
    providers: [] as ProviderConfig[],
    saved: 'Changes save as you make them',
  });
  const refresh = useCallback(async () => {
    const [settings, providers] = await Promise.all([getSettings(), getProviders()]);
    setState((s) => ({ ...s, settings, providers }));
  }, []);
  useEffect(() => {
    void refresh();
    const onChange = () => void refresh();
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, [refresh]);
  const update = async (partial: Partial<AppSettings>) => {
    const settings = normalizeSettings({ ...state.settings, ...partial });
    setState((s) => ({ ...s, settings }));
    try {
      await saveSettings(settings);
      setState((s) => ({ ...s, saved: 'Saved' }));
    } catch {
      setState((s) => ({ ...s, saved: "Couldn't save. Try again." }));
    }
  };
  const active =
    state.providers.find((p) => getProviderGroupKey(p) === state.settings.activeProviderGroup) ??
    null;
  return { ...state, active, update, refresh };
}

export function useVoices(config: ProviderConfig | null) {
  const [state, setState] = useState({ voices: [] as Voice[], error: '', loading: false });
  const key = config ? JSON.stringify(config) : '';
  useEffect(() => {
    let live = true;
    if (!config) {
      setState({ voices: [], error: '', loading: false });
      return;
    }
    setState({ voices: [], error: '', loading: true });
    sendMessage<Voice[] | { error?: string }>({ type: MSG.LIST_VOICES, providerId: config.id })
      .then((res) => {
        if (!live) return;
        setState(
          Array.isArray(res)
            ? { voices: res, error: '', loading: false }
            : { voices: [], error: res?.error ?? 'Could not load voices.', loading: false },
        );
      })
      .catch((e) => live && setState({ voices: [], error: String(e), loading: false }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

export function useHealth() {
  const [state, setState] = useState({
    health: {} as Record<string, ConfigHealth>,
    now: Date.now(),
  });
  useEffect(() => {
    let live = true;
    const poll = () =>
      sendMessage<Record<string, ConfigHealth>>({ type: MSG.GET_PROVIDER_HEALTH })
        .then((health) => live && setState({ health: health ?? {}, now: Date.now() }))
        .catch(() => {});
    void poll();
    const timer = setInterval(poll, 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  return state;
}

export const readyKeyCount = (
  providers: ProviderConfig[],
  group: string | null,
  health: Record<string, ConfigHealth>,
) =>
  providers.filter((p) => {
    const h = health[p.id];
    return (
      getProviderGroupKey(p) === group &&
      (!h ||
        h.status === 'healthy' ||
        (h.status === 'cooldown' && (h.cooldownUntil ?? Infinity) <= Date.now()))
    );
  }).length;

export function useSessionVoice(state: PlaybackState, controlsSession: boolean) {
  const prefs = usePreferences();
  const { health } = useHealth();
  const active =
    controlsSession && state.providerId
      ? (prefs.providers.find(
          (p) =>
            p.id === state.configId &&
            p.providerId === state.providerId &&
            (!state.providerGroup || getProviderGroupKey(p) === state.providerGroup),
        ) ??
        prefs.providers.find((p) =>
          state.providerGroup
            ? getProviderGroupKey(p) === state.providerGroup
            : p.providerId === state.providerId,
        ) ??
        null)
      : prefs.active;
  const providerId = (controlsSession ? state.providerId : undefined) ?? active?.providerId ?? null;
  const group = (controlsSession && state.providerGroup) || prefs.settings.activeProviderGroup;
  const { voices } = useVoices(active);
  const name =
    (controlsSession ? state.providerName : undefined) ??
    getProviderMeta(active?.providerId)?.name ??
    providerId;
  const footerSummary = `${name} · ${readyKeyCount(prefs.providers, group, health)} keys ready`;
  const voiceSpeedProps = {
    voices,
    voiceDisabled: !active,
    voiceId:
      (controlsSession ? state.voiceId : undefined) ??
      prefs.settings.activeVoiceId ??
      voices[0]?.id ??
      '',
    onVoice: (voiceId: string) =>
      controlsSession
        ? void sendMessage({ type: MSG.SET_VOICE, voiceId })
        : void prefs.update({ activeVoiceId: voiceId }),
    speed: controlsSession ? state.speed : prefs.settings.playback.defaultSpeed,
    providerId,
    onSpeed: (speed: number) =>
      controlsSession
        ? void sendMessage({ type: MSG.SET_SPEED, speed })
        : void prefs.update({ playback: { ...prefs.settings.playback, defaultSpeed: speed } }),
  };
  return { ...prefs, active, providerId, voices, footerSummary, voiceSpeedProps };
}
