import * as core from "@actions/core";
import type { DiffFile } from "../github/pr";
import { estimateTokens, effectiveBudget } from "./tokenizer";

// ─────────────────────────────────────────────────────────────────────────────
// Diff Chunker — Token-safe diff packing
// ─────────────────────────────────────────────────────────────────────────────

export interface DiffChunk {
  /** Index of this chunk (0-based) */
  index: number;

  /** The concatenated diff content for this chunk */
  content: string;

  /** Number of files included in this chunk */
  fileCount: number;

  /** Estimated token count */
  estimatedTokens: number;
}

/**
 * Default cap on the number of chunks (and therefore map-phase LLM calls).
 * Lowest-priority files that do not fit within this many chunks are dropped.
 */
export const MAX_CHUNKS = 8;

/** Max tokens kept from a single oversized line when truncating a patch */
const MAX_TRUNCATED_LINE_TOKENS = 200;

/** Minimum useful size (tokens) for a hard-truncated line fragment */
const MIN_TRUNCATED_LINE_TOKENS = 20;

const LINE_TRUNCATED_MARKER = " ... [line truncated]";

export interface ChunkingResult {
  /** The packed chunks, ready to send to the LLM */
  chunks: DiffChunk[];

  /** Total number of files included across all chunks */
  totalFilesIncluded: number;

  /**
   * Total number of files that were dropped (too large to truncate, or
   * beyond the chunk cap)
   */
  totalFilesDropped: number;

  /** Filenames of every dropped file, in priority order */
  droppedFiles: string[];

  /** Whether the chunk cap was hit and lower-priority files were dropped */
  chunkLimitReached: boolean;

  /** Whether map-reduce is needed (more than 1 chunk) */
  requiresMapReduce: boolean;
}

/**
 * Packs filtered diff files into token-safe chunks using a greedy algorithm.
 *
 * Strategy:
 * 1. Files are already sorted by priority (source code first).
 * 2. Iterate through files, greedily packing whole files into the current chunk.
 * 3. When a file would exceed the chunk budget, start a new chunk.
 * 4. If a single file exceeds the entire chunk budget, truncate its patch.
 * 5. At most `maxChunks` chunks are produced. Once the last allowed chunk is
 *    open, files that don't fit in it are dropped (lowest priority last, so
 *    the ranking decides what is left out) and counted in totalFilesDropped.
 *
 * @param files - Pre-filtered and priority-sorted diff files
 * @param maxDiffTokens - Maximum token budget from config
 * @param maxChunks - Maximum number of chunks to produce (default {@link MAX_CHUNKS})
 */
export function chunkDiffs(
  files: DiffFile[],
  maxDiffTokens: number,
  maxChunks: number = MAX_CHUNKS
): ChunkingResult {
  const budget = effectiveBudget(maxDiffTokens);
  const chunkCap = Math.max(1, Math.floor(maxChunks));

  core.info(`📐 Token budget: ${budget.toLocaleString()} (from max ${maxDiffTokens.toLocaleString()})`);

  const chunks: DiffChunk[] = [];
  const droppedFiles: string[] = [];
  let chunkLimitReached = false;
  let currentContent = "";
  let currentTokens = 0;
  let currentFileCount = 0;
  let totalFilesIncluded = 0;

  for (const file of files) {
    if (!file.patch) continue;

    const fileHeader = `\n--- ${file.status}: ${file.filename} ---\n`;
    const fileContent = fileHeader + file.patch;
    const fileTokens = estimateTokens(fileContent);

    // Can this file fit in the current chunk? (An empty current chunk counts
    // as a new chunk, which is only allowed while under the cap — e.g. right
    // after a truncated file was pushed as its own chunk.)
    const canOpenOrUseCurrent = currentContent !== "" || chunks.length < chunkCap;
    if (canOpenOrUseCurrent && currentTokens + fileTokens <= budget) {
      currentContent += fileContent;
      currentTokens += fileTokens;
      currentFileCount++;
      totalFilesIncluded++;
      continue;
    }

    // A new chunk is needed — is there room for one?
    const openChunks = chunks.length + (currentContent ? 1 : 0);
    if (openChunks >= chunkCap) {
      // Keep the current chunk open: smaller later files may still fit it
      chunkLimitReached = true;
      droppedFiles.push(file.filename);
      continue;
    }

    // Current chunk is full — flush it if it has content
    if (currentContent) {
      chunks.push({
        index: chunks.length,
        content: currentContent,
        fileCount: currentFileCount,
        estimatedTokens: currentTokens,
      });
    }

    // Does this single file fit in a fresh chunk?
    if (fileTokens <= budget) {
      currentContent = fileContent;
      currentTokens = fileTokens;
      currentFileCount = 1;
      totalFilesIncluded++;
    } else {
      // File is too large even for a full chunk — truncate the patch
      const truncated = truncatePatch(file.patch, budget, fileHeader);
      if (truncated) {
        chunks.push({
          index: chunks.length,
          content: truncated.content,
          fileCount: 1,
          estimatedTokens: truncated.tokens,
        });
        totalFilesIncluded++;
      } else {
        droppedFiles.push(file.filename);
        core.warning(
          `⚠️  Dropped ${file.filename} — patch too large to truncate meaningfully.`
        );
      }
      // Reset for next file
      currentContent = "";
      currentTokens = 0;
      currentFileCount = 0;
    }
  }

  // Flush the final chunk
  if (currentContent) {
    chunks.push({
      index: chunks.length,
      content: currentContent,
      fileCount: currentFileCount,
      estimatedTokens: currentTokens,
    });
  }

  const totalFilesDropped = droppedFiles.length;

  if (chunkLimitReached) {
    core.warning(
      `⚠️  Chunk limit (${chunkCap}) reached — dropped lowest-priority file(s): ` +
        droppedFiles.join(", ")
    );
  }

  const result: ChunkingResult = {
    chunks,
    totalFilesIncluded,
    totalFilesDropped,
    droppedFiles,
    chunkLimitReached,
    requiresMapReduce: chunks.length > 1,
  };

  core.info(
    `   Packed ${totalFilesIncluded} file(s) into ${chunks.length} chunk(s)` +
      (totalFilesDropped > 0 ? ` (${totalFilesDropped} dropped)` : "")
  );

  if (result.requiresMapReduce) {
    core.info("   📊 Map-reduce mode will be used for this large diff.");
  }

  return result;
}

/**
 * Truncates a patch to fit within the token budget.
 *
 * Lines are kept greedily in order; a line that doesn't fit is skipped
 * (not a stop), so later hunks that fit are still kept. A single giant
 * line (e.g. minified code) is hard-truncated to a short prefix with a
 * marker. The notice reports omitted lines and affected hunks.
 */
function truncatePatch(
  patch: string,
  budget: number,
  header: string
): { content: string; tokens: number } | null {
  const headerTokens = estimateTokens(header);
  const availableTokens = budget - headerTokens - 50; // 50 token buffer for truncation notice

  if (availableTokens <= 100) return null;

  const lines = patch.split("\n");
  const keptLines: string[] = [];
  const affectedHunks = new Set<number>();
  let hunk = 0;
  let tokens = 0;
  let omittedLines = 0;
  let cutLines = 0;

  for (const line of lines) {
    if (line.startsWith("@@")) hunk++;

    const lineTokens = estimateTokens(line + "\n");
    if (tokens + lineTokens <= availableTokens) {
      keptLines.push(line);
      tokens += lineTokens;
      continue;
    }

    affectedHunks.add(hunk);

    // Hard-truncate a giant line to a short prefix if room allows;
    // ordinary lines that don't fit are simply skipped
    const room = Math.min(MAX_TRUNCATED_LINE_TOKENS, availableTokens - tokens);
    const cut =
      lineTokens > MAX_TRUNCATED_LINE_TOKENS && room >= MIN_TRUNCATED_LINE_TOKENS
        ? cutLine(line, room)
        : null;
    if (cut !== null) {
      keptLines.push(cut);
      tokens += estimateTokens(cut + "\n");
      cutLines++;
    } else {
      omittedLines++;
    }
  }

  if (keptLines.length === 0) return null;

  const parts: string[] = [];
  if (omittedLines > 0) parts.push(`${omittedLines} line(s) omitted`);
  if (cutLines > 0) parts.push(`${cutLines} long line(s) cut`);
  const hunkNote = hunk > 0 ? ` in ${affectedHunks.size} of ${hunk} hunk(s)` : "";
  const truncationNotice = `\n... [truncated — ${parts.join(", ")}${hunkNote}] ...`;
  const content = header + keptLines.join("\n") + truncationNotice;

  return {
    content,
    tokens: estimateTokens(content),
  };
}

/**
 * Cuts a single line down to a prefix that, together with the truncation
 * marker, fits within `maxTokens`. Returns null if no useful prefix fits.
 */
function cutLine(line: string, maxTokens: number): string | null {
  let end = Math.min(line.length, Math.floor(maxTokens * 3.5));
  while (end > 0) {
    const candidate = line.slice(0, end) + LINE_TRUNCATED_MARKER;
    if (estimateTokens(candidate + "\n") <= maxTokens) return candidate;
    end = Math.floor(end * 0.8);
  }
  return null;
}
