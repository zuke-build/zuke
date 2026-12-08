// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The commit a review stands for: the pull request's head behind the merge
 * commit the reviewer diffed, which a review decision is pinned to.
 *
 * @module
 */

import type { EnvReader } from "./hosts/types.ts";

/** A pull request's merge ref: GitHub's own, or the one a comment run fetches. */
const MERGE_REF = /^refs\/(?:zuke\/)?pull\/\d+\/merge$/;

/** A full commit id, SHA-1 or SHA-256. */
const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/**
 * The pull request's head commit behind the reviewed diff, or `undefined`
 * when it cannot be told. `headRef` is the merge ref the reviewer fetched for
 * a comment-started run; without one, the checkout is the merge only when a
 * `pull_request` run (`GITHUB_REF`) checked out the very commit the event
 * names (`GITHUB_SHA`) — a workflow may check out the head itself, whose
 * second parent its author chose. The merge's second parent is the head that
 * was merged. The parents are read from the commit object, which a shallow
 * clone keeps although it cuts the history they point to. Any other checkout
 * cannot be pinned. Never throws.
 */
export async function reviewedHead(
  run: (argv: string[]) => Promise<string>,
  env: EnvReader,
  headRef: string | undefined,
): Promise<string | undefined> {
  if (!MERGE_REF.test(headRef ?? env("GITHUB_REF") ?? "")) return undefined;
  try {
    const sha = (await run([
      "git",
      "rev-parse",
      "--verify",
      "--quiet",
      `${headRef ?? "HEAD"}^{commit}`,
    ])).trim();
    if (!COMMIT.test(sha)) return undefined;
    if (headRef === undefined && sha !== env("GITHUB_SHA")) return undefined;
    const parents = (await run(["git", "cat-file", "commit", sha]))
      .split("\n")
      .flatMap((line) => line.startsWith("parent ") ? [line.slice(7)] : []);
    return parents.length === 2 && COMMIT.test(parents[1])
      ? parents[1]
      : undefined;
  } catch {
    return undefined;
  }
}
