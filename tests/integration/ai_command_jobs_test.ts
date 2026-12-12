// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: the review command's jobs, generated end to end through
 * `generate-ci` in the real CLI `main()`. GitHub grants permissions per job,
 * not per step, so a command that can re-run the pull request's own review
 * gets two jobs: a preflight that alone holds `actions: write` and no secret
 * but the job token, and a review that holds the reviewers' secrets and no
 * `actions` scope, gated on what the preflight hands back. A command that
 * cannot re-run keeps one job, with no `actions: write` at all.
 */

import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import {
  Build,
  FileTasks,
  parameter,
  RuntimeTasks,
  target,
} from "../../packages/core/mod.ts";
import { aiReviewWorkflow, securityReviewer } from "../../packages/ai/mod.ts";
import {
  isRecord,
  jobsOf,
  readWorkflow,
  secretsOf,
  stepsOf,
} from "../_workflow.ts";
import { runCli } from "./_harness.ts";

/** Run `fn` with the process cwd set to a fresh temp dir, cleaning up after. */
async function inTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-it-ai-command-")
  );
  const prev = RuntimeTasks.cwd();
  RuntimeTasks.chdir(dir);
  try {
    await fn(dir);
  } finally {
    RuntimeTasks.chdir(prev);
    await FileTasks.remove(dir, { recursive: true });
  }
}

/**
 * A build whose command adds the App's credentials; `shared` puts them on the
 * pull-request job too, which is what lets the command re-run that job.
 * `trusted` makes the push-started review the trusted one.
 */
function reviewBuild(shared: boolean, trusted = false) {
  return class ReviewBuild extends Build {
    key = parameter("Key").secret().env("OPENAI_API_KEY");
    security = securityReviewer((r) =>
      r.provider("openai").apiKey(this.key).comment()
    );
    review = target().validateBefore(this.security).executes(() => {});
    wf = aiReviewWorkflow({
      reviewers: [this.security],
      secrets: shared ? ["APP_ID", "APP_KEY"] : [],
      command: (c) => c.text("@zuke-build review").secrets("APP_ID", "APP_KEY"),
      ...(trusted ? { push: "trusted" as const } : {}),
    });
  };
}

/** Generate the workflow in `dir` and return its jobs, keyed by id. */
async function generated(
  dir: string,
  shared: boolean,
  trusted = false,
): Promise<Map<string, Record<string, unknown>>> {
  const { code } = await runCli(reviewBuild(shared, trusted), ["generate-ci"]);
  assertEquals(code, 0);
  return jobsOf(readWorkflow(`${dir}/.github/workflows/ai-review.yml`));
}

/**
 * Evaluate a generated `${{ a == 'x' && b != 'y' }}` expression, the only
 * shape these jobs' gates and outputs use, with each operand's value from
 * `values`. An operand `values` lacks is GitHub's empty string; a lone
 * operand is the value itself, as an output passing a step output through is.
 */
function evaluate(expression: string, values: Record<string, string>): string {
  const body = expression.replace(/^\$\{\{\s*/, "").replace(/\s*\}\}$/, "");
  const clauses = body.split(" && ").map((clause) => {
    const match = /^([\w.-]+) (==|!=) '([^']*)'$/.exec(clause);
    if (match === null) return values[clause] ?? "";
    const [, operand, op, literal] = match;
    const equal = (values[operand] ?? "") === literal;
    return String(op === "==" ? equal : !equal);
  });
  return clauses.length === 1
    ? clauses[0]
    : String(clauses.every((value) => value === "true"));
}

/**
 * Whether the review job runs after a preflight whose `callers` step ended
 * `outcome`, with `rerun` its output: the preflight's outputs, as GitHub would
 * compute them, then the review job's gate over them.
 */
function reviewRuns(
  jobs: Map<string, Record<string, unknown>>,
  outcome: "success" | "failure",
  rerun: string | undefined,
): boolean {
  const preflight = jobs.get("commandPreflight") ?? {};
  const review = jobs.get("commandReview") ?? {};
  const outputs = isRecord(preflight.outputs) ? preflight.outputs : {};
  const step: Record<string, string> = {
    "steps.callers.outcome": outcome,
    ...(rerun !== undefined ? { "steps.callers.outputs.rerun": rerun } : {}),
  };
  const handed: Record<string, string> = {};
  for (const [name, expression] of Object.entries(outputs)) {
    handed[`needs.commandPreflight.outputs.${name}`] = evaluate(
      String(expression),
      step,
    );
  }
  return evaluate(String(review.if), handed) === "true";
}

test("a command that can re-run splits into a preflight with actions: write and a review without it", async () => {
  await inTempDir(async (dir) => {
    const jobs = await generated(dir, true);
    const preflight = jobs.get("commandPreflight") ?? {};
    const review = jobs.get("commandReview") ?? {};
    // `actions: write` is the preflight's alone; the review keeps posting.
    assertEquals(preflight.permissions, {
      actions: "write",
      contents: "read",
      "pull-requests": "write",
    });
    assertEquals(review.permissions, {
      contents: "read",
      "pull-requests": "write",
    });
    assertEquals(jobs.get("review")?.permissions, {
      contents: "read",
      "pull-requests": "write",
    });
    // The preflight holds the job token and nothing from the reviewers or the
    // command's `.secrets(...)`; the review holds all of them.
    assertEquals(secretsOf(preflight), ["GITHUB_TOKEN"]);
    assertEquals(secretsOf(review), [
      "APP_ID",
      "APP_KEY",
      "GITHUB_TOKEN",
      "OPENAI_API_KEY",
    ]);
    assertEquals(
      stepsOf(preflight).map((step) => step.run).filter(Boolean),
      ["./zuke review --preflight"],
    );
    assertEquals(
      stepsOf(review).map((step) => step.run).filter(Boolean),
      ["./zuke review"],
    );
    // The review runs after the preflight; both queue in the group the
    // review's state is serialised through, never cancelling what is in it.
    assertEquals(review.needs, ["commandPreflight"]);
    for (const job of [preflight, review]) {
      assertEquals(job.concurrency, {
        group:
          "ai-review-${{ github.workflow }}-${{ github.event.issue.number }}",
        "cancel-in-progress": false,
      });
    }

    // The file just written is current.
    const check = await runCli(reviewBuild(true), ["generate-ci", "--check"]);
    assertEquals(check.code, 0);
  });
});

test("the review job runs only for an admitted caller whose review was not re-run", async () => {
  await inTempDir(async (dir) => {
    const jobs = await generated(dir, true);
    // Re-run: the pull request's own run reviews, so this job does not.
    assertEquals(reviewRuns(jobs, "success", "true"), false);
    // Admitted, nothing re-run (a fork's pull request, or no run to re-run).
    assertEquals(reviewRuns(jobs, "success", undefined), true);
    // The caller check refused the commenter: nothing with the keys starts.
    assertEquals(reviewRuns(jobs, "failure", undefined), false);
  });
});

test("a command that cannot re-run keeps one job, with no actions: write", async () => {
  await inTempDir(async (dir) => {
    const jobs = await generated(dir, false);
    assertEquals([...jobs.keys()], ["review", "commandReview"]);
    const command = jobs.get("commandReview") ?? {};
    assertEquals(command.permissions, {
      contents: "read",
      "pull-requests": "write",
    });
    const [, check, review] = stepsOf(command);
    assertEquals(check.run, "./zuke review --preflight");
    assertEquals(secretsOf({ env: check.env }), ["GITHUB_TOKEN"]);
    assertEquals(review.if, "steps.callers.outcome == 'success'");
  });
});

test("a trusted push review runs the base's build on pull_request_target with the command's secrets", async () => {
  await inTempDir(async (dir) => {
    const jobs = await generated(dir, false, true);
    const workflow = readWorkflow(`${dir}/.github/workflows/ai-review.yml`);
    const on = isRecord(workflow.on) ? workflow.on : {};
    assertEquals(Object.keys(on), ["pull_request_target", "issue_comment"]);
    assertEquals(on.pull_request_target, {
      types: ["opened", "synchronize", "reopened", "ready_for_review"],
    });
    assertEquals(
      [...jobs.keys()],
      ["review", "commandPreflight", "commandReview"],
    );
    const review = jobs.get("review") ?? {};
    assertEquals(
      review.if,
      "${{ github.event_name == 'pull_request_target' && " +
        "github.event.pull_request.head.repo.full_name == github.repository }}",
    );
    // The same secrets as the command's review, so `.approve()` applies.
    assertEquals(secretsOf(review), secretsOf(jobs.get("commandReview") ?? {}));
    assertEquals(secretsOf(review), [
      "APP_ID",
      "APP_KEY",
      "GITHUB_TOKEN",
      "OPENAI_API_KEY",
    ]);
    // The prelude checks out what the event names, the base; the one run
    // reads the pull request as data, by number.
    const [prelude, run] = stepsOf(review);
    const inputs = isRecord(prelude.with) ? prelude.with : {};
    assertEquals("ref" in inputs, false);
    assertEquals(run.run, "./zuke review");
    const env = isRecord(run.env) ? run.env : {};
    assertEquals(
      env.ZUKE_REVIEW_PR,
      "${{ github.event.pull_request.number }}",
    );
    assertEquals("ZUKE_REVIEW_BASE" in env, false);
    // Nothing holds `actions: write`.
    for (const job of jobs.values()) {
      const permissions = isRecord(job.permissions) ? job.permissions : {};
      assertEquals("actions" in permissions, false);
    }

    const check = await runCli(reviewBuild(false, true), [
      "generate-ci",
      "--check",
    ]);
    assertEquals(check.code, 0);
  });
});

test("with a trusted push, one review per pull request runs at a time and the newest wins", async () => {
  await inTempDir(async (dir) => {
    const jobs = await generated(dir, false, true);
    const review = jobs.get("review") ?? {};
    const command = jobs.get("commandReview") ?? {};
    const preflight = jobs.get("commandPreflight") ?? {};
    // A push and a command for pull request 7 land in the same group,
    // whichever field of their event carries the number.
    const groupOf = (job: Record<string, unknown>, field: string): string => {
      const concurrency = isRecord(job.concurrency) ? job.concurrency : {};
      return String(concurrency.group)
        .replace("${{ github.workflow }}", "AI Review")
        .replace(`\${{ ${field} }}`, "7");
    };
    assertEquals(
      groupOf(review, "github.event.pull_request.number"),
      "ai-review-AI Review-7",
    );
    assertEquals(
      groupOf(command, "github.event.issue.number"),
      "ai-review-AI Review-7",
    );
    // Both reviews cancel what is in flight, so a command arriving while a
    // review runs or waits replaces it rather than becoming a second run,
    // and a push still supersedes either.
    for (const job of [review, command]) {
      assertEquals(
        isRecord(job.concurrency) ? job.concurrency["cancel-in-progress"] : 0,
        true,
      );
    }
    // The commenter check is in no group, so a refused command cancels
    // nothing; only an admitted one reaches the review job.
    assertEquals("concurrency" in preflight, false);
    assertEquals(secretsOf(preflight), ["GITHUB_TOKEN"]);
    assertEquals(reviewRuns(jobs, "success", undefined), true);
    assertEquals(reviewRuns(jobs, "failure", undefined), false);
  });
});
