import type { OctokitClient } from "./client";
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
export declare const LIST_FILES_LIMIT = 3000;
/** Backoff delays (ms) between PR lookup retries when the API returns nothing */
export declare const PR_LOOKUP_RETRY_DELAYS_MS: number[];
export interface FindMergedPROptions {
    /** Target branch; PRs merged into it are accepted as a fallback match */
    branch?: string;
    /** Delays between retries when no PR is found (defaults to 2s, 5s, 10s) */
    retryDelaysMs?: number[];
    /** Sleep implementation (injectable for tests) */
    sleep?: (ms: number) => Promise<void>;
}
/**
 * Builds PR info straight from a `pull_request` / `pull_request_target`
 * event payload, avoiding an API lookup.
 *
 * @returns the PR info if the payload contains a merged PR, `null` if there
 *   is no PR in the payload, or `"not-merged"` if the PR was closed unmerged.
 */
export declare function prInfoFromPayload(payload: Record<string, unknown>): PullRequestInfo | null | "not-merged";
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
export declare function findMergedPR(octokit: OctokitClient, owner: string, repo: string, commitSha: string, options?: FindMergedPROptions): Promise<PullRequestInfo | null>;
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
export declare function fetchPRDiff(octokit: OctokitClient, owner: string, repo: string, prNumber: number, expectedFileCount?: number): Promise<DiffFile[]>;
//# sourceMappingURL=pr.d.ts.map