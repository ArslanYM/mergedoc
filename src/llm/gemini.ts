import * as core from "@actions/core";
import type { LLMProvider } from "./types";
import { fetchWithRetry, truncationError } from "./http";

// ─────────────────────────────────────────────────────────────────────────────
// Google Gemini — Raw fetch implementation (FREE TIER)
// ─────────────────────────────────────────────────────────────────────────────
//
// Gemini Flash models have a free tier (rate limits vary by model):
//   - No credit card required — just grab a key from https://aistudio.google.com/apikey
//   - Default model: gemini-3.6-flash (stable; replacement for the retired 2.0 Flash)
//

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

interface GeminiContent {
  role: "user" | "model";
  parts: Array<{ text: string }>;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }>; role: string };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount: number;
    candidatesTokenCount: number;
    totalTokenCount: number;
  };
}

export class GeminiProvider implements LLMProvider {
  readonly name = "Google Gemini";

  constructor(
    private readonly apiKey: string,
    private readonly model: string
  ) {}

  async generate(systemPrompt: string, userPrompt: string): Promise<string> {
    core.info(`🤖 Calling Google Gemini (${this.model})...`);

    const url = `${GEMINI_API_BASE}/${this.model}:generateContent?key=${this.apiKey}`;

    const contents: GeminiContent[] = [
      { role: "user", parts: [{ text: userPrompt }] },
    ];

    const body = {
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents,
      generationConfig: {
        temperature: 0.3,
        // Gemini 2.5+ thinking tokens count against this budget, so leave room
        // beyond the visible notes to avoid a spurious MAX_TOKENS truncation.
        maxOutputTokens: 16384,
      },
    };

    const response = await fetchWithRetry(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }, { label: this.name });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Gemini API error (${response.status}): ${errorText}`
      );
    }

    const data = (await response.json()) as GeminiResponse;

    if (data.usageMetadata) {
      core.info(
        `   Tokens used: ${data.usageMetadata.promptTokenCount} in / ${data.usageMetadata.candidatesTokenCount} out`
      );
    }

    const candidate = data.candidates?.[0];

    if (!candidate) {
      const block = data.promptFeedback?.blockReason;
      throw new Error(
        `Gemini returned no candidates in the response${block ? ` (blockReason=${block})` : ""}.`
      );
    }

    if (candidate.finishReason === "MAX_TOKENS") {
      throw truncationError(this.name, "finishReason=MAX_TOKENS");
    }

    const text = (candidate.content?.parts ?? [])
      .map((part) => part.text ?? "")
      .join("\n")
      .trim();

    if (!text) {
      throw new Error(
        `Gemini returned no text (finishReason=${candidate.finishReason}, blockReason=${data.promptFeedback?.blockReason}).`
      );
    }

    return text;
  }
}
