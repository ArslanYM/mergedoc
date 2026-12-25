// ─────────────────────────────────────────────────────────────────────────────
// Lightweight Token Estimator
// ─────────────────────────────────────────────────────────────────────────────
//
// Avoids a dependency on tiktoken or similar heavy tokenizers.
// Uses a conservative character-based heuristic:
//   - English prose:  ~4 characters per token
//   - Code/diffs:     ~3.5 characters per token (more symbols)
//   - Non-ASCII text (CJK, emoji, Cyrillic, ...): often ≥1 token per UTF-16
//     code unit, so each non-ASCII code unit is counted as a full token.
//   - We use 3.5 for ASCII to be conservative (overestimates tokens → stays
//     under budget)
//

const CHARS_PER_TOKEN = 3.5;

/** Tokens charged for each non-ASCII UTF-16 code unit */
const NON_ASCII_TOKENS_PER_UNIT = 1;

/**
 * Estimates the number of tokens in a string.
 * Conservative — will slightly overcount to prevent budget overflows.
 * ASCII is charged at 1 token per 3.5 chars; every non-ASCII UTF-16 code
 * unit is charged as a full token, since such text tokenizes far worse.
 */
export function estimateTokens(text: string): number {
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7f) nonAscii++;
    else ascii++;
  }
  return Math.ceil(ascii / CHARS_PER_TOKEN + nonAscii * NON_ASCII_TOKENS_PER_UNIT);
}

/**
 * Returns the effective token budget (90% of max) to leave
 * headroom for the system prompt and response.
 */
export function effectiveBudget(maxDiffTokens: number): number {
  return Math.floor(maxDiffTokens * 0.9);
}
