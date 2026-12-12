// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Generate the AI-review CI workflow from declared {@link Reviewer}s. Returns a
 * [`CiFile`](jsr:@zuke/core) — so the standard `cicd` plumbing
 * (`discoverCiFiles`/`syncCiFiles`) keeps it on disk in sync with the build
 * definition, the same way every other generated workflow works.
 *
 * The workflow targets one CI host at a time, mirroring the host the review
 * comments are posted to:
 *
 *   - **GitHub Actions** — a fork-gated PR workflow with harden-runner, pinned
 *     checkout, a base-branch fetch, and `pull-requests: write` when any
 *     reviewer uses `.comment()`. Defaults: `.github/workflows/ai-review.yml`.
 *     With a {@link AiReviewWorkflowSpec.command}, a second job runs the same
 *     target on demand when a maintainer comments the command on any pull
 *     request, fork or not — from the default branch's checkout, with the pull
 *     request fetched as data (see {@link ReviewCommandSettings}). That same
 *     command is how a rebuttal left in a review thread gets its answer
 *     without a push: the run it starts reads the threads.
 *   - **GitLab CI** — a small merge-request-only job snippet meant to be
 *     `include:`-d from the project's `.gitlab-ci.yml`. Defaults:
 *     `.gitlab/ai-review.gitlab-ci.yml`.
 *   - **Azure Pipelines** — a PR-only job snippet meant to be used as a
 *     template. Defaults: `pipelines/ai-review.azure-pipelines.yml`. Each
 *     reviewer's secret is wired into the script step's `env:` block (Azure
 *     does not expose pipeline secrets as env vars by default).
 *   - **Bitbucket Pipelines** — a `bitbucket-pipelines.yml` whose
 *     `pull-requests` section runs the review. Repository/workspace variables
 *     flow into the step automatically, so no env block is emitted. Bitbucket
 *     has no `include`, so the file lives at the repo root.
 *
 * @module
 */

import type { Configure } from "@zuke/core/tooling";
import {
  type AnyParameter,
  CiFile,
  type CiJob,
  type CiPinResolver,
  type CiPipeline,
  type CiProvider,
  generateCi,
  ZUKE_ACTION,
} from "@zuke/core";
import { REVIEW_PR_ENV } from "./diff.ts";
import { envOf } from "./env_name.ts";
import { CLI_PROVIDERS, PROVIDER_HOSTS } from "./provider.ts";
import { REVIEW_COMMENT_ENV } from "./hosts/github.ts";
import { RERUN_OUTPUT, REVIEW_RERUN_ENV } from "./hosts/github_rerun.ts";
import { GITHUB_LOGIN } from "@zuke/gh";
import {
  type CommandRole,
  REVIEW_ACTOR_ENV,
  REVIEW_AUTHOR_ENV,
  REVIEW_BRANCH_ENV,
  REVIEW_ROLE_ENV,
  REVIEW_USERS_ENV,
} from "./callers.ts";
import type { Reviewer } from "./reviewer.ts";
import type { Provider } from "./types.ts";

/** Default output paths per host — see {@link AiReviewWorkflowSpec}. */
const DEFAULT_PATHS: Record<CiProvider, string> = {
  github: ".github/workflows/ai-review.yml",
  // GitLab/Azure root files are typically user-owned; emit a snippet the user
  // includes/templates from their main pipeline so we never clobber it.
  gitlab: ".gitlab/ai-review.gitlab-ci.yml",
  azure: "pipelines/ai-review.azure-pipelines.yml",
  // Bitbucket has no `include` mechanism — the file must be at the repo root.
  bitbucket: "bitbucket-pipelines.yml",
};

/** The id of the command job's step that decides who may start a review. */
const CALLERS_STEP_ID = "callers";

/**
 * Whether the caller check admitted the commenter: the `callers` step's
 * outcome, which `continue-on-error` does not turn into success. One
 * expression, used by the one-job shape's review step and by the preflight's
 * `allowed` output, so both shapes admit exactly the same commenters.
 */
const CALLER_ADMITTED = `steps.${CALLERS_STEP_ID}.outcome == 'success'`;

/**
 * The id of the job that checks the commenter and re-runs the pull request's
 * own review, generated when the command can re-run it. It alone holds
 * `actions: write`.
 */
const PREFLIGHT_JOB_ID = "commandPreflight";

/**
 * The job that reviews on command, whether it checks the commenter itself or
 * runs after {@link PREFLIGHT_JOB_ID}: one id and one name, so the two shapes
 * never disagree on what branch protection and the tests refer to.
 */
const COMMAND_JOB = { id: "commandReview", name: "AI review on command" };

/**
 * The push job's id and name, on every host and in both GitHub modes. A
 * branch ruleset requires the check by this name: one value, never copies.
 */
const PUSH_JOB = { id: "review", name: "AI review" };

/** The name of the step that runs the review, in every job and on every host. */
const REVIEW_STEP_NAME = "AI review with Zuke";

/**
 * The step that runs the review: the one shape every job on every host uses,
 * with the `env` it hands the build and the `when` it runs under, if any.
 */
function reviewStep(
  target: string,
  env?: Record<string, string>,
  when?: string,
): NonNullable<CiJob["steps"]>[number] {
  return {
    name: REVIEW_STEP_NAME,
    ...(when !== undefined ? { if: when } : {}),
    run: `./zuke ${target}`,
    ...(env !== undefined ? { env } : {}),
  };
}

/**
 * The push job's gate: the event that started the run, and the head
 * repository is this one. A fork's pull request never gets a push review.
 */
function pushGate(event: "pull_request" | "pull_request_target"): string {
  return `github.event_name == '${event}' && ${SAME_REPO}`;
}

/**
 * The concurrency group every command job queues in: the pull request's
 * number from the comment event, never cancelling what is in flight. One
 * value, so the preflight and the review can never land in different groups.
 */
const COMMAND_GROUP: ConcurrencyGroup = {
  pull: "github.event.issue.number",
  cancelInProgress: false,
};

/**
 * The concurrency group a command's review queues in when the push-started
 * review is the trusted one ({@link AiReviewWorkflowSpec.push}): the same
 * group, but the newest run wins. A command that arrives while a review of the
 * pull request is running or queued cancels it rather than starting a second
 * model run beside it, so the run that finishes is the one that read the
 * latest threads and `accept` commands. Only the review job enters it, after
 * the preflight admitted the commenter, so a stranger's comment cannot cancel
 * anything.
 */
const NEWEST_COMMAND_GROUP: ConcurrencyGroup = {
  pull: "github.event.issue.number",
  cancelInProgress: true,
};

/**
 * The concurrency group of the job a push starts: the pull request's number
 * from the event, and a newer push cancels a superseded head's review.
 */
const PUSH_GROUP: ConcurrencyGroup = {
  pull: "github.event.pull_request.number",
  cancelInProgress: true,
};

/**
 * The pull-request activity that starts a trusted push review — GitHub's
 * default three, plus a draft marked ready for review.
 */
const TRUSTED_PUSH_TYPES = [
  "opened",
  "synchronize",
  "reopened",
  "ready_for_review",
];

/** The preflight job's output saying the commenter may start a review. */
const ALLOWED_OUTPUT = "allowed";

/**
 * The concurrency group the jobs that read and write the review's state share:
 * where the pull request's number is in the event, and whether a newer run
 * cancels this job.
 */
interface ConcurrencyGroup {
  /** The event field that holds the pull request's number. */
  pull: string;
  /** Whether a newer run in the group cancels this one. */
  cancelInProgress: boolean;
}

/**
 * What differs from one GitHub job of the review workflow to the next, as
 * {@link AiReviewWorkflow} builds them.
 */
interface GithubJobShape {
  /** The job's id, which `needs:` and `needs.<id>.outputs` name. */
  id: string;
  /** The job's name in the run. */
  name: string;
  /** The `if:` expression, without the `${{ }}` around it. */
  gate: string;
  /** The steps after the prelude. */
  steps: CiJob["steps"];
  /** Whether the job posts on the pull request: `pull-requests: write`. */
  comments: boolean;
  /**
   * The concurrency group the jobs that read and write the review's state
   * share, or none for a job that neither reads nor writes it.
   */
  group?: ConcurrencyGroup;
  /** Whether the job may re-run a workflow run: `actions: write`. */
  actionsWrite?: boolean;
  /** The jobs this one runs after. */
  needs?: string[];
  /** The values this job hands the jobs that need it. */
  outputs?: Record<string, string>;
}

/**
 * The Docker image the GitLab and Bitbucket jobs run in: the official Node
 * image, at the Node major the `./zuke` launchers pin, so a Node build runs on
 * the Node already there. A Deno or Python project's launcher bootstraps its
 * own runtime inside it.
 */
const REVIEW_IMAGE = "node:26";

/** The conventional workflow name shown in each host's UI. */
const DEFAULT_NAME = "AI Review";

/** The default base branch to diff against (FETCH_HEAD after the fetch step). */
const DEFAULT_BASE_BRANCH = "master";

/** The default build target the workflow runs (`./zuke <target>`). */
const DEFAULT_TARGET = "review";

/** Per-job time cap (matches the original hand-written GitHub workflow). */
const DEFAULT_TIMEOUT_MINUTES = 15;

/**
 * Where a `claude-code` reviewer downloads the Claude Code CLI from, for a
 * blocking egress policy: the reviewer installs it itself, through
 * `ClaudeTasks.install`, so the workflow has no install step of its own.
 */
const CLAUDE_DOWNLOADS_ENDPOINT = "downloads.claude.ai:443";

/**
 * A comment command safe to quote inside the generated `if:` expression: words
 * of letters, digits and `@/_.:-`, separated by single spaces — enough for
 * `@zuke-build review` or `/zuke review`, and nothing that could close the
 * quote the expression wraps it in.
 */
const SAFE_COMMAND = /^[A-Za-z0-9@/][A-Za-z0-9@/_.:-]*( [A-Za-z0-9@/_.:-]+)*$/;

/**
 * The clause that keeps a fork's code away from the secrets: the head
 * repository is this repository. Stated as a name comparison rather than
 * `head.repo.fork == false`, because a fork that was deleted after the pull
 * request was opened leaves `head.repo` null, and the expression language's
 * loose comparison reads `null == false` as true — a gate that would open for
 * exactly the pull request nobody can inspect any more. A null name compares
 * unequal, so this fails closed.
 */
const SAME_REPO =
  "github.event.pull_request.head.repo.full_name == github.repository";

/** A secret name as GitHub Actions accepts it in `${{ secrets.NAME }}`. */
const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A repository secret named to a workflow: the build's parameter, or its name. */
export type ReviewSecret = AnyParameter | string;

/**
 * Which code the GitHub review a push starts runs, set by
 * {@link AiReviewWorkflowSpec.push}:
 *
 *   - `"untrusted"` (the default) — a `pull_request` job that runs the pull
 *     request's own checkout and build. It holds the reviewers' keys and
 *     {@link AiReviewWorkflowSpec.secrets}, never the command's own secrets,
 *     so it cannot hold a GitHub App key and cannot approve.
 *   - `"trusted"` — a `pull_request_target` job that runs the base branch's
 *     checkout and build, never the pull request's, reviews the pull request
 *     as data through `ZUKE_REVIEW_PR`, and holds the same secrets as the
 *     command's review job, so a reviewer's `.approve(...)` applies on push.
 *     Same-repository pull requests only: a fork's is never reviewed on push.
 */
export type ReviewPushMode = "untrusted" | "trusted";

/**
 * The comment command that runs the review on demand, configured through
 * {@link AiReviewWorkflowSpec.command} — and derived from the reviewers
 * without it: a reviewer that takes commands (`.discussion((d) =>
 * d.commands("@acme-bot"))`) names the mention, and the job it needs is
 * generated with `<mention> review` and `<mention> accept`, so the Commands
 * panel the reviewer posts is true by construction. The lambda refines the
 * job: who may start a run, which secrets it holds, or a command text of its
 * own.
 *
 * The job it adds runs on `issue_comment`, which GitHub delivers for comments on
 * pull requests too, always from the **default branch** and always with the
 * repository's secrets. Its `if:` fires only when the comment is on a pull
 * request, starts with one of the commands, and was written by a human (not a
 * bot account); the comment body is matched in the expression and never
 * interpolated into a `run:` line. The access control runs inside the build,
 * not the workflow file: the job passes the commenter's login, {@link role}
 * and {@link users} as env, and each reviewer asks the collaborators API —
 * through `GhTasks` — what role the commenter holds, starting only when it is
 * at or above {@link role} or the login is among {@link users} (see
 * `callers.ts`). A refused commenter's run ends having spent nothing, with a
 * 😕 on their comment. The event's `author_association` is
 * deliberately not consulted — it reports a private organisation member as
 * `CONTRIBUTOR`, and `MEMBER` and `COLLABORATOR` admit read-only accounts, so
 * it can neither admit nor refuse anyone correctly.
 *
 * The command is also how a maintainer who contested a finding in its review
 * thread, and pushed nothing, gets an answer: the run it starts reads every
 * thread, adjudicates the rebuttals, and replies in the threads.
 *
 * What runs is the default branch's build, never the pull request's: the job
 * passes `ZUKE_REVIEW_PR`, and the reviewers fetch that pull request's merge
 * as data and diff it. That is what makes the flow safe for a fork — the code
 * under review is read, not executed — and it is why a pull request cannot
 * change the rules it is judged by from this flow: its `zuke.ts`, suppressions
 * and criteria never load. The maintainer's comment is the human gate, as it
 * is for Dependabot's `@dependabot` commands.
 */
export class ReviewCommandSettings {
  /** A command text of its own, replacing the derived ones. Set by {@link text}. */
  text_?: string;
  /** Other commands that also start a run. Set by {@link also}. */
  also_: string[] = [];
  /**
   * Secrets the command job's review step receives beyond the reviewers' own
   * keys and the host token. Set by {@link secrets}.
   */
  secrets_: ReviewSecret[] = [];
  /** The least role that may start a run. Set by {@link role}. */
  role_: CommandRole = "write";
  /** Logins admitted whatever their role. Set by {@link users}. */
  users_: string[] = [];

  /**
   * A command text of its own, e.g. `"/review"`, replacing the ones derived
   * from the reviewers' mention. Matched case-insensitively at the start of
   * the comment, so a reply that quotes it (`> /review`) does not start a run.
   * Letters, digits, `@/_.:-` and single spaces only. A reviewer that takes
   * commands still parses `accept` under its own mention, so name that too
   * with {@link also} when overriding.
   */
  text(command: string): this {
    this.text_ = command;
    return this;
  }

  /**
   * Other comment commands that also start a run, matched like {@link text}.
   * Same alphabet.
   */
  also(...commands: string[]): this {
    this.also_.push(...commands);
    return this;
  }

  /**
   * Pass these repository secrets to the command's review step as env vars —
   * the build's parameters, whose env names the workflow reads off them, or
   * plain names. Only the command's review job receives them; the
   * `pull_request` job is unchanged. Secrets both jobs should hold go on
   * {@link AiReviewWorkflowSpec.secrets} instead. With
   * {@link AiReviewWorkflowSpec.push} set to `"trusted"` the push job runs the
   * base branch's code, not the pull request's, and receives these too.
   *
   * A command that adds a secret the `pull_request` job lacks reviews in its
   * own job on every pull request, and that job holds no `actions: write`.
   * Only when every secret it names is also on the `pull_request` job does it
   * re-run that job's review: the re-run would otherwise drop what the secret
   * enables. Then the commenter check and the re-run get a job of their own,
   * `commandPreflight`, the only one granted `actions: write`, and it holds
   * the workflow token alone, none of these secrets. GitHub grants
   * permissions per job, so the review job that holds them, `commandReview`,
   * runs after it without that scope.
   */
  secrets(...secrets: ReviewSecret[]): this {
    this.secrets_.push(...secrets);
    return this;
  }

  /**
   * The least repository role a commenter needs to start a run — `"read"`,
   * `"triage"`, `"write"` (the default: push access), `"maintain"` or
   * `"admin"`, as GitHub's collaborators API reports them. Every role above
   * it is admitted too. `"read"` admits anyone the repository admits, which
   * on a public repository is everyone: the run spends the reviewers' keys,
   * so choose that knowingly.
   */
  role(role: CommandRole): this {
    this.role_ = role;
    return this;
  }

  /**
   * Logins admitted to start a run whatever their role — an outside
   * contributor the project trusts, say. Checked before the collaborators API
   * is asked.
   */
  users(...logins: string[]): this {
    this.users_.push(...logins);
    return this;
  }
}

/** What to generate — only `reviewers` is required. */
export interface AiReviewWorkflowSpec {
  /**
   * The reviewers whose key env vars and `.comment()` setting drive the
   * generated workflow. Each reviewer's `.apiKey(param)` parameter becomes an
   * `env:` entry (or its host equivalent) that maps the secret in; any
   * reviewer with `.comment()` causes the workflow to grant the right
   * commenting scope and pass the host's token env var.
   */
  reviewers: readonly Reviewer[];
  /**
   * The CI host the workflow targets. Defaults to `"github"`. Use `"gitlab"`,
   * `"azure"`, or `"bitbucket"` to generate the equivalent for those hosts.
   */
  host?: CiProvider;
  /** The build target the workflow runs. Defaults to `"review"`. */
  target?: string;
  /**
   * The base branch the diff is taken against (used by the GitHub workflow's
   * fetch step). Defaults to `"master"`.
   */
  baseBranch?: string;
  /**
   * Emit the `git fetch` step that makes the base branch available, and point
   * the reviewers at what it fetched. Defaults to `true`, because a pull-request
   * checkout is shallow and has no base to diff against.
   *
   * Set it to `false` when the build's review target fetches its own base — then
   * the workflow drops the step, and the reviewers use their own configured base
   * rather than the fetched `FETCH_HEAD`. Preferable where it applies: the same
   * `zuke review` then works locally, where no workflow step exists to run.
   */
  fetchBase?: boolean;
  /**
   * The pinned `step-security/harden-runner@<sha>` to harden the runner with.
   *
   * Supplying this — or {@link checkout} — renders the two separate steps
   * instead of the prelude action, because naming an action means those
   * specific actions were asked for. Leave both unset for the default, which
   * is the one action that does both and carries its own pin.
   */
  hardenRunner?: string;
  /**
   * The pinned `actions/checkout@<sha>` to check the repository out with.
   * Like {@link hardenRunner}, supplying it renders the separate steps.
   */
  checkout?: string;
  /**
   * Resolves each action's pinned reference by name, exactly as `cicd`'s own
   * option does.
   *
   * Supply it when the build sources pins from somewhere that stays current.
   * Without it the prelude action falls back to the reference baked into the
   * core this package resolved against — which is a release behind as soon as
   * the action is released again, and silently so: this file would name a
   * different commit from every other generated workflow in the repository,
   * and only a diff would show it.
   */
  pins?: CiPinResolver;
  /** Output path. Defaults to the host's conventional location. */
  path?: string;
  /** Workflow name shown in the host's UI. Defaults to `"AI Review"`. */
  name?: string;
  /** Per-job timeout in minutes. Defaults to 15. */
  timeoutMinutes?: number;
  /**
   * Repository secrets every review step receives as env vars of the same
   * name, beyond the reviewers' own keys and the host token — on the
   * pull-request job and, with a {@link command}, the command's review job
   * alike. The command's preflight job, which checks the commenter and is the
   * only job granted `actions: write`, never receives them. The case for it
   * is a GitHub App the build mints its `.commentToken(...)` from: the
   * Actions token may post a review and reply in its threads, but
   * GitHub refuses it the mutation that **resolves** a thread, so a review
   * that closes the threads it answers needs the App's token on the job that
   * answers most of them, the pull-request job. Name secrets here only for a
   * repository whose pull-request job you would hand them to: it executes the
   * pull request's own build, so everyone who can push a branch can read what
   * it holds. Secrets for the command's review job alone go on
   * {@link ReviewCommandSettings.secrets}.
   *
   * Each is the build's parameter — its env name is read off it, so a rename
   * follows — or, for a secret the build never reads itself, its plain name.
   */
  secrets?: readonly ReviewSecret[];
  /**
   * The harden-runner egress policy of the GitHub jobs. `"audit"` (the
   * default) records outbound connections; `"block"` drops everything outside
   * {@link allowedEndpoints}, which is what a job holding a credential worth
   * stealing should do — the App key {@link secrets} names, say. Each
   * reviewer's provider host is added to the allow-list automatically, so a
   * build lists only what its own launcher and module resolution reach.
   */
  egress?: "audit" | "block";
  /**
   * The `host:port` endpoints a `"block"` {@link egress} permits, on top of
   * every reviewer's provider host. For a Zuke launcher that is the Deno
   * download, JSR, and GitHub (`github.com`, `api.github.com`, and the
   * release-asset hosts the bootstrap fetches from). Ignored when auditing.
   */
  allowedEndpoints?: readonly string[];
  /**
   * Refine the job that runs the review on demand when a maintainer comments
   * a command on a pull request — any pull request, a fork's included. The
   * job is generated whenever a reviewer takes commands, with that reviewer's
   * mention, so this is only needed to change who may start a run, the
   * secrets the job holds, or the command text. GitHub only; see
   * {@link ReviewCommandSettings} for the job it adds and the gate it runs
   * behind.
   *
   * ```ts
   * aiReviewWorkflow({
   *   reviewers: [this.security],
   *   secrets: ["ZUKE_BUILD_APP_ID", "ZUKE_BUILD_APP_KEY"],
   *   egress: "block",
   *   allowedEndpoints: ["dl.deno.land:443", "jsr.io:443", "api.github.com:443"],
   *   command: (c) => c.text("@zuke-build review"),
   * });
   * ```
   */
  command?: Configure<ReviewCommandSettings>;
  /**
   * Which code the review a push starts runs — see {@link ReviewPushMode}.
   * Defaults to `"untrusted"`, the pull request's own checkout. GitHub only.
   *
   * `"trusted"` makes the push-started review the one that can approve. It
   * listens on `pull_request_target` (opened, synchronize, reopened,
   * ready_for_review) and runs only for a pull request whose head is a branch
   * of this repository. It checks out the base branch — never the pull
   * request's head — runs that build, and reviews the pull request as data
   * through `ZUKE_REVIEW_PR`, exactly as the command's review does; so
   * {@link fetchBase} and {@link baseBranch} do not apply to it. It holds the
   * command's secrets too, the App key `.approve(...)` needs included. A fork's
   * pull request gets no push review; a maintainer's command reviews it.
   *
   * It approves only when the command would admit both the pull request's
   * author and everyone who pushed to its branch: the same
   * {@link ReviewCommandSettings.role} and
   * {@link ReviewCommandSettings.users}, `"write"` without a command. For
   * anyone else, a bot included, the review still runs and reports, and the
   * approval waits for a command from someone the command admits.
   *
   * It also makes a command's review the newest-wins run: an admitted command
   * that arrives while a review of the pull request is running or queued
   * cancels that review instead of queueing a second model run behind it, and
   * a push still cancels whatever review is in flight. The commenter is
   * checked in a job of its own first, outside the concurrency group, so a
   * refused command cancels nothing.
   *
   * ```ts
   * aiReviewWorkflow({
   *   reviewers: [this.security],
   *   push: "trusted",
   *   command: (c) => c.secrets(this.appId, this.appKey),
   * });
   * ```
   */
  push?: ReviewPushMode;
}

/**
 * A branch or target name safe to interpolate into a generated shell command:
 * letters, digits, and `._/+-`. This forbids whitespace and every shell
 * metacharacter, so a value baked into a `git fetch …` or `./zuke …` line can
 * never broaden into a second command. Matches the characters git permits in a
 * ref name.
 */
const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._/+-]*$/;

/** Reject a branch/target name that isn't shell-safe, with a friendly error. */
function assertSafeRef(value: string, field: string): void {
  if (!SAFE_REF.test(value)) {
    throw new Error(
      `aiReviewWorkflow: ${field} ${JSON.stringify(value)} is not a valid ` +
        `branch/target name — use only letters, digits, and \`._/+-\` so it ` +
        `is safe to interpolate into the generated command.`,
    );
  }
}

/** A resolved {@link ReviewCommandSettings}: the command texts, its secrets, and its callers. */
interface ReviewCommand {
  /** The commands a comment may start with — the primary one first. */
  readonly texts: readonly string[];
  /** The secrets the command job's review step receives, by env name. */
  readonly secrets: readonly string[];
  /** The least role that may start a run. */
  readonly role: CommandRole;
  /** Logins admitted whatever their role. */
  readonly users: readonly string[];
}

/**
 * The commands the reviewers' mention implies — `<mention> review` and
 * `<mention> accept` — or none when no reviewer takes commands. Two reviewers
 * naming different mentions are refused: the panel each posts would promise a
 * command the job does not honour.
 */
function derivedCommands(reviewers: readonly Reviewer[]): string[] {
  const mentions = [
    ...new Set(
      reviewers
        .map((reviewer) => reviewer.mention_)
        .filter((mention): mention is string => mention !== undefined),
    ),
  ];
  if (mentions.length > 1) {
    throw new Error(
      `aiReviewWorkflow: the reviewers take commands under different ` +
        `mentions (${mentions.join(", ")}) — use one mention for all of them.`,
    );
  }
  const mention = mentions[0];
  return mention === undefined
    ? []
    : [`${mention} review`, `${mention} accept`];
}

/**
 * Resolve the command settings against the reviewers' derived commands,
 * rejecting a command that could break out of the expression it is quoted in,
 * a login that is not one, and a secret the host's syntax would not accept.
 */
function resolveCommand(
  configure: Configure<ReviewCommandSettings> | undefined,
  derived: readonly string[],
): ReviewCommand | undefined {
  const command = configure === undefined
    ? new ReviewCommandSettings()
    : configure(new ReviewCommandSettings());
  const texts = [
    ...(command.text_ !== undefined ? [command.text_] : derived),
    ...command.also_,
  ];
  if (texts.length === 0) {
    if (configure === undefined) return undefined;
    throw new Error(
      "aiReviewWorkflow: the command has no text — give one with .text(...), " +
        "or have a reviewer take commands with .discussion((d) => " +
        'd.commands("@your-bot")), which derives it.',
    );
  }
  for (const text of texts) {
    if (!SAFE_COMMAND.test(text)) {
      throw new Error(
        `aiReviewWorkflow: command ${JSON.stringify(text)} is not a valid ` +
          `comment command — use words of letters, digits and \`@/_.:-\` ` +
          `separated by single spaces, e.g. "@zuke-build review".`,
      );
    }
  }
  for (const login of command.users_) {
    if (!GITHUB_LOGIN.test(login)) {
      throw new Error(
        `aiReviewWorkflow: ${JSON.stringify(login)} is not a GitHub login.`,
      );
    }
  }
  return {
    texts,
    secrets: secretNames(command.secrets_),
    role: command.role_,
    users: command.users_,
  };
}

/**
 * The env names of the secrets a spec or a command names: a parameter's, read
 * off the parameter (an explicit `.env(...)`, else the name it was discovered
 * under), or the plain name. A parameter with neither is refused — it is one
 * the build never declared as a field, and the workflow cannot guess what the
 * repository calls it.
 */
function secretNames(secrets: readonly ReviewSecret[]): string[] {
  return secrets.map((secret) => {
    const name = typeof secret === "string" ? secret : envOf(secret);
    if (name === undefined) {
      throw new Error(
        `aiReviewWorkflow: parameter ${
          JSON.stringify(typeof secret === "string" ? secret : secret.name_)
        } has no env name — declare it as a field of the build, or give it ` +
          "one with .env(...).",
      );
    }
    if (!SECRET_NAME.test(name)) {
      throw new Error(
        `aiReviewWorkflow: secret ${JSON.stringify(name)} is not a valid ` +
          `secret name — letters, digits and underscores only.`,
      );
    }
    return name;
  });
}

/**
 * Each reviewer's effective key env var, whether any uses `.comment()`, and
 * the distinct providers they call — the hosts a blocking egress policy must
 * let through.
 */
function reviewerEnv(
  reviewers: readonly Reviewer[],
): {
  keyEnvs: string[];
  commentEnvs: string[];
  commentEnabled: boolean;
  providers: Provider[];
} {
  const keyEnvs: string[] = [];
  const commentEnvs: string[] = [];
  const providers: Provider[] = [];
  let commentEnabled = false;
  // A reviewer's fallback is a route like its primary: its provider's host
  // must be reachable and its key's secret mapped in, or the fallback fails
  // exactly when it is needed.
  const routes = reviewers.flatMap((reviewer) => [
    { provider: reviewer.provider_, key: reviewer.apiKey_ },
    {
      provider: reviewer.fallback_?.provider_,
      key: reviewer.fallback_?.apiKey_,
    },
  ]);
  for (const { provider, key } of routes) {
    if (provider !== undefined && !providers.includes(provider)) {
      providers.push(provider);
    }
    if (typeof key === "object") {
      const name = envOf(key);
      if (name !== undefined && !keyEnvs.includes(name)) keyEnvs.push(name);
    }
  }
  for (const reviewer of reviewers) {
    if (reviewer.commentEnabled_) {
      commentEnabled = true;
      const token = reviewer.commentToken_;
      if (typeof token === "object") {
        const name = envOf(token);
        if (name !== undefined && !commentEnvs.includes(name)) {
          commentEnvs.push(name);
        }
      }
    }
  }
  return { keyEnvs, commentEnvs, commentEnabled, providers };
}

/** GitHub-style secret reference, e.g. `${{ secrets.OPENAI_API_KEY }}`. */
function githubRef(name: string): string {
  return `\${{ secrets.${name} }}`;
}

/** Azure-style pipeline-variable reference, e.g. `$(OPENAI_API_KEY)`. */
function azureRef(name: string): string {
  return `$(${name})`;
}

/**
 * A {@link CiFile} subclass for the AI-review workflow. The pipeline is built
 * lazily on every `render()` so that reviewer fields whose parameters were
 * named by `discoverParameters` after construction are still picked up.
 */
class AiReviewWorkflow extends CiFile {
  readonly #spec: AiReviewWorkflowSpec;

  constructor(spec: AiReviewWorkflowSpec) {
    const host = spec.host ?? "github";
    super({
      provider: host,
      path: spec.path ?? DEFAULT_PATHS[host],
      pins: spec.pins,
    });
    // Both are interpolated into shell commands in the generated YAML; reject
    // anything that isn't a plain branch/target name up front.
    if (spec.baseBranch !== undefined) {
      assertSafeRef(spec.baseBranch, "baseBranch");
    }
    if (spec.target !== undefined) assertSafeRef(spec.target, "target");
    if (spec.push === "trusted" && host !== "github") {
      throw new Error(
        `aiReviewWorkflow: push: "trusted" is GitHub only — it runs on ` +
          `pull_request_target, which ${host} has no equivalent of.`,
      );
    }
    this.#spec = spec;
  }

  override render(): string {
    return generateCi(this.#pipeline(), this.provider);
  }

  /** Dispatch to the per-host pipeline builder. */
  #pipeline(): CiPipeline {
    switch (this.provider) {
      case "github":
        return this.#github();
      case "gitlab":
        return this.#gitlab();
      case "azure":
        return this.#azure();
      case "bitbucket":
        return this.#bitbucket();
    }
  }

  /**
   * The script step's `env:` block for a host whose secrets are not ambient:
   * every reviewer's API-key secret, plus the comment token — `defaultToken`
   * when no reviewer named one explicitly — plus whatever
   * {@link AiReviewWorkflowSpec.secrets} names. `ref` renders one secret
   * reference in the host's own syntax ({@link githubRef}, {@link azureRef}),
   * which is the only thing that differs between the two hosts needing the
   * block at all.
   */
  #secretEnv(
    reviewers: ReturnType<typeof reviewerEnv>,
    ref: (name: string) => string,
    defaultToken: string,
  ): Record<string, string> {
    const env: Record<string, string> = {};
    for (const name of reviewers.keyEnvs) env[name] = ref(name);
    if (reviewers.commentEnabled) {
      const tokens = reviewers.commentEnvs.length > 0
        ? reviewers.commentEnvs
        : [defaultToken];
      for (const name of tokens) env[name] = ref(name);
    }
    for (const name of secretNames(this.#spec.secrets ?? [])) {
      env[name] = ref(name);
    }
    return env;
  }

  /**
   * The GitHub jobs' hardening: the policy the spec asks for, and under
   * `"block"` the allow-list — the build's own endpoints first, then each
   * reviewer's provider host, which the generator adds so a policy that
   * blocks can never block the review itself. Under `"audit"` no list is
   * rendered, since the action ignores one.
   */
  #harden(): CiJob["harden"] {
    const egress = this.#spec.egress ?? "audit";
    if (egress !== "block") {
      return { egress, action: this.#spec.hardenRunner };
    }
    const providers = reviewerEnv(this.#spec.reviewers).providers;
    // A Set keeps the first occurrence of each, so the order is the build's
    // own endpoints, then the providers', then the CLI's download host.
    const allowedEndpoints = [
      ...new Set([
        ...(this.#spec.allowedEndpoints ?? []),
        ...providers.map((provider) => `${PROVIDER_HOSTS[provider]}:443`),
        ...(providers.some((provider) => CLI_PROVIDERS.has(provider))
          ? [CLAUDE_DOWNLOADS_ENDPOINT]
          : []),
      ]),
    ];
    return { egress, allowedEndpoints, action: this.#spec.hardenRunner };
  }

  /**
   * One GitHub job of this workflow: the prelude core renders, a job-level
   * timeout, the concurrency group the jobs that read and write the review's
   * state share, the `if:` that gates it, and only the write scopes it uses:
   * `pull-requests: write` when it posts, `actions: write` when it re-runs a
   * run. The jobs differ only in their {@link GithubJobShape}.
   */
  #githubJob(shape: GithubJobShape): CiJob {
    const {
      id,
      name,
      gate,
      steps,
      comments,
      group,
      actionsWrite = false,
      needs,
      outputs,
    } = shape;
    return {
      id,
      name,
      runsOn: "ubuntu-latest",
      ...(needs !== undefined ? { needs } : {}),
      if: `\${{ ${gate} }}`,
      // One run per pull request, shared by every job of this workflow and
      // declared on the job, not the workflow. Keyed on the pull request
      // rather than `github.ref`, which is the default branch for every
      // comment-started run. On the job because a skipped job never enters
      // its group, whereas a run whose jobs are all skipped still enters a
      // workflow-level one: the review's own comment, posted as an app, fires
      // `issue_comment` again, and that run — skipped by the bot check — would
      // otherwise cancel the review still posting it.
      //
      // Shared across the jobs because every run of the target reads the
      // state block from the reviewer's comment and writes it back; two runs
      // in flight at once each write the state they started from, and the
      // later post silently drops whatever the earlier run recorded. That
      // happened: a push run and a reply run overlapped, and the findings the
      // push run had just opened vanished from the state the reply run wrote
      // back, leaving their threads unanswerable. Only the push run cancels
      // what is in flight — a superseded head is not worth finishing, and a
      // reply or command run reads the same threads on the new head — while
      // a reply or command run queues behind whatever is running and starts
      // from the state it posted. With a trusted push review the command's
      // review cancels too, so a command never adds a second model run to a
      // pull request that already has one in flight; see `#trustedCommandJobs`.
      ...(group !== undefined
        ? {
          concurrency: {
            group: `ai-review-\${{ github.workflow }}-\${{ ${group.pull} }}`,
            cancelInProgress: group.cancelInProgress,
          },
        }
        : {}),
      // The write scope sits on the job that posts, not on the workflow: with
      // two jobs, a workflow-level write is broader than either needs, and
      // zizmor's excessive-permissions audit says so.
      ...(comments || actionsWrite
        ? {
          permissions: {
            ...(actionsWrite ? { actions: "write" } : {}),
            contents: "read",
            ...(comments ? { "pull-requests": "write" } : {}),
          },
        }
        : {}),
      ...(outputs !== undefined ? { outputs } : {}),
      timeoutMinutes: this.#spec.timeoutMinutes ?? DEFAULT_TIMEOUT_MINUTES,
      // Declared rather than built here, so the prelude is whatever core
      // renders for one — today a single `zuke-build/zuke` step that hardens
      // and checks out. Naming either action opts back out to the two separate
      // steps, which is what `hardenRunner` and `checkout` configure.
      //
      // This retires the trap this file used to carry. Its two SHAs were
      // constants inside a published package, so a generated workflow's pins
      // came from a release rather than from the file a bot edits: Dependabot
      // bumped ai-review.yml, the next regeneration wrote the stale constant
      // back, and the bump was silently reverted. That happened, and the
      // constant had to be hand-updated to match.
      harden: this.#harden(),
      checkout: { persistCredentials: false, action: this.#spec.checkout },
      // Resolved here rather than left to core, whose fallback is the reference
      // baked into the release this package resolved against — a release behind
      // as soon as the action is released again, and silently so: this file
      // would name a different commit from every other generated workflow, and
      // only a diff would show it.
      // Left alone when either action is named, so core applies its own rule:
      // naming one means those specific actions were asked for, and the prelude
      // that runs neither would discard a pin the caller chose.
      bootstrap: this.#spec.hardenRunner === undefined &&
          this.#spec.checkout === undefined
        ? { action: this.#spec.pins?.(ZUKE_ACTION) }
        : undefined,
      steps,
    };
  }

  /**
   * The gate of the command's first job. Every clause reads metadata GitHub
   * asserts, never the comment's text beyond its prefix: the comment is on a
   * pull request, its author is a human account, and the body starts with the
   * command. The bot check is what stops the review's own comments, posted
   * with an app token (which, unlike `GITHUB_TOKEN`, does trigger workflows),
   * from starting another run. Who may start one is decided by the reviewers
   * in-process, not here — see `callers.ts` for why the event's association
   * field is not in the gate.
   */
  static #commandGate(texts: readonly string[]): string {
    const starts = texts.map((text) =>
      `startsWith(github.event.comment.body, '${text}')`
    );
    return [
      "github.event_name == 'issue_comment'",
      "github.event.issue.pull_request",
      "github.event.comment.user.type != 'Bot'",
      starts.length === 1 ? starts[0] : `(${starts.join(" || ")})`,
    ].join(" && ");
  }

  /**
   * The step that decides who may start a review, before anything holds a
   * secret: the build's own preflight phase (the reviewers' `preflight`, see
   * `callers.ts`) runs with the job's `GITHUB_TOKEN` and the caller alone, and
   * executes no target. A refusal answers 😕 and fails this step only:
   * `continue-on-error` keeps a stranger's command from turning the run red,
   * and the review, the one with the keys, never starts. `rerun` turns on the
   * re-run of the pull request's own review (`hosts/github_rerun.ts`). The
   * logic is the build's, in code: the workflow only calls `./zuke`.
   */
  static #preflightStep(
    target: string,
    caller: Record<string, string>,
    rerun: boolean,
  ): NonNullable<CiJob["steps"]>[number] {
    return {
      id: CALLERS_STEP_ID,
      name: "Check the commenter may start a review",
      run: `./zuke ${target} --preflight`,
      continueOnError: true,
      env: {
        GITHUB_TOKEN: githubRef("GITHUB_TOKEN"),
        ...caller,
        ...(rerun ? { [REVIEW_RERUN_ENV]: "true" } : {}),
      },
    };
  }

  /**
   * The command flow when it cannot re-run the pull request's own review: one
   * job that checks the commenter, then reviews. Nothing in it re-runs a
   * workflow, so it holds no `actions: write`.
   */
  #commandJob(
    texts: readonly string[],
    target: string,
    caller: Record<string, string>,
    env: Record<string, string>,
    comments: boolean,
  ): CiJob {
    return this.#githubJob({
      ...COMMAND_JOB,
      gate: AiReviewWorkflow.#commandGate(texts),
      steps: [
        AiReviewWorkflow.#preflightStep(target, caller, false),
        reviewStep(
          target,
          env,
          CALLER_ADMITTED,
        ),
      ],
      comments,
      group: COMMAND_GROUP,
    });
  }

  /**
   * The first of a command's two jobs: it checks the commenter and hands the
   * review job its verdict. `shape` is what one flow's check has and the
   * other's does not; its outputs are added to the verdict.
   */
  #preflightJob(
    texts: readonly string[],
    comments: boolean,
    shape: Omit<GithubJobShape, "id" | "gate" | "comments" | "needs">,
  ): CiJob {
    return this.#githubJob({
      ...shape,
      id: PREFLIGHT_JOB_ID,
      gate: AiReviewWorkflow.#commandGate(texts),
      comments,
      outputs: {
        [ALLOWED_OUTPUT]: `\${{ ${CALLER_ADMITTED} }}`,
        ...shape.outputs,
      },
    });
  }

  /**
   * The second of a command's two jobs: it reviews, once
   * {@link #preflightJob} admitted the commenter, and not when the preflight
   * output `unless` names is `true`.
   */
  #admittedReviewJob(
    target: string,
    env: Record<string, string>,
    comments: boolean,
    { unless, group }: { unless?: string; group: ConcurrencyGroup },
  ): CiJob {
    const outputs = `needs.${PREFLIGHT_JOB_ID}.outputs`;
    const admitted = `${outputs}.${ALLOWED_OUTPUT} == 'true'`;
    return this.#githubJob({
      ...COMMAND_JOB,
      needs: [PREFLIGHT_JOB_ID],
      gate: unless === undefined
        ? admitted
        : `${admitted} && ${outputs}.${unless} != 'true'`,
      steps: [reviewStep(target, env)],
      comments,
      group,
    });
  }

  /**
   * The command flow in two jobs, because GitHub grants permissions per job,
   * not per step, and because a job enters its concurrency group before its
   * first step runs. The preflight job checks the commenter holding no secret
   * but `GITHUB_TOKEN`; the review job, which runs only when it admitted the
   * commenter, holds the reviewers' secrets. Secrets such as a GitHub App's
   * private key carry whatever the App's installations grant, which this
   * split cannot narrow.
   *
   * Here the command can re-run the pull request's own review: the preflight
   * job alone holds `actions: write`, which the re-run needs, and the review
   * job's workflow token has no `actions` scope. For a same-repository pull
   * request the preflight re-runs the pull request's own review, which puts
   * the verdict on the check the pull request shows, and hands back
   * `rerun=true` so the review job does not review it twice. A fork's pull
   * request is never re-run, so the review job reviews it. Both jobs share
   * the review's concurrency group, so a command waits behind a review in
   * flight and re-runs it once it has completed, instead of re-running a
   * finished run whose re-run would cancel the command's own review
   * mid-post. The re-run's job may cancel the preflight; that skips the
   * review job, and the re-run reviews.
   */
  #rerunCommandJobs(
    texts: readonly string[],
    target: string,
    caller: Record<string, string>,
    env: Record<string, string>,
    comments: boolean,
  ): CiJob[] {
    const rerun = `steps.${CALLERS_STEP_ID}.outputs.${RERUN_OUTPUT}`;
    return [
      this.#preflightJob(texts, comments, {
        name: "AI review on command: check and re-run",
        steps: [AiReviewWorkflow.#preflightStep(target, caller, true)],
        actionsWrite: true,
        group: COMMAND_GROUP,
        outputs: { [RERUN_OUTPUT]: `\${{ ${rerun} }}` },
      }),
      this.#admittedReviewJob(target, env, comments, {
        unless: RERUN_OUTPUT,
        group: COMMAND_GROUP,
      }),
    ];
  }

  /**
   * The command flow beside a trusted push review, in the same two jobs and
   * for the same reasons as {@link #rerunCommandJobs}. The push job is the
   * one that can approve, so there is nothing to re-run and the preflight
   * holds no `actions: write`. The preflight job stays out of the concurrency
   * group, so a refused commenter's run never touches it, and the review job
   * enters it newest-wins: an admitted command cancels a review of the pull
   * request that is running or queued instead of running a second one after
   * it.
   */
  #trustedCommandJobs(
    texts: readonly string[],
    target: string,
    caller: Record<string, string>,
    env: Record<string, string>,
    comments: boolean,
  ): CiJob[] {
    return [
      this.#preflightJob(texts, comments, {
        name: "AI review on command: check",
        steps: [AiReviewWorkflow.#preflightStep(target, caller, false)],
      }),
      this.#admittedReviewJob(target, env, comments, {
        group: NEWEST_COMMAND_GROUP,
      }),
    ];
  }

  /**
   * The job a push starts by default: a `pull_request` job that runs the pull
   * request's own checkout, fork-gated, diffing against the base it fetches.
   */
  #untrustedPushJob(
    target: string,
    env: Record<string, string>,
    comments: boolean,
  ): CiJob {
    const baseBranch = this.#spec.baseBranch ?? DEFAULT_BASE_BRANCH;
    // Only when this workflow is the thing that fetched the base: pointing the
    // reviewers at FETCH_HEAD would otherwise override a base the build resolves
    // for itself.
    const fetchBase = this.#spec.fetchBase ?? true;
    // Fork PRs must never see the secrets (pwn-request); they also receive
    // no secrets, so the reviewers would skip there anyway. The event check
    // matters once the command job shares the workflow: a comment event has
    // no `pull_request` payload, and a missing field compares as `false`
    // would — so it is stated rather than relied on.
    return this.#githubJob({
      ...PUSH_JOB,
      gate: pushGate("pull_request"),
      steps: [
        ...(fetchBase
          ? [{
            name: "Fetch the base branch",
            run: `git fetch --no-tags --depth=1 origin ${baseBranch}`,
          }]
          : []),
        reviewStep(
          target,
          fetchBase ? { ...env, ZUKE_REVIEW_BASE: "FETCH_HEAD" } : env,
        ),
      ],
      comments,
      group: PUSH_GROUP,
    });
  }

  /**
   * The job a push starts with `push: "trusted"`: a `pull_request_target` job
   * that runs the base branch's checkout and reviews the pull request as
   * data through `ZUKE_REVIEW_PR`, with `env` — the command's secrets
   * included, so it can approve. `admitted` is who the command admits: the
   * reviewers hold the approval unless it admits the pull request's author and
   * everyone who pushed its branch (`mayApproveOnPush` in `callers.ts`).
   */
  #trustedPushJob(
    target: string,
    env: Record<string, string>,
    admitted: Record<string, string>,
    comments: boolean,
  ): CiJob {
    // No base fetch and no `ZUKE_REVIEW_BASE`, as for the command: the
    // reviewers fetch the pull request's merge and diff it against its first
    // parent. The number is GitHub's, from the event, and reaches the build as
    // env. The head-repository gate keeps a fork's pull request out:
    // `pull_request_target` would hand it the secrets.
    return this.#githubJob({
      ...PUSH_JOB,
      gate: pushGate("pull_request_target"),
      steps: [
        reviewStep(target, {
          ...env,
          [REVIEW_PR_ENV]: "${{ github.event.pull_request.number }}",
          [REVIEW_AUTHOR_ENV]: "${{ github.event.pull_request.user.login }}",
          [REVIEW_BRANCH_ENV]: "${{ github.event.pull_request.head.ref }}",
          ...admitted,
        }),
      ],
      comments,
      group: PUSH_GROUP,
    });
  }

  /**
   * GitHub: a fork-gated PR workflow with harden-runner + pinned checkout —
   * plus, with a command, the on-demand job it starts. With a trusted push
   * the push job runs on `pull_request_target` instead (see
   * {@link AiReviewWorkflowSpec.push}).
   */
  #github(): CiPipeline {
    const target = this.#spec.target ?? DEFAULT_TARGET;
    const trusted = this.#spec.push === "trusted";
    const reviewers = reviewerEnv(this.#spec.reviewers);
    const env = this.#secretEnv(reviewers, githubRef, "GITHUB_TOKEN");
    const command = resolveCommand(
      this.#spec.command,
      derivedCommands(this.#spec.reviewers),
    );
    // What the command's review holds beyond the push job's: its own
    // secrets. A trusted push job holds them too, so it can approve.
    const commandSecrets: Record<string, string> = { ...env };
    for (const name of command?.secrets ?? []) {
      commandSecrets[name] = githubRef(name);
    }
    // Who the command admits, by role or by name: this file's own constants.
    // Without a command neither is set, and the build applies the default role.
    const admitted: Record<string, string> = command === undefined ? {} : {
      [REVIEW_ROLE_ENV]: command.role,
      ...(command.users.length > 0
        ? { [REVIEW_USERS_ENV]: command.users.join(",") }
        : {}),
    };
    const jobs = [
      trusted
        ? this.#trustedPushJob(
          target,
          commandSecrets,
          admitted,
          reviewers.commentEnabled,
        )
        : this.#untrustedPushJob(target, env, reviewers.commentEnabled),
    ];
    if (command !== undefined) {
      // No base fetch and no `ZUKE_REVIEW_BASE`: the reviewers fetch the pull
      // request `ZUKE_REVIEW_PR` names and diff its merge against the base it
      // was merged onto, which needs nothing from the checkout but a remote.
      // Who asked, and who may: the login reaches the build as env, never
      // interpolated into a script; the role and the logins are this file's
      // own constants.
      const caller: Record<string, string> = {
        [REVIEW_PR_ENV]: "${{ github.event.issue.number }}",
        [REVIEW_COMMENT_ENV]: "${{ github.event.comment.id }}",
        [REVIEW_ACTOR_ENV]: "${{ github.event.comment.user.login }}",
        ...admitted,
      };
      const commandEnv: Record<string, string> = {
        ...commandSecrets,
        ...caller,
      };
      // The re-run runs the push job, which never holds a secret given to the
      // command alone (the App credentials that let the command resolve
      // threads, for one): re-running it would drop what the command's own
      // review applies. So the re-run is only generated when the push job
      // holds every secret the command adds — and never for a trusted push
      // job, which is not a `pull_request` run the re-run could find, and
      // which already reviews with the command's secrets.
      const canRerun = !trusted &&
        command.secrets.every((name) => name in env);
      const args = [
        command.texts,
        target,
        caller,
        commandEnv,
        reviewers.commentEnabled,
      ] as const;
      jobs.push(
        ...(trusted
          ? this.#trustedCommandJobs(...args)
          : canRerun
          ? this.#rerunCommandJobs(...args)
          : [this.#commandJob(...args)]),
      );
    }
    return {
      name: this.#spec.name ?? DEFAULT_NAME,
      triggers: {
        ...(trusted
          ? {
            pullRequestTarget: [], // every base branch
            pullRequestTargetTypes: TRUSTED_PUSH_TYPES,
          }
          : { pullRequest: [] }), // every branch
        ...(command !== undefined ? { issueComment: ["created"] } : {}),
      },
      permissions: { contents: "read" },
      // No workflow-level concurrency: each job carries its own, see
      // `#githubJob` for why.
      jobs,
    };
  }

  /**
   * GitLab: a merge-request-only job snippet. Variables defined in the
   * project's CI settings flow into the job automatically — the YAML doesn't
   * need an `env:` block. Include from `.gitlab-ci.yml` via
   * `include: { local: '.gitlab/ai-review.gitlab-ci.yml' }`.
   */
  #gitlab(): CiPipeline {
    const target = this.#spec.target ?? DEFAULT_TARGET;
    return {
      name: this.#spec.name ?? DEFAULT_NAME,
      triggers: { pullRequest: [] }, // MR-only via workflow rules
      jobs: [{
        ...PUSH_JOB,
        runsOn: REVIEW_IMAGE,
        timeoutMinutes: this.#spec.timeoutMinutes ?? DEFAULT_TIMEOUT_MINUTES,
        steps: [
          reviewStep(target),
        ],
      }],
    };
  }

  /**
   * Bitbucket Pipelines: a `bitbucket-pipelines.yml` whose `pull-requests`
   * section runs the review on the Node image. Like GitLab, repository and
   * workspace variables flow into the step as env automatically, so no `env:`
   * block is emitted — set the API keys and `BITBUCKET_TOKEN` in repository
   * settings. Bitbucket has no `include`, so this must live at the repo root.
   */
  #bitbucket(): CiPipeline {
    const target = this.#spec.target ?? DEFAULT_TARGET;
    return {
      name: this.#spec.name ?? DEFAULT_NAME,
      triggers: { pullRequest: [] }, // every branch's PRs
      jobs: [{
        ...PUSH_JOB,
        runsOn: REVIEW_IMAGE,
        timeoutMinutes: this.#spec.timeoutMinutes ?? DEFAULT_TIMEOUT_MINUTES,
        steps: [
          reviewStep(target),
        ],
      }],
    };
  }

  /**
   * Azure Pipelines: a PR-only job snippet. Pipeline secrets are NOT exposed
   * as env vars by default, so each reviewer's key env var is wired into the
   * script step's `env:` block as `$(NAME)`. Use as a template from your main
   * pipeline.
   */
  #azure(): CiPipeline {
    const target = this.#spec.target ?? DEFAULT_TARGET;
    const env = this.#secretEnv(
      reviewerEnv(this.#spec.reviewers),
      azureRef,
      "SYSTEM_ACCESSTOKEN",
    );
    return {
      name: this.#spec.name ?? DEFAULT_NAME,
      triggers: { pullRequest: [] }, // every branch
      jobs: [{
        ...PUSH_JOB,
        runsOn: "ubuntu-latest",
        timeoutMinutes: this.#spec.timeoutMinutes ?? DEFAULT_TIMEOUT_MINUTES,
        steps: [
          reviewStep(target, env),
        ],
      }],
    };
  }
}

/**
 * Declare a generated AI-review workflow on the build. The returned
 * {@link CiFile} is automatically discovered by `discoverCiFiles` and kept on
 * disk by `syncCiFiles`. Default `host: "github"`; pass `"gitlab"` or
 * `"azure"` to target those hosts.
 *
 * ```ts
 * class Pipeline extends Build {
 *   openaiKey = parameter("OpenAI key").secret().env("OPENAI_API_KEY");
 *   review = securityReviewer((r) =>
 *     r.provider("openai").apiKey(this.openaiKey).comment()
 *   );
 *   reviewTarget = target().validateBefore(this.review).executes(() => {});
 *   ghWorkflow = aiReviewWorkflow({ reviewers: [this.review] });
 *   glWorkflow = aiReviewWorkflow({ host: "gitlab", reviewers: [this.review] });
 * }
 * ```
 */
export function aiReviewWorkflow(spec: AiReviewWorkflowSpec): CiFile {
  return new AiReviewWorkflow(spec);
}
