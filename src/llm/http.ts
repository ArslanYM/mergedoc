import * as core from "@actions/core";

// ─────────────────────────────────────────────────────────────────────────────
// Shared HTTP helper — timeouts + retry with exponential backoff
// ─────────────────────────────────────────────────────────────────────────────
//
// Free tiers (OpenRouter, Gemini) rate-limit aggressively, and map-reduce runs
// several LLM calls in a row. A single 429/5xx or network blip should not fail
// the whole run, so every provider goes through fetchWithRetry().
//

/** HTTP statuses that are worth retrying (rate limits + transient server errors). */
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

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

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Parses a Retry-After header (seconds or HTTP date) into milliseconds.
 * Returns undefined when the header is missing or unparseable.
 */
export function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;

  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }

  const date = Date.parse(header);
  if (!isNaN(date)) {
    return Math.max(0, date - Date.now());
  }

  return undefined;
}

/**
 * Computes the backoff delay for a given (0-based) retry number:
 * min(maxDelay, base * 2^n) plus up to 50% random jitter.
 */
function backoffDelay(retry: number, baseDelayMs: number, maxDelayMs: number): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** retry);
  return exp + Math.random() * exp * 0.5;
}

/**
 * fetch() with a per-attempt timeout (AbortSignal.timeout) and retries on
 * 408/429/5xx responses and network/timeout errors.
 *
 * Honors the Retry-After header when present (capped at maxDelayMs).
 * Non-retryable responses (e.g. 400/401/404) are returned as-is so the caller
 * can build a provider-specific error message. The last retryable response is
 * also returned once attempts are exhausted.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: RetryOptions = {}
): Promise<Response> {
  const {
    attempts = 4,
    timeoutMs = 90_000,
    baseDelayMs = 1_000,
    maxDelayMs = 30_000,
    label = "LLM",
    sleep = defaultSleep,
  } = options;

  for (let attempt = 1; ; attempt++) {
    const isLast = attempt >= attempts;
    let delayMs: number;

    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!RETRYABLE_STATUSES.has(response.status) || isLast) {
        return response;
      }

      const retryAfter = parseRetryAfter(response.headers.get("retry-after"));
      delayMs =
        retryAfter !== undefined
          ? Math.min(retryAfter, maxDelayMs)
          : backoffDelay(attempt - 1, baseDelayMs, maxDelayMs);

      // Drain the body so the connection can be reused.
      await response.text().catch(() => undefined);

      core.warning(
        `${label} API returned ${response.status}; retrying in ${Math.round(delayMs / 1000)}s (attempt ${attempt + 1}/${attempts})...`
      );
    } catch (error) {
      const err = error as Error;
      const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError";
      const reason = isTimeout
        ? `timed out after ${Math.round(timeoutMs / 1000)}s`
        : `network error: ${err?.message ?? String(error)}`;

      if (isLast) {
        throw new Error(`${label} API request failed after ${attempts} attempts (${reason}).`);
      }

      delayMs = backoffDelay(attempt - 1, baseDelayMs, maxDelayMs);
      core.warning(
        `${label} API request ${reason}; retrying in ${Math.round(delayMs / 1000)}s (attempt ${attempt + 1}/${attempts})...`
      );
    }

    await sleep(delayMs);
  }
}

/**
 * Builds the error thrown when a provider's output hit the max-token cap.
 */
export function truncationError(provider: string, reason: string): Error {
  return new Error(
    `${provider} output was truncated at the max output token limit (${reason}); ` +
      `the release notes would be incomplete. Try a lower max_diff_tokens or a different model_name.`
  );
}
