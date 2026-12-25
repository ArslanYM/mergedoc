// ─────────────────────────────────────────────────────────────────────────────
// Changelog Formatter — Markdown output construction
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns the hidden marker comment embedded in every entry MergeDoc writes,
 * used to detect that a PR has already been documented.
 */
export function prMarker(prNumber: number): string {
  return `<!-- mergedoc:pr-${prNumber} -->`;
}

/**
 * Cleans up raw LLM output before it is written to the changelog.
 *
 * - Strips a code fence wrapping the whole answer (```markdown ... ```)
 * - Drops any preamble ("Sure! Here are the release notes:") before the
 *   first `### ` heading or `- ` bullet
 *
 * @throws if nothing usable is left (empty output or no bullet points), so
 *   a malformed answer is never committed.
 */
export function sanitizeReleaseNotes(raw: string): string {
  let text = (raw ?? "").replace(/\r\n/g, "\n").trim();

  // Strip a fence that wraps the notes (optionally after a short preamble).
  // Only when the text before the fence has no headings/bullets, so a code
  // block at the end of real notes is left alone.
  const fenced = text.match(/^([\s\S]*?)```[\w-]*[ \t]*\n([\s\S]*?)\n?[ \t]*```\s*$/);
  if (fenced && !/^(### |- )/m.test(fenced[1])) {
    text = fenced[2].trim();
  }

  // Drop preamble before the first heading or bullet
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^(### |- )/.test(line.trim()));
  text = start === -1 ? "" : lines.slice(start).join("\n").trim();

  if (!text || !/^\s*- /m.test(text)) {
    throw new Error(
      "The LLM returned no usable release notes (empty output or no bullet points). " +
        "Nothing was written to the changelog. Raw output: " +
        JSON.stringify((raw ?? "").slice(0, 300))
    );
  }

  return text;
}

/**
 * Wraps the LLM-generated release notes into a full changelog entry
 * with date, PR reference, author attribution, and a hidden
 * `<!-- mergedoc:pr-N -->` marker used for duplicate detection.
 */
export function formatChangelogEntry(
  releaseNotes: string,
  prNumber: number,
  prTitle: string,
  prAuthor: string,
  date: Date = new Date()
): string {
  const dateStr = formatDate(date);

  const lines: string[] = [
    `## [${dateStr}] — PR #${prNumber}: ${prTitle}`,
    prMarker(prNumber),
    "",
    `> Authored by [@${prAuthor}](https://github.com/${prAuthor})`,
    "",
    releaseNotes.trim(),
    "",
    "---",
    "",
  ];

  return lines.join("\n");
}

/**
 * Formats a date as YYYY-MM-DD.
 */
function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
