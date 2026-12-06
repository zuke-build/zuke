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

test("the command job decides who asked in a step with no secrets, then reviews", () => {
  // Who may start a review is decided by the build's own preflight, in a step
  // that holds the job's token and nothing else; the step with the keys runs
  // only when it passed.
  const commandJob = commandBuild((c) => c.text("@zuke-build review"))
    .split("  commandReview:")[1];
  const check = commandJob.indexOf("Check the commenter may start a review");
  const review = commandJob.indexOf("- name: AI review with Zuke");
  assertEquals(check > 0 && check < review, true);
  const step = commandJob.slice(check, review);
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
  const reviewStep = commandJob.slice(review);
  // It runs only when the commenter passed and no re-run took the review over.
  assertStringIncludes(
    reviewStep,
    "if: \"steps.callers.outcome == 'success' && " +
      "steps.rerun.outputs.rerun != 'true'\"",
  );
  assertStringIncludes(
    reviewStep,
    'OPENAI_API_KEY: "${{ secrets.OPENAI_API_KEY }}"',
  );
  // The review step keeps the caller too, so the reviewers check again.
  assertStringIncludes(reviewStep, "ZUKE_REVIEW_ROLE: write");
  // No allow-list by default.
  assertEquals(commandJob.includes("ZUKE_REVIEW_USERS"), false);
});

test("the command job re-runs a same-repository pull request's own review, after the role check and with only the job token", () => {
  const yaml = commandBuild((c) => c.text("@zuke-build review"));
  const [reviewJob, commandJob] = yaml.split("  commandReview:");
  // `actions: write` goes to the command job only.
  assertStringIncludes(commandJob, "      actions: write\n");
  assertEquals(reviewJob.includes("actions: write"), false);
  assertStringIncludes(yaml, "permissions:\n  contents: read\njobs:");
  const check = commandJob.indexOf("id: callers");
  const rerun = commandJob.indexOf("id: rerun");
  const review = commandJob.indexOf("- name: AI review with Zuke");
  assertEquals(check > 0 && check < rerun && rerun < review, true);
  const step = commandJob.slice(rerun, review);
  // Only after the commenter was admitted, and never fatal: any failure falls
  // through to the command job's own review.
  assertStringIncludes(step, "if: \"steps.callers.outcome == 'success'\"");
  assertStringIncludes(step, "continue-on-error: true");
  // The job token alone: no provider key, no App key.
  assertStringIncludes(step, 'GH_TOKEN: "${{ secrets.GITHUB_TOKEN }}"');
  // It reacts to the command comment, which the skipped review would have.
  assertStringIncludes(
    step,
    'ZUKE_REVIEW_COMMENT: "${{ github.event.comment.id }}"',
  );
  assertEquals(step.includes("OPENAI_API_KEY"), false);
  assertEquals(step.includes("APP_KEY"), false);
  // Same repository is read from the pull request record, not the comment, and
  // a fork pull request stops here, so it falls through to the job's review.
  assertStringIncludes(step, "repos/$GITHUB_REPOSITORY/pulls/$ZUKE_REVIEW_PR");
  assertStringIncludes(
    step,
    '[ "$head_repo" = "$GITHUB_REPOSITORY" ] || exit 0',
  );
  assertEquals(step.includes("github.event.comment.body"), false);
  // The run is this workflow's own, completed, for the current head commit,
  // and its own head repository is this one: a fork's run sharing the commit
  // is never picked. No run found means no re-run.
  assertStringIncludes(step, "actions/workflows/$wf/runs?event=pull_request");
  assertStringIncludes(step, "status=completed&head_sha=$head_sha");
  assertStringIncludes(
    step,
    "select(.head_sha == env.head_sha and " +
      ".head_repository.full_name == env.GITHUB_REPOSITORY and " +
      "any(.pull_requests[]?; .number == (env.ZUKE_REVIEW_PR | tonumber)))",
  );
  assertStringIncludes(step, '[ -n "$run_id" ] || exit 0');
  // The output is set only after GitHub accepted the re-run.
  const post = step.indexOf("-X POST");
  const out = step.indexOf('echo "rerun=true"');
  assertEquals(post > 0 && post < out, true);
});

test("a command whose secrets the push job lacks neither re-runs nor gets actions: write", () => {
  // The re-run would run the push job, which never holds these.
  const yaml = commandBuild();
  assertEquals(yaml.includes("id: rerun"), false);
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
  assertEquals(some.includes("id: rerun"), false);
  assertEquals(some.includes("actions: write"), false);
});

test("a command whose secrets the push job also holds re-runs and gets actions: write", () => {
  const yaml = commandBuild(
    (c) => c.text("@zuke-build review").secrets("APP_ID", "APP_KEY"),
    ["APP_ID", "APP_KEY"],
  );
  const commandJob = yaml.split("  commandReview:")[1];
  assertStringIncludes(commandJob, "id: rerun");
  assertStringIncludes(commandJob, "      actions: write\n");
  assertEquals(
    yaml.split("  commandReview:")[0].includes("actions: write"),
    false,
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

test("a claude-code reviewer gets the pinned CLI installed before its review", () => {
  const yaml = subscriptionBuild();
  const [reviewJob, commandJob] = yaml.split("  commandReview:");
  for (const job of [reviewJob, commandJob]) {
    assertStringIncludes(
      job,
      "      - name: Install the Claude Code CLI\n",
    );
    assertStringIncludes(
      job,
      "npm install --global --no-fund --no-audit " +
        '@anthropic-ai/claude-code@2.1.337 || echo \\"Claude Code CLI install ' +
        'failed; a reviewer with a fallback uses it\\""\n' +
        "      - name: AI review with Zuke",
    );
  }
  // On the command job the install runs only when the review step will.
  assertStringIncludes(
    commandJob,
    "      - name: Install the Claude Code CLI\n        if: \"steps.callers.outcome == 'success'",
  );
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

test("a blocking policy lets through the CLI's host, the fallback's, and npm", () => {
  const yaml = subscriptionBuild({
    egress: "block",
    allowedEndpoints: ["github.com:443"],
  });
  assertStringIncludes(
    yaml,
    'allowed-endpoints: "github.com:443 api.anthropic.com:443 ' +
      'api.openai.com:443 registry.npmjs.org:443"',
  );
});

test("npm is not listed twice when the build already allows it", () => {
  const yaml = subscriptionBuild({
    egress: "block",
    allowedEndpoints: ["registry.npmjs.org:443"],
  });
  assertEquals(yaml.split("registry.npmjs.org:443").length - 1, 2); // 2 jobs
});

test("claudeCodeVersion pins another CLI release", () => {
  const yaml = subscriptionBuild({ claudeCodeVersion: "2.2.0-beta.1" });
  assertStringIncludes(yaml, "@anthropic-ai/claude-code@2.2.0-beta.1");
});

test("claudeCodeVersion must be a plain npm version", () => {
  for (const bad of ["1.0; curl evil", "", "-1", "1 2"]) {
    assertThrows(
      () => subscriptionBuild({ claudeCodeVersion: bad }),
      Error,
      "is not an npm version",
    );
  }
});

test("a claude-code fallback alone still installs the CLI", () => {
  const yaml = subscriptionBuild(
    {},
    (r, keys) =>
      r.provider("openai").apiKey(keys.openai)
        .fallback((f) => f.provider("claude-code").apiKey(keys.claude)),
  );
  assertStringIncludes(yaml, "Install the Claude Code CLI");
});

test("no CLI provider, no install step and no npm endpoint", () => {
  const yaml = subscriptionBuild(
    { egress: "block", allowedEndpoints: [] },
    (r, keys) => r.provider("openai").apiKey(keys.openai),
  );
  assertEquals(yaml.includes("Install the Claude Code CLI"), false);
  assertEquals(yaml.split("registry.npmjs.org").length, 1);
});

test("every host installs the CLI ahead of the review", () => {
  for (const host of ["gitlab", "azure", "bitbucket"] as const) {
    const yaml = subscriptionBuild({ host });
    const install = yaml.indexOf("@anthropic-ai/claude-code@2.1.337");
    assertEquals(install > -1, true);
    assertEquals(install < yaml.indexOf("./zuke review"), true);
    // GitLab and Bitbucket join the steps into one script and Azure skips the
    // steps after a failed one, so the install command itself never fails.
    assertStringIncludes(
      yaml,
      "@anthropic-ai/claude-code@2.1.337 || echo ",
    );
  }
});
