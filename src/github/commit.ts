import * as core from "@actions/core";
import * as exec from "@actions/exec";

// ─────────────────────────────────────────────────────────────────────────────
// Git Commit & Push
// ─────────────────────────────────────────────────────────────────────────────

/** Maximum number of push attempts when the branch moved underneath us */
export const MAX_PUSH_ATTEMPTS = 3;

export interface CommitAndPushOptions {
  /**
   * Re-applies the changelog change after the working tree was reset to the
   * latest remote branch. Returns false if there is nothing to apply (e.g.
   * the entry already exists upstream). Without it, a rejected push fails.
   */
  reapply?: () => boolean | Promise<boolean>;

  /** Maximum number of push attempts (default {@link MAX_PUSH_ATTEMPTS}) */
  maxAttempts?: number;
}

/**
 * Resolves the branch to push the changelog to.
 *
 * Order: explicit `branch` input → repository default branch from the event
 * payload → currently checked-out branch → `"main"`.
 */
export async function resolveTargetBranch(
  input: string,
  payload: { repository?: { [key: string]: unknown } }
): Promise<string> {
  if (input.trim()) return input.trim();

  const defaultBranch = payload.repository?.default_branch;
  if (typeof defaultBranch === "string" && defaultBranch) return defaultBranch;

  try {
    const { exitCode, stdout } = await exec.getExecOutput(
      "git",
      ["rev-parse", "--abbrev-ref", "HEAD"],
      { ignoreReturnCode: true, silent: true }
    );
    const current = stdout.trim();
    if (exitCode === 0 && current && current !== "HEAD") return current;
  } catch {
    // git unavailable — fall through
  }

  return "main";
}

/**
 * Commits a modified file and pushes to the specified branch.
 *
 * Uses the official github-actions[bot] identity so the commit shows
 * as authored by the GitHub Actions bot in the UI.
 *
 * If the push is rejected because the branch moved (another run pushed
 * first), the working tree is reset to the latest remote branch, the change
 * is re-applied via `options.reapply`, recommitted, and pushed again — up to
 * `options.maxAttempts` times.
 *
 * @returns true if a commit was pushed, false if there were no changes.
 */
export async function commitAndPush(
  filePath: string,
  prNumber: number,
  branch: string = "main",
  options: CommitAndPushOptions = {}
): Promise<boolean> {
  const maxAttempts = options.maxAttempts ?? MAX_PUSH_ATTEMPTS;

  core.info("📝 Configuring git identity...");

  await exec.exec("git", [
    "config",
    "--local",
    "user.email",
    "41898282+github-actions[bot]@users.noreply.github.com",
  ]);

  await exec.exec("git", [
    "config",
    "--local",
    "user.name",
    "github-actions[bot]",
  ]);

  if (!(await stageAndCommit(filePath, prNumber))) return false;

  for (let attempt = 1; ; attempt++) {
    core.info(`🚀 Pushing to ${branch}...`);
    const push = await exec.getExecOutput(
      "git",
      ["push", "origin", `HEAD:${branch}`],
      { ignoreReturnCode: true }
    );

    if (push.exitCode === 0) break;

    const output = `${push.stderr}\n${push.stdout}`;
    // "[rejected]" = branch moved; "[remote rejected]" (protected branch, hooks) is not retryable
    const rejected = /\[rejected\]|non-fast-forward|fetch first|stale info/i.test(output);

    if (!rejected || !options.reapply || attempt >= maxAttempts) {
      throw new Error(
        `git push to ${branch} failed (attempt ${attempt}/${maxAttempts}): ${push.stderr.trim() || `exit code ${push.exitCode}`}`
      );
    }

    core.warning(
      `⚠️  Push rejected because ${branch} moved. Rebuilding the changelog on the latest ${branch} ` +
        `(attempt ${attempt + 1}/${maxAttempts})...`
    );

    await exec.exec("git", [
      "fetch",
      "origin",
      `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
    ]);
    await exec.exec("git", ["reset", "--hard", `origin/${branch}`]);

    if (!(await options.reapply())) {
      core.info("ℹ️  Nothing to re-apply on the latest branch.");
      return false;
    }

    if (!(await stageAndCommit(filePath, prNumber))) return false;
  }

  core.info("✅ Changelog committed and pushed successfully.");
  return true;
}

/**
 * Stages the file and commits it if anything changed.
 *
 * @returns true if a commit was created.
 */
async function stageAndCommit(filePath: string, prNumber: number): Promise<boolean> {
  // Stage the file
  await exec.exec("git", ["add", filePath]);

  // Check if there are staged changes
  const hasChanges = await exec
    .exec("git", ["diff", "--cached", "--quiet"], {
      ignoreReturnCode: true,
    })
    .then((exitCode) => exitCode !== 0);

  if (!hasChanges) {
    core.info("ℹ️  No changes to commit. CHANGELOG.md is already up to date.");
    return false;
  }

  // Commit with conventional commit message
  const commitMessage = `docs(changelog): auto-generate release notes for PR #${prNumber}\n\n[skip ci]`;

  await exec.exec("git", ["commit", "-m", commitMessage]);
  return true;
}
