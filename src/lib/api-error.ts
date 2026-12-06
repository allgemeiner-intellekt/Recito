export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly providerId: string,
    public readonly retryable: boolean,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  static async fromResponse(response: Response, providerId: string): Promise<ApiError> {
    const { status } = response;
    const body = await response.text().catch(() => '');
    const message =
      status === 401
        ? 'Invalid API key. Please check your API key.'
        : status === 429
          ? 'Rate limit exceeded. Please try again later.'
          : body || response.statusText || `HTTP ${status}`;
    const ra = response.headers.get('retry-after');
    let retryAfterMs: number | undefined;
    if (ra) {
      const sec = parseInt(ra, 10);
      if (!isNaN(sec)) retryAfterMs = sec * 1000;
      else {
        const date = Date.parse(ra);
        if (!isNaN(date)) retryAfterMs = Math.max(0, date - Date.now());
      }
    }
    return new ApiError(
      message,
      status,
      providerId,
      status === 429 || status === 403 || status >= 500,
      retryAfterMs,
    );
  }

  static fromNetworkError(err: unknown, providerId: string): ApiError {
    return new ApiError(
      `Network error: ${err instanceof Error ? err.message : String(err)}`,
      0,
      providerId,
      true,
    );
  }
}

export function withTimeoutSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export async function fetchOk(
  url: string,
  init: RequestInit,
  providerId: string,
  timeoutMs = 30_000,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: withTimeoutSignal(init.signal ?? undefined, timeoutMs),
    });
  } catch (err) {
    throw ApiError.fromNetworkError(err, providerId);
  }
  if (!response.ok) throw await ApiError.fromResponse(response, providerId);
  return response;
}
