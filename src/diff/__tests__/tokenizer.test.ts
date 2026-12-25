import { describe, it, expect } from "vitest";
import { estimateTokens, effectiveBudget } from "../tokenizer";

describe("estimateTokens", () => {
  it("charges ASCII at ~3.5 chars per token", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("a".repeat(35))).toBe(10);
  });

  it("charges each non-ASCII code unit as a full token", () => {
    expect(estimateTokens("日本語のテキスト")).toBe(8);
    // Mixed: 7 ASCII (2 tokens) + 3 CJK (3 tokens)
    expect(estimateTokens("abcdefg漢字字")).toBe(5);
  });

  it("is much more conservative than length/3.5 for CJK text", () => {
    const text = "中".repeat(60_000);
    expect(estimateTokens(text)).toBeGreaterThanOrEqual(60_000);
  });
});

describe("effectiveBudget", () => {
  it("returns 90% of the max", () => {
    expect(effectiveBudget(1000)).toBe(900);
  });
});
