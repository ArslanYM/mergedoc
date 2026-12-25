import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@actions/core", () => ({ info: vi.fn(), warning: vi.fn() }));
vi.mock("@actions/exec", () => ({ exec: vi.fn(), getExecOutput: vi.fn() }));

import * as exec from "@actions/exec";
import { commitAndPush, resolveTargetBranch } from "../commit";

const execMock = vi.mocked(exec.exec);
const outMock = vi.mocked(exec.getExecOutput);

function out(exitCode: number, stderr = "", stdout = "") {
  return { exitCode, stderr, stdout };
}

const REJECTED = " ! [rejected]        HEAD -> main (fetch first)\nerror: failed to push some refs";

beforeEach(() => {
  vi.clearAllMocks();
  // `git diff --cached --quiet` → 1 means there are staged changes
  execMock.mockImplementation(async (_cmd, args) => (args?.[0] === "diff" ? 1 : 0));
});

function gitCalls(): string[] {
  return execMock.mock.calls.map((c) => (c[1] ?? []).join(" "));
}

describe("commitAndPush", () => {
  it("pushes to the given branch", async () => {
    outMock.mockResolvedValueOnce(out(0));
    expect(await commitAndPush("CHANGELOG.md", 42, "master")).toBe(true);
    expect(outMock).toHaveBeenCalledWith("git", ["push", "origin", "HEAD:master"], expect.anything());
  });

  it("returns false when nothing is staged", async () => {
    execMock.mockImplementation(async () => 0);
    expect(await commitAndPush("CHANGELOG.md", 42, "main")).toBe(false);
    expect(outMock).not.toHaveBeenCalled();
  });

  it("resets, re-applies and retries after a non-fast-forward rejection", async () => {
    outMock.mockResolvedValueOnce(out(1, REJECTED)).mockResolvedValueOnce(out(0));
    const reapply = vi.fn(() => true);

    expect(await commitAndPush("CHANGELOG.md", 42, "main", { reapply })).toBe(true);
    expect(reapply).toHaveBeenCalledTimes(1);
    const calls = gitCalls();
    expect(calls).toContain("fetch origin +refs/heads/main:refs/remotes/origin/main");
    expect(calls).toContain("reset --hard origin/main");
    expect(calls.filter((c) => c.startsWith("commit"))).toHaveLength(2);
  });

  it("stops without pushing if the entry already exists upstream", async () => {
    outMock.mockResolvedValueOnce(out(1, REJECTED));
    const reapply = vi.fn(() => false);
    expect(await commitAndPush("CHANGELOG.md", 42, "main", { reapply })).toBe(false);
    expect(outMock).toHaveBeenCalledTimes(1);
  });

  it("fails after the maximum number of attempts", async () => {
    outMock.mockResolvedValue(out(1, REJECTED));
    await expect(
      commitAndPush("CHANGELOG.md", 42, "main", { reapply: () => true })
    ).rejects.toThrow(/attempt 3\/3/);
    expect(outMock).toHaveBeenCalledTimes(3);
  });

  it("does not retry other push errors", async () => {
    outMock.mockResolvedValueOnce(out(128, "remote: Permission denied"));
    const reapply = vi.fn(() => true);
    await expect(commitAndPush("CHANGELOG.md", 42, "main", { reapply })).rejects.toThrow(
      /Permission denied/
    );
    expect(reapply).not.toHaveBeenCalled();
  });

  it("does not retry a protected-branch (remote rejected) error", async () => {
    outMock.mockResolvedValueOnce(
      out(1, " ! [remote rejected] HEAD -> main (protected branch hook declined)")
    );
    const reapply = vi.fn(() => true);
    await expect(commitAndPush("CHANGELOG.md", 42, "main", { reapply })).rejects.toThrow(
      /protected branch/
    );
    expect(reapply).not.toHaveBeenCalled();
    expect(outMock).toHaveBeenCalledTimes(1);
  });
});

describe("resolveTargetBranch", () => {
  it("prefers the explicit input", async () => {
    expect(await resolveTargetBranch(" release ", { repository: { default_branch: "main" } })).toBe(
      "release"
    );
  });

  it("uses the repository default branch from the payload", async () => {
    expect(await resolveTargetBranch("", { repository: { default_branch: "master" } })).toBe(
      "master"
    );
    expect(outMock).not.toHaveBeenCalled();
  });

  it("falls back to the checked-out branch", async () => {
    outMock.mockResolvedValueOnce(out(0, "", "trunk\n"));
    expect(await resolveTargetBranch("", {})).toBe("trunk");
  });

  it("falls back to main on a detached HEAD", async () => {
    outMock.mockResolvedValueOnce(out(0, "", "HEAD\n"));
    expect(await resolveTargetBranch("", {})).toBe("main");
  });
});
