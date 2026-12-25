import * as core from "@actions/core";
import type { LLMProvider } from "./types";
import { fetchWithRetry, truncationError } from "./http";

// ─────────────────────────────────────────────────────────────────────────────
// OpenAI (GPT) — Raw fetch implementation
// ─────────────────────────────────────────────────────────────────────────────

const OPENAI_API_URL = "https://api.openai.com/v1/chat/completions";

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface OpenAIResponse {
  id: string;
  choices: Array<{
    message: { role: string; content: string | null; refusal?: string | null };
    finish_reason: string;
  }>;
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

export class OpenAIProvider implements LLMProvider {
  readonly name = "OpenAI";

  constructor(
    private readonly apiKey: string,
    private readonly model: string
  ) {}

  async generate(systemPrompt: string, userPrompt: string): Promise<string> {
    core.info(`🤖 Calling OpenAI (${this.model})...`);

    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ];

    // Reasoning models reject max_tokens and non-default temperature, and
    // count hidden reasoning tokens against the output budget.
    const body = isReasoningModel(this.model)
      ? { model: this.model, messages, max_completion_tokens: 16384 }
      : { model: this.model, messages, max_tokens: 4096, temperature: 0.3 };

    const response = await fetchWithRetry(OPENAI_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    }, { label: this.name });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `OpenAI API error (${response.status}): ${errorText}`
      );
    }

    const data = (await response.json()) as OpenAIResponse;

    if (!data.choices || data.choices.length === 0) {
      throw new Error("OpenAI returned no choices in the response.");
    }

    if (data.usage) {
      core.info(
        `   Tokens used: ${data.usage.prompt_tokens} in / ${data.usage.completion_tokens} out`
      );
    }

    const choice = data.choices[0];

    if (choice?.finish_reason === "length") {
      throw truncationError(this.name, "finish_reason=length");
    }

    const text = (choice?.message?.content ?? "").trim();

    if (!text) {
      const refusal = choice?.message?.refusal ? `, refusal: ${choice.message.refusal}` : "";
      throw new Error(
        `OpenAI returned empty content (finish_reason=${choice?.finish_reason}${refusal}).`
      );
    }

    return text;
  }
}

/**
 * Whether the model is an OpenAI reasoning model (o1/o3/o4 series, gpt-5 and
 * later). These require max_completion_tokens and only accept the default
 * temperature.
 */
export function isReasoningModel(model: string): boolean {
  return /^(o\d|gpt-([5-9]|\d{2,}))/i.test(model);
}
