import type { ProviderConfig, SynthesisOptions, Voice } from '@shared/types';
import { ApiError } from '@shared/api-error';
import { withTimeoutSignal } from '@shared/abort';

export function buildOpenAICompatibleUrl(baseUrl: string, path: string): string {
  const trimmedBaseUrl = baseUrl.trim().replace(/\/+$/, '');
  const baseWithVersion = /\/v1$/i.test(trimmedBaseUrl) ? trimmedBaseUrl : `${trimmedBaseUrl}/v1`;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  return `${baseWithVersion}${normalizedPath}`;
}

/**
 * Request complete MP3 audio from an OpenAI-compatible `/audio/speech` endpoint.
 * `checkAudioType` rejects responses not labelled as audio before they are saved or played.
 */
export async function synthesizeSpeech(
  baseUrl: string,
  model: string,
  text: string,
  voice: Voice,
  config: ProviderConfig,
  options: SynthesisOptions | undefined,
  checkAudioType: boolean,
): Promise<ArrayBuffer> {
  let response: Response;
  try {
    response = await fetch(buildOpenAICompatibleUrl(baseUrl, '/audio/speech'), {
      signal: withTimeoutSignal(options?.signal, 30_000),
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        input: text,
        voice: voice.id,
        response_format: 'mp3',
        speed: options?.speed ?? 1.0,
      }),
    });
  } catch (err) {
    throw ApiError.fromNetworkError(err, config.providerId);
  }
  if (!response.ok) throw await ApiError.fromResponse(response, config.providerId);

  const contentType = response.headers.get('content-type') ?? '';
  if (checkAudioType && !contentType.includes('audio/') && !contentType.includes('application/octet-stream')) {
    throw new ApiError(
      `Unexpected response type: ${contentType || 'unknown'}`,
      response.status,
      config.providerId,
      false,
    );
  }
  return response.arrayBuffer();
}
