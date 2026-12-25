/**
 * Returns true if the changelog content already has an entry for the PR:
 * either MergeDoc's hidden marker or a heading in MergeDoc's format with
 * exactly this PR number (PR #12 does not match PR #123).
 */
export declare function hasEntryForPR(content: string, prNumber: number): boolean;
/**
 * Returns true if the changelog file on disk already documents the PR.
 */
export declare function changelogHasEntry(changelogPath: string, prNumber: number): boolean;
/**
 * Reads the existing CHANGELOG.md (or creates a new one) and inserts
 * the new entry at the top, below the header.
 *
 * The insertion point is after the header block and any `## [Unreleased]`
 * section, so entries appear in reverse chronological order.
 *
 * If `prNumber` is given and the changelog already has an entry for that
 * PR, nothing is written.
 *
 * @returns true if the file was written, false if the entry already existed.
 */
export declare function updateChangelog(changelogPath: string, newEntry: string, prNumber?: number): boolean;
//# sourceMappingURL=writer.d.ts.map