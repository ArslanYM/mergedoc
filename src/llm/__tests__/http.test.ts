import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@actions/core", () => ({
  info: vi.fn(),
  warning: vi.fn(),
}));

import { fetchWithRetry, parseRetryAfter } from "../http";

const fetchMock = vi.fn();
const sleep = vi.fn(async () => undefined);

function res(status: number, body = "", headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

beforeEach(() => {
  fetchMock.mockReset();
  sleep.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseRetryAfter", () => {
  it("parses seconds", () => {
    expect(parseRetryAfter("3")).toBe(3000);
  });

  it("parses HTTP dates", () => {
    const future = new Date(Date.now() + 10_000).toUTCString();
    const ms = parseRetryAfter(future)!;
    expect(ms).toBeGreaterThan(8000);
    expect(ms).toBeLessThanOrEqual(10_000);
  });

  it("returns undefined for missing or invalid values", () => {
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("soon")).toBeUndefined();
  });
});

describe("fetchWithRetry", () => {
  it("returns a successful response without retrying", async () => {
    fetchMock.mockResolvedValueOnce(res(200, "ok"));
    const r = await fetchWithRetry("https://x.test", { method: "POST" }, { sleep });
    expect(r.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("passes an AbortSignal to fetch", async () => {
    fetchMock.mockResolvedValueOnce(res(200));
    await fetchWithRetry("https://x.test", { method: "POST" }, { sleep });
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
  });

  it("retries 429 and 5xx, then succeeds", async () => {
    fetchMock
      .mockResolvedValueOnce(res(429))
      .mockResolvedValueOnce(res(503))
      .mockResolvedValueOnce(res(200, "ok"));
    const r = await fetchWithRetry("https://x.test", {}, { sleep });
    expect(r.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("honors Retry-After (capped at maxDelayMs)", async () => {
    fetchMock
      .mockResolvedValueOnce(res(429, "", { "retry-after": "7" }))
      .mockResolvedValueOnce(res(429, "", { "retry-after": "999" }))
      .mockResolvedValueOnce(res(200));
    await fetchWithRetry("https://x.test", {}, { sleep, maxDelayMs: 30_000 });
    expect(sleep).toHaveBeenNthCalledWith(1, 7000);
    expect(sleep).toHaveBeenNthCalledWith(2, 30_000);
  });

  it("uses exponential backoff with jitter when there is no Retry-After", async () => {
    fetchMock
      .mockResolvedValueOnce(res(500))
      .mockResolvedValueOnce(res(500))
      .mockResolvedValueOnce(res(200));
    await fetchWithRetry("https://x.test", {}, { sleep, baseDelayMs: 1000 });
    const [first, second] = sleep.mock.calls.map((c) => (c as unknown as [number])[0]);
    expect(first).toBeGreaterThanOrEqual(1000);
    expect(first).toBeLessThanOrEqual(1500);
    expect(second).toBeGreaterThanOrEqual(2000);
    expect(second).toBeLessThanOrEqual(3000);
  });

  it("does not retry non-retryable statuses", async () => {
    fetchMock.mockResolvedValueOnce(res(401, "bad key"));
    const r = await fetchWithRetry("https://x.test", {}, { sleep });
    expect(r.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns the last retryable response once attempts are exhausted", async () => {
    fetchMock.mockImplementation(async () => res(503, "down"));
    const r = await fetchWithRetry("https://x.test", {}, { sleep, attempts: 3 });
    expect(r.status).toBe(503);
    expect(await r.text()).toBe("down");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("retries network errors and timeouts, then throws a clear error", async () => {
    const timeout = Object.assign(new Error("aborted"), { name: "TimeoutError" });
    fetchMock
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockRejectedValueOnce(timeout)
      .mockRejectedValueOnce(timeout);
    await expect(
      fetchWithRetry("https://x.test", {}, { sleep, attempts: 3, timeoutMs: 5000, label: "OpenAI" })
    ).rejects.toThrow(/OpenAI API request failed after 3 attempts \(timed out after 5s\)/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("recovers from a network error", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(res(200));
    const r = await fetchWithRetry("https://x.test", {}, { sleep });
    expect(r.status).toBe(200);
  });
});
