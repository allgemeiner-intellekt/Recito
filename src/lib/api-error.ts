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

  /** Build the error for a non-OK HTTP response, honouring `Retry-After`. */
  static async fromResponse(response: Response, providerId: string): Promise<ApiError> {
    const { status } = response;
    const body = await response.text().catch(() => '');
    const message =
      status === 401
        ? 'Invalid API key. Please check your API key.'
        : status === 429
          ? 'Rate limit exceeded. Please try again later.'
          : body || response.statusText || `HTTP ${status}`;
    const retryable = status === 429 || status === 403 || status >= 500;
    let retryAfterMs: number | undefined;
    const ra = response.headers.get('retry-after');
    if (ra) {
      const seconds = parseInt(ra, 10);
      if (!isNaN(seconds)) {
        retryAfterMs = seconds * 1000;
      } else {
        const date = Date.parse(ra);
        if (!isNaN(date)) retryAfterMs = Math.max(0, date - Date.now());
      }
    }
    return new ApiError(message, status, providerId, retryable, retryAfterMs);
  }

  static fromNetworkError(err: unknown, providerId: string): ApiError {
    const message = err instanceof Error ? err.message : String(err);
    return new ApiError(`Network error: ${message}`, 0, providerId, true);
  }
}
