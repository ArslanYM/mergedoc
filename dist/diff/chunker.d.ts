import type { DiffFile } from "../github/pr";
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
export declare const MAX_CHUNKS = 8;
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
export declare function chunkDiffs(files: DiffFile[], maxDiffTokens: number, maxChunks?: number): ChunkingResult;
//# sourceMappingURL=chunker.d.ts.map