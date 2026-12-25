import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@actions/core", () => ({ info: vi.fn(), warning: vi.fn() }));

import * as core from "@actions/core";
import { fetchPRDiff, findMergedPR, prInfoFromPayload } from "../pr";
import type { OctokitClient } from "../client";

function apiPR(overrides: Record<string, unknown> = {}) {
  return {
    number: 1,
    title: "PR",
    state: "closed",
    merged_at: "2026-12-25T00:00:00Z",
    merge_commit_sha: "sha",
    user: { login: "dev" },
    base: { ref: "main" },
    labels: [{ name: "feat" }],
    ...overrides,
  };
}

function octokitWith(listResponses: unknown[][], files: unknown[] = []) {
  const list = vi.fn();
  for (const data of listResponses) list.mockResolvedValueOnce({ data });
  return {
    client: {
      rest: {
        repos: { listPullRequestsAssociatedWithCommit: list },
        pulls: { listFiles: vi.fn() },
      },
      paginate: vi.fn(async () => files),
    } as unknown as OctokitClient,
    list,
  };
}

const sleep = vi.fn(async () => undefined);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("prInfoFromPayload", () => {
  it("returns null without a PR", () => {
    expect(prInfoFromPayload({})).toBeNull();
  });

  it("flags closed-but-unmerged PRs", () => {
    expect(prInfoFromPayload({ pull_request: { number: 3, merged: false } })).toBe("not-merged");
  });

  it("builds info from a merged pull_request_target payload", () => {
    const info = prInfoFromPayload({
      pull_request: {
        number: 42,
        title: "Add thing",
        merged: true,
        merge_commit_sha: "abc",
        user: { login: "contrib" },
        base: { ref: "main" },
        labels: [{ name: "bug" }],
        changed_files: 7,
      },
    });
    expect(info).toEqual({
      number: 42,
      title: "Add thing",
      author: "contrib",
      mergeCommitSha: "abc",
      labels: ["bug"],
      baseRef: "main",
      changedFiles: 7,
    });
  });
});

describe("findMergedPR", () => {
  it("prefers the PR whose merge commit matches the SHA", async () => {
    const { client } = octokitWith([
      [
        apiPR({ number: 10, base: { ref: "develop" }, merge_commit_sha: "sha" }),
        apiPR({ number: 11, base: { ref: "main" }, merge_commit_sha: "other" }),
        apiPR({ number: 12, base: { ref: "main" }, merge_commit_sha: "sha" }),
      ],
    ]);
    const pr = await findMergedPR(client, "o", "r", "sha", { branch: "main", sleep });
    expect(pr?.number).toBe(10);
  });

  it("falls back to a PR merged into the target branch", async () => {
    const { client } = octokitWith([
      [
        apiPR({ number: 10, base: { ref: "develop" }, merge_commit_sha: "x" }),
        apiPR({ number: 11, base: { ref: "main" }, merge_commit_sha: "y" }),
      ],
    ]);
    const pr = await findMergedPR(client, "o", "r", "sha", { branch: "main", sleep });
    expect(pr?.number).toBe(11);
  });

  it("ignores unmerged PRs and unrelated bases", async () => {
    const { client } = octokitWith([
      [apiPR({ merged_at: null }), apiPR({ base: { ref: "develop" }, merge_commit_sha: "x" })],
      [],
    ]);
    const pr = await findMergedPR(client, "o", "r", "sha", {
      branch: "main",
      sleep,
      retryDelaysMs: [1],
    });
    expect(pr).toBeNull();
  });

  it("retries with backoff while the lookup is empty", async () => {
    const { client, list } = octokitWith([[], [], [apiPR({ number: 5 })]]);
    const pr = await findMergedPR(client, "o", "r", "sha", { sleep });
    expect(pr?.number).toBe(5);
    expect(list).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[2000], [5000]]);
  });

  it("gives up after the last retry", async () => {
    const { client, list } = octokitWith([[], [], [], []]);
    expect(await findMergedPR(client, "o", "r", "sha", { sleep })).toBeNull();
    expect(list).toHaveBeenCalledTimes(4);
  });
});

describe("fetchPRDiff", () => {
  const file = { filename: "a.ts", status: "renamed", additions: 0, deletions: 0, previous_filename: "b.ts" };

  it("maps files including previous filename, without warning", async () => {
    const { client } = octokitWith([], [file]);
    const files = await fetchPRDiff(client, "o", "r", 1, 1);
    expect(files[0].previousFilename).toBe("b.ts");
    expect(core.warning).not.toHaveBeenCalled();
  });

  it("warns when fewer files are returned than the PR changed", async () => {
    const { client } = octokitWith([], [file]);
    await fetchPRDiff(client, "o", "r", 1, 4000);
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining("4000"));
  });

  it("warns at the 3000-file API cap", async () => {
    const { client } = octokitWith([], new Array(3000).fill(file));
    await fetchPRDiff(client, "o", "r", 1);
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining("partial diff"));
  });
});
