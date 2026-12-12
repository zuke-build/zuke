// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "../../../tests/_assert.ts";
import { Build, discoverParameters, parameter, target } from "@zuke/core";
import {
  aiReviewWorkflow,
  type AiReviewWorkflowSpec,
  genericReviewer,
  type ReviewCommandSettings,
  type Reviewer,
  securityReviewer,
} from "../mod.ts";

/** A small build with two reviewers — what zuke.ts itself ends up doing. */
function dualBuild(): Build & { wf: ReturnType<typeof aiReviewWorkflow> } {
  class B extends Build {
    openaiKey = parameter("OpenAI key").secret().env("OPENAI_API_KEY");
    geminiKey = parameter("Gemini key").secret().env("GEMINI_API_KEY");
    security = securityReviewer((r) =>
      r.provider("openai").apiKey(this.openaiKey).comment()
    );
    general = genericReviewer((r) =>
      r.provider("gemini").apiKey(this.geminiKey).comment()
    );
    review = target().validateBefore(this.security, this.general).executes(
      () => {},
    );
    wf = aiReviewWorkflow({
      reviewers: [this.security, this.general],
    });
  }
  const b = new B();
  discoverParameters(b); // populate the parameter `name_` so envName resolves
  return b;
}

test("aiReviewWorkflow writes to the conventional GitHub workflow path", () => {
  const b = dualBuild();
  assertEquals(b.wf.path, ".github/workflows/ai-review.yml");
  assertEquals(b.wf.provider, "github");
});

test("the generated YAML carries the right triggers, permissions, concurrency, and gate", () => {
  const yaml = dualBuild().wf.render();
  assertStringIncludes(yaml, "name: AI Review");
  // Every branch's pull requests.
  assertStringIncludes(yaml, "pull_request: {}");
  // Comment is enabled on at least one reviewer → pull-requests write, on the
  // job that posts; the workflow itself stays read-only.
  assertStringIncludes(yaml, "permissions:\n  contents: read\njobs:");
  assertStringIncludes(
    yaml,
    "    permissions:\n      contents: read\n      pull-requests: write",
  );
  // Concurrency on the job; the push-started job cancels a superseded run.
  assertStringIncludes(yaml, "    concurrency:\n      group:");
  assertStringIncludes(yaml, "cancel-in-progress: true");
  // Fork gating, on the pull_request event by name.
  assertStringIncludes(
    yaml,
    "if: \"${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository }}\"",
  );
  // Job-level timeout matches the original hand-written workflow.
  assertStringIncludes(yaml, "timeout-minutes: 15");
});

test("the steps are: the Zuke prelude, fetch base, run ./zuke <target>", () => {
  const yaml = dualBuild().wf.render();
  // One prelude step from core, rather than a harden and a checkout built here
  // from this package's own pinned constants.
  assertStringIncludes(yaml, "uses: zuke-build/zuke@");
  assertEquals(yaml.includes("step-security/harden-runner"), false);
  assertEquals(yaml.includes("actions/checkout"), false);
  // The policy those two steps carried is still stated, as the action's inputs.
  assertStringIncludes(yaml, "egress-policy: audit");
  // `false` is a string here so YAML doesn't read it as a boolean.
  assertStringIncludes(yaml, 'persist-credentials: "false"');
  // `=` in the command forces YAML to quote the run scalar.
  assertStringIncludes(yaml, '"git fetch --no-tags --depth=1 origin master"');
  assertStringIncludes(yaml, "run: ./zuke review");
});

test("every reviewer's key env var is wired into the run step's env block", () => {
  const yaml = dualBuild().wf.render();
  assertStringIncludes(yaml, 'OPENAI_API_KEY: "${{ secrets.OPENAI_API_KEY }}"');
  assertStringIncludes(yaml, 'GEMINI_API_KEY: "${{ secrets.GEMINI_API_KEY }}"');
  // A reviewer with .comment() pulls GITHUB_TOKEN in too.
  assertStringIncludes(yaml, 'GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}"');
  // The diff-base hint is always present.
  assertStringIncludes(yaml, "ZUKE_REVIEW_BASE: FETCH_HEAD");
});

test("no reviewer uses .comment() → permissions stays read-only, no GITHUB_TOKEN", () => {
  class B extends Build {
    key = parameter("Claude key").secret().env("ANTHROPIC_API_KEY");
    rev = securityReviewer((r) => r.provider("claude").apiKey(this.key)); // no .comment()
    review = target().validateBefore(this.rev).executes(() => {});
    wf = aiReviewWorkflow({ reviewers: [this.rev] });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();
  assertStringIncludes(yaml, "permissions:\n  contents: read");
  assertEquals(yaml.includes("pull-requests"), false);
  assertEquals(yaml.includes("GITHUB_TOKEN"), false);
  assertStringIncludes(yaml, "ANTHROPIC_API_KEY:");
});

test("baseBranch, target, name, path, and timeoutMinutes override the defaults", () => {
  class B extends Build {
    key = parameter("Key").secret().env("K");
    rev = securityReviewer((r) => r.provider("openai").apiKey(this.key));
    wf = aiReviewWorkflow({
      reviewers: [this.rev],
      target: "audit",
      baseBranch: "main",
      name: "PR Review",
      path: ".github/workflows/audit.yml",
      timeoutMinutes: 30,
    });
  }
  const b = new B();
  discoverParameters(b);
  assertEquals(b.wf.path, ".github/workflows/audit.yml");
  const yaml = b.wf.render();
  assertStringIncludes(yaml, "name: PR Review");
  assertStringIncludes(yaml, "run: ./zuke audit");
  assertStringIncludes(yaml, '"git fetch --no-tags --depth=1 origin main"');
  assertStringIncludes(yaml, "timeout-minutes: 30");
});

test("an unsafe baseBranch is rejected before it reaches the command", () => {
  const rev = securityReviewer((r) => r.provider("openai").apiKey("k"));
  assertThrows(
    () => aiReviewWorkflow({ reviewers: [rev], baseBranch: "main; rm -rf /" }),
    Error,
    "baseBranch",
  );
  // Whitespace alone is enough to break the single-token git argument.
  assertThrows(
    () => aiReviewWorkflow({ reviewers: [rev], baseBranch: "a b" }),
    Error,
    "not a valid",
  );
});

test("an unsafe target is rejected before it reaches the command", () => {
  const rev = securityReviewer((r) => r.provider("openai").apiKey("k"));
  assertThrows(
    () => aiReviewWorkflow({ reviewers: [rev], target: "review && curl evil" }),
    Error,
    "target",
  );
});

test("slashes and dots in a branch name are accepted", () => {
  class B extends Build {
    key = parameter("Key").secret().env("K");
    rev = securityReviewer((r) => r.provider("openai").apiKey(this.key));
    wf = aiReviewWorkflow({
      reviewers: [this.rev],
      baseBranch: "release/2.0.x",
    });
  }
  const b = new B();
  discoverParameters(b);
  assertStringIncludes(
    b.wf.render(),
    "origin release/2.0.x",
  );
});

test("a custom .githubToken(param) is wired by that parameter's env var", () => {
  class B extends Build {
    apiKey = parameter("Key").secret().env("OPENAI_API_KEY");
    botToken = parameter("Bot token").secret().env("BOT_TOKEN");
    rev = securityReviewer((r) =>
      r.provider("openai").apiKey(this.apiKey).comment().githubToken(
        this.botToken,
      )
    );
    wf = aiReviewWorkflow({ reviewers: [this.rev] });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();
  // The reviewer's explicit token replaces the default GITHUB_TOKEN.
  assertStringIncludes(yaml, 'BOT_TOKEN: "${{ secrets.BOT_TOKEN }}"');
  assertEquals(yaml.includes("GITHUB_TOKEN"), false);
});

test("a literal-string apiKey is skipped from env (no parameter to map)", () => {
  // Allowed but not recommended: the generator can't infer an env var.
  const rev = securityReviewer((r) =>
    r.provider("openai").apiKey("sk-literal")
  );
  const wf = aiReviewWorkflow({ reviewers: [rev as Reviewer] });
  const yaml = wf.render();
  // Only ZUKE_REVIEW_BASE remains in env — no secret reference.
  assertEquals(yaml.includes("sk-literal"), false);
  assertEquals(yaml.includes("OPENAI_API_KEY"), false);
  assertStringIncludes(yaml, "ZUKE_REVIEW_BASE: FETCH_HEAD");
});

// ─── GitLab ─────────────────────────────────────────────────────────────────

test("gitlab: defaults to the include-snippet path and an MR-only job", () => {
  class B extends Build {
    key = parameter("OpenAI key").secret().env("OPENAI_API_KEY");
    rev = securityReviewer((r) =>
      r.provider("openai").apiKey(this.key).comment()
    );
    wf = aiReviewWorkflow({ host: "gitlab", reviewers: [this.rev] });
  }
  const b = new B();
  discoverParameters(b);
  assertEquals(b.wf.path, ".gitlab/ai-review.gitlab-ci.yml");
  assertEquals(b.wf.provider, "gitlab");

  const yaml = b.wf.render();
  // MR-only workflow rules.
  assertStringIncludes(yaml, "merge_request_event");
  // Single review job on the Deno image with our timeout.
  assertStringIncludes(yaml, "review:\n  stage: build");
  // The image string has a colon, so YAML emits it quoted.
  assertStringIncludes(yaml, 'image: "node:26"');
  assertStringIncludes(yaml, "timeout: 15 minutes");
  assertStringIncludes(yaml, "script:\n    - ./zuke review");
  // GitLab variables flow in from project settings — no env: block in YAML.
  assertEquals(yaml.includes("OPENAI_API_KEY"), false);
});

test("gitlab: target and timeoutMinutes overrides apply", () => {
  class B extends Build {
    key = parameter("Key").secret().env("K");
    rev = securityReviewer((r) => r.provider("openai").apiKey(this.key));
    wf = aiReviewWorkflow({
      host: "gitlab",
      reviewers: [this.rev],
      target: "audit",
      timeoutMinutes: 30,
    });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();
  assertStringIncludes(yaml, "- ./zuke audit");
  assertStringIncludes(yaml, "timeout: 30 minutes");
});

// ─── Azure Pipelines ────────────────────────────────────────────────────────

test("azure: defaults, PR trigger, and each secret wired as $(NAME) env", () => {
  class B extends Build {
    openaiKey = parameter("OpenAI key").secret().env("OPENAI_API_KEY");
    geminiKey = parameter("Gemini key").secret().env("GEMINI_API_KEY");
    security = securityReviewer((r) =>
      r.provider("openai").apiKey(this.openaiKey).comment()
    );
    general = genericReviewer((r) =>
      r.provider("gemini").apiKey(this.geminiKey).comment()
    );
    wf = aiReviewWorkflow({
      host: "azure",
      reviewers: [this.security, this.general],
    });
  }
  const b = new B();
  discoverParameters(b);
  assertEquals(b.wf.path, "pipelines/ai-review.azure-pipelines.yml");
  assertEquals(b.wf.provider, "azure");

  const yaml = b.wf.render();
  // PR-only — every branch.
  assertStringIncludes(yaml, 'pr:\n  branches:\n    include:\n      - "*"');
  assertStringIncludes(yaml, "- job: review");
  assertStringIncludes(yaml, "timeoutInMinutes: 15");
  // Script step + env wiring with Azure-style $(NAME) references.
  assertStringIncludes(yaml, "- script: ./zuke review");
  assertStringIncludes(yaml, 'OPENAI_API_KEY: "$(OPENAI_API_KEY)"');
  assertStringIncludes(yaml, 'GEMINI_API_KEY: "$(GEMINI_API_KEY)"');
  // Comment is enabled → SYSTEM_ACCESSTOKEN must be mapped in too.
  assertStringIncludes(yaml, 'SYSTEM_ACCESSTOKEN: "$(SYSTEM_ACCESSTOKEN)"');
});

test("azure: a custom .commentToken(param) replaces SYSTEM_ACCESSTOKEN", () => {
  class B extends Build {
    apiKey = parameter("Key").secret().env("OPENAI_API_KEY");
    botToken = parameter("Bot token").secret().env("BOT_TOKEN");
    rev = securityReviewer((r) =>
      r.provider("openai").apiKey(this.apiKey).comment().commentToken(
        this.botToken,
      )
    );
    wf = aiReviewWorkflow({ host: "azure", reviewers: [this.rev] });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();
  assertStringIncludes(yaml, 'BOT_TOKEN: "$(BOT_TOKEN)"');
  assertEquals(yaml.includes("SYSTEM_ACCESSTOKEN"), false);
});

test("azure: no reviewer uses .comment() → no SYSTEM_ACCESSTOKEN mapping", () => {
  class B extends Build {
    key = parameter("Key").secret().env("ANTHROPIC_API_KEY");
    rev = securityReviewer((r) => r.provider("claude").apiKey(this.key)); // no .comment()
    wf = aiReviewWorkflow({ host: "azure", reviewers: [this.rev] });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();
  assertStringIncludes(yaml, 'ANTHROPIC_API_KEY: "$(ANTHROPIC_API_KEY)"');
  assertEquals(yaml.includes("SYSTEM_ACCESSTOKEN"), false);
});

// ─── Bitbucket Pipelines ─────────────────────────────────────────────────────

test("bitbucket: defaults to bitbucket-pipelines.yml with a pull-requests step", () => {
  class B extends Build {
    key = parameter("OpenAI key").secret().env("OPENAI_API_KEY");
    rev = securityReviewer((r) =>
      r.provider("openai").apiKey(this.key).comment()
    );
    wf = aiReviewWorkflow({ host: "bitbucket", reviewers: [this.rev] });
  }
  const b = new B();
  discoverParameters(b);
  // Bitbucket has no include — the file must be at the repo root.
  assertEquals(b.wf.path, "bitbucket-pipelines.yml");
  assertEquals(b.wf.provider, "bitbucket");

  const yaml = b.wf.render();
  assertStringIncludes(yaml, "pipelines:\n  pull-requests:");
  assertStringIncludes(yaml, '"**":'); // every branch's PRs
  assertStringIncludes(yaml, "- step:");
  assertStringIncludes(yaml, "name: AI review");
  assertStringIncludes(yaml, 'image: "node:26"');
  assertStringIncludes(yaml, "max-time: 15");
  assertStringIncludes(yaml, "- ./zuke review");
  // Like GitLab, repo variables flow in automatically — no env block.
  assertEquals(yaml.includes("OPENAI_API_KEY"), false);
});

test("bitbucket: target and timeoutMinutes overrides apply", () => {
  class B extends Build {
    key = parameter("Key").secret().env("K");
    rev = securityReviewer((r) => r.provider("openai").apiKey(this.key));
    wf = aiReviewWorkflow({
      host: "bitbucket",
      reviewers: [this.rev],
      target: "audit",
      timeoutMinutes: 30,
    });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();
  assertStringIncludes(yaml, "- ./zuke audit");
  assertStringIncludes(yaml, "max-time: 30");
});

test("fetchBase: false drops the fetch step and the FETCH_HEAD override", () => {
  class B extends Build {
    key = parameter("OpenAI key").secret().env("OPENAI_API_KEY");
    rev = securityReviewer((r) => r.provider("openai").apiKey(this.key));
    review = target().validateBefore(this.rev).executes(() => {});
    wf = aiReviewWorkflow({ reviewers: [this.rev], fetchBase: false });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();

  // The build's own target fetches the base, so the workflow must neither
  // duplicate the fetch nor override the base the target set up.
  assertEquals(yaml.includes("git fetch"), false);
  assertEquals(yaml.includes("ZUKE_REVIEW_BASE"), false);
  // Everything else is unchanged: the prelude and the review run.
  assertStringIncludes(yaml, "uses: zuke-build/zuke@");
  assertStringIncludes(yaml, "run: ./zuke review");
});

test("fetchBase defaults to true, since a PR checkout has no base", () => {
  const yaml = dualBuild().wf.render();
  assertStringIncludes(yaml, "git fetch --no-tags --depth=1 origin master");
  assertStringIncludes(yaml, "ZUKE_REVIEW_BASE: FETCH_HEAD");
});

test("naming either action renders the two separate steps", () => {
  // The opt-out, for a repository that cannot consume a Marketplace action.
  // Naming an action means those specific actions were asked for, so rendering
  // one that runs neither would discard a pin the caller chose.
  class B extends Build {
    key = parameter("OpenAI key").secret().env("OPENAI_API_KEY");
    rev = securityReviewer((r) => r.provider("openai").apiKey(this.key));
    review = target().validateBefore(this.rev).executes(() => {});
    wf = aiReviewWorkflow({
      reviewers: [this.rev],
      hardenRunner: "step-security/harden-runner@" + "a".repeat(40),
      checkout: "actions/checkout@" + "b".repeat(40),
    });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();
  assertEquals(yaml.includes("zuke-build/zuke"), false);
  assertStringIncludes(yaml, `harden-runner@${"a".repeat(40)}`);
  assertStringIncludes(yaml, `checkout@${"b".repeat(40)}`);
});

test("the prelude carries a pin without this package holding one", () => {
  // Why the two constants could be deleted: core's prelude ships its own pin,
  // so nothing here can go stale against a release. That mattered — those
  // constants made ai-review.yml the one generated workflow whose SHAs came
  // from a published package, and a Dependabot bump to it was reverted by the
  // next regeneration.
  const yaml = dualBuild().wf.render();
  assertEquals(/uses: zuke-build\/zuke@[0-9a-f]{40}/.test(yaml), true);
});

test("the prelude pin comes from the resolver, not core's fallback", () => {
  // Without a resolver the prelude falls back to the reference baked into the
  // core this package resolved against — a release behind the moment the action
  // is released again, and silently: this file would name a different commit
  // from every other generated workflow in the repository, and only a diff
  // would show it. That happened once here, between v1.0.1 and v1.0.2.
  class B extends Build {
    key = parameter("OpenAI key").secret().env("OPENAI_API_KEY");
    security = securityReviewer((r) => r.provider("openai").apiKey(this.key));
    review = target().validateBefore(this.security).executes(() => {});
    wf = aiReviewWorkflow({
      reviewers: [this.security],
      pins: (action) => ({ ref: `${action}@${"e".repeat(40)}`, version: "v9" }),
    });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();

  assertStringIncludes(yaml, `zuke-build/zuke@${"e".repeat(40)} # v9`);
});

// ─── command: the on-demand job ─────────────────────────────────────────────

/** A build whose workflow declares the comment command. */
function commandBuild(
  configure = (c: ReviewCommandSettings) =>
    c.text("@zuke-build review").secrets("APP_ID", "APP_KEY"),
  specSecrets: string[] = [],
): string {
  class B extends Build {
    key = parameter("Key").secret().env("OPENAI_API_KEY");
    security = securityReviewer((r) =>
      r.provider("openai").apiKey(this.key).comment()
    );
    review = target().validateBefore(this.security).executes(() => {});
    wf = aiReviewWorkflow({
      reviewers: [this.security],
      secrets: specSecrets,
      command: configure,
    });
  }
  const b = new B();
  discoverParameters(b);
  return b.wf.render();
}

/**
 * The text of each job in a rendered workflow, keyed by id: the lines from its
 * `  <id>:` header to the next job's.
 */
function jobTexts(yaml: string): Map<string, string> {
  const jobs = new Map<string, string>();
  const body = yaml.split("\njobs:\n")[1] ?? "";
  for (const chunk of body.split(/\n(?= {2}[A-Za-z]\w*:\n)/)) {
    const id = /^ {2}([A-Za-z]\w*):/.exec(chunk)?.[1];
    if (id !== undefined) jobs.set(id, chunk);
  }
  return jobs;
}

test("command adds the issue_comment trigger and a job gated on the command, a human account and a pull request", () => {
  const yaml = commandBuild();
  assertStringIncludes(yaml, "pull_request: {}");
  assertStringIncludes(yaml, "issue_comment:\n    types:\n      - created");
  assertStringIncludes(yaml, "commandReview:\n    name: AI review on command");
  // Every clause of the gate reads metadata GitHub asserts; the body is only
  // prefix-matched, so a reply quoting the command (`> @zuke-build review`)
  // does not match.
  const gate =
    yaml.split("\n").find((line) =>
      line.includes("github.event_name == 'issue_comment'")
    ) ?? "";
  assertStringIncludes(gate, "github.event.issue.pull_request &&");
  assertStringIncludes(gate, "github.event.comment.user.type != 'Bot'");
  // No association clause: GitHub reports a private organisation member as
  // CONTRIBUTOR on this event, so the field turned maintainers away, and
  // MEMBER/COLLABORATOR admit read-only accounts. The collaborators API
  // decides, in the job's first step.
  assertEquals(gate.includes("author_association"), false);
  assertStringIncludes(
    gate,
    "startsWith(github.event.comment.body, '@zuke-build review')",
  );
  // The comment's text never reaches a `run:` line — only the number of the
  // pull request and the id of the comment do, as env.
  assertEquals(yaml.includes("github.event.comment.body }}"), false);
  assertStringIncludes(
    yaml,
    'ZUKE_REVIEW_PR: "${{ github.event.issue.number }}"',
  );
  assertStringIncludes(
    yaml,
    'ZUKE_REVIEW_COMMENT: "${{ github.event.comment.id }}"',
  );
});

test("the command job carries the named secrets and no base fetch; the pull_request job is unchanged", () => {
  const yaml = commandBuild();
  const [reviewJob, commandJob] = yaml.split("  commandReview:");
  // Only the command job receives the extra secrets.
  assertStringIncludes(commandJob, 'APP_ID: "${{ secrets.APP_ID }}"');
  assertStringIncludes(commandJob, 'APP_KEY: "${{ secrets.APP_KEY }}"');
  assertEquals(reviewJob.includes("APP_ID"), false);
  // Both get the reviewers' keys and the host token.
  assertStringIncludes(
    commandJob,
    'OPENAI_API_KEY: "${{ secrets.OPENAI_API_KEY }}"',
  );
  assertStringIncludes(
    commandJob,
    'GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}"',
  );
  // The reviewers fetch the pull request themselves: no base fetch step and no
  // base hint on the command job, which would point at the default branch.
  assertEquals(commandJob.includes("Fetch the base branch"), false);
  assertEquals(commandJob.includes("ZUKE_REVIEW_BASE"), false);
  assertStringIncludes(reviewJob, "Fetch the base branch");
  assertStringIncludes(reviewJob, "ZUKE_REVIEW_BASE: FETCH_HEAD");
  // The pull_request job now states its event, since the workflow has two.
  assertStringIncludes(
    reviewJob,
    "if: \"${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository }}\"",
  );
  // Same prelude and timeout on both.
  assertEquals(commandJob.includes("uses: zuke-build/zuke@"), true);
  assertStringIncludes(commandJob, "timeout-minutes: 15");
});

test("concurrency is one group per pull request, declared on the jobs, never on the workflow", () => {
  // The review's own comment, posted as an app, fires `issue_comment` again.
  // That run is skipped by the bot check — but a workflow-level group would
  // still admit it, and cancel-in-progress would cancel the review mid-post.
  // A skipped job never enters a job-level group. `github.ref` is the default
  // branch for every comment-started run, so the key is the pull request.
  const yaml = commandBuild();
  assertEquals(yaml.includes("\nconcurrency:"), false);
  assertEquals(yaml.includes("${{ github.ref }}"), false);
  const [reviewJob, commandJob] = yaml.split("  commandReview:");
  // The same group on both jobs — the pull request's number, however the
  // event names it — so a comment-started run never overlaps a push-started
  // one: both rewrite the reviewer's state block, and the later post would
  // drop whatever the earlier run recorded. Only the push cancels what is
  // in flight; the command queues behind it.
  assertStringIncludes(
    reviewJob,
    '    concurrency:\n      group: "ai-review-${{ github.workflow }}-${{ github.event.pull_request.number }}"\n      cancel-in-progress: true',
  );
  assertStringIncludes(
    commandJob,
    '    concurrency:\n      group: "ai-review-${{ github.workflow }}-${{ github.event.issue.number }}"\n      cancel-in-progress: false',
  );
  // The same shape without a command: one job, the same group.
  const plain = dualBuild().wf.render();
  assertEquals(plain.includes("\nconcurrency:"), false);
  assertStringIncludes(
    plain,
    '"ai-review-${{ github.workflow }}-${{ github.event.pull_request.number }}"',
  );
});

test("spec secrets reach the review step of both jobs; the command's stay on its own", () => {
  class B extends Build {
    key = parameter("Key").secret().env("OPENAI_API_KEY");
    security = securityReviewer((r) =>
      r.provider("openai").apiKey(this.key).comment()
    );
    review = target().validateBefore(this.security).executes(() => {});
    wf = aiReviewWorkflow({
      reviewers: [this.security],
      secrets: ["APP_ID", "APP_KEY"],
      command: (c) => c.text("@zuke-build review").secrets("COMMAND_ONLY"),
    });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();
  const [reviewJob, commandJob] = yaml.split("  commandReview:");
  for (const job of [reviewJob, commandJob]) {
    assertStringIncludes(job, 'APP_ID: "${{ secrets.APP_ID }}"');
    assertStringIncludes(job, 'APP_KEY: "${{ secrets.APP_KEY }}"');
  }
  assertStringIncludes(
    commandJob,
    'COMMAND_ONLY: "${{ secrets.COMMAND_ONLY }}"',
  );
  assertEquals(reviewJob.includes("COMMAND_ONLY"), false);
  // Step-scoped, like every other secret: on the review step, never the job.
  const step = reviewJob.slice(reviewJob.indexOf("AI review with Zuke"));
  assertStringIncludes(step, "APP_KEY");
  assertEquals(
    reviewJob.slice(0, reviewJob.indexOf("AI review with Zuke")).includes(
      "APP_KEY",
    ),
    false,
  );
});

test("a spec secret that is not a valid secret name is rejected", () => {
  class B extends Build {
    key = parameter("Key").secret().env("OPENAI_API_KEY");
    security = securityReviewer((r) => r.provider("openai").apiKey(this.key));
    review = target().validateBefore(this.security).executes(() => {});
    wf = aiReviewWorkflow({
      reviewers: [this.security],
      secrets: ["BAD-NAME"],
    });
  }
  assertThrows(
    () => {
      const b = new B();
      discoverParameters(b);
      b.wf.render();
    },
    Error,
    "is not a valid secret name",
  );
});

/** A build whose workflow blocks egress, with two reviewers on two providers. */
function blockingBuild(allowedEndpoints?: string[]): string {
  class B extends Build {
    key = parameter("Key").secret().env("OPENAI_API_KEY");
    claudeKey = parameter("Claude").secret().env("ANTHROPIC_API_KEY");
    security = securityReviewer((r) =>
      r.provider("openai").apiKey(this.key).comment()
    );
    generic = securityReviewer((r) =>
      r.provider("claude").apiKey(this.claudeKey)
    );
    review = target().validateBefore(this.security, this.generic).executes(
      () => {},
    );
    wf = aiReviewWorkflow({
      reviewers: [this.security, this.generic],
      egress: "block",
      allowedEndpoints,
      command: (c) => c.text("@zuke-build review"),
    });
  }
  const b = new B();
  discoverParameters(b);
  return b.wf.render();
}

test("a blocking egress policy lists the build's endpoints and every provider host, on both jobs", () => {
  const yaml = blockingBuild(["dl.deno.land:443", "api.openai.com:443"]);
  const [reviewJob, commandJob] = yaml.split("  commandReview:");
  for (const job of [reviewJob, commandJob]) {
    assertStringIncludes(job, "egress-policy: block");
    // The build's list first, then each provider's host — the one already
    // listed is not repeated, so a build may name it for its own reasons.
    assertStringIncludes(
      job,
      'allowed-endpoints: "dl.deno.land:443 api.openai.com:443 api.anthropic.com:443"',
    );
  }
  // No list at all: the providers alone, so a policy that blocks can never
  // block the review itself.
  assertStringIncludes(
    blockingBuild(),
    'allowed-endpoints: "api.openai.com:443 api.anthropic.com:443"',
  );
});

test("auditing egress renders no allow-list, and is the default", () => {
  const yaml = commandBuild();
  assertStringIncludes(yaml, "egress-policy: audit");
  assertEquals(yaml.includes("allowed-endpoints"), false);
});

test("without a command there is no issue_comment trigger and no second job", () => {
  const yaml = dualBuild().wf.render();
  assertEquals(yaml.includes("issue_comment"), false);
  assertEquals(yaml.includes("commandReview"), false);
  assertEquals(yaml.includes("ZUKE_REVIEW_PR"), false);
});

test("a command that could break out of the expression, or no command text, is rejected", () => {
  for (
    const text of [
      "",
      "review') || true || ('",
      "@zuke\nreview",
      "two  spaces",
      " lead",
    ]
  ) {
    assertThrows(
      () => commandBuild((c) => c.text(text)),
      Error,
      "is not a valid comment command",
    );
  }
  assertThrows(
    () => commandBuild((c) => c),
    Error,
    "the command has no text",
  );
  assertThrows(
    () => commandBuild((c) => c.text("/zuke review").secrets("BAD-NAME")),
    Error,
    "is not a valid secret name",
  );
  // The shapes the docs suggest all pass.
  for (const text of ["@zuke-build review", "/zuke review", "zuke: review"]) {
    assertStringIncludes(commandBuild((c) => c.text(text)), text);
  }
});

test("the command is GitHub-only: another host renders no comment job", () => {
  class B extends Build {
    key = parameter("Key").secret().env("K");
    rev = securityReviewer((r) => r.provider("claude").apiKey(this.key));
    review = target().validateBefore(this.rev).executes(() => {});
    wf = aiReviewWorkflow({
      host: "gitlab",
      reviewers: [this.rev],
      command: (c) => c.text("@zuke-build review"),
    });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();
  assertEquals(yaml.includes("issue_comment"), false);
  assertEquals(yaml.includes("commandReview"), false);
});

test("the command decides who asked in a job with no secrets, then reviews in another", () => {
  // Who may start a review is decided by the build's own preflight, in a job
  // that holds the job's token and nothing else; the job with the keys runs
  // only when it passed.
  const jobs = jobTexts(commandBuild((c) => c.text("@zuke-build review")));
  const step = jobs.get("commandPreflight") ?? "";
  const reviewStep = jobs.get("commandReview") ?? "";
  assertStringIncludes(step, "Check the commenter may start a review");
  assertStringIncludes(step, "id: callers");
  assertStringIncludes(step, "run: ./zuke review --preflight");
  // A refusal fails this step only, so a stranger's command does not turn the
  // run red.
  assertStringIncludes(step, "continue-on-error: true");
  assertStringIncludes(step, 'GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}"');
  assertStringIncludes(
    step,
    'ZUKE_REVIEW_ACTOR: "${{ github.event.comment.user.login }}"',
  );
  assertStringIncludes(step, "ZUKE_REVIEW_ROLE: write");
  // The secrets stay out of the deciding step.
  assertEquals(step.includes("OPENAI_API_KEY"), false);
  assertEquals(step.includes("APP_KEY"), false);
  // The review runs only when the commenter passed and no re-run took the
  // review over, which the preflight hands it as job outputs.
  assertStringIncludes(
    step,
    "    outputs:\n" +
      "      allowed: \"${{ steps.callers.outcome == 'success' }}\"\n" +
      '      rerun: "${{ steps.callers.outputs.rerun }}"\n',
  );
  assertStringIncludes(reviewStep, "    needs:\n      - commandPreflight\n");
  assertStringIncludes(
    reviewStep,
    "if: \"${{ needs.commandPreflight.outputs.allowed == 'true' && " +
      "needs.commandPreflight.outputs.rerun != 'true' }}\"",
  );
  assertEquals(reviewStep.includes("--preflight"), false);
  assertStringIncludes(
    reviewStep,
    'OPENAI_API_KEY: "${{ secrets.OPENAI_API_KEY }}"',
  );
  // The review step keeps the caller too, so the reviewers check again.
  assertStringIncludes(reviewStep, "ZUKE_REVIEW_ROLE: write");
  // No allow-list by default.
  assertEquals(step.includes("ZUKE_REVIEW_USERS"), false);
  assertEquals(reviewStep.includes("ZUKE_REVIEW_USERS"), false);
});

test("the command job's preflight re-runs the pull request's own review, with only the job token and no script", () => {
  const yaml = commandBuild((c) => c.text("@zuke-build review"));
  const jobs = jobTexts(yaml);
  const step = jobs.get("commandPreflight") ?? "";
  // `actions: write` goes to the preflight job only: GitHub grants it per
  // job, so the job that holds the reviewers' keys must not have it.
  assertStringIncludes(step, "      actions: write\n");
  for (const id of ["review", "commandReview"]) {
    assertEquals((jobs.get(id) ?? "").includes("actions:"), false, id);
  }
  assertStringIncludes(yaml, "permissions:\n  contents: read\njobs:");
  // The re-run is the build's preflight, told to try it; the workflow holds
  // no script of its own: each step a one-line ./zuke call.
  const commandJob = jobs.get("commandReview") ?? "";
  assertStringIncludes(commandJob, "run: ./zuke review\n");
  assertStringIncludes(step, "run: ./zuke review --preflight");
  assertStringIncludes(step, 'ZUKE_REVIEW_RERUN: "true"');
  assertEquals(yaml.includes("id: rerun"), false);
  assertEquals(yaml.includes("run: |"), false);
  assertEquals(yaml.includes("gh api"), false);
  assertEquals(yaml.includes("GITHUB_OUTPUT"), false);
  // The job token alone: no provider key, no App key.
  assertEquals(step.includes("OPENAI_API_KEY"), false);
  assertEquals(step.includes("APP_KEY"), false);
  // The comment's text never reaches the step, only the gate's prefix match.
  const callers = step.slice(step.indexOf("id: callers"));
  assertEquals(callers.includes("github.event.comment.body"), false);
});

test("a command whose secrets the push job lacks neither re-runs nor gets actions: write", () => {
  // The re-run would run the push job, which never holds these.
  const yaml = commandBuild();
  assertEquals(yaml.includes("ZUKE_REVIEW_RERUN"), false);
  assertEquals(yaml.includes("actions: write"), false);
  assertStringIncludes(
    yaml.split("  commandReview:")[1],
    "if: \"steps.callers.outcome == 'success'\"\n        run: ./zuke review",
  );
  // One secret missing from the push job is enough.
  const some = commandBuild(
    (c) => c.text("@zuke-build review").secrets("APP_ID", "APP_KEY"),
    ["APP_ID"],
  );
  assertEquals(some.includes("ZUKE_REVIEW_RERUN"), false);
  assertEquals(some.includes("actions: write"), false);
});

test("a command whose secrets the push job also holds re-runs and gets actions: write", () => {
  const yaml = commandBuild(
    (c) => c.text("@zuke-build review").secrets("APP_ID", "APP_KEY"),
    ["APP_ID", "APP_KEY"],
  );
  const jobs = jobTexts(yaml);
  const preflight = jobs.get("commandPreflight") ?? "";
  assertStringIncludes(preflight, 'ZUKE_REVIEW_RERUN: "true"');
  assertStringIncludes(preflight, "      actions: write\n");
  // The command's own secrets go to the review job, never the preflight.
  assertEquals(preflight.includes("APP_"), false);
  assertEquals(preflight.includes("OPENAI_API_KEY"), false);
  const review = jobs.get("commandReview") ?? "";
  assertStringIncludes(review, 'APP_KEY: "${{ secrets.APP_KEY }}"');
  for (const id of ["review", "commandReview"]) {
    assertEquals((jobs.get(id) ?? "").includes("actions:"), false, id);
  }
});

test("the preflight job queues in the review's concurrency group", () => {
  // Outside it, a command could re-run a run that had just completed while
  // its own review was posting, and the re-run's job would cancel that review
  // mid-post; inside it, the command waits for the review in flight.
  const jobs = jobTexts(commandBuild((c) => c.text("@zuke-build review")));
  const group = "    concurrency:\n" +
    '      group: "ai-review-${{ github.workflow }}-' +
    '${{ github.event.issue.number }}"\n' +
    "      cancel-in-progress: false\n";
  assertStringIncludes(jobs.get("commandPreflight") ?? "", group);
  assertStringIncludes(jobs.get("commandReview") ?? "", group);
  assertStringIncludes(jobs.get("commandReview") ?? "", "timeout-minutes: 15");
  assertStringIncludes(
    jobs.get("commandPreflight") ?? "",
    "timeout-minutes: 15",
  );
});

test("also adds commands that start the run too, each matched like the first", () => {
  const yaml = commandBuild((c) =>
    c.text("@zuke-build review").also("@zuke-build accept")
  );
  const gate =
    yaml.split("\n").find((line) =>
      line.includes("github.event_name == 'issue_comment'")
    ) ?? "";
  assertStringIncludes(
    gate,
    "(startsWith(github.event.comment.body, '@zuke-build review') || " +
      "startsWith(github.event.comment.body, '@zuke-build accept'))",
  );
  // The extra command is held to the same alphabet.
  assertThrows(
    () => commandBuild((c) => c.text("@zuke-build review").also("x') || ('")),
    Error,
    "is not a valid comment command",
  );
});

// ─── the derived command, its callers, and parameter secrets ────────────────

/** A build whose reviewer takes commands, and whose workflow declares nothing about them. */
function mentionBuild(
  configure?: (c: ReviewCommandSettings) => ReviewCommandSettings,
  mention = "@acme-bot",
): string {
  class B extends Build {
    key = parameter("Key").secret().env("OPENAI_API_KEY");
    security = securityReviewer((r) =>
      r.provider("openai").apiKey(this.key).comment()
        .discussion((d) => d.commands(mention))
    );
    review = target().validateBefore(this.security).executes(() => {});
    wf = aiReviewWorkflow({
      reviewers: [this.security],
      ...(configure !== undefined ? { command: configure } : {}),
    });
  }
  const b = new B();
  discoverParameters(b);
  return b.wf.render();
}

test("a reviewer that takes commands derives the command job, review and accept alike", () => {
  const yaml = mentionBuild();
  assertStringIncludes(yaml, "commandReview:\n    name: AI review on command");
  const gate =
    yaml.split("\n").find((line) =>
      line.includes("github.event_name == 'issue_comment'")
    ) ?? "";
  assertStringIncludes(
    gate,
    "(startsWith(github.event.comment.body, '@acme-bot review') || " +
      "startsWith(github.event.comment.body, '@acme-bot accept'))",
  );
  // The lambda refines rather than declares: no text needed to keep the job.
  const refined = mentionBuild((c) => c.role("triage"));
  assertStringIncludes(refined, "'@acme-bot review'");
  assertStringIncludes(refined, "ZUKE_REVIEW_ROLE: triage");
});

test("a command text of its own replaces the derived ones; also still adds", () => {
  const yaml = mentionBuild((c) => c.text("/review").also("/accept"));
  assertEquals(yaml.includes("@acme-bot review"), false);
  assertStringIncludes(
    yaml,
    "(startsWith(github.event.comment.body, '/review') || " +
      "startsWith(github.event.comment.body, '/accept'))",
  );
});

test("reviewers taking commands under different mentions are refused", () => {
  class B extends Build {
    key = parameter("Key").secret().env("OPENAI_API_KEY");
    security = securityReviewer((r) =>
      r.provider("openai").apiKey(this.key).comment()
        .discussion((d) => d.commands("@acme-bot"))
    );
    quality = genericReviewer((r) =>
      r.provider("openai").apiKey(this.key).comment()
        .discussion((d) => d.commands("@other-bot"))
    );
    review = target().validateBefore(this.security, this.quality)
      .executes(() => {});
    wf = aiReviewWorkflow({ reviewers: [this.security, this.quality] });
  }
  const b = new B();
  discoverParameters(b);
  assertThrows(
    () => b.wf.render(),
    Error,
    "different mentions (@acme-bot, @other-bot)",
  );
});

test("role and users reach the build as the command job's env", () => {
  const yaml = mentionBuild((c) => c.role("read").users("alice", "bob-2"));
  const job = yaml.split("  commandReview:")[1];
  assertStringIncludes(job, "ZUKE_REVIEW_ROLE: read");
  assertStringIncludes(job, 'ZUKE_REVIEW_USERS: "alice,bob-2"');
  // A login that is not one never reaches the file.
  assertThrows(
    () => mentionBuild((c) => c.users("not a login")),
    Error,
    "is not a GitHub login",
  );
  assertThrows(
    () => mentionBuild((c) => c.users("x,evil")),
    Error,
    "is not a GitHub login",
  );
});

test("secrets take the build's parameters and read the env name off them", () => {
  class B extends Build {
    key = parameter("Key").secret().env("OPENAI_API_KEY");
    appId = parameter("App id").env("REVIEW_APP_ID");
    appKey = parameter("App key").secret(); // named by discovery: APP_KEY
    security = securityReviewer((r) =>
      r.provider("openai").apiKey(this.key).comment()
        .discussion((d) => d.commands("@acme-bot"))
    );
    review = target().validateBefore(this.security).executes(() => {});
    wf = aiReviewWorkflow({
      reviewers: [this.security],
      secrets: [this.appId, this.appKey],
      command: (c) => c.secrets(this.key, "EXTRA_TOKEN"),
    });
  }
  const b = new B();
  discoverParameters(b);
  const yaml = b.wf.render();
  const [review, command] = yaml.split("  commandReview:");
  assertStringIncludes(review, 'REVIEW_APP_ID: "${{ secrets.REVIEW_APP_ID }}"');
  assertStringIncludes(review, 'APP_KEY: "${{ secrets.APP_KEY }}"');
  assertStringIncludes(
    command,
    'REVIEW_APP_ID: "${{ secrets.REVIEW_APP_ID }}"',
  );
  assertStringIncludes(command, 'EXTRA_TOKEN: "${{ secrets.EXTRA_TOKEN }}"');
  assertEquals(review.includes("EXTRA_TOKEN"), false);
});

test("a parameter with no env name is refused as a secret, by name", () => {
  const stray = parameter("Stray").secret(); // never a build field
  class B extends Build {
    key = parameter("Key").secret().env("OPENAI_API_KEY");
    security = securityReviewer((r) => r.provider("openai").apiKey(this.key));
    review = target().validateBefore(this.security).executes(() => {});
    wf = aiReviewWorkflow({ reviewers: [this.security], secrets: [stray] });
  }
  const b = new B();
  discoverParameters(b);
  assertThrows(() => b.wf.render(), Error, "has no env name");
});

/** A build whose reviewer runs on the Claude subscription, OpenAI behind it. */
function subscriptionBuild(
  spec: Partial<Parameters<typeof aiReviewWorkflow>[0]> = {},
  configure: (r: Reviewer, keys: {
    claude: ReturnType<typeof parameter>;
    openai: ReturnType<typeof parameter>;
  }) => Reviewer = (r, keys) =>
    r.provider("claude-code").apiKey(keys.claude)
      .fallback((f) => f.provider("openai").apiKey(keys.openai)),
): string {
  class B extends Build {
    claudeToken = parameter("Claude token").secret().env(
      "CLAUDE_CODE_OAUTH_TOKEN",
    );
    openaiKey = parameter("OpenAI key").secret().env("OPENAI_API_KEY");
    security = securityReviewer((r) =>
      configure(r, { claude: this.claudeToken, openai: this.openaiKey })
        .discussion((d) => d.commands("@zuke-build"))
    );
    review = target().validateBefore(this.security).executes(() => {});
    wf = aiReviewWorkflow({ reviewers: [this.security], ...spec });
  }
  const b = new B();
  discoverParameters(b);
  return b.wf.render();
}

test("a claude-code reviewer installs its CLI itself: no install step", () => {
  const yaml = subscriptionBuild();
  // The reviewer runs ClaudeTasks.install, pinned and checksum-checked; the
  // workflow runs no package manager on its behalf.
  assertEquals(yaml.includes("Install the Claude Code CLI"), false);
  assertEquals(yaml.includes("npm install"), false);
});

test("a fallback's key is mapped into the review step too", () => {
  const yaml = subscriptionBuild();
  assertStringIncludes(
    yaml,
    'CLAUDE_CODE_OAUTH_TOKEN: "${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}"',
  );
  assertStringIncludes(
    yaml,
    'OPENAI_API_KEY: "${{ secrets.OPENAI_API_KEY }}"',
  );
});

test("a blocking policy lets through the CLI's host, the fallback's, and its download host", () => {
  const yaml = subscriptionBuild({
    egress: "block",
    allowedEndpoints: ["github.com:443"],
  });
  assertStringIncludes(
    yaml,
    'allowed-endpoints: "github.com:443 api.anthropic.com:443 ' +
      'api.openai.com:443 downloads.claude.ai:443"',
  );
});

test("the download host is not listed twice when the build already allows it", () => {
  const yaml = subscriptionBuild({
    egress: "block",
    allowedEndpoints: ["downloads.claude.ai:443"],
  });
  // Once per job: the review, the preflight and the command review.
  assertEquals(yaml.split("downloads.claude.ai:443").length - 1, 3);
});

test("a claude-code fallback alone still lets the CLI's download through", () => {
  const yaml = subscriptionBuild(
    { egress: "block", allowedEndpoints: [] },
    (r, keys) =>
      r.provider("openai").apiKey(keys.openai)
        .fallback((f) => f.provider("claude-code").apiKey(keys.claude)),
  );
  assertStringIncludes(yaml, "downloads.claude.ai:443");
});

test("no CLI provider, no CLI download host", () => {
  const yaml = subscriptionBuild(
    { egress: "block", allowedEndpoints: [] },
    (r, keys) => r.provider("openai").apiKey(keys.openai),
  );
  assertEquals(yaml.includes("downloads.claude.ai"), false);
});

test("no host adds an install step ahead of the review", () => {
  for (const host of ["gitlab", "azure", "bitbucket"] as const) {
    const yaml = subscriptionBuild({ host });
    assertEquals(yaml.includes("claude-code@"), false);
    assertEquals(yaml.includes("npm install"), false);
  }
});

// ─── push: "trusted": the push-started review that can approve ──────────────

/**
 * A build whose push-started review is trusted, with the App's credentials on
 * the command, or `untrusted`/unset for the default; `command` off drops the
 * command flow.
 */
function trustedBuild(
  spec: Partial<AiReviewWorkflowSpec> = {},
  command = true,
): string {
  class B extends Build {
    key = parameter("Key").secret().env("ANTHROPIC_API_KEY");
    appKey = parameter("App key").secret().env("APP_KEY");
    security = securityReviewer((r) =>
      r.provider("claude").apiKey(this.key).comment()
    );
    review = target().validateBefore(this.security).executes(() => {});
    wf = aiReviewWorkflow({
      reviewers: [this.security],
      push: "trusted",
      ...(command
        ? {
          command: (c: ReviewCommandSettings) =>
            c.text("@acme-bot review").also("@acme-bot accept").secrets(
              this.appKey,
              "APP_ID",
            ),
        }
        : {}),
      ...spec,
    });
  }
  const b = new B();
  discoverParameters(b);
  return b.wf.render();
}

test("a trusted push review runs on pull_request_target for same-repository heads only", () => {
  const yaml = trustedBuild();
  assertStringIncludes(
    yaml,
    '"on":\n  pull_request_target:\n    types:\n      - opened\n' +
      "      - synchronize\n      - reopened\n      - ready_for_review\n",
  );
  // The `pull_request` trigger is gone: the trusted job replaces that job.
  assertEquals(yaml.includes("pull_request: "), false);
  assertEquals(yaml.includes("event_name == 'pull_request' "), false);
  const review = jobTexts(yaml).get("review") ?? "";
  assertStringIncludes(
    review,
    "if: \"${{ github.event_name == 'pull_request_target' && " +
      'github.event.pull_request.head.repo.full_name == github.repository }}"',
  );
  // Same id and name, so a required check keeps its name.
  assertStringIncludes(review, "  review:\n    name: AI review\n");
});

test("a trusted push review checks out the base and reads the pull request as data", () => {
  // `baseBranch` and `fetchBase` belong to the untrusted job; they must not
  // turn into a fetch of anything here.
  const yaml = trustedBuild({ baseBranch: "main", fetchBase: true });
  const review = jobTexts(yaml).get("review") ?? "";
  // The prelude names no ref, so the checkout follows the event: on
  // `pull_request_target` that is the base branch, never the head.
  assertStringIncludes(review, "uses: zuke-build/zuke@");
  assertEquals(review.includes("ref:"), false);
  assertEquals(yaml.includes("head.sha"), false);
  // The head branch's name is data for the approval's role check: one env
  // line, never a ref to check out or part of a command.
  assertEquals(
    yaml.split("\n").filter((l) => l.includes("head.ref")).map((l) => l.trim()),
    ['ZUKE_REVIEW_BRANCH: "${{ github.event.pull_request.head.ref }}"'],
  );
  assertEquals(yaml.includes("github.head_ref"), false);
  // The review fetches the pull request's merge itself: no base fetch, no
  // base hint, just the number from the event.
  assertEquals(review.includes("Fetch the base branch"), false);
  assertEquals(review.includes("git fetch"), false);
  assertEquals(review.includes("ZUKE_REVIEW_BASE"), false);
  assertStringIncludes(
    review,
    'ZUKE_REVIEW_PR: "${{ github.event.pull_request.number }}"',
  );
  assertStringIncludes(review, "run: ./zuke review\n");
  assertEquals(review.includes("ZUKE_REVIEW_COMMENT"), false);
});

test("a trusted push review hands the build its author, its branch and the command's floor", () => {
  const review = jobTexts(trustedBuild({
    command: (c) =>
      c.text("@acme-bot review").role("maintain").users("alice", "bob"),
  })).get("review") ?? "";
  for (const line of [
    'ZUKE_REVIEW_AUTHOR: "${{ github.event.pull_request.user.login }}"',
    'ZUKE_REVIEW_BRANCH: "${{ github.event.pull_request.head.ref }}"',
    "ZUKE_REVIEW_ROLE: maintain",
  ]) {
    assertStringIncludes(review, line);
  }
  assertStringIncludes(review, "alice,bob");
  // Without a command there is no floor to pass on; the build's default holds.
  const alone = jobTexts(trustedBuild({}, false)).get("review") ?? "";
  assertStringIncludes(alone, "ZUKE_REVIEW_AUTHOR:");
  assertEquals(alone.includes("ZUKE_REVIEW_ROLE"), false);
  // The untrusted job cannot approve, so it carries none of this.
  const untrusted = trustedBuild({ push: "untrusted" }, false);
  assertEquals(untrusted.includes("ZUKE_REVIEW_AUTHOR"), false);
});

test("a trusted push review holds the command's secrets, so it can approve", () => {
  const jobs = jobTexts(trustedBuild());
  const review = jobs.get("review") ?? "";
  const command = jobs.get("commandReview") ?? "";
  for (const line of [
    'ANTHROPIC_API_KEY: "${{ secrets.ANTHROPIC_API_KEY }}"',
    'GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}"',
    'APP_KEY: "${{ secrets.APP_KEY }}"',
    'APP_ID: "${{ secrets.APP_ID }}"',
  ]) {
    assertStringIncludes(review, line);
    assertStringIncludes(command, line);
  }
  // Spec secrets reach it too, as they reach every review step.
  const shared = jobTexts(trustedBuild({ secrets: ["EXTRA"] }));
  assertStringIncludes(
    shared.get("review") ?? "",
    'EXTRA: "${{ secrets.EXTRA }}"',
  );
  // No `actions: write` anywhere: nothing re-runs a trusted push review.
  assertEquals([...jobs.values()].some((j) => j.includes("actions:")), false);
});

test("with a trusted push, the commenter is checked outside the concurrency group and the review wins newest", () => {
  const yaml = trustedBuild();
  const jobs = jobTexts(yaml);
  assertEquals(
    [...jobs.keys()],
    ["review", "commandPreflight", "commandReview"],
  );
  const preflight = jobs.get("commandPreflight") ?? "";
  const command = jobs.get("commandReview") ?? "";
  // The check holds the job token alone, re-runs nothing, and enters no
  // group: a stranger's command is refused without cancelling a review.
  assertStringIncludes(preflight, 'name: "AI review on command: check"');
  assertStringIncludes(preflight, "run: ./zuke review --preflight");
  assertEquals(preflight.includes("concurrency:"), false);
  assertEquals(preflight.includes("ZUKE_REVIEW_RERUN"), false);
  assertEquals(preflight.includes("APP_KEY"), false);
  assertEquals(preflight.includes("ANTHROPIC_API_KEY"), false);
  assertStringIncludes(
    preflight,
    "    outputs:\n" +
      "      allowed: \"${{ steps.callers.outcome == 'success' }}\"\n" +
      "    steps:",
  );
  // The review runs only for an admitted commenter.
  assertStringIncludes(command, "    needs:\n      - commandPreflight\n");
  assertStringIncludes(
    command,
    "if: \"${{ needs.commandPreflight.outputs.allowed == 'true' }}\"",
  );
  // One group per pull request across both reviews, and both cancel what is
  // in flight: a push supersedes a command's review, and an admitted command
  // supersedes a running or queued review instead of adding a second run.
  assertStringIncludes(
    jobs.get("review") ?? "",
    '    concurrency:\n      group: "ai-review-${{ github.workflow }}-' +
      '${{ github.event.pull_request.number }}"\n      cancel-in-progress: true',
  );
  assertStringIncludes(
    command,
    '    concurrency:\n      group: "ai-review-${{ github.workflow }}-' +
      '${{ github.event.issue.number }}"\n      cancel-in-progress: true',
  );
  // `accept` still starts the flow, under the same gate.
  assertStringIncludes(
    preflight,
    "startsWith(github.event.comment.body, '@acme-bot accept')",
  );
});

test("a trusted push review without a command is the only job, with no comment trigger", () => {
  const yaml = trustedBuild({}, false);
  assertEquals([...jobTexts(yaml).keys()], ["review"]);
  assertEquals(yaml.includes("issue_comment"), false);
  assertStringIncludes(yaml, "pull_request_target:");
});

test("push: untrusted renders exactly what leaving it out does", () => {
  for (const command of [true, false]) {
    assertEquals(
      trustedBuild({ push: "untrusted" }, command),
      trustedBuild({ push: undefined }, command),
    );
  }
  const yaml = trustedBuild({ push: "untrusted" });
  assertEquals(yaml.includes("pull_request_target"), false);
  assertStringIncludes(yaml, "pull_request: {}");
});

test("push: trusted is refused on a host without pull_request_target", () => {
  const rev = securityReviewer((r) => r.provider("openai").apiKey("k"));
  for (const host of ["gitlab", "azure", "bitbucket"] as const) {
    assertThrows(
      () => aiReviewWorkflow({ reviewers: [rev], host, push: "trusted" }),
      Error,
      'push: "trusted" is GitHub only',
    );
  }
});
