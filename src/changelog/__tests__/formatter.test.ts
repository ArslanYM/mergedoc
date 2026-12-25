import { describe, expect, it } from "vitest";
import {
  formatChangelogEntry,
  prMarker,
  sanitizeReleaseNotes,
} from "../formatter";

describe("sanitizeReleaseNotes", () => {
  it("leaves clean notes unchanged", () => {
    const notes = "### 🚀 Features\n- Add `--dry-run` flag (#42)";
    expect(sanitizeReleaseNotes(notes)).toBe(notes);
  });

  it("strips a wrapping code fence and a preamble", () => {
    const raw =
      "Sure! Here are the release notes:\n```markdown\n### 🚀 Features\n- Add login (#42)\n```\n";
    expect(sanitizeReleaseNotes(raw)).toBe("### 🚀 Features\n- Add login (#42)");
  });

  it("drops a preamble without a fence", () => {
    expect(sanitizeReleaseNotes("Here you go:\n\n- Fix crash (#7)")).toBe("- Fix crash (#7)");
  });

  it("keeps a code block that is part of the notes", () => {
    const notes = "### Features\n- Add config (#1)\n```yaml\nkey: value\n```";
    expect(sanitizeReleaseNotes(notes)).toBe(notes);
  });

  it("rejects empty output", () => {
    expect(() => sanitizeReleaseNotes("   ")).toThrow(/no usable release notes/);
  });

  it("rejects output with no bullets", () => {
    expect(() => sanitizeReleaseNotes("### Features\nNothing much changed.")).toThrow(
      /no bullet points/
    );
  });
});

describe("formatChangelogEntry", () => {
  it("embeds the PR marker under the heading", () => {
    const entry = formatChangelogEntry("- x (#42)", 42, "Title", "dev", new Date(2026, 3, 11));
    const lines = entry.split("\n");
    expect(lines[0]).toBe("## [2026-04-11] — PR #42: Title");
    expect(lines[1]).toBe(prMarker(42));
    expect(prMarker(42)).toBe("<!-- mergedoc:pr-42 -->");
  });
});
