import { beforeEach, describe, expect, it, vi } from "vitest";

const inputs: Record<string, string> = {};

vi.mock("@actions/core", () => ({
  getInput: (name: string) => inputs[name] ?? "",
  info: vi.fn(),
  setSecret: vi.fn(),
}));

import { parseConfig } from "../config";

beforeEach(() => {
  for (const k of Object.keys(inputs)) delete inputs[k];
  Object.assign(inputs, { github_token: "t", max_diff_tokens: "20000" });
});

describe("parseConfig default models", () => {
  it.each([
    ["sk-or-abc", "openrouter", "openrouter/free"],
    ["sk-ant-abc", "anthropic", "claude-sonnet-5-6"],
    ["sk-abc", "openai", "gpt-6-luna"],
    ["AIzaabc", "gemini", "gemini-3.6-flash"],
  ])("key %s -> %s / %s", (key, provider, model) => {
    inputs.llm_api_key = key;
    const config = parseConfig();
    expect(config.llmProvider).toBe(provider);
    expect(config.modelName).toBe(model);
  });

  it("respects an explicit model_name", () => {
    Object.assign(inputs, { llm_api_key: "sk-abc", model_name: "o4-mini" });
    expect(parseConfig().modelName).toBe("o4-mini");
  });
});
