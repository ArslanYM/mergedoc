import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@actions/core", () => ({
  info: vi.fn(),
  warning: vi.fn(),
}));

import * as core from "@actions/core";
import type { DiffFile } from "../../github/pr";
import { chunkDiffs, MAX_CHUNKS } from "../chunker";

function file(filename: string, patch: string): DiffFile {
  return { filename, status: "modified", additions: 1, deletions: 1, patch };
}

/** A patch of roughly `tokens` estimated tokens (ASCII) */
function patchOf(tokens: number): string {
  return "@@ -1 +1 @@\n+" + "x".repeat(Math.floor(tokens * 3.5));
}

describe("chunkDiffs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("packs small files into a single chunk", () => {
    const result = chunkDiffs([file("a.ts", patchOf(10)), file("b.ts", patchOf(10))], 1000);
    expect(result.chunks).toHaveLength(1);
    expect(result.totalFilesIncluded).toBe(2);
    expect(result.totalFilesDropped).toBe(0);
    expect(result.chunkLimitReached).toBe(false);
    expect(result.requiresMapReduce).toBe(false);
  });

  it("defaults to a cap of MAX_CHUNKS chunks", () => {
    expect(MAX_CHUNKS).toBe(8);
    // budget = 900; each file ~600 tokens → one file per chunk
    const files = Array.from({ length: 20 }, (_, i) => file(`f${i}.ts`, patchOf(600)));
    const result = chunkDiffs(files, 1000);
    expect(result.chunks).toHaveLength(MAX_CHUNKS);
    expect(result.totalFilesIncluded).toBe(MAX_CHUNKS);
    expect(result.totalFilesDropped).toBe(20 - MAX_CHUNKS);
    expect(result.droppedFiles[0]).toBe(`f${MAX_CHUNKS}.ts`);
    expect(result.chunkLimitReached).toBe(true);
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining("Chunk limit (8)"));
  });

  it("drops the lowest-priority files but still fills the last chunk with smaller ones", () => {
    const files = [
      file("a.ts", patchOf(600)),
      file("b.ts", patchOf(600)),
      file("c.ts", patchOf(600)), // needs a 3rd chunk → dropped
      file("d.md", patchOf(100)), // fits into the open 2nd chunk
    ];
    const result = chunkDiffs(files, 1000, 2);
    expect(result.chunks).toHaveLength(2);
    expect(result.droppedFiles).toEqual(["c.ts"]);
    expect(result.chunks[1].content).toContain("d.md");
    expect(result.totalFilesIncluded).toBe(3);
  });

  it("keeps later hunks when an early giant line does not fit", () => {
    const patch = [
      "@@ -1,1 +1,1 @@",
      "+const blob = '" + "z".repeat(20_000) + "';",
      "@@ -50,2 +50,2 @@",
      "-  return oldLogic();",
      "+  return newLogic();",
    ].join("\n");
    const result = chunkDiffs([file("src/config.ts", patch)], 1000);
    expect(result.chunks).toHaveLength(1);
    const content = result.chunks[0].content;
    expect(content).toContain("newLogic");
    expect(content).toContain("@@ -50,2 +50,2 @@");
    expect(content).toContain("[line truncated]");
    expect(content).toContain("long line(s) cut");
    expect(result.chunks[0].estimatedTokens).toBeLessThanOrEqual(900);
    expect(result.totalFilesDropped).toBe(0);
  });

  it("skips lines that do not fit and reports omitted lines and hunks", () => {
    const lines = ["@@ -1,400 +1,400 @@"];
    for (let i = 0; i < 400; i++) lines.push(`+line number ${i} with some padding text`);
    const result = chunkDiffs([file("src/big.ts", lines.join("\n"))], 1000);
    const content = result.chunks[0].content;
    expect(content).toMatch(/line\(s\) omitted in 1 of 1 hunk\(s\)/);
    expect(result.chunks[0].estimatedTokens).toBeLessThanOrEqual(900);
  });

  it("never exceeds the chunk cap after an oversized file is truncated", () => {
    const big = Array.from({ length: 2000 }, (_, i) => `+line ${i}`).join("\n");
    const result = chunkDiffs(
      [file("a.ts", "@@ -1 +1 @@\n" + big), file("b.ts", patchOf(10))],
      1000,
      1
    );
    expect(result.chunks).toHaveLength(1);
    expect(result.droppedFiles).toEqual(["b.ts"]);
    expect(result.chunkLimitReached).toBe(true);
  });
});
