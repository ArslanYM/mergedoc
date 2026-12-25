import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@actions/core", () => ({
  info: vi.fn(),
  warning: vi.fn(),
}));

import { AnthropicProvider } from "../anthropic";
import { OpenAIProvider, isReasoningModel } from "../openai";
import { OpenRouterProvider } from "../openrouter";
import { GeminiProvider } from "../gemini";

const fetchMock = vi.fn();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function sentBody(): Record<string, unknown> {
  return JSON.parse(fetchMock.mock.calls[0][1].body as string);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const chat = (content: string | null, finish_reason = "stop") => ({
  id: "x",
  choices: [{ message: { role: "assistant", content }, finish_reason }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
});

describe("AnthropicProvider", () => {
  const p = () => new AnthropicProvider("k", "claude-sonnet-5-6");
  const msg = (content: unknown[], stop_reason = "end_turn") => ({
    id: "x",
    content,
    stop_reason,
    usage: { input_tokens: 1, output_tokens: 1 },
  });

  it("returns trimmed text", async () => {
    fetchMock.mockResolvedValueOnce(json(msg([{ type: "text", text: "  - hi  " }])));
    await expect(p().generate("s", "u")).resolves.toBe("- hi");
  });

  it("throws on empty content", async () => {
    fetchMock.mockResolvedValueOnce(json(msg([])));
    await expect(p().generate("s", "u")).rejects.toThrow(/empty content \(stop_reason=end_turn\)/);
  });

  it("throws on max_tokens truncation", async () => {
    fetchMock.mockResolvedValueOnce(json(msg([{ type: "text", text: "- Add support for" }], "max_tokens")));
    await expect(p().generate("s", "u")).rejects.toThrow(/truncated.*max_diff_tokens/);
  });

  it("retries a 503 and succeeds", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("busy", { status: 503, headers: { "retry-after": "0" } }))
      .mockResolvedValueOnce(json(msg([{ type: "text", text: "- ok" }])));
    await expect(p().generate("s", "u")).resolves.toBe("- ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("surfaces non-retryable API errors", async () => {
    fetchMock.mockResolvedValueOnce(new Response("invalid key", { status: 401 }));
    await expect(p().generate("s", "u")).rejects.toThrow("Anthropic API error (401): invalid key");
  });
});

describe("OpenAIProvider", () => {
  it("sends max_tokens + temperature for non-reasoning models", async () => {
    fetchMock.mockResolvedValueOnce(json(chat("- hi")));
    await expect(new OpenAIProvider("k", "gpt-4.1").generate("s", "u")).resolves.toBe("- hi");
    const body = sentBody();
    expect(body.max_tokens).toBe(4096);
    expect(body.temperature).toBe(0.3);
    expect(body.max_completion_tokens).toBeUndefined();
  });

  it.each(["o1", "o3-mini", "o4-mini", "gpt-5", "gpt-5-mini", "gpt-6-luna"])(
    "sends max_completion_tokens and no temperature for %s",
    async (model) => {
      fetchMock.mockResolvedValueOnce(json(chat("- hi")));
      await new OpenAIProvider("k", model).generate("s", "u");
      const body = sentBody();
      expect(body.max_completion_tokens).toBeGreaterThan(0);
      expect(body.max_tokens).toBeUndefined();
      expect(body.temperature).toBeUndefined();
    }
  );

  it("classifies reasoning models", () => {
    expect(isReasoningModel("gpt-4o")).toBe(false);
    expect(isReasoningModel("gpt-4.1-mini")).toBe(false);
    expect(isReasoningModel("o3")).toBe(true);
    expect(isReasoningModel("gpt-5.1")).toBe(true);
  });

  it("throws a clear error on null content", async () => {
    fetchMock.mockResolvedValueOnce(json(chat(null, "content_filter")));
    await expect(new OpenAIProvider("k", "gpt-4o").generate("s", "u")).rejects.toThrow(
      /empty content \(finish_reason=content_filter\)/
    );
  });

  it("throws on finish_reason=length", async () => {
    fetchMock.mockResolvedValueOnce(json(chat("- partial", "length")));
    await expect(new OpenAIProvider("k", "gpt-4o").generate("s", "u")).rejects.toThrow(/truncated/);
  });
});

describe("OpenRouterProvider", () => {
  const p = () => new OpenRouterProvider("k", "openrouter/free");

  it("returns trimmed text", async () => {
    fetchMock.mockResolvedValueOnce(json(chat(" - hi ")));
    await expect(p().generate("s", "u")).resolves.toBe("- hi");
  });

  it("throws a clear error on null or empty content", async () => {
    fetchMock.mockResolvedValueOnce(json(chat(null)));
    await expect(p().generate("s", "u")).rejects.toThrow(/OpenRouter returned empty content/);
    fetchMock.mockResolvedValueOnce(json(chat("   ")));
    await expect(p().generate("s", "u")).rejects.toThrow(/OpenRouter returned empty content/);
  });

  it("throws on finish_reason=length", async () => {
    fetchMock.mockResolvedValueOnce(json(chat(null, "length")));
    await expect(p().generate("s", "u")).rejects.toThrow(/truncated.*finish_reason=length/);
  });
});

describe("GeminiProvider", () => {
  const p = () => new GeminiProvider("k", "gemini-3.6-flash");

  it("joins parts and trims", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        candidates: [{ content: { role: "model", parts: [{ text: "- a" }, { text: "- b " }] }, finishReason: "STOP" }],
      })
    );
    await expect(p().generate("s", "u")).resolves.toBe("- a\n- b");
  });

  it("reports blockReason when there are no candidates", async () => {
    fetchMock.mockResolvedValueOnce(json({ promptFeedback: { blockReason: "SAFETY" } }));
    await expect(p().generate("s", "u")).rejects.toThrow(/no candidates.*blockReason=SAFETY/);
  });

  it("throws a clear error when the candidate has no content", async () => {
    fetchMock.mockResolvedValueOnce(json({ candidates: [{ finishReason: "SAFETY" }] }));
    await expect(p().generate("s", "u")).rejects.toThrow(/no text \(finishReason=SAFETY/);
  });

  it("throws on MAX_TOKENS truncation", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ candidates: [{ content: { role: "model", parts: [{ text: "- x" }] }, finishReason: "MAX_TOKENS" }] })
    );
    await expect(p().generate("s", "u")).rejects.toThrow(/truncated.*MAX_TOKENS/);
  });
});
