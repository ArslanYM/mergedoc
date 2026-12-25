import type { LLMProvider } from "./types";
export declare class OpenAIProvider implements LLMProvider {
    private readonly apiKey;
    private readonly model;
    readonly name = "OpenAI";
    constructor(apiKey: string, model: string);
    generate(systemPrompt: string, userPrompt: string): Promise<string>;
}
/**
 * Whether the model is an OpenAI reasoning model (o1/o3/o4 series, gpt-5 and
 * later). These require max_completion_tokens and only accept the default
 * temperature.
 */
export declare function isReasoningModel(model: string): boolean;
//# sourceMappingURL=openai.d.ts.map