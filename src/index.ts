import * as core from "@actions/core";
import * as github from "@actions/github";

import { parseConfig } from "./config";
import { createOctokitClient, getRepoContext } from "./github/client";
import { findMergedPR, fetchPRDiff, prInfoFromPayload } from "./github/pr";
import { commitAndPush, resolveTargetBranch } from "./github/commit";
import { createLLMProvider } from "./llm/provider";
import {
  SYSTEM_PROMPT,
  CHUNK_SYSTEM_PROMPT,
  buildUserPrompt,
  buildChunkSummaryPrompt,
  buildReducePrompt,
} from "./llm/prompt";
import { filterAndRankFilesWithStats } from "./diff/filter";
import { chunkDiffs } from "./diff/chunker";
import {
  formatChangelogEntry,
  sanitizeReleaseNotes,
} from "./changelog/formatter";
import { changelogHasEntry, updateChangelog } from "./changelog/writer";

// ─────────────────────────────────────────────────────────────────────────────
// Entry Point
// ─────────────────────────────────────────────────────────────────────────────

async function run(): Promise<void> {
  try {
    // ── 1. Parse inputs ──────────────────────────────────────────────────
    core.startGroup("⚙️  Configuration");
    const config = parseConfig();
    core.info(`Provider: ${config.llmProvider} (${config.modelName})`);
    core.info(`Token budget: ${config.maxDiffTokens.toLocaleString()}`);
    core.info(`Changelog: ${config.changelogPath}`);
    const branchInput = core.getInput("branch").trim();
    let branch = await resolveTargetBranch(
      branchInput,
      github.context.payload
    );
    core.info(`Target branch: ${branch}`);
    core.endGroup();

    // ── 2. Initialize clients ────────────────────────────────────────────
    const octokit = createOctokitClient(config.githubToken);
    const { owner, repo } = getRepoContext();
    const llm = createLLMProvider(
      config.llmProvider,
      config.llmApiKey,
      config.modelName
    );

    // ── 3. Find the merged PR ────────────────────────────────────────────
    // pull_request / pull_request_target events carry the PR in the payload;
    // workflow_run / push events need a commit → PR lookup.
    core.startGroup("🔍 Resolving PR");
    const fromPayload = prInfoFromPayload(github.context.payload);

    if (fromPayload === "not-merged") {
      core.info("The pull request was closed without being merged. Skipping.");
      skip();
      core.endGroup();
      return;
    }

    let pr = fromPayload;
    if (pr) {
      core.info(`✅ Using merged PR #${pr.number} from the event payload: "${pr.title}"`);
      // Without an explicit input, document the branch the PR actually
      // merged into (it may not be the repository's default branch).
      if (!branchInput && pr.baseRef && pr.baseRef !== branch) {
        branch = pr.baseRef;
        core.info(`Target branch: ${branch} (from the PR's base)`);
      }
    } else {
      const headSha = resolveHeadSha();
      core.info(`Head SHA: ${headSha}`);
      pr = await findMergedPR(octokit, owner, repo, headSha, { branch });
    }

    if (!pr) {
      core.info("No merged PR found for this commit. Skipping.");
      skip();
      core.endGroup();
      return;
    }

    // ── 4. Skip PRs that are already documented (re-runs) ────────────────
    if (changelogHasEntry(config.changelogPath, pr.number)) {
      core.info(
        `${config.changelogPath} already has an entry for PR #${pr.number} (re-run?). Skipping.`
      );
      skip();
      core.endGroup();
      return;
    }
    core.endGroup();

    // ── 5. Fetch and process the diff ────────────────────────────────────
    core.startGroup("📦 Processing Diff");
    const rawFiles = await fetchPRDiff(
      octokit,
      owner,
      repo,
      pr.number,
      pr.changedFiles
    );
    const { files: filteredFiles, stats } = filterAndRankFilesWithStats(
      rawFiles,
      config.excludedFiles
    );
    core.info(
      `   ${rawFiles.length} fetched → ${filteredFiles.length} analyzable ` +
        `(${stats.excluded.length} excluded, ${stats.binary.length} binary/empty, ` +
        `${stats.noPatch.length} without patch)`
    );

    if (filteredFiles.length === 0) {
      core.info("No analyzable files in the diff (all excluded or binary). Skipping.");
      skip();
      core.endGroup();
      return;
    }

    const chunking = chunkDiffs(filteredFiles, config.maxDiffTokens);
    if (chunking.totalFilesDropped > 0) {
      core.warning(
        `⚠️  ${chunking.totalFilesDropped} file(s) left out of the LLM input` +
          (chunking.chunkLimitReached ? " (chunk limit reached)" : "") +
          `: ${chunking.droppedFiles.join(", ")}`
      );
    }
    core.setOutput("files_analyzed", String(chunking.totalFilesIncluded));
    core.endGroup();

    // ── 6. Generate release notes via LLM ────────────────────────────────
    core.startGroup("🤖 Generating Release Notes");
    let releaseNotes: string;

    if (!chunking.requiresMapReduce) {
      // Single-pass: entire diff fits in one call
      const userPrompt = buildUserPrompt(
        pr.number,
        pr.title,
        pr.author,
        chunking.chunks[0].content
      );
      releaseNotes = await llm.generate(SYSTEM_PROMPT, userPrompt);
    } else {
      // Map-reduce: chunk summaries → final synthesis
      core.info(
        `📊 Map-reduce: summarizing ${chunking.chunks.length} chunks...`
      );

      const summaries: string[] = [];

      for (const chunk of chunking.chunks) {
        const chunkPrompt = buildChunkSummaryPrompt(
          pr.number,
          pr.title,
          chunk.index,
          chunking.chunks.length,
          chunk.content
        );
        const summary = await llm.generate(CHUNK_SYSTEM_PROMPT, chunkPrompt);
        summaries.push(summary);
        core.info(`   ✅ Chunk ${chunk.index + 1}/${chunking.chunks.length} summarized.`);
      }

      // Reduce step
      core.info("📊 Synthesizing final release notes...");
      const reducePrompt = buildReducePrompt(
        pr.number,
        pr.title,
        pr.author,
        summaries
      );
      releaseNotes = await llm.generate(SYSTEM_PROMPT, reducePrompt);
    }

    // Strip fences/preamble; throws if there are no usable bullets
    releaseNotes = sanitizeReleaseNotes(releaseNotes);

    core.setOutput("release_notes", releaseNotes);
    core.endGroup();

    // ── 7. Update the changelog ──────────────────────────────────────────
    core.startGroup("📝 Updating Changelog");
    const entry = formatChangelogEntry(
      releaseNotes,
      pr.number,
      pr.title,
      pr.author
    );
    const prNumber = pr.number;
    const written = updateChangelog(config.changelogPath, entry, prNumber);
    core.endGroup();

    // ── 8. Commit and push ───────────────────────────────────────────────
    core.startGroup("🚀 Committing Changes");
    const committed =
      written &&
      (await commitAndPush(config.changelogPath, prNumber, branch, {
        // On a rejected push the tree is reset to the latest remote branch;
        // re-insert the entry there (skipped if another run already added it)
        reapply: () => updateChangelog(config.changelogPath, entry, prNumber),
      }));
    core.setOutput("changelog_updated", String(committed));
    core.endGroup();

    // ── Done ─────────────────────────────────────────────────────────────
    if (committed) {
      core.info("🎉 MergeDoc completed successfully — changelog updated!");
    } else {
      core.info("✅ MergeDoc completed — no changes needed.");
    }
  } catch (error) {
    if (error instanceof Error) {
      core.setFailed(`MergeDoc failed: ${error.message}`);
    } else {
      core.setFailed(`MergeDoc failed: ${String(error)}`);
    }
  }
}

/**
 * Sets the outputs for a run that ends without touching the changelog.
 */
function skip(): void {
  core.setOutput("changelog_updated", "false");
  core.setOutput("files_analyzed", "0");
  core.setOutput("release_notes", "");
}

/**
 * Resolves the head SHA for PR lookup.
 *
 * Supports two trigger modes:
 * 1. `workflow_run` — uses `github.event.workflow_run.head_sha`
 * 2. `push` / `pull_request` — uses `github.context.sha`
 */
function resolveHeadSha(): string {
  // workflow_run trigger
  const workflowRunPayload = github.context.payload.workflow_run;
  if (workflowRunPayload?.head_sha) {
    return workflowRunPayload.head_sha as string;
  }

  // Direct trigger (push, pull_request)
  return github.context.sha;
}

// ── Execute ──────────────────────────────────────────────────────────────────
run();
