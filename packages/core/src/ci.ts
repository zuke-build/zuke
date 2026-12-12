// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Generate CI pipeline configuration from a single typed, provider-agnostic
 * model. Describe the pipeline once as a {@link CiPipeline} — triggers, jobs,
 * an optional matrix, and steps — then render it for GitHub Actions, GitLab CI,
 * or Azure Pipelines with {@link generateCi}.
 *
 * ```ts
 * import { generateCi } from "@zuke/core";
 *
 * const pipeline = {
 *   name: "CI",
 *   triggers: { push: ["main"], pullRequest: ["main"] },
 *   jobs: [{
 *     id: "test",
 *     matrix: { os: ["ubuntu-latest", "macos-latest"] },
 *     steps: [
 *       { uses: "denoland/setup-deno@v2" },
 *       { name: "Test", run: "deno task ci" },
 *     ],
 *   }],
 * };
 * await Deno.writeTextFile(".github/workflows/ci.yml", generateCi(pipeline, "github"));
 * ```
 *
 * The model is intentionally a portable subset. A `run` step (a shell command)
 * maps to every provider; a `uses` step (a GitHub Action) only renders for
 * GitHub and is skipped elsewhere, since GitLab and Azure check out the repo
 * automatically and have no Action equivalent. `runsOn` is interpreted per
 * provider (a runner label, a Docker image, or a `vmImage`).
 *
 * @module
 */

import { annotated, toYaml, type YamlValue } from "./yaml.ts";
import { readTextOrNull, writeTextEnsuringDir } from "./internal.ts";
import { type Build, discoverTargets, forEachField } from "./build.ts";
import { TargetBuilder } from "./target.ts";
import {
  type CiMatrixAxes,
  type CiMatrixRow,
  expandMatrix,
  hasMatrix,
  isSparse,
  type MatrixSpec,
} from "./ci_matrix.ts";
import {
  anyScheduleNeedsGuard,
  guardShell,
  type ScheduleEntry,
  scheduleNeedsGuard,
  utcCronsFor,
} from "./ci_schedule.ts";

/** The CI providers {@link generateCi} can target. */
export type CiProvider = "github" | "gitlab" | "azure" | "bitbucket";

/**
 * A pinned action reference, and the version its commit corresponds to.
 *
 * The version is emitted as a trailing `# v1.2.3` comment, which is not
 * decoration: Dependabot reads it to know which version a pinned SHA is, and
 * rewrites both together when it bumps. A generated workflow that dropped it
 * would leave automated bumps with no version to track.
 */
export interface CiActionRef {
  /** The pinned reference, `owner/repo@<sha>`. */
  ref: string;
  /** The version the SHA corresponds to, e.g. `v7.0.1`. */
  version?: string;
}

/** A step's `uses:` value — a bare reference, or one carrying its version. */
export type CiUses = string | CiActionRef;

/** Render a `uses:` value, attaching the version comment when there is one. */
function usesValue(uses: CiUses): YamlValue {
  if (typeof uses === "string") return uses;
  return uses.version === undefined
    ? uses.ref
    : annotated(uses.ref, uses.version);
}

/** A single step in a job. */
export interface CiStep {
  /** Human-readable step name. */
  name?: string;
  /**
   * A stable identifier for the step, so later steps can read its outputs
   * (`${{ steps.<id>.outputs.x }}`). GitHub only.
   */
  id?: string;
  /**
   * A condition gating this step — a raw provider expression, e.g.
   * `runner.os == 'Windows'` or `always()`. GitHub only.
   */
  if?: string;
  /**
   * The shell to run `run` with (`bash`, `pwsh`, `sh`, …). Omit for the runner's
   * default, which differs per OS. GitHub only.
   */
  shell?: string;
  /** Continue the job even when this step fails (`continue-on-error`). GitHub only. */
  continueOnError?: boolean;
  /** A shell command to run. Portable across all providers. */
  run?: string;
  /**
   * A GitHub Action reference (e.g. `actions/checkout@v4`). Rendered only for
   * GitHub; skipped for GitLab and Azure.
   */
  uses?: CiUses;
  /** Inputs for a {@link uses} Action (GitHub only). */
  with?: Record<string, string>;
  /**
   * Environment variables for this step. Rendered as `env:` on GitHub Actions
   * and on Azure Pipelines `script` steps; ignored on GitLab (which sources
   * variables from project settings, not the job YAML).
   */
  env?: Record<string, string>;
}

/**
 * Runner hardening, emitted as a `step-security/harden-runner` step before
 * anything else in the job.
 *
 * This cannot move into the build: the point of the step is to install an egress
 * control *before* build code runs, so a build that set it up itself would be
 * the very code it is meant to contain. Generating it is the next best thing —
 * the policy is declared in one place, in code, next to the job it protects.
 *
 * The pinned {@link action} reference is required rather than defaulted. A
 * default would mean either a floating tag (which supply-chain scanners reject
 * as an unpinned use) or a commit SHA baked into `@zuke/core` that goes stale
 * between releases. Passing it makes the pin the caller's — and lets a build
 * source it from wherever its bumps are automated.
 */
export interface CiHardenRunner {
  /**
   * The pinned action reference, e.g. `step-security/harden-runner@<sha>`.
   * Omit it when the file supplies a {@link CiFileSpec.pins} resolver, which is
   * the better arrangement: the SHA is then stated once for the repository
   * rather than at every use.
   */
  action?: CiUses;
  /**
   * `"audit"` records outbound connections; `"block"` drops everything outside
   * {@link allowedEndpoints}. Defaults to `"audit"` — the safe choice for a job
   * with no secrets, where a false block would be worse than an unrecorded call.
   */
  egress?: "audit" | "block";
  /**
   * The hosts a `"block"` policy permits, as `host:port`. Ignored when auditing.
   * Every entry should be traceable to something the build actually reaches.
   */
  allowedEndpoints?: string[];
  /** The step name. Defaults to `"Harden the runner"`. */
  name?: string;
}

/**
 * The repository checkout, emitted as an `actions/checkout` step after any
 * {@link CiHardenRunner} and before the job's own steps. Like hardening, the
 * pinned {@link action} reference is required.
 */
export interface CiCheckout {
  /** The pinned action reference. Omit it when the file supplies a `pins` resolver. */
  action?: CiUses;
  /**
   * Keep the token in git config so a later step can push. Defaults to `false`:
   * a job that does not push should not leave a credential behind.
   */
  persistCredentials?: boolean;
  /** The ref to check out. Defaults to the one that triggered the run. */
  ref?: string;
  /**
   * How much history to fetch. `0` means the full history — needed by anything
   * that walks past commits, such as a secret scan.
   */
  fetchDepth?: number;
  /** The step name. Defaults to `"Checkout"`. */
  name?: string;
}

/**
 * The single step every GitHub job starts with: the `zuke-build/zuke` composite
 * action, which hardens the runner, checks the repository out, and installs
 * Deno if asked — the three steps a Zuke job used to spell out separately.
 *
 * It is the default because those three are not three decisions. They are one
 * prelude whose parts only work in one order, and writing them out three times
 * per workflow meant three pinned SHAs to keep current in every generated file
 * rather than one, inside an action that is itself versioned and tested.
 *
 * The {@link CiHardenRunner} and {@link CiCheckout} options are still how a job
 * configures it — they become the action's inputs. What changes is how many
 * steps that renders, not what a build declares. A job that opts out of either
 * with `harden: false` or `checkout: false` falls back to the separate steps,
 * since one action cannot do half of itself.
 */
export interface CiBootstrap {
  /**
   * The pinned action reference. Defaults to the release this version of Zuke
   * was built against, or to whatever a `pins` resolver returns for
   * {@link ZUKE_ACTION} — which is the form to prefer, because a pin baked into
   * a published package goes stale between releases and a bot's bump to the
   * generated file would be reverted by the next regeneration.
   */
  action?: CiUses;
  /**
   * Install this Deno version, for a job that runs `deno` directly rather than
   * through the `./zuke` launcher (which bootstraps its own).
   */
  denoVersion?: string;
  /**
   * Install this Node version, for a build whose `zuke.json` says
   * `"runtime": "node"` and a job that runs `node` or `npm` directly rather
   * than through the `./zuke` launcher (which bootstraps its own).
   */
  nodeVersion?: string;
  /**
   * Expose the GitHub Actions cache to the build, so `envCacheStore` shares
   * target outputs through it with no further configuration. The runner hands
   * the cache service's token and URL to JavaScript actions only; this has the
   * action export them to the job.
   */
  actionsCache?: boolean;
  /** The step name. Defaults to `"Harden and check out with Zuke"`. */
  name?: string;
}

/** A job: a named unit of work with steps, optionally fanned out by a matrix. */
export interface CiJob {
  /** Stable identifier, used as the job key and as a dependency target. Defaults to `"build"`. */
  id?: string;
  /** Human-readable job name. */
  name?: string;
  /**
   * The runner. Interpreted per provider: a GitHub runner label and Azure
   * `vmImage` (default `ubuntu-latest`), or a GitLab Docker image (runner
   * default when omitted). Ignored on GitHub when every matrix combination
   * sets `os`, which then picks the runner.
   */
  runsOn?: string;
  /** Other jobs (by {@link id}) that must finish before this one. */
  needs?: string[];
  /** A build matrix: each key fans out over its values. */
  matrix?: CiMatrixAxes;
  /**
   * Matrix rows to add — GitHub's `matrix.include`. A row that agrees with an
   * axis combination on every axis it names extends that combination with its
   * other keys; a row that fits none becomes a combination of its own. With no
   * {@link matrix} at all, the rows *are* the matrix — the way to run exactly
   * the combinations you list (four Node lines on Ubuntu plus one on macOS)
   * rather than every pairing of two axes.
   *
   * Rendered natively on GitHub. GitLab and Azure receive the expanded
   * combinations, so each provider runs the same jobs; Bitbucket has no matrix.
   */
  matrixInclude?: CiMatrixRow[];
  /**
   * Axis combinations to remove — GitHub's `matrix.exclude`. Each row is a
   * partial match over the {@link matrix} axes (`{ os: "windows-latest" }`
   * drops every Windows combination), and naming a key that is not an axis is
   * an error. Applied before {@link matrixInclude}, as on GitHub.
   */
  matrixExclude?: CiMatrixRow[];
  /**
   * Let the other matrix legs finish when one fails (`fail-fast: false`). Default
   * GitHub behaviour cancels them, which hides whether a failure is
   * platform-specific — the thing a cross-OS matrix exists to answer.
   */
  failFast?: boolean;
  /**
   * The token permissions this job's `GITHUB_TOKEN` carries. Set it per job
   * rather than pipeline-wide so a job holds only what it needs — the isolation
   * that lets one job push commits while another only reads. GitHub only.
   */
  permissions?: Record<string, string>;
  /**
   * Harden the runner before this job's steps. Overrides
   * {@link CiPipeline.harden}; pass `false` to opt this job out of a
   * pipeline-wide default.
   */
  harden?: CiHardenRunner | false;
  /**
   * Check the repository out before this job's steps. Overrides
   * {@link CiPipeline.checkout}; pass `false` to opt out.
   */
  checkout?: CiCheckout | false;
  /**
   * The prelude action for this job. Overrides {@link CiPipeline.bootstrap};
   * pass `false` to render hardening and checkout as separate steps instead.
   */
  bootstrap?: CiBootstrap | false;
  /** Environment variables for the job. */
  env?: Record<string, string>;
  /**
   * The deployment environment the job runs in: a name, or a name and the URL
   * the deployment is reachable at (often an expression such as
   * `${{ steps.deployment.outputs.page_url }}`, rendered verbatim). Not to be
   * confused with {@link env}: an environment is what the provider's
   * protection rules, required reviewers and environment-scoped secrets attach
   * to, and a GitHub Pages deployment needs one.
   *
   * Declaring it grants nothing on its own — the provider still enforces the
   * environment's rules. Rendered on GitHub and GitLab, whose `environment:`
   * takes the same name and URL. Azure (whose environments belong to a
   * separate deployment-job form) and Bitbucket refuse it with an error rather
   * than drop it, because a job silently stripped of its environment would
   * also be stripped of the approval gate guarding it.
   */
  environment?: string | CiEnvironment;
  /**
   * Values this job hands to the jobs that `needs` it — GitHub's job
   * `outputs:`, keyed by output name, each usually a step output expression
   * (`${{ steps.deployment.outputs.page_url }}`). A consumer reads one as
   * `${{ needs.<job>.outputs.<name> }}`. Expressions are rendered verbatim.
   * GitHub only: the other providers have no job outputs, so they refuse it
   * with an error rather than render a pipeline whose consumers read nothing.
   */
  outputs?: Record<string, string>;
  /**
   * A condition gating the job. A raw provider expression: GitHub `if:`, Azure
   * `condition:`. Ignored on GitLab. Use it to e.g. skip forked pull requests.
   */
  if?: string;
  /** Fail the job if it runs longer than this many minutes. */
  timeoutMinutes?: number;
  /**
   * A concurrency group for this job alone (GitHub only), as opposed to the
   * pipeline-level {@link CiPipeline.concurrency}. A job the `if:` skips never
   * enters its group, whereas a run whose every job is skipped still enters the
   * pipeline's — and, with `cancelInProgress`, cancels the run it shares the
   * group with. Use it when a trigger can fire runs that do no work.
   */
  concurrency?: CiConcurrency;
  /** The steps to run, in order. Defaults to a single step that runs the build. */
  steps?: CiStep[];
}

/**
 * A deployment environment a job runs in, by name and optionally the URL the
 * deployment is reachable at. See {@link CiJob.environment}.
 */
export interface CiEnvironment {
  /** The environment's name, as the repository's settings define it. */
  name: string;
  /**
   * The deployment's URL, shown on the run and the environment page. A literal
   * or a provider expression; rendered verbatim either way.
   */
  url?: string;
}

/**
 * Narrow a trigger to the changed files that matter: run only when a changed
 * file matches one of `paths`, or skip when every changed file matches one of
 * `pathsIgnore`. Exactly one of the two, as GitHub requires; the patterns are
 * passed through in the provider's own glob syntax.
 *
 * Mind required status checks: a workflow the filter skips never reports, so a
 * check it would have produced stays pending and blocks the merge. Filter
 * workflows whose checks are not required, or decide inside the run instead.
 */
export type CiPathFilter =
  | { paths: string[]; pathsIgnore?: never }
  | { pathsIgnore: string[]; paths?: never };

/** When the pipeline runs. */
export interface CiTriggers {
  /**
   * Branches whose pushes trigger the pipeline. An empty array means every
   * branch (no filter); omit the field to disable the push trigger.
   */
  push?: string[];
  /**
   * Branches whose pull/merge requests trigger the pipeline. An empty array
   * means every branch (no filter); omit the field to disable the trigger.
   */
  pullRequest?: string[];
  /**
   * Run the {@link push} trigger only for pushes that change these paths (see
   * {@link CiPathFilter}). Requires {@link push}. Rendered as `paths` /
   * `paths-ignore` on GitHub, `trigger.paths` on Azure and a `changes:` rule on
   * GitLab, which can express `paths` but not `pathsIgnore`; Bitbucket has no
   * trigger-level path filter, so a filter for either of those is an error
   * rather than a pipeline that runs on every change.
   */
  pushPaths?: CiPathFilter;
  /**
   * Run the {@link pullRequest} trigger only for pull/merge requests that change
   * these paths (see {@link CiPathFilter}). Requires {@link pullRequest}.
   * Provider support as for {@link pushPaths}.
   */
  pullRequestPaths?: CiPathFilter;
  /**
   * Which pull-request activity types fire the pipeline, on top of the branch
   * filter — GitHub's default is `opened`, `synchronize`, `reopened`. Add
   * `edited` when a gate reads the pull request's own description, since editing
   * it changes what a check should see without pushing a commit. GitHub only.
   */
  pullRequestTypes?: string[];
  /**
   * Base branches whose pull requests trigger the pipeline through
   * `pull_request_target`: the run uses the **base** branch's workflow and
   * checkout, never the pull request's, and holds the repository's secrets —
   * for a fork's pull request too. A job behind it must never execute the pull
   * request's code; read it as data, and gate the job on the head repository
   * when it must not run for forks. An empty array means every branch; omit
   * the field to disable the trigger. GitHub only.
   */
  pullRequestTarget?: string[];
  /**
   * Which pull-request activity types fire the {@link pullRequestTarget}
   * trigger — GitHub's default is `opened`, `synchronize`, `reopened`. GitHub
   * only.
   */
  pullRequestTargetTypes?: string[];
  /** Allow manual runs (workflow dispatch / web). */
  manual?: boolean;
  /**
   * Run when a comment is created, edited, or deleted on an issue or a pull
   * request (`issue_comment`), filtered to these activity types — an empty
   * array means every type. A comment on a pull request arrives as an issue
   * comment too, which is what lets a maintainer's comment start a job; the job
   * runs on the default branch, so its `if:` must decide who may start it.
   * GitHub only.
   */
  issueComment?: string[];
  /**
   * Run when a branch protection rule is created, edited, or deleted
   * (`branch_protection_rule`) — a supply-chain scan wants to re-score when the
   * repository's own protections change. GitHub only.
   */
  branchProtectionRule?: boolean;
  /**
   * Timezone-aware scheduled runs. Each entry is a 5-field cron in an optional
   * IANA timezone (`{ cron: "30 9 * * 1-5", tz: "Europe/Sofia" }`). Fully
   * supported on **GitHub** (compiled to UTC crons, with a generated guard step
   * for daylight-saving zones) and **Azure** (native `schedules:`, UTC/fixed
   * offset only); **ignored** on GitLab and Bitbucket, whose schedules are
   * configured in the provider UI, not in-file. See {@link "./ci_schedule.ts"}.
   */
  schedule?: ScheduleEntry[];
}

/** A concurrency group: at most one run per group, optionally cancelling the prior one. */
export interface CiConcurrency {
  /** The group key (often interpolated, e.g. `ci-${{ github.ref }}`). */
  group: string;
  /** Cancel an in-progress run in the same group when a new one starts. */
  cancelInProgress?: boolean;
}

/** A complete, provider-agnostic CI pipeline. */
export interface CiPipeline {
  /** The pipeline name. Defaults to `"CI"`. */
  name?: string;
  /**
   * When it runs. Defaults to push and pull request on `main`; pass an empty
   * object (`{}`) for a pipeline triggered only by external means.
   */
  triggers?: CiTriggers;
  /**
   * Workflow-level token permissions (GitHub only), e.g.
   * `{ contents: "read", "pull-requests": "write" }`. Ignored elsewhere.
   *
   * Defaults to `{ contents: "read" }` — least privilege, and what a workflow
   * that only reads the repository needs. A job that needs more declares it, so
   * the wider scope sits next to the job that justifies it. Pass `{}` for no
   * permissions at all, which is stricter than the default rather than absent.
   */
  permissions?: Record<string, string>;
  /** Limit concurrent runs (GitHub only). Ignored elsewhere. */
  concurrency?: CiConcurrency;
  /**
   * Harden every job's runner, unless a job overrides it or opts out with
   * `harden: false`. Declared once here rather than repeated per job, since the
   * policy is usually uniform across a workflow. GitHub only.
   */
  harden?: CiHardenRunner;
  /**
   * Check the repository out in every job, unless a job overrides it or opts out
   * with `checkout: false`. GitHub only.
   */
  checkout?: CiCheckout;
  /**
   * The prelude action every job starts with, unless a job says otherwise with
   * `bootstrap: false`. Defaults to the `zuke-build/zuke` action; see
   * {@link CiBootstrap}. GitHub only.
   */
  bootstrap?: CiBootstrap | false;
  /** The jobs to run. Defaults to a single `build` job that runs the build. */
  jobs?: CiJob[];
}

/** The default runner image used when a job does not set {@link CiJob.runsOn}. */
const DEFAULT_RUNNER = "ubuntu-latest";

/**
 * Least-privilege workflow permissions: read the repository, nothing more. A job
 * that needs to write declares it, so the wider scope is stated where it is used.
 */
const DEFAULT_PERMISSIONS: Record<string, string> = { contents: "read" };

/** The default pipeline name. */
const DEFAULT_NAME = "CI";

/** The default job id when one is not given. */
const DEFAULT_JOB_ID = "build";

/** A job's id, or the default one when it declares none. */
function jobKey(job: CiJob): string {
  return job.id ?? DEFAULT_JOB_ID;
}

/** The id of the generated GitHub job that guards a DST-zone schedule. */
const GUARD_JOB_ID = "zuke-schedule-guard";

/** The GitHub expression that is true when the guard job cleared this run. */
const GUARD_OUTPUT_EXPR = `needs.${GUARD_JOB_ID}.outputs.run == 'true'`;

/** Strip a `${{ … }}` wrapper from a raw GitHub expression, if present. */
function unwrapExpr(expr: string): string {
  const match = /^\$\{\{\s*([\s\S]*?)\s*\}\}$/.exec(expr.trim());
  return match !== null ? match[1] : expr;
}

/** A job `if:` that ANDs the schedule guard onto any existing condition. */
function guardedIf(existing: string | undefined): string {
  const open = "${{ ";
  const close = " }}";
  if (existing === undefined) return `${open}${GUARD_OUTPUT_EXPR}${close}`;
  return `${open}(${unwrapExpr(existing)}) && (${GUARD_OUTPUT_EXPR})${close}`;
}

/** Default triggers: push and pull request on `main`. */
const DEFAULT_TRIGGERS: CiTriggers = { push: ["main"], pullRequest: ["main"] };

/**
 * The default step: run the build through the `./zuke` launcher, which
 * bootstraps Deno itself — so a single step needs no separate setup.
 */
const DEFAULT_STEPS: CiStep[] = [{ name: "Build", run: "./zuke" }];

/** The default jobs: a single `build` job running the default steps. */
const DEFAULT_JOBS: CiJob[] = [{ steps: DEFAULT_STEPS }];

/** The conventional output path for each provider. */
const DEFAULT_PATHS: Record<CiProvider, string> = {
  github: ".github/workflows/ci.yml",
  gitlab: ".gitlab-ci.yml",
  azure: "azure-pipelines.yml",
  bitbucket: "bitbucket-pipelines.yml",
};

/** Collect the shell commands of a job's `run` steps, in order. */
function runCommands(steps: CiStep[]): string[] {
  const commands: string[] = [];
  for (const step of steps) {
    if (step.run !== undefined) commands.push(step.run);
  }
  return commands;
}

/** A validated {@link CiPathFilter}: its patterns, and which way they cut. */
interface PathPatterns {
  /** True for `pathsIgnore`, false for `paths`. */
  ignore: boolean;
  /** The glob patterns, verbatim. */
  patterns: string[];
}

/**
 * Validate the path filter on one trigger event, for every provider alike: it
 * needs the event it narrows, exactly one of its two lists, and at least one
 * pattern. A filter on an event that is off would otherwise vanish without a
 * trace, and an empty list means different things to different providers.
 */
function pathPatterns(
  field: "pushPaths" | "pullRequestPaths",
  filter: CiPathFilter | undefined,
  branches: string[] | undefined,
): PathPatterns | undefined {
  if (filter === undefined) return undefined;
  const event = field === "pushPaths" ? "push" : "pullRequest";
  if (branches === undefined) {
    throw new Error(
      `cicd: \`triggers.${field}\` narrows the ${event} trigger, which is not ` +
        `enabled — set \`triggers.${event}\` too (an empty array for every ` +
        `branch), or drop the filter.`,
    );
  }
  if (filter.paths !== undefined && filter.pathsIgnore !== undefined) {
    throw new Error(
      `cicd: \`triggers.${field}\` sets both \`paths\` and \`pathsIgnore\`, ` +
        `which GitHub rejects — use one or the other.`,
    );
  }
  const ignore = filter.paths === undefined;
  const patterns = filter.paths ?? filter.pathsIgnore;
  if (!Array.isArray(patterns) || patterns.length === 0) {
    throw new Error(
      `cicd: \`triggers.${field}\` needs at least one pattern in \`paths\` ` +
        `or \`pathsIgnore\` — omit the filter to run on every change.`,
    );
  }
  return { ignore, patterns };
}

/**
 * Refuse a trigger's path filter on a provider that cannot express it, rather
 * than render a pipeline that runs on every change.
 */
function refusePathFilter(provider: string, field: string): never {
  throw new Error(
    `cicd: \`triggers.${field}\` cannot be expressed for ${provider} — ` +
      `drop the filter for this provider, or decide inside the run (e.g. ` +
      `\`--affected\`).`,
  );
}

/**
 * Refuse a job field a provider cannot carry, rather than drop it silently:
 * both fields this guards change what a job may do or hand on, so losing one
 * without a word produces a pipeline that is wrong rather than merely plainer.
 */
function refuseJobField(
  job: CiJob,
  field: "environment" | "outputs",
  provider: string,
): void {
  if (job[field] === undefined) return;
  throw new Error(
    `cicd: job "${jobKey(job)}" sets \`${field}\`, which ` +
      `${provider} cannot represent — drop it for this provider.`,
  );
}

/** A job's environment in the `{ name, url }` form GitHub and GitLab share. */
function environmentValue(
  environment: string | CiEnvironment | undefined,
): YamlValue | undefined {
  if (environment === undefined || typeof environment === "string") {
    return environment;
  }
  return { name: environment.name, url: environment.url };
}

/**
 * A GitHub trigger filter: `{ branches: [...] }` for a non-empty branch list,
 * or `{}` (no filter — every branch) for an empty one. `types` is added when the
 * trigger declares activity types, and `paths`/`paths-ignore` when it declares
 * a path filter.
 */
function githubTrigger(
  branches: string[],
  types?: string[],
  paths?: PathPatterns,
): YamlValue {
  const filter: Record<string, YamlValue> = {};
  if (branches.length > 0) filter.branches = branches;
  if (types !== undefined && types.length > 0) filter.types = types;
  if (paths !== undefined) {
    filter[paths.ignore ? "paths-ignore" : "paths"] = paths.patterns;
  }
  return filter;
}

/**
 * The runner a GitHub job uses: `${{ matrix.os }}` when every combination of
 * its matrix sets `os`, else its own `runsOn`. A matrix where only some rows set
 * `os` would leave the rest with an empty runner label, so it is refused.
 */
function githubRunsOn(job: CiJob): string {
  const fallback = job.runsOn ?? DEFAULT_RUNNER;
  if (!hasMatrix(job)) return fallback;
  const rows = expandMatrix(jobKey(job), job);
  const withOs = rows.filter((row) => "os" in row).length;
  if (withOs === rows.length) return "${{ matrix.os }}";
  if (withOs === 0) return fallback;
  throw new Error(
    `cicd: job "${jobKey(job)}" sets \`os\` in only some matrix ` +
      `combinations, so the rest would have no runner — give every row an ` +
      `\`os\`, or none and set \`runsOn\`.`,
  );
}

/** A GitHub `strategy.matrix`: the axes, plus any include/exclude rows. */
function githubMatrix(job: MatrixSpec): YamlValue {
  return {
    ...job.matrix,
    include: job.matrixInclude,
    exclude: job.matrixExclude,
  };
}

/**
 * Fill in any action reference a resolver can supply, and default the prelude
 * itself: with pins available, every job is hardened and checked out unless it
 * says otherwise, because that is the prelude nearly every job needs.
 */
function withPins(pipeline: CiPipeline, pins?: CiPinResolver): CiPipeline {
  // The prelude action defaults on whether or not a resolver exists, because it
  // carries its own pin — unlike hardening and checkout, which have no
  // reference to render without one and so stay off below.
  //
  // Decided from the pipeline as the caller wrote it, before the resolver fills
  // anything in: once `harden.action` has been filled from `pins`, there is no
  // way to tell it apart from one the caller pinned deliberately — and those
  // two mean opposite things.
  const bootstrap = pipeline.bootstrap === undefined
    ? (pinsSeparateActions(pipeline.harden, pipeline.checkout) ? false : {})
    : pipeline.bootstrap;
  const resolved = bootstrap === false ? false : {
    ...bootstrap,
    action: bootstrap.action ?? pins?.(ZUKE_ACTION) ?? DEFAULT_ZUKE_ACTION,
  };

  if (pins === undefined) return { ...pipeline, bootstrap: resolved };
  const harden = pipeline.harden ?? {};
  const checkout = pipeline.checkout ?? {};
  return {
    ...pipeline,
    bootstrap: resolved,
    harden: { ...harden, action: harden.action ?? pins(HARDEN_RUNNER_ACTION) },
    checkout: {
      ...checkout,
      action: checkout.action ?? pins(CHECKOUT_ACTION),
    },
    jobs: pipeline.jobs?.map((job) => ({
      ...job,
      harden: job.harden
        ? {
          ...job.harden,
          action: job.harden.action ?? pins(HARDEN_RUNNER_ACTION),
        }
        : job.harden,
      checkout: job.checkout
        ? {
          ...job.checkout,
          action: job.checkout.action ?? pins(CHECKOUT_ACTION),
        }
        : job.checkout,
      // Same rule per job: an action named on either half means those two
      // actions were asked for by name.
      bootstrap: jobBootstrap(job, pins),
    })),
  };
}

/**
 * Whether a job's own steps already harden or check out.
 *
 * The prelude is a default that turned on for pipelines that never asked for
 * one, so it has to notice a job that was already doing the job itself — the
 * alternative is hardening twice and checking out twice, with the second
 * checkout quietly undoing whatever the first was configured to fetch. A
 * pipeline that spells these steps out has said what it wants as plainly as one
 * that names an action.
 *
 * `@zuke/ai` is the case in hand: it builds those two steps directly, and it
 * cannot say otherwise until its declared core floor has a field to say it
 * with. Every consumer pinned to an older floor is in the same position.
 */
function stepsCoverPrelude(steps: readonly CiStep[] | undefined): boolean {
  // The *first* step only, because a prelude is positional: it is what a job
  // does before anything else, and hardening that ran after a build step would
  // not have hardened it. Matching anywhere in the list would read a job that
  // checks out a second repository half way through — vendoring a dependency,
  // say — as having built its own prelude, and strip the hardening and the
  // primary checkout it was relying on. Silently, since the job would still
  // have a checkout in it.
  const first = steps?.[0];
  if (first?.uses === undefined) return false;
  const ref = typeof first.uses === "string" ? first.uses : first.uses.ref;
  return ref.startsWith(`${HARDEN_RUNNER_ACTION}@`) ||
    ref.startsWith(`${CHECKOUT_ACTION}@`);
}

/**
 * Whether the two prelude actions were asked for by name — an `action` pinned on
 * either half, or a first step that already `uses` one of them — in which case
 * the one action that replaces both must not stand in for them.
 *
 * The three callers deliberately feed it different values, and that is not a
 * divergence to unify: `withPins` asks about the pipeline as the caller wrote it,
 * `jobBootstrap` asks about the job's own fields, and `jobSteps` asks about the
 * job/pipeline merge. `steps` is omitted where there is no job to inspect;
 * {@link stepsCoverPrelude} reads `undefined` as "no prelude of its own".
 */
function pinsSeparateActions(
  harden: CiHardenRunner | false | undefined,
  checkout: CiCheckout | false | undefined,
  steps?: readonly CiStep[],
): boolean {
  return (harden !== false && harden?.action !== undefined) ||
    (checkout !== false && checkout?.action !== undefined) ||
    stepsCoverPrelude(steps);
}

/**
 * A job's prelude action once the same rule the pipeline uses has been applied
 * to it: an action named on either half means those two actions were asked for
 * by name, so the job renders them rather than the one that replaces both.
 */
function jobBootstrap(
  job: CiJob,
  pins: CiPinResolver,
): CiBootstrap | false | undefined {
  const declared = job.bootstrap === undefined
    ? (pinsSeparateActions(job.harden, job.checkout, job.steps)
      ? false
      : undefined)
    : job.bootstrap;
  if (declared === false || declared === undefined) return declared;
  // No DEFAULT_ZUKE_ACTION fallback here: this only runs from `withPins`'
  // resolver-present branch, so the resolver always answers.
  return {
    ...declared,
    action: declared.action ?? pins(ZUKE_ACTION),
  };
}

/**
 * The prelude action's pin, as this release of Zuke was built against it.
 *
 * A fallback, not the intended source. It carries its version comment so that
 * a bot's bump to a generated workflow reads as newer than this constant — the
 * failure otherwise is quiet and specific: the bump lands in the file, the next
 * regeneration writes this stale value back, and the upgrade is silently
 * reverted. Supplying a `pins` resolver avoids the whole question.
 */
const DEFAULT_ZUKE_ACTION: CiUses = {
  // Spelled out rather than built from {@link ZUKE_ACTION}, which is declared
  // further down with the other action names and would be in its temporal dead
  // zone here.
  ref: "zuke-build/zuke@7a62523bb4569e4d90e972dee74bf9cf09cd436f",
  version: "v1.0.1",
};

/**
 * The one step that stands in for hardening, checkout and Deno setup.
 *
 * The inputs are the same values {@link hardenStep} and {@link checkoutStep}
 * would have rendered, under the names the action publishes them as — so a
 * build's declaration is unchanged and only the step count differs.
 */
function bootstrapStep(
  bootstrap: CiBootstrap,
  harden: CiHardenRunner | undefined,
  checkout: CiCheckout | undefined,
): CiStep {
  const inputs: Record<string, string> = {
    // Both are stated even when they match the action's own defaults, exactly
    // as the two steps this replaces stated them. Whether a job records egress
    // or enforces it, and whether it leaves a usable credential behind, are the
    // two things a reader of a generated workflow most needs to see without
    // opening the action to look up what an absent input means.
    "egress-policy": harden?.egress ?? "audit",
    "persist-credentials": String(checkout?.persistCredentials ?? false),
  };
  const allowed = harden?.allowedEndpoints ?? [];
  // Space-separated on one line: see hardenStep for why this form and not a
  // newline-separated list.
  if (allowed.length > 0) inputs["allowed-endpoints"] = allowed.join(" ");
  if (checkout?.fetchDepth !== undefined) {
    inputs["fetch-depth"] = String(checkout.fetchDepth);
  }
  if (checkout?.ref !== undefined) inputs.ref = checkout.ref;
  if (bootstrap.denoVersion !== undefined) {
    inputs["deno-version"] = bootstrap.denoVersion;
  }
  if (bootstrap.nodeVersion !== undefined) {
    inputs["node-version"] = bootstrap.nodeVersion;
  }
  if (bootstrap.actionsCache) inputs["actions-cache"] = "true";
  return {
    name: bootstrap.name ?? "Harden and check out with Zuke",
    uses: bootstrap.action ?? DEFAULT_ZUKE_ACTION,
    with: inputs,
  };
}

/** The `harden-runner` step a job's {@link CiHardenRunner} describes. */
function hardenStep(harden: CiHardenRunner): CiStep {
  const inputs: Record<string, string> = {
    "egress-policy": harden.egress ?? "audit",
  };
  const allowed = harden.allowedEndpoints ?? [];
  if (allowed.length > 0) {
    // Space-separated on one line, which is exactly what the folded scalar
    // (`allowed-endpoints: >`) in every hand-written example collapses to. The
    // action passes this input to its agent as an opaque string and documents no
    // delimiter, so the safe choice for the control that gates a secret-bearing
    // job is the form already known to enforce correctly — not a newline-
    // separated list that merely looks tidier.
    inputs["allowed-endpoints"] = allowed.join(" ");
  }
  if (harden.action === undefined) {
    throw new Error(
      `cicd: hardening needs a pinned action — set \`action\` on it, or give ` +
        `the file a \`pins\` resolver so it can be looked up once.`,
    );
  }
  return {
    name: harden.name ?? "Harden the runner",
    uses: harden.action,
    with: inputs,
  };
}

/** The `checkout` step a job's {@link CiCheckout} describes. */
function checkoutStep(checkout: CiCheckout): CiStep {
  const inputs: Record<string, string> = {
    // Always explicit: whether a checkout leaves a usable credential behind is
    // exactly the kind of thing that should not be left to a default.
    "persist-credentials": String(checkout.persistCredentials ?? false),
  };
  if (checkout.ref !== undefined) inputs.ref = checkout.ref;
  if (checkout.fetchDepth !== undefined) {
    inputs["fetch-depth"] = String(checkout.fetchDepth);
  }
  if (checkout.action === undefined) {
    throw new Error(
      `cicd: the checkout needs a pinned action — set \`action\` on it, or ` +
        `give the file a \`pins\` resolver so it can be looked up once.`,
    );
  }
  return {
    name: checkout.name ?? "Checkout",
    uses: checkout.action,
    with: inputs,
  };
}

/**
 * A job's steps, with the hardening and checkout preludes prepended in the only
 * order that works: hardening must precede the checkout (it is what constrains
 * everything after it), and the checkout must precede the build.
 */
function jobSteps(job: CiJob, pipeline: CiPipeline): CiStep[] {
  const harden = job.harden === undefined ? pipeline.harden : job.harden;
  const checkout = job.checkout === undefined
    ? pipeline.checkout
    : job.checkout;
  // Defaulted here as well as in `withPins`, because not every caller goes
  // through it: `@zuke/ai` builds its pipeline and calls `generateCi` directly,
  // and a prelude that appeared only for callers who happened to pass a `pins`
  // resolver would be a default in name only. `bootstrapStep` supplies the pin
  // when nothing else has.
  //
  // Naming an action on either half opts out, though. Someone who pinned
  // `harden.action` or `checkout.action` asked for those two actions
  // specifically, and rendering one action that runs neither would discard a
  // pin they chose — silently, since the workflow would still look hardened.
  const declared = job.bootstrap === undefined
    ? pipeline.bootstrap
    : job.bootstrap;
  const bootstrap = declared === undefined
    ? (pinsSeparateActions(harden, checkout, job.steps) ? false : {})
    : declared;

  // One action does hardening and checkout together, so it can only stand in
  // for a job that wants both. A job that declined either — `harden: false` for
  // one that deliberately exercises the bootstrap launchers, say — gets the
  // separate steps, because there is no way to ask the action for half of
  // itself. Every existing opt-out therefore keeps working unchanged.
  if (bootstrap && harden !== false && checkout !== false) {
    return [
      bootstrapStep(
        bootstrap,
        harden === undefined ? undefined : harden,
        checkout === undefined ? undefined : checkout,
      ),
      ...(job.steps ?? DEFAULT_STEPS),
    ];
  }

  return [
    ...(harden ? [hardenStep(harden)] : []),
    ...(checkout ? [checkoutStep(checkout)] : []),
    ...(job.steps ?? DEFAULT_STEPS),
  ];
}

/** Render a GitHub Actions workflow object. */
function github(pipeline: CiPipeline): YamlValue {
  const triggers = pipeline.triggers ?? DEFAULT_TRIGGERS;
  const pushPaths = pathPatterns(
    "pushPaths",
    triggers.pushPaths,
    triggers.push,
  );
  const prPaths = pathPatterns(
    "pullRequestPaths",
    triggers.pullRequestPaths,
    triggers.pullRequest,
  );
  const on: Record<string, YamlValue> = {};
  if (triggers.push) {
    on.push = githubTrigger(triggers.push, undefined, pushPaths);
  }
  if (triggers.pullRequest) {
    on.pull_request = githubTrigger(
      triggers.pullRequest,
      triggers.pullRequestTypes,
      prPaths,
    );
  }
  if (triggers.pullRequestTarget) {
    on.pull_request_target = githubTrigger(
      triggers.pullRequestTarget,
      triggers.pullRequestTargetTypes,
    );
  }
  if (triggers.manual) on.workflow_dispatch = {};
  if (triggers.issueComment) {
    on.issue_comment = githubTrigger([], triggers.issueComment);
  }
  if (triggers.branchProtectionRule) on.branch_protection_rule = {};
  // A tz-aware schedule compiles to UTC cron(s); a DST zone adds a guard job.
  const scheduleCrons = [
    ...new Set((triggers.schedule ?? []).flatMap(utcCronsFor)),
  ];
  if (scheduleCrons.length > 0) {
    on.schedule = scheduleCrons.map((cron) => ({ cron }));
  }
  const guarded = triggers.schedule !== undefined &&
    anyScheduleNeedsGuard(triggers.schedule);

  const concurrency = pipeline.concurrency
    ? {
      group: pipeline.concurrency.group,
      "cancel-in-progress": pipeline.concurrency.cancelInProgress,
    }
    : undefined;

  const jobs: Record<string, YamlValue> = {};
  for (const job of pipeline.jobs ?? DEFAULT_JOBS) {
    const steps = jobSteps(job, pipeline).map((step): YamlValue => ({
      name: step.name,
      id: step.id,
      if: step.if,
      uses: step.uses === undefined ? undefined : usesValue(step.uses),
      with: step.with,
      shell: step.shell,
      run: step.run,
      env: step.env,
      "continue-on-error": step.continueOnError,
    }));
    jobs[jobKey(job)] = {
      name: job.name,
      "runs-on": githubRunsOn(job),
      environment: environmentValue(job.environment),
      permissions: job.permissions,
      // A guarded schedule makes every job wait on the guard and run only when
      // the guard cleared this firing (the correct wall-clock, or a non-schedule
      // event).
      needs: guarded ? [...(job.needs ?? []), GUARD_JOB_ID] : job.needs,
      if: guarded ? guardedIf(job.if) : job.if,
      "timeout-minutes": job.timeoutMinutes,
      strategy: hasMatrix(job)
        ? {
          // `fail-fast` only when explicitly declared, so an existing matrix
          // keeps GitHub's default rather than gaining a redundant `true`.
          "fail-fast": job.failFast,
          matrix: githubMatrix(job),
        }
        : undefined,
      outputs: job.outputs,
      env: job.env,
      concurrency: job.concurrency
        ? {
          group: job.concurrency.group,
          "cancel-in-progress": job.concurrency.cancelInProgress,
        }
        : undefined,
      steps,
    };
  }
  if (guarded) {
    if (Object.hasOwn(jobs, GUARD_JOB_ID)) {
      throw new Error(
        `cicd: a job named "${GUARD_JOB_ID}" collides with the generated ` +
          `schedule guard — rename that job (or target) for a timezone-aware ` +
          `schedule.`,
      );
    }
    jobs[GUARD_JOB_ID] = {
      "runs-on": DEFAULT_RUNNER,
      outputs: { run: "${{ steps.check.outputs.run }}" },
      steps: [{ id: "check", run: guardShell(triggers.schedule ?? []) }],
    };
  }
  return {
    name: pipeline.name ?? DEFAULT_NAME,
    on,
    permissions: pipeline.permissions ?? DEFAULT_PERMISSIONS,
    concurrency,
    jobs,
  };
}

/** Render a GitLab CI configuration object. */
function gitlab(pipeline: CiPipeline): YamlValue {
  const triggers = pipeline.triggers ?? DEFAULT_TRIGGERS;
  const config: Record<string, YamlValue> = {};

  // GitLab's `changes:` runs a pipeline when any changed file matches, which
  // is GitHub's `paths`; nothing in a rule means "unless every file matches",
  // so `pathsIgnore` has no faithful form here.
  const changes = (
    field: "pushPaths" | "pullRequestPaths",
    filter: PathPatterns | undefined,
  ): string[] | undefined => {
    if (filter?.ignore) {
      refusePathFilter(
        "GitLab, whose `changes:` has no pathsIgnore form",
        field,
      );
    }
    return filter?.patterns;
  };
  const pushChanges = changes(
    "pushPaths",
    pathPatterns("pushPaths", triggers.pushPaths, triggers.push),
  );
  const prChanges = changes(
    "pullRequestPaths",
    pathPatterns(
      "pullRequestPaths",
      triggers.pullRequestPaths,
      triggers.pullRequest,
    ),
  );

  const rules: YamlValue[] = [];
  for (const branch of triggers.push ?? []) {
    rules.push({
      if: `$CI_COMMIT_BRANCH == "${branch}"`,
      changes: pushChanges,
    });
  }
  // An unfiltered push needs no rule of its own, but a path filter does: it is
  // the only place the `changes:` can go. Any branch, exactly as a branch rule
  // above matches one, so it narrows by path and by nothing else.
  if (triggers.push?.length === 0 && pushChanges !== undefined) {
    rules.push({ if: "$CI_COMMIT_BRANCH", changes: pushChanges });
  }
  if (triggers.pullRequest) {
    rules.push({
      if: `$CI_PIPELINE_SOURCE == "merge_request_event"`,
      changes: prChanges,
    });
  }
  if (triggers.manual) rules.push({ if: `$CI_PIPELINE_SOURCE == "web"` });
  if (rules.length > 0) config.workflow = { rules };

  config.stages = ["build"];
  for (const job of pipeline.jobs ?? DEFAULT_JOBS) {
    refuseJobField(job, "outputs", "GitLab");
    config[jobKey(job)] = {
      stage: "build",
      image: job.runsOn,
      environment: environmentValue(job.environment),
      needs: job.needs,
      variables: job.env,
      timeout: job.timeoutMinutes ? `${job.timeoutMinutes} minutes` : undefined,
      parallel: gitlabMatrix(job),
      script: runCommands(job.steps ?? DEFAULT_STEPS),
    };
  }
  return config;
}

/**
 * A GitLab `parallel:` block. Axes alone keep GitLab's own product form; a
 * sparse matrix is listed as its expanded combinations, since GitLab has no
 * `exclude` and its entries would otherwise each multiply out.
 */
function gitlabMatrix(job: CiJob): YamlValue | undefined {
  if (!hasMatrix(job)) return undefined;
  // Expanded either way, so GitLab refuses the same matrices the other
  // providers do (an empty axis, an `include` axis) rather than rendering them.
  const rows = expandMatrix(jobKey(job), job);
  if (isSparse(job) || job.matrix === undefined) return { matrix: rows };
  return { matrix: [job.matrix] };
}

/**
 * Expand a job's matrix into Azure's named-configuration form: one entry per
 * combination, named by its joined values. Two combinations that would share a
 * name are refused, since the second would silently replace the first.
 */
function azureMatrix(job: CiJob): Record<string, YamlValue> {
  const configs: Record<string, YamlValue> = {};
  for (const combo of expandMatrix(jobKey(job), job)) {
    const name = Object.values(combo).map(String).join("_");
    if (Object.hasOwn(configs, name)) {
      throw new Error(
        `cicd: job "${jobKey(job)}" has two matrix combinations ` +
          `named "${name}" on Azure, which names each by its values — make ` +
          `the rows differ in value, not just in key.`,
      );
    }
    configs[name] = combo;
  }
  return configs;
}

/** Render an Azure Pipelines object. */
function azure(pipeline: CiPipeline): YamlValue {
  const triggers = pipeline.triggers ?? DEFAULT_TRIGGERS;
  const config: Record<string, YamlValue> = {};
  // An empty branch array means "every branch" — Azure spells that `*`.
  const include = (branches: string[]) =>
    branches.length > 0 ? branches : ["*"];
  // Azure filters paths with the same include/exclude pair it uses for branches.
  const paths = (filter: PathPatterns | undefined): YamlValue | undefined =>
    filter === undefined
      ? undefined
      : { [filter.ignore ? "exclude" : "include"]: filter.patterns };
  const pushPaths = pathPatterns(
    "pushPaths",
    triggers.pushPaths,
    triggers.push,
  );
  const prPaths = pathPatterns(
    "pullRequestPaths",
    triggers.pullRequestPaths,
    triggers.pullRequest,
  );
  if (triggers.push) {
    config.trigger = {
      branches: { include: include(triggers.push) },
      paths: paths(pushPaths),
    };
  } else if (triggers.manual) config.trigger = "none";
  if (triggers.pullRequest) {
    config.pr = {
      branches: { include: include(triggers.pullRequest) },
      paths: paths(prPaths),
    };
  }
  if (triggers.schedule && triggers.schedule.length > 0) {
    for (const entry of triggers.schedule) {
      if (scheduleNeedsGuard(entry)) {
        throw new Error(
          "cicd: Azure Pipelines schedules are UTC-only and Zuke's daylight-" +
            "saving guard is GitHub-only. Use a fixed-offset timezone, or write " +
            "the cron in UTC, for the azure provider.",
        );
      }
    }
    const scheduleBranches = triggers.push ? include(triggers.push) : ["main"];
    config.schedules = [...new Set(triggers.schedule.flatMap(utcCronsFor))].map(
      (cron) => ({
        cron,
        branches: { include: scheduleBranches },
        always: true,
      }),
    );
  }

  const jobs: YamlValue[] = [];
  for (const job of pipeline.jobs ?? DEFAULT_JOBS) {
    refuseJobField(
      job,
      "environment",
      "Azure Pipelines (outside a deployment job)",
    );
    refuseJobField(job, "outputs", "Azure Pipelines");
    const steps: YamlValue[] = [];
    for (const step of job.steps ?? DEFAULT_STEPS) {
      if (step.run !== undefined) {
        steps.push({
          script: step.run,
          displayName: step.name,
          env: step.env,
        });
      }
    }
    jobs.push({
      job: jobKey(job),
      displayName: job.name,
      pool: { vmImage: job.runsOn ?? DEFAULT_RUNNER },
      dependsOn: job.needs,
      condition: job.if,
      timeoutInMinutes: job.timeoutMinutes,
      strategy: hasMatrix(job) ? { matrix: azureMatrix(job) } : undefined,
      variables: job.env,
      steps,
    });
  }
  config.jobs = jobs;
  return config;
}

/**
 * Render a Bitbucket Pipelines object. Bitbucket's model is a set of trigger
 * sections (`pull-requests`, `branches`, `default`, `custom`) each holding an
 * ordered list of steps; there's no job DAG, no matrix, and no per-step env in
 * the YAML (repository/workspace variables flow in as env automatically), so
 * `needs`, the matrix fields, `if`, and step `env` are ignored here. A job's
 * `environment` and `outputs`, and a trigger's path filter, are refused
 * instead: dropping those would change what the pipeline guards or skips.
 */
function bitbucket(pipeline: CiPipeline): YamlValue {
  const triggers = pipeline.triggers ?? DEFAULT_TRIGGERS;
  if (pathPatterns("pushPaths", triggers.pushPaths, triggers.push)) {
    refusePathFilter("Bitbucket", "pushPaths");
  }
  if (
    pathPatterns(
      "pullRequestPaths",
      triggers.pullRequestPaths,
      triggers.pullRequest,
    )
  ) {
    refusePathFilter("Bitbucket", "pullRequestPaths");
  }
  const steps: YamlValue[] = [];
  for (const job of pipeline.jobs ?? DEFAULT_JOBS) {
    refuseJobField(job, "environment", "Bitbucket");
    refuseJobField(job, "outputs", "Bitbucket");
    steps.push({
      step: {
        name: job.name,
        image: job.runsOn,
        "max-time": job.timeoutMinutes,
        script: runCommands(job.steps ?? DEFAULT_STEPS),
      },
    });
  }
  // An empty branch array means "every branch" — Bitbucket spells that `**`.
  const patterns = (branches: string[]) =>
    branches.length > 0 ? branches : ["**"];

  const pipelines: Record<string, YamlValue> = {};
  if (triggers.pullRequest) {
    const prs: Record<string, YamlValue> = {};
    for (const p of patterns(triggers.pullRequest)) prs[p] = steps;
    pipelines["pull-requests"] = prs;
  }
  if (triggers.push) {
    if (triggers.push.length > 0) {
      const branches: Record<string, YamlValue> = {};
      for (const b of triggers.push) branches[b] = steps;
      pipelines.branches = branches;
    } else {
      pipelines.default = steps; // runs on every push
    }
  }
  if (triggers.manual) pipelines.custom = { "ai-review": steps };
  // Each step carries its own `image` (from `runsOn`); a step without one falls
  // back to Bitbucket's default image.
  return { pipelines };
}

/**
 * Render `pipeline` as the YAML configuration for `provider`:
 * `.github/workflows/*.yml`, `.gitlab-ci.yml`, `azure-pipelines.yml`, or
 * `bitbucket-pipelines.yml`. The pipeline may be empty (`{}`) to accept every
 * default.
 */
export function generateCi(
  pipeline: CiPipeline,
  provider: CiProvider,
): string {
  switch (provider) {
    case "github":
      return toYaml(github(pipeline));
    case "gitlab":
      return toYaml(gitlab(pipeline));
    case "azure":
      return toYaml(azure(pipeline));
    case "bitbucket":
      return toYaml(bitbucket(pipeline));
  }
}

/**
 * Options for {@link fanOutPipeline}: how a build's targets become parallel CI
 * jobs.
 */
export interface FanOutOptions {
  /**
   * The command a job runs for its target, given the target name. Defaults to
   * the `./zuke <target>` launcher (which bootstraps Deno). Each job runs only
   * its own target; its dependencies run in their own jobs and are shared via
   * the {@link "./remote_cache.ts" | remote cache}, so pair fan-out with one.
   */
  command?: (target: string) => string;
  /**
   * Steps prepended to every job — tool setup, cache restore. None by default:
   * the prelude action every job starts with already hardens the runner and
   * checks the repository out (and GitLab and Azure check out on their own), so
   * a job's steps are just `Run <target>` unless you add to them. Provide `env`
   * for `ZUKE_REMOTE_CACHE_*` here or via {@link env}.
   */
  setupSteps?: CiStep[];
  /** The runner for every job (see {@link CiJob.runsOn}). */
  runsOn?: string;
  /** Include targets hidden from `--list` via `.unlisted()`. Defaults to false. */
  includeUnlisted?: boolean;
  /** Environment variables set on every job (e.g. the remote-cache config). */
  env?: Record<string, string>;
}

/**
 * The workflow path a field name implies: `releaseWorkflow` →
 * `.github/workflows/release.yml`.
 *
 * A trailing `Workflow`, `Ci`, or `Yaml` is noise once the file is a workflow,
 * and camelCase reads better as kebab-case in a filename. A name that reduces to
 * nothing (a field called just `Workflow` or `Ci` — the match is deliberately
 * case-sensitive, so a camelCase word boundary is never split) keeps the
 * provider's default.
 */
function pathForField(field: string, provider: CiProvider): string {
  const leaf = field.split(".").pop() ?? field;
  const base = leaf
    .replace(/(Workflow|Ci|Yaml|Yml)$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
  if (base === "") return DEFAULT_PATHS[provider];
  const dir = DEFAULT_PATHS[provider].replace(/\/[^/]+$/, "");
  return provider === "github" ? `${dir}/${base}.yml` : DEFAULT_PATHS[provider];
}

/** A CI-safe job id derived from a (possibly dotted) target name. */
function jobId(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "-");
}

/** The command an invoked job runs: the launcher, which bootstraps Deno itself. */
const DEFAULT_INVOKE_COMMAND = (target: string) => `./zuke ${target}`;

/** Normalise an invocation, so a bare target reads as one with no overrides. */
function invocationOf(invokes: CiInvokes): CiInvocation {
  return invokes instanceof TargetBuilder ? { target: invokes } : invokes;
}

/**
 * The name a target was discovered under, by identity.
 *
 * Targets are declared as class fields and named by {@link discoverTargets}
 * after construction, so a `cicd({...})` field initialiser holds a reference
 * whose name is not yet assigned. Resolving by identity at render time is what
 * lets a workflow be declared with `this.ci` rather than `"ci"`.
 */
function nameOf(
  target: TargetBuilder,
  targets: Map<string, TargetBuilder>,
): string | undefined {
  if (target.name_ !== undefined) return target.name_;
  for (const [name, candidate] of targets) {
    if (candidate === target) return name;
  }
  return undefined;
}

/**
 * Expand invoked targets into one job each: id, display name, `needs:` edges,
 * and the command all derived from the build graph.
 *
 * `needs:` covers only edges between *invoked* targets. A dependency that is not
 * itself a job is not an edge — it runs inside its dependant's own process, the
 * way `./zuke ci` runs the whole gate locally.
 */
function invokedPipeline(
  invokes: readonly CiInvokes[],
  targets: Map<string, TargetBuilder>,
  base: CiPipeline,
  command: (target: string) => string,
): CiPipeline {
  const resolved = invokes.map((i) => {
    const invocation = invocationOf(i);
    const name = nameOf(invocation.target, targets);
    if (name === undefined) {
      throw new Error(
        `cicd: an invoked target is not a field on this build, so it has no ` +
          `name to run. Pass a target declared on the build (\`this.<field>\`).`,
      );
    }
    return { invocation, name };
  });

  const invokedNames = new Set(resolved.map((r) => r.name));
  const jobs: CiJob[] = resolved.map(({ invocation, name }) => {
    // Edges the build graph already implies, plus any explicitly ordered after.
    const implied = invocation.target.dependsOn_
      .map((d) => nameOf(d, targets))
      .filter((n): n is string => n !== undefined && invokedNames.has(n));
    const explicit = (invocation.after ?? [])
      .map((d) => nameOf(d, targets))
      .filter((n): n is string => n !== undefined);
    const needs = [...new Set([...implied, ...explicit])].map(jobId);

    const run = invocation.steps ??
      [{
        name: `Run ${name} with Zuke`,
        run: command(name),
        env: invocation.env,
      }];

    return {
      id: invocation.id ?? jobId(name),
      name: invocation.name ?? invocation.target.description_ ?? name,
      runsOn: invocation.runsOn,
      needs: needs.length > 0 ? needs : undefined,
      matrix: invocation.matrix,
      matrixInclude: invocation.matrixInclude,
      matrixExclude: invocation.matrixExclude,
      failFast: invocation.failFast,
      permissions: invocation.permissions,
      timeoutMinutes: invocation.timeoutMinutes,
      harden: invocation.harden,
      checkout: invocation.checkout,
      bootstrap: invocation.bootstrap,
      if: invocation.if,
      environment: invocation.environment,
      outputs: invocation.outputs,
      steps: [
        ...(invocation.before ?? []),
        ...run,
        ...(invocation.then ?? []),
      ],
    };
  });

  return { ...base, jobs };
}

/**
 * Expand a build's target graph into a **fanned-out** pipeline: one CI job per
 * runnable target, wired together with `needs:` edges that mirror the targets'
 * `dependsOn` dependencies — so independent targets run in parallel and a
 * target's job waits for its prerequisites. Each job runs just its own target;
 * upstream outputs are shared through the {@link "./remote_cache.ts" | remote
 * cache}, so configure one (e.g. `ZUKE_REMOTE_CACHE_*` on the jobs) to avoid
 * rebuilding dependencies in every job.
 *
 * `base` contributes the pipeline-level fields (name, triggers, permissions,
 * concurrency); its `jobs` are ignored in favour of the generated ones. Targets
 * with no body, and (unless {@link FanOutOptions.includeUnlisted}) `unlisted`
 * targets, are omitted, and `needs` edges to omitted targets are dropped.
 */
export function fanOutPipeline(
  targets: Map<string, TargetBuilder>,
  base: CiPipeline = {},
  options: FanOutOptions = {},
): CiPipeline {
  const command = options.command ?? ((target) => `./zuke ${target}`);
  // No default setup: the prelude checks out, so a second `actions/checkout`
  // here was a redundant — and unpinned — step in every generated job.
  const setup = options.setupSteps ?? [];
  const included = new Map<string, TargetBuilder>();
  for (const [name, t] of targets) {
    if (t.fn_ === undefined) continue; // nothing to run
    if (t.unlisted_ && !options.includeUnlisted) continue;
    included.set(name, t);
  }

  const jobs: CiJob[] = [];
  for (const [name, t] of included) {
    const needs = t.dependsOn_
      .map((d) => d.name_)
      .filter((n): n is string => n !== undefined && included.has(n))
      .map(jobId);
    jobs.push({
      id: jobId(name),
      name: t.description_ ?? name,
      runsOn: options.runsOn,
      needs: needs.length > 0 ? needs : undefined,
      env: options.env,
      steps: [...setup, { name: `Run ${name}`, run: command(name) }],
    });
  }

  return {
    name: base.name,
    triggers: base.triggers,
    permissions: base.permissions,
    concurrency: base.concurrency,
    jobs,
  };
}

/**
 * One job's worth of a workflow, derived from a target.
 *
 * A job's shape is almost entirely implied by the target it runs: the id and
 * display name come from the target, the command is `./zuke <target>`, and the
 * `needs:` edges come from the target's `dependsOn`. So an invoked target
 * usually needs nothing said about it at all — pass the target and the job is
 * generated.
 *
 * The fields here are the residue that genuinely cannot be inferred, because
 * they are properties of the *runner* rather than of the work: which OS matrix
 * to fan out over, which token scopes the job needs, how much egress to permit,
 * how long to allow. Set one only when the default is wrong.
 */
export interface CiInvocation {
  /** The target this job runs. */
  target: TargetBuilder;
  /** Override the job id (defaults to the target's name, CI-sanitised). */
  id?: string;
  /** Override the display name (defaults to the target's description, else its name). */
  name?: string;
  /** The runner, when it differs from the pipeline default. */
  runsOn?: string;
  /** A build matrix — fanning one target out over several OSes, say. */
  matrix?: CiMatrixAxes;
  /** Matrix rows to add (see {@link CiJob.matrixInclude}). */
  matrixInclude?: CiMatrixRow[];
  /** Matrix combinations to remove (see {@link CiJob.matrixExclude}). */
  matrixExclude?: CiMatrixRow[];
  /** Let the other matrix legs finish when one fails. */
  failFast?: boolean;
  /** The token permissions this job needs (see {@link CiJob.permissions}). */
  permissions?: Record<string, string>;
  /** Fail the job after this many minutes. */
  timeoutMinutes?: number;
  /** Harden this job's runner, overriding the pipeline default. */
  harden?: CiHardenRunner | false;
  /** Check out in this job, overriding the pipeline default. */
  checkout?: CiCheckout | false;
  /** The prelude action for this job, overriding the pipeline default. */
  bootstrap?: CiBootstrap | false;
  /** A condition gating the job. */
  if?: string;
  /** The deployment environment the job runs in (see {@link CiJob.environment}). */
  environment?: string | CiEnvironment;
  /** Values the job hands to the jobs that need it (see {@link CiJob.outputs}). */
  outputs?: Record<string, string>;
  /**
   * Environment variables for the target's own step — where a secret is mapped
   * in, e.g. `{ GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}" }`.
   */
  env?: Record<string, string>;
  /**
   * Extra `needs:` edges beyond those implied by the target's `dependsOn`. Use
   * it to order two invoked targets that are independent in the build graph but
   * must not run concurrently in CI.
   */
  after?: readonly TargetBuilder[];
  /** Steps to run before the target, for something no target can do (see below). */
  before?: CiStep[];
  /** Steps to run after the target. */
  then?: CiStep[];
  /**
   * Replace the generated `./zuke <target>` step entirely. The escape hatch of
   * last resort — prefer {@link before}/{@link then}, and prefer moving the work
   * into the target over either.
   */
  steps?: CiStep[];
}

/** A target to invoke, bare when the derived job needs no adjustment. */
export type CiInvokes = TargetBuilder | CiInvocation;

/**
 * Resolves an action's pinned reference by name, e.g. `"actions/checkout"`.
 *
 * Supplying one is what lets a workflow declare hardening and checkout by
 * *intent* rather than by repeating a SHA at every use. Without it each
 * {@link CiHardenRunner} and {@link CiCheckout} must carry its own `action`.
 */
export type CiPinResolver = (action: string) => CiUses;

/** The action a {@link CiHardenRunner} is generated from when pins are resolved. */
export const HARDEN_RUNNER_ACTION = "step-security/harden-runner";

/** The action a {@link CiCheckout} is generated from when pins are resolved. */
export const CHECKOUT_ACTION = "actions/checkout";

/**
 * The name a {@link CiPinResolver} is asked for the prelude action, so a
 * repository that pins its own actions can pin this one the same way.
 */
export const ZUKE_ACTION = "zuke-build/zuke";

/** A CI configuration file declared on a build: a pipeline bound to a path. */
export interface CiFileSpec {
  /**
   * The provider to render for. Defaults to `"github"`, which is what the
   * `.github/workflows` default path assumes anyway.
   */
  provider?: CiProvider;
  /**
   * Resolves each action's pinned reference by name, so hardening and checkout
   * can be requested without restating a SHA.
   *
   * With a resolver, every job is hardened and checked out by default — the
   * prelude nearly every job needs — and a job opts out with `harden: false` or
   * adjusts the policy without naming the action again.
   */
  pins?: CiPinResolver;
  /**
   * The output path (relative to the working directory).
   *
   * Defaults to the **field name** the file is declared on, in the provider's
   * conventional directory: `releaseWorkflow = cicd({...})` writes
   * `.github/workflows/release.yml`. A trailing `Workflow`/`Ci`/`Yaml` is
   * dropped, and camelCase becomes kebab-case. Recovering the name from the
   * field is how `target()` works too, so a workflow needs no more ceremony
   * than a target.
   *
   * Falls back to the provider's single conventional file
   * (`.github/workflows/ci.yml`, `.gitlab-ci.yml`, …) when the name is not
   * available — a file built outside a build class.
   */
  path?: string;
  /** The pipeline to render. Defaults to a single `build` job that runs the build. */
  pipeline?: CiPipeline;
  /**
   * Fan the build's targets out into one CI job per target, wired by their
   * dependencies (see {@link fanOutPipeline}). `true` uses the defaults; pass
   * {@link FanOutOptions} to customise. When set, {@link pipeline} supplies the
   * pipeline-level fields (name, triggers, …) and its `jobs` are ignored.
   */
  fanOut?: boolean | FanOutOptions;
  /**
   * The targets this workflow runs — one job each, in place of hand-written
   * {@link CiPipeline.jobs}.
   *
   * This is the intended way to declare a workflow. A job is almost entirely
   * implied by its target, so naming the targets is usually the whole
   * declaration: the id, the display name, the `./zuke <target>` command, and
   * the `needs:` edges between jobs all come from the build graph. Pass a
   * {@link CiInvocation} instead of a bare target only for what the runner
   * decides rather than the build — a matrix, token scopes, an egress policy.
   *
   * Each job runs its target's *whole* subgraph in one process, exactly as
   * `./zuke <target>` does locally — so dependencies inside a target run
   * in-process and need no cache to share their output. Use {@link fanOut}
   * instead to give every target in the graph its own job, which does need a
   * remote cache.
   *
   * Targets are passed as references (`this.ci`), not names, so a rename is a
   * compile error rather than a workflow that silently runs nothing. As with
   * `dependsOn`, that means the declaration must appear **below** the targets it
   * invokes — class fields initialise top-to-bottom, so a forward reference is
   * `undefined`. Declaring workflows last is the simplest way to satisfy it.
   */
  invokes?: readonly CiInvokes[];
}

/**
 * A declared CI file. Assign one (via {@link cicd}) to a build field and Zuke
 * keeps the file on disk in sync with the definition when the build runs.
 */
export class CiFile {
  /** The provider this file renders for. */
  readonly provider: CiProvider;
  /** The output path, once resolved. */
  readonly path: string;
  /** Whether {@link path} came from the spec rather than a default. */
  readonly explicitPath: boolean;
  /** The base pipeline (pipeline-level fields, and the jobs unless fanning out). */
  readonly pipeline: CiPipeline;
  /** Fan-out options, when this file expands the build's targets into jobs. */
  readonly fanOut?: FanOutOptions;
  /** The targets this file runs as jobs, when declared with `invokes`. */
  readonly invokes?: readonly CiInvokes[];
  /** Resolves pinned action references, so a SHA is stated once per repository. */
  readonly pins?: CiPinResolver;

  /** Build the CI file from its spec, filling in the provider's default path. */
  constructor(spec: CiFileSpec) {
    this.provider = spec.provider ?? "github";
    this.path = spec.path ?? DEFAULT_PATHS[this.provider];
    this.explicitPath = spec.path !== undefined;
    this.pipeline = spec.pipeline ?? {};
    if (spec.fanOut === true) this.fanOut = {};
    else if (spec.fanOut) this.fanOut = spec.fanOut;
    this.invokes = spec.invokes;
    this.pins = spec.pins;
    if (this.invokes !== undefined && this.fanOut !== undefined) {
      throw new Error(
        "cicd: use either `invokes` (one job per named target) or `fanOut` " +
          "(one job per target in the graph), not both.",
      );
    }
  }

  /** Whether this file's jobs are derived from the build rather than declared. */
  get derived(): boolean {
    return this.fanOut !== undefined || this.invokes !== undefined;
  }

  /**
   * The pipeline this file renders. Jobs come from the invoked targets, or from
   * a full fan-out of the graph, or — failing both — from the declared
   * {@link pipeline}.
   */
  pipelineFor(targets: Map<string, TargetBuilder>): CiPipeline {
    if (this.invokes !== undefined) {
      return withPins(
        invokedPipeline(
          this.invokes,
          targets,
          this.pipeline,
          DEFAULT_INVOKE_COMMAND,
        ),
        this.pins,
      );
    }
    return withPins(
      this.fanOut === undefined
        ? this.pipeline
        : fanOutPipeline(targets, this.pipeline, this.fanOut),
      this.pins,
    );
  }

  /** The same file bound to `path` — used to name a file from its field. */
  at(path: string): CiFile {
    return new CiFile({
      provider: this.provider,
      path,
      pipeline: this.pipeline,
      pins: this.pins,
      invokes: this.invokes,
      fanOut: this.fanOut,
    });
  }

  /** Render the file's YAML content (the base pipeline; fan-out is resolved at discovery). */
  render(): string {
    return generateCi(withPins(this.pipeline, this.pins), this.provider);
  }
}

/**
 * Declare a CI file as a build field. Running the build regenerates it (and the
 * `generate-ci` command writes it on demand), so the committed configuration is
 * generated from code rather than hand-maintained.
 *
 * The provider is the only required field: `cicd({ provider: "github" })`
 * declares a workflow at `.github/workflows/ci.yml` that runs the build on
 * push/PR to `main`. Override only what else you need.
 *
 * ```ts
 * class MyBuild extends Build {
 *   ci = cicd({ provider: "github" }); // sensible default workflow
 *   // …or customise:
 *   gitlab = cicd({ provider: "gitlab", pipeline: { jobs: [{ steps: [...] }] } });
 * }
 * ```
 */
export function cicd(spec: CiFileSpec): CiFile {
  return new CiFile(spec);
}

/**
 * Find every {@link CiFile} declared on a build instance. A fan-out file is
 * resolved here — its jobs are expanded from the build's targets — so the
 * returned files render the same whether they fan out or not.
 */
export function discoverCiFiles(build: Build): CiFile[] {
  const found: CiFile[] = [];
  forEachField(build, (field, value) => {
    if (!(value instanceof CiFile)) return;
    found.push(
      value.explicitPath
        ? value
        : value.at(pathForField(field, value.provider)),
    );
  });
  if (!found.some((f) => f.derived)) return found;
  const targets = discoverTargets(build);
  return found.map((f) =>
    !f.derived ? f : new CiFile({
      provider: f.provider,
      path: f.path,
      // Already resolved by pipelineFor, so the rebuilt file needs no resolver.
      pipeline: f.pipelineFor(targets),
    })
  );
}

/** What {@link syncCiFiles} did to a file. */
export type CiSyncStatus = "written" | "unchanged" | "stale";

/** The outcome of syncing one {@link CiFile}. */
export interface CiSyncResult {
  /** The file's path. */
  path: string;
  /** Whether it was written, already current, or (in check mode) out of date. */
  status: CiSyncStatus;
}

/** Filesystem seams for {@link syncCiFiles} (overridable for tests). */
export interface CiSyncOptions {
  /**
   * Verify instead of write: report an out-of-date file as `stale` rather than
   * overwriting it. Intended for CI, where committed config must match the build.
   */
  check?: boolean;
  /** Read a file's contents, or `null` when it does not exist. */
  read?: (path: string) => Promise<string | null>;
  /** Write a file, creating parent directories as needed. */
  write?: (path: string, content: string) => Promise<void>;
}

/**
 * Bring each declared {@link CiFile} on disk in line with its definition. By
 * default a changed file is rewritten; in `check` mode it is reported `stale`
 * instead (so CI can fail when the committed config has drifted).
 */
export async function syncCiFiles(
  files: readonly CiFile[],
  options: CiSyncOptions = {},
): Promise<CiSyncResult[]> {
  const read = options.read ?? readTextOrNull;
  const write = options.write ?? writeTextEnsuringDir;
  const results: CiSyncResult[] = [];
  for (const file of files) {
    const content = file.render();
    // Normalise CRLF→LF on read so a Windows checkout (where git's autocrlf
    // converts line endings) compares equal to the always-LF rendered output.
    const onDisk = await read(file.path);
    if (onDisk !== null && onDisk.replace(/\r\n/g, "\n") === content) {
      results.push({ path: file.path, status: "unchanged" });
    } else if (options.check) {
      results.push({ path: file.path, status: "stale" });
    } else {
      await write(file.path, content);
      results.push({ path: file.path, status: "written" });
    }
  }
  return results;
}
