import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@actions/core", () => ({
  info: vi.fn(),
  warning: vi.fn(),
}));

import * as core from "@actions/core";
import type { DiffFile } from "../../github/pr";
import {
  minimatch,
  filterAndRankFiles,
  filterAndRankFilesWithStats,
} from "../filter";

function file(filename: string, overrides: Partial<DiffFile> & { previousFilename?: string } = {}): DiffFile {
  return {
    filename,
    status: "modified",
    additions: 1,
    deletions: 1,
    patch: "@@ -1 +1 @@\n-a\n+b",
    ...overrides,
  };
}

describe("minimatch", () => {
  it("matches slash-less patterns against the basename at any depth", () => {
    expect(minimatch("package-lock.json", "package-lock.json")).toBe(true);
    expect(minimatch("packages/web/package-lock.json", "package-lock.json")).toBe(true);
    expect(minimatch("public/vendor/jquery.min.js", "*.min.js")).toBe(true);
    expect(minimatch("src/api/client.generated.ts", "*.generated.*")).toBe(true);
    expect(minimatch("src/api/client.ts", "*.generated.*")).toBe(false);
    expect(minimatch("src/app.js", "*.min.js")).toBe(false);
  });

  it("matches patterns with a slash against the full path", () => {
    expect(minimatch("docs/a.md", "docs/*.md")).toBe(true);
    expect(minimatch("src/docs/a.md", "docs/*.md")).toBe(false);
    expect(minimatch("docs/sub/a.md", "docs/*.md")).toBe(false);
    expect(minimatch("docs/a.md", "/docs/*.md")).toBe(true);
  });

  it("lets **/ match zero or more directories", () => {
    expect(minimatch("app.min.js", "**/*.min.js")).toBe(true);
    expect(minimatch("a/b/app.min.js", "**/*.min.js")).toBe(true);
    expect(minimatch("foo.snap", "**/*.snap")).toBe(true);
    expect(minimatch("src/foo.snap", "src/**/*.snap")).toBe(true);
    expect(minimatch("src/a/b/foo.snap", "src/**/*.snap")).toBe(true);
    expect(minimatch("lib/foo.snap", "src/**/*.snap")).toBe(false);
  });

  it("lets a trailing /** match everything below the directory", () => {
    expect(minimatch("dist/index.js", "dist/**")).toBe(true);
    expect(minimatch("dist/a/b/c.js", "dist/**")).toBe(true);
    expect(minimatch("distro/a.js", "dist/**")).toBe(false);
    expect(minimatch("apps/web/dist/bundle.js", "dist/**")).toBe(false);
    expect(minimatch("apps/web/dist/bundle.js", "**/dist/**")).toBe(true);
    expect(minimatch("dist/bundle.js", "**/dist/**")).toBe(true);
  });

  it("escapes regex metacharacters and supports ?", () => {
    expect(minimatch("a+b.txt", "a+b.txt")).toBe(true);
    expect(minimatch("aab.txt", "a+b.txt")).toBe(false);
    expect(minimatch("file1.ts", "file?.ts")).toBe(true);
    expect(minimatch("file12.ts", "file?.ts")).toBe(false);
  });
});

describe("filterAndRankFilesWithStats", () => {
  beforeEach(() => vi.clearAllMocks());

  it("excludes nested lockfiles, minified files and nested dist output by default", () => {
    const { files, stats } = filterAndRankFilesWithStats(
      [
        file("packages/web/package-lock.json"),
        file("public/vendor/jquery.min.js"),
        file("apps/web/dist/bundle.js"),
        file("src/index.ts"),
      ],
      []
    );
    expect(files.map((f) => f.filename)).toEqual(["src/index.ts"]);
    expect(stats.excluded).toHaveLength(3);
  });

  it("applies user patterns", () => {
    const { files } = filterAndRankFilesWithStats(
      [file("foo.snap"), file("src/a.ts")],
      ["**/*.snap"]
    );
    expect(files.map((f) => f.filename)).toEqual(["src/a.ts"]);
  });

  it("sorts by priority", () => {
    const files = filterAndRankFiles(
      [file("README.md"), file("config.yml"), file("src/a.ts")],
      []
    );
    expect(files.map((f) => f.filename)).toEqual(["src/a.ts", "config.yml", "README.md"]);
  });

  it("separates binary files from patch-less text files and keeps the latter", () => {
    const { files, stats } = filterAndRankFilesWithStats(
      [
        file("assets/blob.bin", { patch: undefined, additions: 0, deletions: 0 }),
        file("src/core/x.ts", {
          patch: undefined,
          status: "renamed",
          additions: 0,
          deletions: 0,
          previousFilename: "src/legacy/x.ts",
        }),
        file("src/engine.ts", { patch: undefined, additions: 1200, deletions: 900 }),
      ],
      []
    );

    expect(stats.binary).toEqual(["assets/blob.bin"]);
    expect(stats.noPatch.sort()).toEqual(["src/core/x.ts", "src/engine.ts"]);

    const byName = Object.fromEntries(files.map((f) => [f.filename, f.patch]));
    expect(byName["src/core/x.ts"]).toContain("renamed from src/legacy/x.ts");
    expect(byName["src/engine.ts"]).toContain("+1200/-900");
    expect(byName["assets/blob.bin"]).toBeUndefined();

    expect(core.warning).toHaveBeenCalledTimes(1);
    expect(core.info).toHaveBeenCalled();
  });

  it("does not warn about patch-less files that are excluded anyway", () => {
    const { stats } = filterAndRankFilesWithStats(
      [file("yarn.lock", { patch: undefined, additions: 5000, deletions: 10 })],
      []
    );
    expect(stats.excluded).toEqual(["yarn.lock"]);
    expect(stats.noPatch).toEqual([]);
    expect(core.warning).not.toHaveBeenCalled();
  });
});
