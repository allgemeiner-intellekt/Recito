import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { customProvider } from './custom';
import { buildOpenAICompatibleUrl } from './openai-compatible';

const config = {
  id: 'custom-1',
  providerId: 'custom',
  name: 'Custom',
  apiKey: 'test-key',
  baseUrl: 'https://api.example.com/v1',
};
const voice = { id: 'alloy', name: 'Alloy' };

describe('OpenAI-compatible provider helpers', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('appends /v1 only once when the base URL already includes it', () => {
    expect(buildOpenAICompatibleUrl('https://api.example.com/v1/', '/models')).toBe(
      'https://api.example.com/v1/models',
    );
  });

  it('adds /v1 when the base URL is provided without a version suffix', () => {
    expect(buildOpenAICompatibleUrl('https://api.example.com', '/audio/speech')).toBe(
      'https://api.example.com/v1/audio/speech',
    );
  });

  it('rejects non-audio 200 responses', async () => {
    fetchMock.mockResolvedValue(
      new Response('<html>ok</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    );
    await expect(customProvider.synthesize('Hi.', voice, config)).rejects.toMatchObject({
      message: 'Unexpected response type: text/html',
      retryable: false,
    });
  });

  it('rejects audio without a content type', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await expect(customProvider.synthesize('Hi.', voice, config)).rejects.toMatchObject({
      message: 'Unexpected response type: unknown',
    });
  });

  it('reports an unauthorized key as a non-retryable 401', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 401 }));
    await expect(customProvider.synthesize('Hi.', voice, config)).rejects.toMatchObject({
      status: 401,
      retryable: false,
      message: expect.stringContaining('Invalid API key'),
    });
  });

  it('honours Retry-After on rate limits', async () => {
    fetchMock.mockResolvedValue(
      new Response('{}', { status: 429, headers: { 'Retry-After': '12' } }),
    );
    await expect(customProvider.synthesize('Hi.', voice, config)).rejects.toMatchObject({
      status: 429,
      retryable: true,
      retryAfterMs: 12_000,
    });
  });

  it('synthesizes with the configured model without duplicating /v1', async () => {
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      }),
    );
    const result = await customProvider.synthesize('Hi.', voice, {
      ...config,
      extraParams: { model: 'speech-x' },
    });

    expect(result.audioData.byteLength).toBe(3);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/v1/audio/speech');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      model: 'speech-x',
      input: 'Hi.',
      voice: 'alloy',
      response_format: 'mp3',
      speed: 1,
    });
  });
});
