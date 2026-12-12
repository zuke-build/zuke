# @zuke/ai

Deep, discussion-driven AI code review as a target validation for
[Zuke](https://github.com/zuke-build/zuke#readme) builds. Define a reviewer
fluently — provider and API key are the only required options — and plug it into
a target with `.validateBefore(...)` / `.validateAfter(...)`. The reviewer
fetches the diff, asks the model for a structured assessment, prints the
findings, and **breaks the build** when the assessed risk crosses the threshold
you choose.

Since v2, a reviewer can go well beyond scoring a diff: judge the change against
the project's own conventions document, read the changed files whole,
adversarially verify each candidate finding before reporting it, and **hold a
discussion on the pull request** — a maintainer contests a finding by replying
with its id, and an accepted rebuttal dismisses it durably instead of the
finding resurfacing every push. The comment channel is hardened against prompt
injection: trust is decided in code from the host's author metadata, and
untrusted comments never reach the model. See
[the AI review guide](https://github.com/zuke-build/zuke/blob/master/docs/ai-review.md).

```ts
import { Build, parameter, run, target } from "@zuke/core";
import { securityReviewer } from "@zuke/ai";

class Pipeline extends Build {
  key = parameter("Anthropic API key").secret().required();

  // Provider + key is all that's required; everything else is defaulted.
  security = securityReviewer((r) =>
    r.provider("claude").apiKey(this.key).failWhen((g) => g.scoreAbove(7))
  );

  deploy = target()
    .validateBefore(this.security) // gate before deploying
    .executes(async () => {/* … */});
}

await run(Pipeline);
```

## Reviewers

`genericReviewer` (code quality / maintainability), `securityReviewer`,
`secretsReviewer`, `correctnessReviewer`, and `licenseReviewer` — all share the
same fluent `Reviewer` and return a `Validation`. Each has a built-in rubric in
its system prompt; `.criteria("…")` is optional fine-tuning that adds
project-specific notes (e.g. "strict TypeScript, no `any`") above the diff.

## Providers

`"claude"` (default model `claude-opus-5-5`), `"openai"`, and `"gemini"`. The
API key comes from a `parameter().secret()` (masked in CI) or a string. The
assessment JSON shape is enforced **server-side** via each provider's
structured-output mode (Claude `output_config.format`, OpenAI strict
`json_schema`, Gemini `responseSchema`), not merely requested in the prompt.

`"claude-code"` reviews on a **Claude subscription** instead of API credits: its
key is the token `claude setup-token` prints (`CLAUDE_CODE_OAUTH_TOKEN`), and it
runs the Claude Code CLI (`claude --print`) with the reviewer's own system
prompt, the same JSON schema (`--json-schema`), no tools, and none of the
checkout's customizations (`--safe-mode`). `aiReviewWorkflow` installs the
pinned CLI for it. Pair it with `.fallback((f) => f.provider("openai")
.apiKey(key))`, so a usage limit or a missing token moves the review to an API
provider rather than losing it. The report says when that happened.

## Options (all optional, with defaults)

`.model(...)`, `.effort(...)`, `.diff((d) => d.base("origin/main"))`,
`.include(...)`/`.exclude(...)`, `.maxDiffTokens(n)`, `.failWhen((g) =>
g.scoreAbove(7) / g.severityAtLeast("high"))`, `.onError("fail" | "warn")`,
`.retry({ attempts: 3 })`, `.skipIfKeyMissing()`, `.comment()`,
`.commentToken(...)`, `.quiet()`.

The v2 depth-and-discussion settings: `.conventionsFile("AGENTS.md")` (judge
against the project's conventions document, read from the diff base so the
change under review can't rewrite the rules), `.criteriaFile("NOTES.md")` (the
base-anchored half of `.criteria(...)`, read the same way — `.criteria` is build
code and so travels with the change), `.fileContext()` (send the changed files
whole, not bare hunks), `.verify()` (adversarially re-check every candidate
finding; refuted ones are reported but never gate, and with `.discussion()` a
refutation is remembered — applied in code while everything the verifier saw is
unchanged and nobody objects, re-checked with the earlier evidence once the code
moves or a maintainer replies), and `.discussion()` (engage with maintainer
rebuttals on the PR — an accepted refutation stays dismissed instead of
resurfacing, and is adjudicated even when the next round's model no longer
reports the finding; only comments whose author the host platform attributes as
a maintainer ever reach the model). A rebuttal left in a thread gets its answer
without a push when a maintainer comments the workflow's command, which re-runs
the review and answers in the thread.

`.skipIfKeyMissing()` skips the review instead of failing when the API key is
absent — handy when the key is a CI-only secret — and announces the skip on the
console and in the job summary so the gap is visible rather than silent.

`.retry(...)` controls transient-failure retries (`HTTP 408/429/500/502/503/504`
and network errors) and a per-attempt timeout. The default is **on** — three
attempts with exponential backoff (1s, 2s, …), `Retry-After` honoured, and a 60s
timeout per attempt so a stuck connection can't hang the build. Pass `{
attempts: 5 }` to retry more, `{ attempts: 1 }` to disable, `{ timeoutMs: 0 }`
to drop the timeout. Helps absorb provider hiccups — notably Gemini's frequent
503 "model overloaded" responses.

Each review prints a **start line** echoing its settings (provider/model, gate)
and a **notice on every retry**, so a slow run reads as progress rather than a
hang. `.quiet()` suppresses all reviewer output.

## Pull-request comment (multi-host)

`.comment()` posts the assessment to the pull/merge request on whichever CI host
the build is running on — **GitHub Actions, GitLab CI, Azure Pipelines, or
Bitbucket Pipelines** — under a `🤖 Zuke AI review` header. By default it keeps
**one comment per reviewer up to date** across re-runs, matched by a hidden
marker; `.comment("append")` posts a **fresh comment per run** instead, so
earlier assessments and their finding ids stay on the thread as history.

The token defaults to each host's conventional env var (`GITHUB_TOKEN`,
`GITLAB_TOKEN`, `SYSTEM_ACCESSTOKEN`, `BITBUCKET_TOKEN`); override with
`.commentToken(param | string)`, or with a function that produces the token when
a post first needs it — a GitHub App installation token the build mints, say, so
the review posts as the app. Outside a PR context (local runs, branch pushes)
the comment is skipped with a notice — a failed post never breaks the build. On
GitHub Actions, grant `pull-requests: write` in the workflow (or use
`aiReviewWorkflow(...)`, which does it for you). With a `command`,
`aiReviewWorkflow` also lets a maintainer start the review by commenting on any
pull request, a fork's included — the pull request is then fetched as data
(`ZUKE_REVIEW_PR`) and reviewed from the default branch's checkout, so its code
never runs with the secrets present. A build whose review resolves the threads
it answers names the App's credentials in the spec's `secrets`, since GitHub
allows that mutation only to a token with repository write access, which the
Actions token is not; such a job should also set `egress` to block, with
`allowedEndpoints` for the launcher, and the generator adds each reviewer's
provider host itself.

`push: "trusted"` on `aiReviewWorkflow` lets the review a push starts approve.
It runs on `pull_request_target` for same-repository pull requests only, checks
out the base branch, never the pull request's head, reviews the pull request as
data through `ZUKE_REVIEW_PR`, and holds the command's secrets. A fork's pull
request is never reviewed on push. It approves only when the pull request's
author and everyone who pushed its branch pass the command's role check; a bot
never does. A command's review then cancels a review of the same pull request
that is running or queued, so one model run per pull request is in flight at a
time. See
[Approving on push](https://github.com/zuke-build/zuke/blob/master/docs/ai-review.md#approving-on-push-a-trusted-push-review).

## From another SDK: `AiTasks`

A build another SDK hosts, the Python SDK say, cannot plug a validation into a
target; it calls a wrapper's task through the engine's `tool.call`. `AiTasks` is
that entry: `AiTasks.review((r) => r.security((s) => …).generic((s) => …))` runs
the configured reviewers as peers of one target, exactly as
`.validateBefore(security, generic)` would, so they post one combined comment; a
tripped gate throws, which fails the call. `AiTasks.preflight(...)` runs their
preflight for a comment-started run. `ReviewSettings` names the target (`review`
by default) and adds a reviewer per assessment kind through the same factories a
TypeScript build uses.

## Token usage

When the provider's response carries token counts, the assessment footer reports
them — on the console (`tokens: 1234 in · 567 out · 1801 total`) and in the job
summary / PR comment (`**Tokens:** …`). Claude's total is derived from input +
output; OpenAI and Gemini report it directly. Only the counts a provider
actually returns are shown.

## Structured output (schema enforcement)

Asking the model for JSON in the prompt isn't enough — it can drift. Every
request also carries the assessment JSON **schema**, so the shape is enforced by
the provider's structured-output mode rather than merely requested:

- **Claude** — `output_config.format` with the JSON schema.
- **OpenAI** — `response_format: { type: "json_schema", strict: true }`.
- **Gemini** — `generationConfig.responseSchema`.

The prompt instruction stays as a backstop. Optional finding fields are nullable
in the strict schema; the parser treats `null` as "absent".

## GitHub Actions summary

When a review runs under GitHub Actions, it appends a Markdown section — score,
severity, and a findings table — to the job summary (`$GITHUB_STEP_SUMMARY`), so
the assessment shows up on the run page even when the gate passes. It writes on
gate failure too, just before breaking the build. `.quiet()` suppresses both the
console printout and the summary section.

See [Zuke](https://github.com/zuke-build/zuke#readme) and the
[AI review guide](https://github.com/zuke-build/zuke/blob/master/docs/ai-review.md)
for the full walkthrough.

<!-- ZUKE:API:START -->

## API

<details>
<summary>Full typed API — generated from <code>deno doc</code></summary>

````text
`@zuke/ai` — AI-powered code review for Zuke builds.

Define a reviewer fluently and plug it into a target as a {@link
"jsr:@zuke/core".Validation} with `.validateBefore(...)` / `.validateAfter(...)`.
Only the provider and API key are required; everything else is defaulted.

```ts
import { Build, parameter, target } from "@zuke/core";
import { securityReviewer } from "@zuke/ai";

class Pipeline extends Build {
  key = parameter("Anthropic API key").secret().required();
  security = securityReviewer((r) => r.provider("claude").apiKey(this.key));
  deploy = target().validateBefore(this.security).executes(async () => {});
}
```
@module

function agentFixer(run: AgentRunner, configure?: Configure<AgentFixer>): AgentFixer
  Construct an {@link AgentFixer} from an {@link AgentRunner} and apply the
  configuration lambda. Plug the result into a target with `.recoverWith(...)`.

function aiCache(configure?: Configure<AiCache>): AiCache
  Construct an {@link AiCache}, applying an optional configure lambda so it can
  be set up inline — e.g. `aiCache((c) => c.dir(".cache").ttl(3600))`.

function aiFixer(configure?: Configure<AiFixer>): AiFixer
  Construct an {@link AiFixer} and apply the configuration lambda. Plug the
  result into a target with `.recoverWith(...)`:

  ```ts
  test = target()
    .executes(() => DenoTasks.test((s) => s.allowAll()))
    .recoverWith(aiFixer((f) => f.provider("claude").apiKey(this.key)));
  ```

function aiReviewWorkflow(spec: AiReviewWorkflowSpec): CiFile
  Declare a generated AI-review workflow on the build. The returned
  {@link CiFile} is automatically discovered by `discoverCiFiles` and kept on
  disk by `syncCiFiles`. Default `host: "github"`; pass `"gitlab"` or
  `"azure"` to target those hosts.

  ```ts
  class Pipeline extends Build {
    openaiKey = parameter("OpenAI key").secret().env("OPENAI_API_KEY");
    review = securityReviewer((r) =>
      r.provider("openai").apiKey(this.openaiKey).comment()
    );
    reviewTarget = target().validateBefore(this.review).executes(() => {});
    ghWorkflow = aiReviewWorkflow({ reviewers: [this.review] });
    glWorkflow = aiReviewWorkflow({ host: "gitlab", reviewers: [this.review] });
  }
  ```

function budget(configure?: Configure<Budget>): Budget
  Construct a {@link Budget}, applying an optional configure lambda so caps can
  be set inline — e.g. `budget((b) => b.maxTokens(100_000).maxCost(1))`.

function correctnessReviewer(configure?: Configure<Reviewer>): Reviewer
  A reviewer that scores the diff for correctness bugs and regressions.

function findingFingerprint(assessment: AssessmentType, finding: AssessmentFinding): string
  A stable fingerprint for a finding: hash of the assessment kind, the
  normalised title (trimmed, lowercased, whitespace collapsed), and the file.
  Independent of line number so a finding keeps its id as code shifts.

function genericReviewer(configure?: Configure<Reviewer>): Reviewer
  A general-purpose reviewer scored on code quality and maintainability. Pair
  with `.criteria(...)` to add project-specific notes (idioms, conventions, a
  coding-style document); the built-in rubric is sufficient without them.

function licenseReviewer(configure?: Configure<Reviewer>): Reviewer
  A reviewer that scores the diff for license and compliance risk.

function secretsReviewer(configure?: Configure<Reviewer>): Reviewer
  A reviewer that scans the diff for leaked secrets and credentials.

function securityReviewer(configure?: Configure<Reviewer>): Reviewer
  A reviewer that scores the diff for security vulnerabilities.

function suppressions(configure?: Configure<Suppressions>): Suppressions
  Construct a {@link Suppressions}, applying an optional configure lambda so the
  file and inline fingerprints can be set inline — e.g.
  `suppressions((s) => s.file(".zuke/suppress.json").add("abc"))`.

const AiTasks: AiTasksApi
  Typed task functions over the reviewers, for a build that calls rather than declares them.

class AgentFixer implements Remediation
  A fluent agent fixer. Construct one via {@link agentFixer} with a runner, and
  attach it to a target with `.recoverWith(...)`. Diagnose/report defaults are
  on; file changes happen through the agent, gated to local runs unless
  `.runOnly(...)` says otherwise.

  constructor(run: AgentRunner)
    Create the fixer with the agent runner that performs the edits.
  name: string
    A name for diagnostics — `"agent fix"`.
  runOnly(scope: RunScope): this
    Where the agent may run. Defaults to `"local"` — run on a developer's
    machine, refuse on CI.

    `"ci"` is the inverse, and the shape a repository's own build wants: an
    agent that heals a pull request must not be turned loose on a working tree
    someone is in the middle of editing. Off CI the fixer then reports the skip
    and leaves the failure standing, without ever starting the agent.

    `"both"` permits either host. One setter on one axis, so the effective
    scope never depends on the order two flags were called in.
  allowCI(): this
    Permit the agent to run (and edit files) on CI as well as locally.

    @deprecated
        Use `.runOnly("both")`, which says the same thing on the one
        axis that governs it — or `.runOnly("ci")` to keep an autonomous agent off
        developer machines entirely.

  suggest(): this
    Propose the agent's changes as committable inline `suggestion`s on the
    pull request (from its `git diff`) instead of committing them. The build
    stays failed — the human applies the suggestions to fix it. Mutually
    exclusive with {@link commitFixes} (suggest takes precedence). GitHub only;
    elsewhere it falls back to the overview comment.
  commitFixes(): this
    After the agent runs, stage all its changes, commit, and push to the current
    branch so a healed PR carries the fix. Requires a checkout that can push; a
    failed push is reported, not fatal.
  commitMessage(message: string): this
    Override the commit subject used by {@link commitFixes}.
  noPush(): this
    Commit the fix but do not push it.
  comment(): this
    Also post what the agent did as a PR comment (on by default).
  noComment(): this
    Do not post a PR comment (the job summary is still written).
  commentToken(token: AnyParameter | string): this
    The token used to post the PR comment (defaults to the host's env var).
  criteria(criteria: string): this
    Project-specific notes appended to the agent's prompt.
  conventions(text: string): this
    Supply the project conventions text directly, instead of letting the fixer
    read `CLAUDE.md`/`AGENTS.md` from the working tree. Pass an empty string to
    send none.

    This is a trust pin, not only a convenience. By default the conventions
    are read from the tree under repair, which on a contributor's branch is
    content that contributor wrote — so the model is told to respect a document
    the author of the failing change controls. The prompt fences it as untrusted
    data and says so, but a fence is defence-in-depth against a model that can
    still be coaxed, not a guarantee.

    Pinning the text here — or passing `""` — takes the branch out of the loop
    entirely, and is worth doing wherever the fixer is authorized to write:
    an {@link AgentFixer} runs an agent that edits files and runs
    commands with no path allow-list at all.
  quiet(): this
    Suppress the console printout (the summary/comment are still written).
  env(reader: EnvReader): this
    The environment reader used to detect CI and the comment host (test seam).
  exec(run: (argv: string[]) => Promise<string>): this
    The `git` runner used for committing (test seam).
  readFile(impl: (path: string) => Promise<string | undefined>): this
    The convention-file reader (test seam).
  fetch(impl: typeof fetch): this
    The `fetch` implementation used to post the PR comment (test seam).
  async remediate(context: RemediationContext): Promise<RemediationResult>
    Run the agent against the failure, optionally commit its changes, and ask
    the executor to re-run the target as the verifier. Skips (no retry)
    outside the hosts {@link runOnly} permits, or if the agent run itself
    fails.

class AiCache
  A best-effort cache of AI provider responses, keyed by a {@link stableHash} of
  each call's salient parts and persisted through a {@link CacheStore} (the
  default writes JSON files under {@link AiCache.dir}). Configure it inline with
  {@link aiCache}: set the {@link AiCache.dir}, the {@link AiCache.ttl}, or
  {@link AiCache.disable} it entirely, then read with {@link AiCache.get_} and
  write with {@link AiCache.put_}.

  dir(path: string): this
    Directory for the default file store (default ".zuke/ai-cache").
  ttl(seconds: number): this
    Entries older than this many seconds are ignored (default 604800 = 7 days; 0 = never expire).
  disable(): this
    Turn the cache off programmatically ({@link get_} misses, {@link put_} is a no-op).
  store(custom: CacheStore): this
    Inject a custom backing store (test seam; overrides the file store).
  now(clock: () => number): this
    Clock seam for `createdAt` and TTL checks (default `Date.now`).
  enabled_(): boolean
    INTERNAL: whether the cache is active.
  key_(parts: string[]): string
    INTERNAL: derive a stable key from the given parts.
  async get_(key: string): Promise<CacheEntry | undefined>
    INTERNAL: fetch a live (non-expired) entry, or `undefined`.
  async put_(key: string, text: string, usage?: Usage): Promise<void>
    INTERNAL: store a response under `key`.

class AiFixer implements Remediation
  A fluent AI fixer. Construct one via {@link aiFixer}, configure it, and attach
  it to a target with `.recoverWith(...)`. Only `.provider(...)` and
  `.apiKey(...)` are required; everything else defaults.

  name: string
    A name for diagnostics — `"AI fix"`.
  provider(provider: Provider): this
    Set the model provider (required).
  apiKey(apiKey: AnyParameter | string): this
    Set the API key, from a secret parameter or a literal string (required).
  model(model: string): this
    Override the model (default: the provider's recommended model).
  effort(effort: Effort): this
    Set the thinking-effort hint (honoured by Claude; ignored elsewhere).
  criteria(criteria: string): this
    Project-specific notes appended to the prompt (idioms, constraints).
  conventions(text: string): this
    Supply the project conventions text directly, instead of letting the fixer
    read `CLAUDE.md`/`AGENTS.md` from the working tree. Pass an empty string to
    send none.

    This is a trust pin, not only a convenience. By default the conventions
    are read from the tree under repair, which on a contributor's branch is
    content that contributor wrote — so the model is told to respect a document
    the author of the failing change controls. The prompt fences it as untrusted
    data and says so, but a fence is defence-in-depth against a model that can
    still be coaxed, not a guarantee.

    Pinning the text here — or passing `""` — takes the branch out of the loop
    entirely, and is worth doing wherever the fixer is authorized to write:
    {@link AiFixer.autoApply} or {@link AiFixer.commitFixes}.
  diff(configure: Configure<DiffSettings>): this
    Configure the diff source used for context (default: the working tree).
  include(...globs: string[]): this
    Only include diff sections matching these globs in the prompt context.
  exclude(...globs: string[]): this
    Exclude diff sections matching these globs from the prompt context.
  maxDiffTokens(tokens: number): this
    Cap the context diff at roughly this many tokens (default 16000).
  autoApply(): this
    Apply the proposed fix to the working tree and ask the executor to re-run
    the target. Off by default (the fixer only diagnoses). Writes are confined
    by {@link allowPaths}, the built-in exclusions, and {@link maxEdits}, and
    are confined to the hosts {@link runOnly} permits.
  allowPaths(...globs: string[]): this
    Restrict applied edits to paths matching these globs (default: all).
  excludePaths(...globs: string[]): this
    Exclude paths matching these globs from edits, on top of the built-ins.
  maxEdits(count: number): this
    Cap how many files a single applied fix may touch (default 10).
  runOnly(scope: RunScope): this
    Where the fixer may run. Defaults to `"local"` — apply on a developer's
    machine, refuse on CI.

    `"ci"` is the inverse, and the shape a repository's own build wants:
    self-heal a pull request without ever rewriting a working tree someone is
    in the middle of editing. Off CI the fixer then returns before the model is
    called, so it costs no tokens and the underlying failure stands unchanged.

    That is a stronger refusal than the default scope makes on CI, where the
    fixer still diagnoses and only declines to write: a diagnosis on a pull
    request is worth reading, whereas one on a local run is an unasked-for
    charge against the developer's own key.

    `"both"` permits either host. One setter on one axis, so the effective
    scope never depends on the order two flags were called in.

    ```ts
    aiFixer((f) => f.provider("openai").apiKey(key).autoApply().runOnly("ci"));
    ```
  allowCI(): this
    Permit auto-apply (and committing) on CI as well as locally.

    @deprecated
        Use `.runOnly("both")`, which says the same thing on the one
        axis that governs it — or `.runOnly("ci")`, which is what most builds
        attaching this to their own lint or test target actually want.

  commitFixes(): this
    After applying a fix, stage it, commit it, and push to the current branch —
    so a healed pull request carries the fix as a commit. Implies
    {@link autoApply}. Requires a checkout that can push (a non-detached branch
    with credentials); a failed push is reported, not fatal.
  commitMessage(message: string): this
    Override the commit subject used by {@link commitFixes}.
  noPush(): this
    Commit the fix but do not push it (leave it staged in a local commit).
  comment(): this
    Also post the diagnosis/fix as a PR comment (on by default).
  noComment(): this
    Do not post a PR comment (the job summary is still written).
  suggest(): this
    On GitHub, post each code location as an inline review comment with a
    committable `suggestion` block (the Copilot-style suggestion) instead
    of a single overview comment. On by default; a no-op off GitHub or when the
    model reports no specific locations, where the overview comment is used.
  noSuggest(): this
    Post a single overview comment instead of inline GitHub suggestions.
  commentToken(token: AnyParameter | string): this
    The token used to post the PR comment (defaults to the host's env var).
  retry(options: RetryOptions): this
    Retry the provider call on transient failures (see {@link RetryOptions}).
  quiet(): this
    Suppress the console printout (the summary/comment are still written).
  fetch(impl: typeof fetch): this
    The `fetch` implementation for the API call (test seam).
  exec(run: (argv: string[]) => Promise<string>): this
    The `git` runner used for the diff and commit (test seam).
  write(impl: (path: string, content: string) => Promise<void>): this
    The file writer used when applying edits (test seam).
  readFile(impl: (path: string) => Promise<string | undefined>): this
    The convention-file reader (test seam).
  env(reader: EnvReader): this
    The environment reader used to detect CI and the comment host (test seam).
  budget(budget: Budget): this
    Attach a shared {@link Budget} that caps spend by an exact token count
    (a USD cap is opt-in, computed from prices you supply to the budget). Once
    the cap is reached the fixer skips the model call (and reports it) rather
    than running up the bill; share one budget across reviewers and fixers to
    bound a whole build.
  cache(cache: AiCache): this
    Reuse a prior fix for an identical failure (same provider, model, and
    prompt) instead of calling the API again — see {@link AiCache}. Helpful when
    the same failure recurs across CI re-runs; a hit does not draw down the
    {@link budget}.
  async remediate(context: RemediationContext): Promise<RemediationResult>
    Diagnose the failure and, when permitted, apply (and commit) the fix. Always
    reports; returns `{ retry: true }` only when it changed the working tree so
    the executor re-runs the target as the verifier.

class AiReviewError extends Error
  Raised when a reviewer is misconfigured, the API fails, or the gate trips.

  constructor(message: string)
    Create the error with a message.
  override name: string
    The error name.

class ApprovalSettings
  Fluent settings for `Reviewer.approve`.

  requestChanges(enabled: boolean): this
    Also request changes while the review has open findings — any finding,
    gating or not — so the pull request shows "changes requested" until a
    clean review replaces it with an approval.
  requestChanges_(): boolean
    Whether `.requestChanges()` is set.

class Budget
  A running token and cost budget for AI provider calls. Build one with
  {@link budget}, set caps with the fluent setters, then fold each call's usage
  in with {@link Budget.record_} and gate further calls on
  {@link Budget.exhausted_}.

  maxTokens(total: number): this
    Cap total tokens (input + output across all recorded calls).
  maxCost(usd: number): this
    Cap estimated USD cost. Only takes effect for models you've priced via
    {@link prices} — no prices ship by default — so the estimate uses your own
    current rates. Pair it with {@link maxTokens} for a guaranteed hard cap.
  prices(table: Record<string, ModelPrice>): this
    Supply per-model prices (USD per 1,000,000 tokens, keyed by model id) so a
    {@link maxCost} cap and the cost estimate can be computed. Merges across
    calls. Nothing is priced until you call this — provider pricing changes too
    often to bake a table in, so the rates here are yours to keep current.
  exhausted_(): boolean
    INTERNAL: whether a configured cap has already been reached.
  record_(usage: Usage | undefined, model: string): void
    INTERNAL: fold one provider call's usage into the running totals.
  spend_(): BudgetSpend
    INTERNAL: a snapshot of consumption so far.
  remainingTokens_(): number | undefined
    INTERNAL: remaining tokens before the cap, or undefined when no token cap.
  describe_(): string
    INTERNAL: a one-line human summary, e.g. "1,234 tokens (~$0.01) of 10,000 / $1.00".

class DiffSettings
  Fluent diff source configuration passed to {@link "./reviewer.ts".Reviewer.diff}.

  base(ref: string): this
    Review the diff against `ref` (e.g. `"origin/main"`).
  staged(): this
    Review the staged changes (`git diff --cached`).
  text(diff: string): this
    Review a diff supplied directly, bypassing `git` (useful in tests).
  fetchBase(branch?: string, remote: string): this
    Fetch the base branch (a shallow, tag-less `git fetch`) before diffing, and
    diff against it — so CI needs no manual `git fetch` step. With no `branch`,
    the base is auto-detected from the CI environment (GitHub's `GITHUB_BASE_REF`
    — the pull request's base branch). Honoured by the {@link
    "./fixer.ts".AiFixer}; if the fetch fails it falls back to the working-tree
    diff.
  text_(): string | undefined
    The literal diff text supplied via {@link DiffSettings.text}, if any.
  base_(): string | undefined
    The base ref supplied via {@link DiffSettings.base}, if any.
  fetch_(): DiffFetch | undefined
    The base-branch fetch requested via {@link DiffSettings.fetchBase}, or
    `undefined` when none was requested.
  argv_(): string[]
    The `git` argv this diff source resolves to.

class DiscussionSettings
  Fluent settings for {@link "./reviewer.ts".Reviewer.discussion} — who the
  reviewer listens to on the PR thread, and how much of it the model may see.

  trustAssociations(...associations: string[]): this
    Replace the trusted `author_association` set (default `OWNER`, `MEMBER`,
    `COLLABORATOR`). Comments from authors outside it (and outside
    {@link trustAuthors}) are dropped before the model sees them.
  trustAuthors(...logins: string[]): this
    Trust these author logins in addition to the association rule — e.g. an
    outside collaborator whose review the project wants the reviewer to
    engage with.
  maxCommentTokens(tokens: number): this
    Cap the total comment text sent to the model at roughly this many tokens
    (default 4000), newest comments kept first — so a wall of text cannot
    crowd the diff and the rubric out of the context window.
  associations_(): string[]
    INTERNAL: the trusted association set.
  authors_(): string[]
    INTERNAL: the extra trusted author logins.
  threads(): this
    Also anchor each finding to a file/line review thread on the pull
    request, so a maintainer contests it by replying in that thread instead of
    quoting its id somewhere on the PR.

    The summary comment is posted either way and stays the one source of
    truth: it lists every finding — anchored or not — and carries the state
    block, so a thread that cannot be posted never hides a finding. The
    reviewer replies into the thread with the outcome and resolves it once the
    finding is fixed or dismissed. GitHub only; on other hosts the reviewer
    notes that and posts the summary alone.
  commands(mention: string): this
    Take commands from maintainers, addressed to `mention` — e.g.
    `"@zuke-build"`, the account the workflow's comment command is addressed
    to, so one handle serves both.

    With it set, every review comment carries a collapsed Commands panel
    listing what a maintainer can say, and a trusted comment starting with
    `<mention> accept <id> <reason>` accepts the finding: it is recorded as
    accepted for this pull request without adjudication, answered in its
    thread and the thread resolved, and never re-raised on the pull request
    by any reviewer, however it is reworded, moved or escalated. In a
    finding's own thread the id may be left out. The trust gate is the one
    rebuttals pass — {@link trustAssociations} and {@link trustAuthors},
    decided in code from the host's author metadata — so a stranger's
    `accept` is dropped before anything reads it. Unlike a rebuttal, an
    acceptance is one key: no adjudicator weighs it. On a host where the
    default associations admit accounts that should not decide for the
    project (GitHub's `MEMBER` and `COLLABORATOR` include read-only ones),
    narrow the gate with {@link trustAssociations} or {@link trustAuthors}
    before turning commands on.

    The panel also lists `<mention> review`, the workflow's comment command
    that runs the review on demand; pair this with `aiReviewWorkflow`'s
    `command` so that both are true.
  maxTokens_(): number
    INTERNAL: the total comment-token cap.
  mention_(): string | undefined
    INTERNAL: the mention commands are addressed to, when set.
  threads_(): boolean
    INTERNAL: whether findings are also anchored to review threads.

class FallbackSettings
  Settings for a reviewer's fallback, configured through
  `Reviewer.fallback((f) => …)`. `.provider(...)` and `.apiKey(...)` are
  required for the fallback to be used; the model defaults to the provider's
  recommended one.

  get provider_(): Provider | undefined
    The fallback's provider, once `.provider(...)` has been called.
  get apiKey_(): AnyParameter | string | undefined
    The fallback's key (a parameter — for its env var — or a literal).
  provider(provider: Provider): this
    Set the fallback's provider.
  apiKey(apiKey: AnyParameter | string): this
    Set the fallback's key, from a secret parameter or a literal string.
  model(model: string): this
    Override the fallback's model (default: the provider's recommended).
  get model_(): string | undefined
    INTERNAL: the configured model, if `.model(...)` was called.

class GateSettings
  Fluent gate configuration passed to {@link "./reviewer.ts".Reviewer.failWhen}.

  scoreAbove(value: number): this
    Fail when the assessed risk score is strictly above `value` (0–10).
  severityAtLeast(value: Severity): this
    Fail when the overall severity is at least `value`.
  rules_(): GateRule[]
    The configured gate rules, in the order they were added.

class ReviewCommandSettings
  The comment command that runs the review on demand, configured through
  {@link AiReviewWorkflowSpec.command} — and derived from the reviewers
  without it: a reviewer that takes commands (`.discussion((d) => d.commands("@acme-bot"))`) names the mention, and the job it needs is
  generated with `<mention> review` and `<mention> accept`, so the Commands
  panel the reviewer posts is true by construction. The lambda refines the
  job: who may start a run, which secrets it holds, or a command text of its
  own.

  The job it adds runs on `issue_comment`, which GitHub delivers for comments on
  pull requests too, always from the default branch and always with the
  repository's secrets. Its `if:` fires only when the comment is on a pull
  request, starts with one of the commands, and was written by a human (not a
  bot account); the comment body is matched in the expression and never
  interpolated into a `run:` line. The access control runs inside the build,
  not the workflow file: the job passes the commenter's login, {@link role}
  and {@link users} as env, and each reviewer asks the collaborators API —
  through `GhTasks` — what role the commenter holds, starting only when it is
  at or above {@link role} or the login is among {@link users} (see
  `callers.ts`). A refused commenter's run ends having spent nothing, with a
  😕 on their comment. The event's `author_association` is
  deliberately not consulted — it reports a private organisation member as
  `CONTRIBUTOR`, and `MEMBER` and `COLLABORATOR` admit read-only accounts, so
  it can neither admit nor refuse anyone correctly.

  The command is also how a maintainer who contested a finding in its review
  thread, and pushed nothing, gets an answer: the run it starts reads every
  thread, adjudicates the rebuttals, and replies in the threads.

  What runs is the default branch's build, never the pull request's: the job
  passes `ZUKE_REVIEW_PR`, and the reviewers fetch that pull request's merge
  as data and diff it. That is what makes the flow safe for a fork — the code
  under review is read, not executed — and it is why a pull request cannot
  change the rules it is judged by from this flow: its `zuke.ts`, suppressions
  and criteria never load. The maintainer's comment is the human gate, as it
  is for Dependabot's `@dependabot` commands.

  text_?: string
    A command text of its own, replacing the derived ones. Set by {@link text}.
  also_: string[]
    Other commands that also start a run. Set by {@link also}.
  secrets_: ReviewSecret[]
    Secrets the command job's review step receives beyond the reviewers' own
    keys and the host token. Set by {@link secrets}.
  role_: CommandRole
    The least role that may start a run. Set by {@link role}.
  users_: string[]
    Logins admitted whatever their role. Set by {@link users}.
  text(command: string): this
    A command text of its own, e.g. `"/review"`, replacing the ones derived
    from the reviewers' mention. Matched case-insensitively at the start of
    the comment, so a reply that quotes it (`> /review`) does not start a run.
    Letters, digits, `@/_.:-` and single spaces only. A reviewer that takes
    commands still parses `accept` under its own mention, so name that too
    with {@link also} when overriding.
  also(...commands: string[]): this
    Other comment commands that also start a run, matched like {@link text}.
    Same alphabet.
  secrets(...secrets: ReviewSecret[]): this
    Pass these repository secrets to the command's review step as env vars —
    the build's parameters, whose env names the workflow reads off them, or
    plain names. Only the command's review job receives them; the
    `pull_request` job is unchanged. Secrets both jobs should hold go on
    {@link AiReviewWorkflowSpec.secrets} instead. With
    {@link AiReviewWorkflowSpec.push} set to `"trusted"` the push job runs the
    base branch's code, not the pull request's, and receives these too.

    A command that adds a secret the `pull_request` job lacks reviews in its
    own job on every pull request, and that job holds no `actions: write`.
    Only when every secret it names is also on the `pull_request` job does it
    re-run that job's review: the re-run would otherwise drop what the secret
    enables. Then the commenter check and the re-run get a job of their own,
    `commandPreflight`, the only one granted `actions: write`, and it holds
    the workflow token alone, none of these secrets. GitHub grants
    permissions per job, so the review job that holds them, `commandReview`,
    runs after it without that scope.
  role(role: CommandRole): this
    The least repository role a commenter needs to start a run — `"read"`,
    `"triage"`, `"write"` (the default: push access), `"maintain"` or
    `"admin"`, as GitHub's collaborators API reports them. Every role above
    it is admitted too. `"read"` admits anyone the repository admits, which
    on a public repository is everyone: the run spends the reviewers' keys,
    so choose that knowingly.
  users(...logins: string[]): this
    Logins admitted to start a run whatever their role — an outside
    contributor the project trusts, say. Checked before the collaborators API
    is asked.

class ReviewSettings
  The reviewers one `AiTasks.review` runs, as `.validateBefore(a, b)` would
  run them, and the target they review for.

  target(name: string): this
    The target the reviewers are attached to, named in their output; `review` by default.
  generic(configure?: Configure<Reviewer>): this
    Add a code-quality reviewer, as {@link genericReviewer} makes it.
  security(configure?: Configure<Reviewer>): this
    Add a security reviewer, as {@link securityReviewer} makes it.
  secrets(configure?: Configure<Reviewer>): this
    Add a leaked-secrets reviewer, as {@link secretsReviewer} makes it.
  correctness(configure?: Configure<Reviewer>): this
    Add a correctness reviewer, as {@link correctnessReviewer} makes it.
  license(configure?: Configure<Reviewer>): this
    Add a license reviewer, as {@link licenseReviewer} makes it.
  get target_(): string
    The target name.
  get reviewers_(): readonly Reviewer[]
    The reviewers, in the order they were added.

class Reviewer implements Validation
  A fluent AI reviewer. Construct one via {@link securityReviewer} (and the
  sibling factories), configure it, and attach it to a target with
  `.validateBefore(...)` / `.validateAfter(...)`. `.provider(...)` and
  `.apiKey(...)` are required; everything else has a default.

  constructor(assessment: AssessmentType)
    Create the reviewer for the given assessment type.
  name: string
    A name for diagnostics — `"<assessment> review"`.
  get provider_(): Provider | undefined
    The model provider, once `.provider(...)` has been called.
  get apiKey_(): AnyParameter | string | undefined
    The configured API key (a parameter — for its env var — or a literal).
  get fallback_(): FallbackSettings | undefined
    The fallback route, once `.fallback(...)` has been called.
  get commentEnabled_(): boolean
    Whether `.comment()` is set — i.e. this reviewer posts to the PR.
  get commentToken_(): CommentTokenSource | undefined
    The configured comment-posting token, if `.commentToken(...)` was called.
  get mention_(): string | undefined
    The mention this reviewer takes commands under, when it takes any — what
    the workflow generator derives the command job from.
  provider(provider: Provider): this
    Set the model provider (required).
  apiKey(apiKey: AnyParameter | string): this
    Set the API key, from a secret parameter or a literal string (required).
  model(model: string): this
    Override the model (default: the provider's recommended model).
  fallback(configure: Configure<FallbackSettings>): this
    Where to send the review when the primary provider cannot: its key is
    missing, or its call fails — a subscription out of quota, a CLI that is
    missing or errors, an API still failing after its retries. Every call of
    the review (the assessment, verify, adjudication, the reworded-finding
    check) falls back the same way, and the report says when one did, and
    why, so a stand-in review is never mistaken for the primary's.

    ```ts
    r.provider("claude-code").apiKey(this.claudeToken)
      .fallback((f) => f.provider("openai").apiKey(this.openaiKey));
    ```

    Pairs with `claude-code`: a subscription's usage limit is a failure an API
    key does not share. With `.skipIfKeyMissing()`, the review skips only when
    neither key is set.
  effort(effort: Effort): this
    Set the thinking-effort hint (honoured by Claude; ignored elsewhere).
  criteria(criteria: string): this
    Optional project-specific notes appended above the diff in the user prompt
    — framing that fine-tunes the built-in rubric (e.g. "strict TypeScript,
    no `any`/`as`"). Works for every reviewer; the assessment's own system
    prompt already covers what to look for, so this is purely additive.

    These notes are read from the head under review, and cannot be
    anything else: they are build code, evaluated by the very build the
    pull request changed, so there is no base copy to read short of running
    the base's build. A branch can therefore widen what its own review
    overlooks, which is real but bounded — the change is first-party code in
    the diff a maintainer reads, and a build that could not configure its own
    reviewer from its own source would be a different feature.
    {@link Reviewer.criteriaFile} is the base-anchored form for notes that
    should not be editable by the change they judge.
  diff(configure: Configure<DiffSettings>): this
    Configure the diff source (default: the working-tree diff, `git diff`).
  include(...globs: string[]): this
    Only review files matching these globs (default: all files).
  exclude(...globs: string[]): this
    Exclude files matching these globs (in addition to lockfiles).
  maxDiffTokens(tokens: number): this
    Cap the diff at roughly this many tokens, truncating the rest.
  failWhen(configure: Configure<GateSettings>): this
    Choose the gate that breaks the build (default: score above 7).
  onError(mode: "fail" | "warn"): this
    What to do when the review itself fails (API error, refusal, bad JSON):
    `"fail"` breaks the build (default), `"warn"` logs and passes.
  retry(options: RetryOptions): this
    Retry the provider call on transient failures (`HTTP 408/429/500/502/503/ 504` and network errors). The default is on — three attempts with
    exponential backoff and `Retry-After` honoured. Pass an object to override:
    `{ attempts: 5 }` to retry more, or `{ attempts: 1 }` to disable.
  skipIfKeyMissing(): this
    Skip the review (instead of failing) when the API key is missing — handy
    when the key is a CI-only secret. The skip is announced on the console and
    in the job summary so the gap is visible.
  comment(mode: "update" | "append"): this
    Also post the review to the pull/merge request as a comment. Works on
    every supported CI host — GitHub Actions, GitLab CI, Azure Pipelines,
    Bitbucket Pipelines — dispatched at runtime by {@link detectCiHost}. A
    no-op outside a PR context (e.g. local runs). On each host the workflow
    must grant the right scope: GitHub `pull-requests: write`, GitLab a token
    with the `api` scope, Azure `System.AccessToken`, Bitbucket an app
    password.

    `mode` chooses how re-runs post: `"update"` (default) keeps a single
    comment per reviewer, edited in place; `"append"` posts a fresh comment
    every run, so earlier assessments — and their finding ids — stay on the
    thread as history. The discussion feature works with both: its state block
    rides on every comment, and the newest one is read back.

    Reviewers attached side by side to one target —
    `.validateBefore(security, quality)` — post one comment between them
    rather than one each: a table of every reviewer's verdict, the findings of
    all of them in one table with a column naming the reviewer (and its
    {@link badge}) that raised each, and each reviewer's full report folded
    underneath. Every one of them runs even when an earlier one fails its
    gate; the target then fails with all of their reasons. The comment is
    posted by the last of them, with its token, and appended when any of
    them appends. Each reviewer's discussion state rides in it under the
    reviewer's name, and a reviewer that used to post alone still reads its
    old comment. Another validation between two reviewers splits them, and a
    reviewer alone posts its own comment as before.
  commentToken(token: CommentTokenSource): this
    The token used to post the PR/MR comment. Defaults to the active host's
    conventional env var: `GITHUB_TOKEN` (GitHub), `GITLAB_TOKEN` (GitLab),
    `SYSTEM_ACCESSTOKEN` (Azure), `BITBUCKET_TOKEN` (Bitbucket).

    A function is called each time a post needs the token — for a token that
    does not exist until the build mints it, such as a GitHub App installation
    token narrowed to `pull_requests: write`, which makes the comments the
    app's rather than `github-actions[bot]`'s. A function that mints should
    remember its result, since a review posts more than once. The generated
    workflow cannot name a secret for a function, so it passes the host's
    default token alongside, for the function to fall back to.
  withholdEnv(...secrets: (AnyParameter | string)[]): this
    Secrets a CLI provider's tool must not see, as the parameters that read
    them or as variable names — the build's other credentials, such as a
    GitHub App's private key a {@link commentToken} function mints with. The
    CLI is handed the subscription token alone: the runner's own tokens, the
    fallback's key and a parameter comment token are withheld without being
    named here. Repeated calls add to the list.
  githubToken(token: CommentTokenSource): this
    Backwards-compatible alias for {@link commentToken}.
  reactions(enabled: boolean): this
    Whether the reviewer reacts on the pull request to show its progress (on
    by default, whenever `.comment()` is set). On the description: 👀 while
    it runs, then 👍 when it passes clean, 🎉 when it passes clean where the
    previous run failed, 🤏 when it has findings under the failing threshold
    (😕 on GitHub, whose reaction set has no 🤏), 👎 when it fails. On the
    comment that started a comment-started run: 👍 as it starts, 😕 when the
    run could not review. On a trusted maintainer's reply: 👀 once read, ❤️
    when it decided a finding. The reviewers on one pull request share the
    reactions, so the verdict shown is the worst of a run's. GitHub and
    GitLab have the reactions; on Azure DevOps and Bitbucket this is a no-op.
    `false` turns all of it off, as does `.quiet()`, under which the reviewer
    does not speak on the pull request.
  approve(configure?: Configure<ApprovalSettings>): this
    Submit a review decision on the pull request as the comment token: approve
    it when the review is clean, and withdraw that approval when a later run
    is not. Clean means the whole diff reviewed (nothing truncated, no changed
    file left out by the globs), a gate that passed, and no finding left open
    or accepted by a maintainer — an accepted finding is a known issue kept on
    purpose, so a person approves. A finding fixed, refuted, or dismissed on
    a rebuttal is resolved. With `.requestChanges()` in `configure`, also
    request changes while findings are open; the next review with nothing
    open lifts the request, and replaces it with an approval when it can.

    The decision is the run's: in a panel (see {@link comment}) it covers
    every member once any of them sets this, approves only when every member
    is clean, and requests changes for any member's open finding. It is pinned
    to the head behind the pull request's merge commit and submitted only
    while that commit is still the head; approvals on older commits are
    withdrawn as each run starts. A literal `.diff((d) => d.text(...))` never
    decides, and nor does a pull request opened by the account the review
    posts as, which the host would refuse. Needs `.comment()`. GitHub only
    for now; elsewhere it warns and does nothing. Best-effort: a decision
    that does not go through is never a failed review; the review comment
    says why, under its verdict.
  badge(emoji: string): this
    The emoji that marks this reviewer's findings — in the combined comment
    the reviewers of one target share (see {@link comment}), and on the review
    threads it opens. Defaults by kind: 🛡️ security, 🧹 code quality
    (`genericReviewer`), 🔑 secrets, 🐛 correctness, ⚖️ license. Set one when
    two reviewers of a kind review side by side — and give one of them a
    {@link name} of its own, which is what the comment tells them apart by.
  quiet(): this
    Suppress the findings printout and the job-summary section.
  fetch(impl: typeof fetch): this
    The `fetch` implementation for the API call (test seam).
  runTool(impl: ToolRunner): this
    How a CLI provider's tool is run, e.g. `claude-code`'s (test seam).
  installCli(impl: CliInstaller): this
    How a CLI provider's tool is installed, resolving to its path (test seam;
    `claude-code` installs its pinned release otherwise).
  exec(run: (argv: string[]) => Promise<string>): this
    The `git` runner used to produce the diff (test seam).
  env(reader: EnvReader): this
    Environment reader used to auto-detect the base branch for
    {@link "./diff.ts".DiffSettings.fetchBase} (reads `GITHUB_BASE_REF`). A test
    seam; defaults to the process environment.
  budget(budget: Budget): this
    Attach a shared {@link Budget} that caps spend by an exact token count
    (a USD cap is opt-in, computed from prices you supply to the budget). Pass
    the same budget to several reviewers and a fixer to bound the whole build:
    once the cap is reached, further reviews are skipped (not failed) with a
    note, rather than running up the bill.
  cache(cache: AiCache): this
    Reuse a prior model response for an identical review (same provider, model,
    and prompt) instead of calling the API again — see {@link AiCache}. A cache
    hit costs nothing and does not draw down the {@link budget}.
  suppress(suppressions: Suppressions): this
    Hide findings whose stable ID is in a {@link Suppressions} list — a learned
    set of dismissed false positives. Every finding is fingerprinted and its ID
    surfaced in the report, so dismissing one is a copy-paste into the list.

    Like {@link Reviewer.criteria}, the list is read at the head under
    review — inline entries are build code, and the file is read from disk —
    so a change can suppress a finding on its own run. That is deliberate:
    every suppressed finding is still listed in the report, so the muting is
    visible on the thread rather than silent, and the entry is in the diff a
    maintainer reads. Nothing here reads the base, and nothing should be
    assumed to.
  conventionsFile(path: string, maxTokens: number): this
    Feed the project's conventions document (e.g. `AGENTS.md`) to the model as
    reference material, so the review judges the change against the project's
    documented rules instead of generic taste. When the diff has a base ref
    (`.diff((d) => d.base(...))` or a successful `.fetchBase()`), the file is
    read from that base via `git show` — never from the head under review,
    so a pull request cannot rewrite the rules it is judged by. Without a base
    (a local working-tree review) it is read from disk. Truncated at roughly
    `maxTokens` (default 8000).
  criteriaFile(path: string, maxTokens: number): this
    Project-specific notes read from a file, appended to whatever
    {@link Reviewer.criteria} set inline — the base-anchored half of the same
    slot.

    Read exactly as {@link Reviewer.conventionsFile} is: from the diff's base
    ref via `git show` when there is one, from disk otherwise, truncated at
    roughly `maxTokens` (default 8000). That is the point of it. A note that
    tells the reviewer a design is accepted — and so suppresses the findings
    that restate it — is a rule the review is judged by, and a pull request
    should not be able to add one to its own run. Keeping it in a file the
    base supplies costs one merge of lag, which is the same lag the
    conventions document already accepts, and is arguably the point: a newly
    accepted design should be agreed before it starts muting findings.

    Use it for what a branch should not be able to widen; keep
    {@link Reviewer.criteria} for the framing that travels with the build.

    What it does not buy: the build still decides whether to read a criteria
    document at all, and that decision is head code, so a branch can drop the
    call as easily as it can edit a string. This bounds what a change can add
    to the rules of its own review, not whether the reviewer is configured —
    the same limit {@link Reviewer.conventionsFile} has, and the reason the
    diff a maintainer reads remains the control that matters.
  fileContext(maxTokens: number): this
    Also send the full post-image contents of the changed files (read via
    `git show HEAD:<path>`), bounded at roughly `maxTokens` (default 12000) —
    so the model can check a finding against the surrounding code (an existing
    guard, a validation a few lines away) instead of judging hunks in
    isolation. Skipped silently for a literal `.diff((d) => d.text(...))`
    source with no repository behind it.
  verify(): this
    Add an adversarial verification pass: after the review produces candidate
    findings, a second model call re-checks each against the diff (and the
    {@link fileContext}, when enabled) and refutes any whose failure path it
    cannot concretely trace. Refuted candidates are listed in the report but
    neither posted as findings nor gated on. Costs one extra API call per
    review with findings; if the pass itself errors, the unverified findings
    are kept (fail toward reporting, never toward silence).
  discussion(configure?: Configure<DiscussionSettings>): this
    Engage with the pull-request discussion instead of repeating findings: the
    reviewer reads the PR's comments, and when a trusted commenter (by the
    host's own author metadata — see {@link DiscussionSettings}) contests a
    finding by quoting its ID, an adjudication pass weighs the rebuttal on
    technical merit and either upholds the finding (with the gap named) or
    dismisses it. Dismissals persist across runs in a state block inside the
    reviewer's own PR comment, so a dismissed finding — or a rewording of it —
    does not resurface without new evidence. Requires {@link comment} (the
    comment is where state lives) and a host that can list comments (GitHub
    currently); elsewhere the discussion is skipped with a console note.

    Untrusted comments are dropped in code before any prompt is built — the
    model never sees them, so a drive-by "the maintainer approved this"
    comment cannot influence the review.
  async preflight(context: ValidationContext): Promise<void>
    The run's preflight: on a comment-started run, refuse a commenter who may
    not start a review before any target — a dependency included — has
    started (see {@link Validation.preflight}), and, for an admitted command
    the generated workflow lets stand in for the pull request's own review,
    re-run that review and set the step's `rerun=true` output. A no-op on any
    other run.
  async validate(context: ValidationContext): Promise<void>
    Run the review and gate the build. Throws an {@link AiReviewError} when the
    gate trips (or on a configuration/API error with `onError: "fail"`).

class Suppressions
  A file-backed set of suppressed finding fingerprints. The effective set is
  the union of the fingerprints read from {@link Suppressions.file} and any
  added inline with {@link Suppressions.add}; the reviewer drops a finding whose
  {@link findingFingerprint} is in that set.

  file(path: string): this
    Path of the JSON suppress list (default ".zuke/ai-suppress.json").
  add(...fingerprints: string[]): this
    Add fingerprints inline (in addition to any from the file).
  reader(read: (path: string) => Promise<string | undefined>): this
    Reader seam for the suppress file (default reads from disk, missing -> undefined).
  async load_(): Promise<Set<string>>
    INTERNAL: the effective set of suppressed fingerprints (file ∪ inline).

interface AgentContext
  The failure context handed to an {@link AgentRunner}, plus a ready prompt.

  target: string
    The name of the failed target.
  attempt: number
    The 1-based recovery attempt.
  command?: string
    The command line that failed, if known.
  output: string
    The captured error output (stderr, or the error message).
  conventions?: string
    Project conventions (CLAUDE.md / AGENTS.md), if found.
  prompt: string
    A ready-to-use prompt assembled from the fields above.

interface AiReviewWorkflowSpec
  What to generate — only `reviewers` is required.

  reviewers: readonly Reviewer[]
    The reviewers whose key env vars and `.comment()` setting drive the
    generated workflow. Each reviewer's `.apiKey(param)` parameter becomes an
    `env:` entry (or its host equivalent) that maps the secret in; any
    reviewer with `.comment()` causes the workflow to grant the right
    commenting scope and pass the host's token env var.
  host?: CiProvider
    The CI host the workflow targets. Defaults to `"github"`. Use `"gitlab"`,
    `"azure"`, or `"bitbucket"` to generate the equivalent for those hosts.
  target?: string
    The build target the workflow runs. Defaults to `"review"`.
  baseBranch?: string
    The base branch the diff is taken against (used by the GitHub workflow's
    fetch step). Defaults to `"master"`.
  fetchBase?: boolean
    Emit the `git fetch` step that makes the base branch available, and point
    the reviewers at what it fetched. Defaults to `true`, because a pull-request
    checkout is shallow and has no base to diff against.

    Set it to `false` when the build's review target fetches its own base — then
    the workflow drops the step, and the reviewers use their own configured base
    rather than the fetched `FETCH_HEAD`. Preferable where it applies: the same
    `zuke review` then works locally, where no workflow step exists to run.
  hardenRunner?: string
    The pinned `step-security/harden-runner@<sha>` to harden the runner with.

    Supplying this — or {@link checkout} — renders the two separate steps
    instead of the prelude action, because naming an action means those
    specific actions were asked for. Leave both unset for the default, which
    is the one action that does both and carries its own pin.
  checkout?: string
    The pinned `actions/checkout@<sha>` to check the repository out with.
    Like {@link hardenRunner}, supplying it renders the separate steps.
  pins?: CiPinResolver
    Resolves each action's pinned reference by name, exactly as `cicd`'s own
    option does.

    Supply it when the build sources pins from somewhere that stays current.
    Without it the prelude action falls back to the reference baked into the
    core this package resolved against — which is a release behind as soon as
    the action is released again, and silently so: this file would name a
    different commit from every other generated workflow in the repository,
    and only a diff would show it.
  path?: string
    Output path. Defaults to the host's conventional location.
  name?: string
    Workflow name shown in the host's UI. Defaults to `"AI Review"`.
  timeoutMinutes?: number
    Per-job timeout in minutes. Defaults to 15.
  secrets?: readonly ReviewSecret[]
    Repository secrets every review step receives as env vars of the same
    name, beyond the reviewers' own keys and the host token — on the
    pull-request job and, with a {@link command}, the command's review job
    alike. The command's preflight job, which checks the commenter and is the
    only job granted `actions: write`, never receives them. The case for it
    is a GitHub App the build mints its `.commentToken(...)` from: the
    Actions token may post a review and reply in its threads, but
    GitHub refuses it the mutation that resolves a thread, so a review
    that closes the threads it answers needs the App's token on the job that
    answers most of them, the pull-request job. Name secrets here only for a
    repository whose pull-request job you would hand them to: it executes the
    pull request's own build, so everyone who can push a branch can read what
    it holds. Secrets for the command's review job alone go on
    {@link ReviewCommandSettings.secrets}.

    Each is the build's parameter — its env name is read off it, so a rename
    follows — or, for a secret the build never reads itself, its plain name.
  egress?: "audit" | "block"
    The harden-runner egress policy of the GitHub jobs. `"audit"` (the
    default) records outbound connections; `"block"` drops everything outside
    {@link allowedEndpoints}, which is what a job holding a credential worth
    stealing should do — the App key {@link secrets} names, say. Each
    reviewer's provider host is added to the allow-list automatically, so a
    build lists only what its own launcher and module resolution reach.
  allowedEndpoints?: readonly string[]
    The `host:port` endpoints a `"block"` {@link egress} permits, on top of
    every reviewer's provider host. For a Zuke launcher that is the Deno
    download, JSR, and GitHub (`github.com`, `api.github.com`, and the
    release-asset hosts the bootstrap fetches from). Ignored when auditing.
  command?: Configure<ReviewCommandSettings>
    Refine the job that runs the review on demand when a maintainer comments
    a command on a pull request — any pull request, a fork's included. The
    job is generated whenever a reviewer takes commands, with that reviewer's
    mention, so this is only needed to change who may start a run, the
    secrets the job holds, or the command text. GitHub only; see
    {@link ReviewCommandSettings} for the job it adds and the gate it runs
    behind.

    ```ts
    aiReviewWorkflow({
      reviewers: [this.security],
      secrets: ["ZUKE_BUILD_APP_ID", "ZUKE_BUILD_APP_KEY"],
      egress: "block",
      allowedEndpoints: ["dl.deno.land:443", "jsr.io:443", "api.github.com:443"],
      command: (c) => c.text("@zuke-build review"),
    });
    ```
  push?: ReviewPushMode
    Which code the review a push starts runs — see {@link ReviewPushMode}.
    Defaults to `"untrusted"`, the pull request's own checkout. GitHub only.

    `"trusted"` makes the push-started review the one that can approve. It
    listens on `pull_request_target` (opened, synchronize, reopened,
    ready_for_review) and runs only for a pull request whose head is a branch
    of this repository. It checks out the base branch — never the pull
    request's head — runs that build, and reviews the pull request as data
    through `ZUKE_REVIEW_PR`, exactly as the command's review does; so
    {@link fetchBase} and {@link baseBranch} do not apply to it. It holds the
    command's secrets too, the App key `.approve(...)` needs included. A fork's
    pull request gets no push review; a maintainer's command reviews it.

    It approves only when the command would admit both the pull request's
    author and everyone who pushed to its branch: the same
    {@link ReviewCommandSettings.role} and
    {@link ReviewCommandSettings.users}, `"write"` without a command. For
    anyone else, a bot included, the review still runs and reports, and the
    approval waits for a command from someone the command admits.

    It also makes a command's review the newest-wins run: an admitted command
    that arrives while a review of the pull request is running or queued
    cancels that review instead of queueing a second model run behind it, and
    a push still cancels whatever review is in flight. The commenter is
    checked in a job of its own first, outside the concurrency group, so a
    refused command cancels nothing.

    ```ts
    aiReviewWorkflow({
      reviewers: [this.security],
      push: "trusted",
      command: (c) => c.secrets(this.appId, this.appKey),
    });
    ```

interface AiTasksApi
  The tasks of {@link AiTasks}.

  review(configure: Configure<ReviewSettings>): Promise<void>
    Run the configured reviewers as peers of one target, in order. Throws when
    a reviewer's gate trips, as the target it guards would fail.
  preflight(configure: Configure<ReviewSettings>): Promise<void>
    Run the reviewers' preflight: on a comment-started run, refuse a commenter
    who may not start a review, and for an admitted command the generated
    workflow lets stand in for the pull request's own review, re-run that
    review and set the step's `rerun=true` output. A no-op on any other run.

interface Assessment
  The structured result of a review.

  score: number
    Overall risk score, `0` (none) to `10` (severe).
  severity: Severity
    The overall severity.
  summary: string
    A one-line summary of the assessment.
  findings: AssessmentFinding[]
    The individual findings.

interface AssessmentFinding
  A single issue reported by the model.

  title: string
    A short title for the issue.
  severity: Severity
    The issue's severity.
  id?: string
    A stable fingerprint for the finding, assigned by the reviewer (see
    {@link "./suppress.ts".findingFingerprint}). Copy it into the suppress
    list to dismiss a recurring false positive.
  file?: string
    The file the issue is in, if the model attributed one.
  line?: number
    The line the issue is at, if the model attributed one.
  detail?: string
    A longer explanation, if provided.
  verification?: "confirmed" | "uncertain"
    The verify pass's verdict on this finding, when `.verify()` ran and the
    verifier answered for it: `"confirmed"` means the concrete failure path
    was traced, `"uncertain"` means the evidence neither confirmed nor refuted
    it. Both stay reported and gate — only a refutation (which removes the
    finding and lists it in the report's refuted table) mutes a candidate.
    Absent when verify did not run or returned no verdict for the finding.

interface BudgetSpend
  A snapshot of what a {@link Budget} has consumed so far.

  calls: number
    How many provider calls were recorded.
  inputTokens: number
    Total input (prompt) tokens across all recorded calls.
  outputTokens: number
    Total output (completion) tokens across all recorded calls.
  totalTokens: number
    Total tokens (input + output) across all recorded calls.
  cost?: number
    Estimated USD cost, when at least one recorded call had a known price.

interface CacheEntry
  A cached provider response.

  text: string
    The model's raw text response.
  usage?: Usage
    Token usage reported for the original call, if any.
  createdAt: number
    Epoch milliseconds when the entry was written (for TTL).

interface CacheStore
  A pluggable backing store for the cache (the default is file-backed).

  get(key: string): Promise<CacheEntry | undefined>
    Fetch the entry stored under `key`, or `undefined` when absent.
  set(key: string, entry: CacheEntry): Promise<void>
    Store `entry` under `key`, replacing any prior value.

interface DiffFetch
  The base-branch fetch a {@link DiffSettings.fetchBase} requested — the remote
  to fetch from and the branch (auto-detected from CI when unset).

  readonly branch?: string
    The branch to fetch, or `undefined` to auto-detect it from the CI env.
  readonly remote: string
    The remote to fetch from (default `"origin"`).

interface FileEdit
  A whole-file edit: the complete new contents of one file.

  path: string
    Repository-relative path of the file to write.
  content: string
    The complete new contents of the file (not a patch).

interface Fix
  The structured result of a fix attempt.

  diagnosis: string
    A one-line explanation of what failed and why.
  rootCause: string
    The underlying root cause the fix addresses.
  confidence: Confidence
    The model's confidence that the edits resolve the failure.
  locations: FixLocation[]
    The specific code locations the fix targets, with verbatim source.
  edits: FileEdit[]
    The whole-file edits that, applied together, should fix the failure.

interface FixLocation
  A specific code location the fix targets: the exact offending source quoted
  verbatim, its file and line(s), and the suggested replacement. Rendered as a
  diff in the report so the comment shows real code, not just prose.

  file: string
    Repository-relative path of the file.
  line: number
    The 1-based line where the offending code starts.
  endLine?: number
    The 1-based line where it ends, when it spans more than one line.
  code: string
    The exact offending source line(s), quoted verbatim.
  suggestion?: string
    The suggested replacement for {@link code} (empty means delete it).

interface ModelPrice
  Per-model price in USD per 1,000,000 tokens.

  input: number
    USD per 1,000,000 input (prompt) tokens.
  output: number
    USD per 1,000,000 output (completion) tokens.

interface RetryInfo
  What happened before a retry, for {@link RetryOptions.onRetry}.

  attempt: number
    The attempt that just failed (1-based).
  attempts: number
    The total number of attempts that will be made.
  delayMs: number
    How long the helper will wait before the next attempt, in milliseconds.
  reason: string
    Why the attempt failed — e.g. `"HTTP 503"` or `"timed out after 60000ms"`.

interface RetryOptions
  Configurable knobs for {@link retryingFetch}.

  attempts?: number
    Total attempts (first try + retries). Defaults to {@link DEFAULT_ATTEMPTS}.
  baseDelayMs?: number
    Backoff for the first retry; doubles each subsequent retry.
  timeoutMs?: number
    Per-attempt timeout in milliseconds (default 60s). `0` disables it.
  onRetry?: (info: RetryInfo) => void
    Invoked before each retry, so a caller can report progress.
  sleep?: (ms: number) => Promise<void>
    Sleep seam — overridden in tests so retries don't take real time.

interface Usage
  Token counts a provider reported for a review call, when the response carries
  them. Each field is optional because not every provider reports every count.

  inputTokens?: number
    Tokens in the prompt / input.
  outputTokens?: number
    Tokens in the model's output / completion.
  totalTokens?: number
    Total tokens, reported by the provider or derived from input + output.

type AgentResult = CommandOutput | string | void
  What an {@link AgentRunner} may resolve to: a {@link CommandOutput} (its
  stdout is captured for the report), a string, or nothing.

type AgentRunner = (context: AgentContext) => Promise<AgentResult> | AgentResult
  Runs the coding agent against the assembled {@link AgentContext}. The agent is
  expected to edit files in place; the executor then re-runs the target. Throw
  (or let the underlying command throw) to signal the agent could not run.

type AssessmentType = "generic" | "security" | "secrets" | "correctness" | "license"
  The kind of review an assessment performs.

type CliInstaller = () => Promise<string>
  Installs the Claude Code CLI and resolves to the binary's path:
  {@link ClaudeTasks.install} of the pinned release in production, a fake in
  tests.

type CommandRole = "read" | "triage" | "write" | "maintain" | "admin"
  A repository role a commenter may hold, as GitHub's collaborators API
  reports it (`role_name`) — see `ReviewCommandSettings.role`.

type CommentTokenSource = AnyParameter | string | (() => Promise<string>)
  Where a reviewer's comment-posting token comes from: a secret parameter (for
  its env var), a literal, or a function that produces the token when a post
  first needs it — the shape for a token minted by the build itself, such as a
  GitHub App installation token, so the comments carry the app's identity.

type Confidence = "low" | "medium" | "high"
  The model's confidence that a fix is correct.

type Effort = "low" | "medium" | "high" | "xhigh" | "max"
  The thinking-depth hint passed to providers that support it (Claude).

type EnvReader = (name: string) => string | undefined
  Read an environment variable, tolerating an absent `--allow-env` permission.

type GateRule = { kind: "score"; value: number; } | { kind: "severity"; value: Severity; }
  A configured rule for {@link "./reviewer.ts".Reviewer.failWhen}.

type Provider = "claude" | "openai" | "gemini" | "claude-code"
  A supported model provider. `claude`, `openai` and `gemini` call the vendor's
  HTTP API with an API key; `claude-code` runs the Claude Code CLI with a
  Claude subscription's token (`claude setup-token`) instead of API credits.

type ReviewPushMode = "untrusted" | "trusted"
  Which code the GitHub review a push starts runs, set by
  {@link AiReviewWorkflowSpec.push}:

  - `"untrusted"` (the default) — a `pull_request` job that runs the pull
    request's own checkout and build. It holds the reviewers' keys and
    {@link AiReviewWorkflowSpec.secrets}, never the command's own secrets,
    so it cannot hold a GitHub App key and cannot approve.
  - `"trusted"` — a `pull_request_target` job that runs the base branch's
    checkout and build, never the pull request's, reviews the pull request
    as data through `ZUKE_REVIEW_PR`, and holds the same secrets as the
    command's review job, so a reviewer's `.approve(...)` applies on push.
    Same-repository pull requests only: a fork's is never reviewed on push.

type ReviewSecret = AnyParameter | string
  A repository secret named to a workflow: the build's parameter, or its name.

type RunScope = "local" | "ci" | "both"
  Where a fixer may run, set with `.runOnly(...)`.

  - `"local"` — apply on a developer's machine, refuse on CI. The default, and
    what a fixer has when `.runOnly(...)` is never called.
  - `"ci"` — apply on CI, and do not run at all off it. The scope a
    repository's own build wants: heal a pull request without ever rewriting a
    working tree someone is editing.
  - `"both"` — apply on either host. What `.allowCI()` selects.

  "On CI" means any CI system, not only the four Zuke names it can generate
  pipelines for: `isCI` recognises GitHub Actions, GitLab CI, Azure Pipelines
  and Bitbucket Pipelines by their own variables, and Jenkins, Buildkite,
  CircleCI, Travis, TeamCity and the generic `CI` convention by theirs.

  Reading one of those as a developer's machine would fail in the dangerous
  direction for both of the other scopes, which is why the broader test is the
  right one: `"ci"` would silently skip every run, and `"local"` — the default
  — would apply and commit changes to what it believed was a working tree
  someone was editing. Jenkins is the case that matters most, since it sets
  none of the four and does not set `CI` either.

type Severity = "none" | "low" | "medium" | "high" | "critical"
  A severity level, ordered `none` < `low` < `medium` < `high` < `critical`.

type ToolRunner = (settings: ToolSettings) => Promise<CommandOutput>
  Runs a configured tool and returns its output: `settings.run()` in
  production, a fake in tests (the seam that keeps them hermetic).
````

</details>

<!-- ZUKE:API:END -->
