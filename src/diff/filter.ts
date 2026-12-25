import * as core from "@actions/core";
import type { DiffFile } from "../github/pr";

// ─────────────────────────────────────────────────────────────────────────────
// File Filter — Exclusion logic for diff files
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Files that are always excluded regardless of user configuration.
 * Patterns without a '/' match the basename at any depth (gitignore-style);
 * patterns containing a '/' match the full repo-relative path.
 */
const ALWAYS_EXCLUDED = [
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "*.generated.*",
  "*.min.js",
  "*.min.css",
  "*.map",
  "*.woff",
  "*.woff2",
  "*.ttf",
  "*.eot",
  "*.ico",
  "*.png",
  "*.jpg",
  "*.jpeg",
  "*.gif",
  "*.svg",
  "*.webp",
  "*.avif",
  "*.mp4",
  "*.webm",
  "*.pdf",
  "*.zip",
  "*.tar.gz",
  "*.wasm",
  "**/dist/**",
];

/** Source code extensions ranked by analysis priority (higher = more important) */
const PRIORITY_EXTENSIONS: Record<string, number> = {
  ".ts":    100,
  ".tsx":   100,
  ".js":    95,
  ".jsx":   95,
  ".py":    90,
  ".rs":    90,
  ".go":    90,
  ".java":  85,
  ".kt":    85,
  ".swift": 85,
  ".cpp":   80,
  ".c":     80,
  ".cs":    80,
  ".rb":    75,
  ".php":   75,
  ".vue":   70,
  ".svelte":70,
  ".sql":   60,
  ".graphql":55,
  ".proto": 55,
  ".yaml":  40,
  ".yml":   40,
  ".toml":  40,
  ".json":  35,
  ".md":    20,
  ".txt":   10,
};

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

/** A DiffFile that may carry the previous name of a renamed/copied file */
type MaybeRenamedFile = DiffFile & { previousFilename?: string };

/**
 * Filters out excluded files and sorts by analysis priority.
 * Binary files (no patch and no line changes) are always excluded.
 *
 * Kept for backward compatibility — see {@link filterAndRankFilesWithStats}
 * for the variant that also reports what was dropped.
 */
export function filterAndRankFiles(
  files: DiffFile[],
  excludedPatterns: string[]
): DiffFile[] {
  return filterAndRankFilesWithStats(files, excludedPatterns).files;
}

/**
 * Filters out excluded files, sorts by analysis priority, and reports
 * excluded / binary / patch-less files separately.
 *
 * Files without a patch are not assumed to be binary: renames/copies and
 * text files whose diff GitHub omitted (too large) are kept with a synthetic
 * placeholder patch, listed in `stats.noPatch`, and logged.
 */
export function filterAndRankFilesWithStats(
  files: DiffFile[],
  excludedPatterns: string[]
): FilterResult {
  const allPatterns = [...ALWAYS_EXCLUDED, ...excludedPatterns];
  const stats: FilterStats = { excluded: [], binary: [], noPatch: [] };
  const kept: DiffFile[] = [];

  for (const file of files as MaybeRenamedFile[]) {
    // Check against exclusion patterns first (lockfiles, images, ...)
    if (allPatterns.some((pattern) => minimatch(file.filename, pattern))) {
      stats.excluded.push(file.filename);
      continue;
    }

    if (file.patch) {
      kept.push(file);
      continue;
    }

    // No patch — work out why
    if (file.status === "renamed" || file.status === "copied") {
      const from = file.previousFilename ? ` from ${file.previousFilename}` : "";
      stats.noPatch.push(file.filename);
      kept.push({ ...file, patch: `[${file.status}${from}, no content diff available]` });
    } else if (file.additions + file.deletions > 0) {
      stats.noPatch.push(file.filename);
      kept.push({
        ...file,
        patch: `[diff omitted by GitHub (too large): +${file.additions}/-${file.deletions}]`,
      });
    } else {
      stats.binary.push(file.filename);
    }
  }

  if (stats.binary.length > 0) {
    core.info(`   Skipped ${stats.binary.length} binary/empty file(s) without a patch.`);
  }
  if (stats.noPatch.length > 0) {
    core.warning(
      `⚠️  ${stats.noPatch.length} file(s) have no patch from GitHub (rename or diff too large); ` +
        `included as summary only: ${stats.noPatch.join(", ")}`
    );
  }

  kept.sort((a, b) => getFilePriority(b.filename) - getFilePriority(a.filename));

  return { files: kept, stats };
}

/**
 * Gets the analysis priority for a file based on its extension.
 */
function getFilePriority(filename: string): number {
  const ext = getExtension(filename);
  return PRIORITY_EXTENSIONS[ext] ?? 30;
}

/**
 * Extracts the file extension (including the dot) from a filename.
 */
function getExtension(filename: string): string {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot === -1) return "";
  return filename.substring(lastDot).toLowerCase();
}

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
export function minimatch(filename: string, pattern: string): boolean {
  // Direct match
  if (filename === pattern) return true;

  let subject = filename;
  if (!pattern.includes("/")) {
    subject = filename.slice(filename.lastIndexOf("/") + 1);
  } else if (pattern.startsWith("/")) {
    pattern = pattern.slice(1);
  }

  // Convert glob pattern to regex (\0-delimited placeholders protect globstars)
  const regexStr = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")  // Escape special regex chars (except * and ?)
    .replace(/\*\*\//g, "\0D\0")             // "**/"  → zero or more directories
    .replace(/\/\*\*$/, "\0T\0")             // trailing "/**" → anything below
    .replace(/\*\*/g, "\0G\0")                // any other ** → anything
    .replace(/\*/g, "[^/]*")                  // * matches anything except /
    .replace(/\?/g, "[^/]")                   // ? matches single char except /
    .replace(/\0D\0/g, "(?:.*/)?")
    .replace(/\0T\0/g, "(?:/.*)?")
    .replace(/\0G\0/g, ".*");

  const regex = new RegExp(`^${regexStr}$`);
  return regex.test(subject);
}
