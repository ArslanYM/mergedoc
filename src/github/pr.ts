import * as core from "@actions/core";
import type { OctokitClient } from "./client";

// ─────────────────────────────────────────────────────────────────────────────
// PR Metadata & Diff Fetching
// ─────────────────────────────────────────────────────────────────────────────

export interface PullRequestInfo {
  /** PR number */
  number: number;

  /** PR title */
  title: string;

  /** PR author login */
  author: string;

  /** The merge commit SHA */
  mergeCommitSha: string;

  /** Labels on the PR */
  labels: string[];

  /** The branch the PR was merged into (when known) */
  baseRef?: string;

  /** Total number of files GitHub reports as changed (when known) */
  changedFiles?: number;
}

export interface DiffFile {
  /** Filename relative to repo root */
  filename: string;

  /** Change status: added | removed | modified | renamed | copied */
  status: string;

  /** Number of additions */
  additions: number;

  /** Number of deletions */
  deletions: number;

  /** The unified diff patch for this file (may be undefined for binary) */
  patch: string | undefined;

  /** Previous filename for renamed/copied files */
  previousFilename?: string;
}

/** Maximum number of files the `pulls.listFiles` API will ever return */
export const LIST_FILES_LIMIT = 3000;

/** Backoff delays (ms) between PR lookup retries when the API returns nothing */
export const PR_LOOKUP_RETRY_DELAYS_MS = [2000, 5000, 10000];

export interface FindMergedPROptions {
  /** Target branch; PRs merged into it are accepted as a fallback match */
  branch?: string;

  /** Delays between retries when no PR is found (defaults to 2s, 5s, 10s) */
  retryDelaysMs?: number[];

  /** Sleep implementation (injectable for tests) */
  sleep?: (ms: number) => Promise<void>;
}

/** The subset of a webhook `pull_request` object that MergeDoc reads */
interface PayloadPullRequest {
  number?: number;
  title?: string;
  merged?: boolean;
  merge_commit_sha?: string | null;
  changed_files?: number;
  user?: { login?: string } | null;
  base?: { ref?: string };
  labels?: { name?: string }[];
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Builds PR info straight from a `pull_request` / `pull_request_target`
 * event payload, avoiding an API lookup.
 *
 * @returns the PR info if the payload contains a merged PR, `null` if there
 *   is no PR in the payload, or `"not-merged"` if the PR was closed unmerged.
 */
export function prInfoFromPayload(
  payload: Record<string, unknown>
): PullRequestInfo | null | "not-merged" {
  const pr = payload.pull_request as PayloadPullRequest | undefined;
  if (!pr || typeof pr.number !== "number") return null;
  if (pr.merged !== true) return "not-merged";

  return {
    number: pr.number,
    title: pr.title ?? "",
    author: pr.user?.login ?? "unknown",
    mergeCommitSha: pr.merge_commit_sha ?? "",
    labels: Array.isArray(pr.labels)
      ? pr.labels.map((l) => l.name ?? "")
      : [],
    baseRef: pr.base?.ref,
    changedFiles: typeof pr.changed_files === "number" ? pr.changed_files : undefined,
  };
}

/**
 * Finds the merged PR associated with a given commit SHA.
 *
 * This is the critical bridge for `workflow_run`-based triggers, where
 * the event payload contains the head_sha but NOT the PR metadata.
 *
 * Only merged PRs whose `merge_commit_sha` equals the commit, or whose base
 * is the target branch, are accepted (exact SHA matches win). Because the
 * commit → PR association is eventually consistent right after a merge, the
 * lookup is retried with backoff while it comes back empty.
 */
export async function findMergedPR(
  octokit: OctokitClient,
  owner: string,
  repo: string,
  commitSha: string,
  options: FindMergedPROptions = {}
): Promise<PullRequestInfo | null> {
  const delays = options.retryDelaysMs ?? PR_LOOKUP_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? defaultSleep;

  core.info(`🔍 Searching for merged PR associated with commit ${commitSha.substring(0, 7)}...`);

  for (let attempt = 0; ; attempt++) {
    const { data: prs } =
      await octokit.rest.repos.listPullRequestsAssociatedWithCommit({
        owner,
        repo,
        commit_sha: commitSha,
      });

    const candidates = prs
      .filter((pr) => pr.merged_at !== null && pr.state === "closed")
      .filter(
        (pr) =>
          pr.merge_commit_sha === commitSha ||
          (options.branch !== undefined && pr.base?.ref === options.branch)
      )
      // Exact merge-commit matches first
      .sort(
        (a, b) =>
          Number(b.merge_commit_sha === commitSha) -
          Number(a.merge_commit_sha === commitSha)
      );

    const mergedPR = candidates[0];

    if (mergedPR) {
      core.info(`✅ Found merged PR #${mergedPR.number}: "${mergedPR.title}"`);

      return {
        number: mergedPR.number,
        title: mergedPR.title,
        author: mergedPR.user?.login ?? "unknown",
        mergeCommitSha: mergedPR.merge_commit_sha ?? commitSha,
        labels: mergedPR.labels.map((l) => l.name ?? ""),
        baseRef: mergedPR.base?.ref,
      };
    }

    if (attempt >= delays.length) break;

    core.info(
      `   No matching merged PR yet; retrying in ${delays[attempt] / 1000}s ` +
        `(attempt ${attempt + 2}/${delays.length + 1})...`
    );
    await sleep(delays[attempt]);
  }

  core.info("ℹ️  No merged PR found for this commit. This may be a direct push.");
  return null;
}

/**
 * Fetches all changed files for a PR, with full pagination support.
 *
 * Returns the file-level diffs including patches. Each file's `patch`
 * contains the unified diff hunks for that file.
 *
 * GitHub returns at most {@link LIST_FILES_LIMIT} files; a warning is logged
 * when the list is (or may be) incomplete.
 *
 * @param expectedFileCount - The PR's `changed_files` count, if known
 */
export async function fetchPRDiff(
  octokit: OctokitClient,
  owner: string,
  repo: string,
  prNumber: number,
  expectedFileCount?: number
): Promise<DiffFile[]> {
  core.info(`📦 Fetching diff for PR #${prNumber}...`);

  const files = await octokit.paginate(
    octokit.rest.pulls.listFiles,
    {
      owner,
      repo,
      pull_number: prNumber,
      per_page: 100,
    }
  );

  core.info(`   Found ${files.length} changed file(s).`);

  if (
    files.length >= LIST_FILES_LIMIT ||
    (expectedFileCount !== undefined && expectedFileCount > files.length)
  ) {
    const total = expectedFileCount ?? `${LIST_FILES_LIMIT}+`;
    core.warning(
      `⚠️  PR #${prNumber} changes ${total} file(s) but GitHub returned only ${files.length} ` +
        `(the API caps this list at ${LIST_FILES_LIMIT}). Release notes will be based on a partial diff.`
    );
  }

  return files.map((file) => ({
    filename: file.filename,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    patch: file.patch,
    previousFilename: file.previous_filename,
  }));
}
