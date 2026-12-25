export interface RetryOptions {
    /** Total number of attempts, including the first one. Default: 4 */
    attempts?: number;
    /** Per-attempt timeout in milliseconds. Default: 90 000 */
    timeoutMs?: number;
    /** Base delay for exponential backoff in milliseconds. Default: 1 000 */
    baseDelayMs?: number;
    /** Upper bound for a single backoff delay in milliseconds. Default: 30 000 */
    maxDelayMs?: number;
    /** Label used in log messages (e.g. "OpenAI"). */
    label?: string;
    /** Injectable sleep, for tests. */
    sleep?: (ms: number) => Promise<void>;
}
/**
 * Parses a Retry-After header (seconds or HTTP date) into milliseconds.
 * Returns undefined when the header is missing or unparseable.
 */
export declare function parseRetryAfter(header: string | null): number | undefined;
/**
 * fetch() with a per-attempt timeout (AbortSignal.timeout) and retries on
 * 408/429/5xx responses and network/timeout errors.
 *
 * Honors the Retry-After header when present (capped at maxDelayMs).
 * Non-retryable responses (e.g. 400/401/404) are returned as-is so the caller
 * can build a provider-specific error message. The last retryable response is
 * also returned once attempts are exhausted.
 */
export declare function fetchWithRetry(url: string, init: RequestInit, options?: RetryOptions): Promise<Response>;
/**
 * Builds the error thrown when a provider's output hit the max-token cap.
 */
export declare function truncationError(provider: string, reason: string): Error;
//# sourceMappingURL=http.d.ts.map