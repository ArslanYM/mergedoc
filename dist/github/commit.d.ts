/** Maximum number of push attempts when the branch moved underneath us */
export declare const MAX_PUSH_ATTEMPTS = 3;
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
export declare function resolveTargetBranch(input: string, payload: {
    repository?: {
        [key: string]: unknown;
    };
}): Promise<string>;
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
export declare function commitAndPush(filePath: string, prNumber: number, branch?: string, options?: CommitAndPushOptions): Promise<boolean>;
//# sourceMappingURL=commit.d.ts.map