/**
 * Returns the hidden marker comment embedded in every entry MergeDoc writes,
 * used to detect that a PR has already been documented.
 */
export declare function prMarker(prNumber: number): string;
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
export declare function sanitizeReleaseNotes(raw: string): string;
/**
 * Wraps the LLM-generated release notes into a full changelog entry
 * with date, PR reference, author attribution, and a hidden
 * `<!-- mergedoc:pr-N -->` marker used for duplicate detection.
 */
export declare function formatChangelogEntry(releaseNotes: string, prNumber: number, prTitle: string, prAuthor: string, date?: Date): string;
//# sourceMappingURL=formatter.d.ts.map