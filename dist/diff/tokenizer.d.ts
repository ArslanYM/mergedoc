/**
 * Estimates the number of tokens in a string.
 * Conservative — will slightly overcount to prevent budget overflows.
 * ASCII is charged at 1 token per 3.5 chars; every non-ASCII UTF-16 code
 * unit is charged as a full token, since such text tokenizes far worse.
 */
export declare function estimateTokens(text: string): number;
/**
 * Returns the effective token budget (90% of max) to leave
 * headroom for the system prompt and response.
 */
export declare function effectiveBudget(maxDiffTokens: number): number;
//# sourceMappingURL=tokenizer.d.ts.map