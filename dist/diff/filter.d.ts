import type { DiffFile } from "../github/pr";
export interface FilterStats {
    /** Files removed because they matched an exclusion pattern */
    excluded: string[];
    /** Files with no patch and no line changes (binary, empty or mode-only) */
    binary: string[];
    /**
     * Text files for which GitHub returned no patch (pure renames/copies, or
     * diffs too large to display). They are kept with a synthetic one-line
     * patch so the LLM still knows they changed.
     */
    noPatch: string[];
}
export interface FilterResult {
    /** Files to analyze, sorted by priority (highest first) */
    files: DiffFile[];
    /** Breakdown of what was excluded or degraded */
    stats: FilterStats;
}
/**
 * Filters out excluded files and sorts by analysis priority.
 * Binary files (no patch and no line changes) are always excluded.
 *
 * Kept for backward compatibility — see {@link filterAndRankFilesWithStats}
 * for the variant that also reports what was dropped.
 */
export declare function filterAndRankFiles(files: DiffFile[], excludedPatterns: string[]): DiffFile[];
/**
 * Filters out excluded files, sorts by analysis priority, and reports
 * excluded / binary / patch-less files separately.
 *
 * Files without a patch are not assumed to be binary: renames/copies and
 * text files whose diff GitHub omitted (too large) are kept with a synthetic
 * placeholder patch, listed in `stats.noPatch`, and logged.
 */
export declare function filterAndRankFilesWithStats(files: DiffFile[], excludedPatterns: string[]): FilterResult;
/**
 * Simple glob matching (supports *, ? and ** patterns).
 * Avoids pulling in a full glob library for a handful of patterns.
 *
 * - Patterns without a '/' match against the basename (gitignore-style),
 *   so `*.min.js` matches `public/vendor/jquery.min.js`.
 * - Patterns containing a '/' match against the full repo-relative path
 *   (a leading '/' is ignored).
 * - A `**` path segment matches zero or more directories; a trailing
 *   `/**` matches everything under that directory.
 */
export declare function minimatch(filename: string, pattern: string): boolean;
//# sourceMappingURL=filter.d.ts.map