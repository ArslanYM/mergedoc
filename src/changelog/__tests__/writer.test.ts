import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

vi.mock("@actions/core", () => ({ info: vi.fn(), warning: vi.fn() }));

import { changelogHasEntry, hasEntryForPR, updateChangelog } from "../writer";
import { formatChangelogEntry } from "../formatter";

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mergedoc-writer-"));
  file = path.join(dir, "CHANGELOG.md");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("hasEntryForPR", () => {
  it("detects the marker", () => {
    expect(hasEntryForPR("foo\n<!-- mergedoc:pr-42 -->\n", 42)).toBe(true);
  });

  it("detects a legacy heading with the exact PR number", () => {
    const content = "# Changelog\n\n## [2026-01-01] — PR #123: Something\n";
    expect(hasEntryForPR(content, 123)).toBe(true);
    expect(hasEntryForPR(content, 12)).toBe(false);
    expect(hasEntryForPR(content, 1234)).toBe(false);
  });

  it("does not confuse marker numbers", () => {
    expect(hasEntryForPR("<!-- mergedoc:pr-123 -->", 12)).toBe(false);
  });
});

describe("updateChangelog", () => {
  it("creates, then refuses to add a duplicate entry for the same PR", () => {
    const entry = formatChangelogEntry("- a (#5)", 5, "T", "u");
    expect(updateChangelog(file, entry, 5)).toBe(true);
    expect(changelogHasEntry(file, 5)).toBe(true);

    const before = fs.readFileSync(file, "utf-8");
    const reworded = formatChangelogEntry("- a, reworded (#5)", 5, "T", "u");
    expect(updateChangelog(file, reworded, 5)).toBe(false);
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
  });

  it("inserts a different PR above existing entries", () => {
    updateChangelog(file, formatChangelogEntry("- a (#5)", 5, "T5", "u"), 5);
    expect(updateChangelog(file, formatChangelogEntry("- b (#6)", 6, "T6", "u"), 6)).toBe(true);
    const content = fs.readFileSync(file, "utf-8");
    expect(content.indexOf("PR #6")).toBeLessThan(content.indexOf("PR #5"));
  });

  it("reports no entry for a missing file", () => {
    expect(changelogHasEntry(file, 1)).toBe(false);
  });
});
