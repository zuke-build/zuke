# @zuke/core

Code-first, strongly-typed build automation for TypeScript, on Node or Deno.
Define builds as TypeScript classes; each target is a field wired to others by
reference, forming a dependency graph that Zuke sorts and runs.

```ts
import { Build, run, target } from "@zuke/core";

class MyBuild extends Build {
  hello = target()
    .description("Say hello")
    .executes(() => console.log("Hello from Zuke!"));
}

await run(MyBuild);
```

Also exports `@zuke/core/shell` (the injection-safe `$` runner) and
`@zuke/core/tooling` (the base for typed tool wrappers).

Install it with `zuke add`, or declare `"@zuke/core": "npm:@zuke-build/core@^1"`
in `package.json` (Node) or `"@zuke/core": "jsr:@zuke/core@^1"` in `deno.json`
(Deno).

See [Zuke](https://github.com/zuke-build/zuke#readme) for the full guide.

## Stability

From `1.0.0`, `@zuke/core` follows semantic versioning: breaking changes to the
public API bump the major version, so you can depend on `^1` with confidence.

## Paths

`@zuke/core` exports `absolutePath` and the `PathLike` type. Across the Zuke
tool-wrapper packages, every path argument accepts either a string or an
`AbsolutePath`.

## Announcements

`AnnounceTasks` posts build status — "build passed", "package published",
"service deployed" — to Slack, Microsoft Teams, and Discord from a pipeline.
Each task takes a settings-lambda, like the tool wrappers, and posts either to
an incoming webhook or, in bot mode (`.bot().token(t).channel(c)`), through the
platform's API.

```ts
import { AnnounceTasks } from "@zuke/core";

await AnnounceTasks.slack((s) =>
  s.webhook(slackWebhookUrl)
    .title("Deploy")
    .text("Shipped api@1.4.0 to production.")
    .success()
    .field("Service", "api")
);
```

The webhook URL or bot token embeds a secret, so source it from a
`parameter().secret()` build input. See the
[authoring guide](https://github.com/zuke-build/zuke/blob/master/docs/authoring.md)
for Teams and Discord, bot/API modes, and the full settings API.

<!-- ZUKE:API:START -->

## API

<details>
<summary>Full typed API — generated from <code>deno doc</code></summary>

````text
Zuke — a code-first, strongly-typed build automation system for Deno.

Public API. Define a build by extending {@link Build}, declare targets with
the {@link target} fluent builder, and make the file runnable with
{@link run}:

```ts
import { Build, target, run } from "@zuke/core";
import { $ } from "@zuke/core/shell";

class MyBuild extends Build {
  test = target()
    .description("Run the test suite")
    .executes(async () => { await $`deno test -A`; });
}

await run(MyBuild);
```

The shell helper `$` lives in the `./shell` submodule
(`jsr:@zuke/core/shell`).
@module

function absolutePath(first: string, ...rest: string[]): AbsolutePath
  Build an {@link AbsolutePath} from one or more segments. The first segment
  (after joining) must be absolute — start with `/` or a drive letter, or build
  from an absolute base — otherwise an error is thrown.

  ```ts
  const root = absolutePath("/app");
  root("src", "main.ts").path;       // "/app/src/main.ts"
  root.join("..", "shared").path;    // "/shared"
  absolutePath("C:\\repo", "x").path; // "C:/repo/x"
  ```

  @param first
      The first path segment; must make the result absolute.

  @param rest
      Additional segments to append.

async function acquireLease(store: StateStore, prefix: string, runId: string, actor: string, now: () => string, ttlMs: number, runUrl?: string): Promise<HeldLease | null>
  Take a lease named `prefix` over `runId`, or `null` if a live holder has it.

  While held, the lease renews on a background heartbeat until
  {@link HeldLease.release}. That timer never keeps the process alive.

  Only an explicit refusal counts as loss. A store reports `false` from a
  renewal when the claim is demonstrably somebody else's; it throws for a
  filesystem mutex it could not take in time, or an HTTP 503, or a DNS blip —
  none of which say anything about who holds the lease. Treating those as loss
  would abort a healthy build because the state service had a bad second, so
  they are swallowed and the next tick tries again. A store that stays
  unreachable lets the claim lapse at its TTL, which is the documented backstop
  and the honest outcome.

function affectedTargets(order: readonly TargetBuilder[], changed: readonly string[]): Set<TargetBuilder>
  Compute the set of targets in `order` affected by the given `changed` files.

  `order` must be a valid execution order (dependencies before dependents, as
  produced by {@link plan}/{@link planGraph}) so each target's dependencies are
  already decided when it is visited. A target is affected when its own inputs
  cover a changed file, when it declares no inputs (unprovable — treated as
  affected), when a dependency is affected, or when an affected target triggers
  it.

function appendJobSummary(markdown: string): boolean
  Append `markdown` to the Actions job summary, returning whether it was
  written. Outside Actions (no `GITHUB_STEP_SUMMARY`) it is a no-op returning
  `false`, so the same code path works locally.

  Best-effort by design: an unwritable summary file reports `false` rather than
  throwing. A report that could not be displayed must never fail the build
  that produced it — the build's own result is the signal that matters.

async function archiveOutputs(outputs: readonly string[], host: OutputHost): Promise<Uint8Array>
  Archive a target's `outputs` into a gzipped tar of their current contents,
  each file with its permission bits so a binary restores executable. A
  declared output that does not exist is skipped, as is anything under a
  `.git` or `.zuke` directory, other than `.zuke/tools` and whatever it holds.

  Each file is read only when the compressor asks for it, so what is held in
  memory is the compressed archive plus the one file being added — not the
  whole tree, which for a `node_modules` runs to gigabytes.

function assert(condition: unknown, message: string): asserts condition
  Assert that `condition` is truthy, narrowing it for the rest of the scope.
  Throws an {@link AssertionError} with `message` otherwise.

async function assertDirectoryExists(path: PathLike): Promise<void>
  Assert that `path` exists and is a directory. Async (stats the filesystem).

function assertExists<T>(value: T, message: string): NonNullable<T>
  Assert that `value` is neither `null` nor `undefined`, returning it narrowed
  to its non-nullable type so it can be used inline.

  ```ts
  const token = assertExists(Deno.env.get("TOKEN"), "TOKEN is required");
  ```

async function assertFileExists(path: PathLike): Promise<void>
  Assert that `path` exists and is a file. Async (stats the filesystem).

function assertSafeEntryName(name: string): void
  Reject an archive entry whose name would escape the destination directory — an
  absolute path or one with a `..` segment (a "zip slip"). A downloaded or
  poisoned archive must never place files outside where it is being unpacked.

function assertSafeLinkTarget(entryName: string, target: string): void
  Reject a symlink whose target would resolve outside the destination directory
  — an absolute target, or a relative one that climbs (with `..`) above the
  extraction root once resolved against the link's own directory. A file entry's
  name is bounded by {@link assertSafeEntryName}; a symlink adds a second escape
  vector (its target), so a poisoned tarball can't plant `bin/x -> ../../etc`.

  A `..` is allowed only before the target's first name: after a name, that
  name may itself be a symlink, and `..` would climb from wherever it points —
  so a chain such as `up -> ..` then `p -> up/..` could reach outside the root
  while every target looked bounded. An empty target, or one holding a NUL, is
  refused too.

function assertSecureBackendUrl(raw: string, what: string, readEnv: (name: string) => string | undefined): void
  Refuse a plaintext URL for a backend Zuke both authenticates to and trusts
  the answers from — the state service, the build registry, and the remote
  cache.

  Confidentiality is the obvious half: a bearer token sent over `http:` is
  readable by anyone on the path, and that token can forge run records, the
  audit trail, and the cross-run locks two deploys rely on being exclusive.

  Integrity is the half that matters more, and it does not need a token at
  all. A registry descriptor is a launch command the MCP host will spawn, and a
  cache artifact is a file tree restored into the workspace — so an on-path
  attacker who can answer a plaintext request reaches code execution without
  stealing anything. That is why this refuses `http:` whether or not a
  credential is configured.

  Loopback is exempt: there is no path to sit on, and a local dev service on
  `http://localhost` is the ordinary way to work on one. A deliberate plaintext
  endpoint elsewhere is still reachable by setting {@link ALLOW_INSECURE_ENV},
  which is an explicit decision rather than a silent default.

  This guards the environment path — the `ZUKE_*_URL` variables, which are
  set by whoever configures the CI job or the shell. Constructing a store in
  code (`new HttpStateStore({ url })`, a `stateStore()` override) is deliberately
  left alone: that URL is first-party source in the build file, so writing it is
  itself the trust decision, and a build author who means to talk plaintext to a
  service on their own network should not have to also set an env var.

  Exported so a package that sends a credential to a service it reads answers
  from applies this same rule rather than a second loopback check of its own:
  `@zuke/prometheus` runs every URL that will carry a credential through it.

  @throws {InsecureBackendUrlError}
      naming the variable that relaxes it, when
      `raw` is neither `https:` nor loopback and the opt-out is unset.

function bearerChallenge(parts: BearerChallenge): string
  A `WWW-Authenticate: Bearer` challenge built from `parts`.

  Returns a bare `Bearer` when nothing usable is supplied, and drops any single
  part that survives filtering as empty, so a caller cannot produce a malformed
  header by passing an odd string.

async function cancelRun(build: Build, options: CancelOptions): Promise<CancelResult>
  Cancel the run `options.runId` for `build`: transition it to `cancelling`
  (exactly one canceller drives the walk; a live owning process observes the
  change and aborts), run the compensations of every succeeded target in reverse
  order, and settle the record as `cancelled`. Idempotent — cancelling an
  already-terminal run is a friendly no-op.

  @throws
      if no state store is configured, or the run does not exist.

function ciHost(env: (name: string) => string | undefined): string
  A short identifier for the detected CI host, or `"local"` when not on CI.
  Recognises GitHub Actions, GitLab CI, Azure Pipelines, Bitbucket Pipelines,
  and — as the generic `"ci"` — the common markers other systems set, including
  Jenkins, Buildkite, CircleCI, Travis and TeamCity.

  Prefer {@link detectCiHost} for new code: its values match {@link CiProvider}.
  This function is kept for compatibility and uses longer, host-specific names.

  @param env
      The environment reader, injectable so detection can be unit-tested
      hermetically; defaults to the process environment. {@link detectCiHost} has
      taken one since it was written, and this takes the same one so a caller that
      wants "am I on CI?" does not have to reach for the host-specific function to
      get a testable answer.

function cicd(spec: CiFileSpec): CiFile
  Declare a CI file as a build field. Running the build regenerates it (and the
  `generate-ci` command writes it on demand), so the committed configuration is
  generated from code rather than hand-maintained.

  The provider is the only required field: `cicd({ provider: "github" })`
  declares a workflow at `.github/workflows/ci.yml` that runs the build on
  push/PR to `main`. Override only what else you need.

  ```ts
  class MyBuild extends Build {
    ci = cicd({ provider: "github" }); // sensible default workflow
    // …or customise:
    gitlab = cicd({ provider: "gitlab", pipeline: { jobs: [{ steps: [...] }] } });
  }
  ```

async function createTarGzip(files: PathLike[], dest: PathLike, options: { cwd?: string; }): Promise<void>
  Read `files` (relative to `cwd`), pack them into a tar archive named by their
  path relative to `cwd`, gzip it, and write the result to `dest`.

function defaultMcpAuthorize(identity: McpIdentity, call: McpCall): McpAuthorization
  The shipped default policy.

  | Call | Needs |
  | --- | --- |
  | `list_*` / `show_*` / `describe_*` / `graph` / `wait_run` | `read` |
  | `run:<target>` | `run`, and the target's `requiresRole` when it declares one |
  | a run-scoped mutation | the run's initiator, or `operator` |
  | a sweep over every run | `operator` |

  A run whose initiator is a service may be steered by any caller holding
  `run`: a scheduler's run has no person to ask, and treating the scheduler as
  its owner would mean nobody could intervene. Documented, and overridable by
  `Build.mcpAuthorize`.

function defaultReadEnv(name: string): string | undefined
  Read an environment variable, tolerating a denied `--allow-env` permission by
  returning `undefined` rather than throwing. The default env reader every
  command uses when the caller doesn't inject one.

function denoExecutable(standalone: boolean): string
  The executable that runs Deno here — what to spawn when a build needs `deno`
  itself, rather than a tool it installed.

  Under `deno run` the executable running this code is Deno, so
  `Deno.execPath()` names it and nothing has to be looked up: a project whose
  Deno came from the `./zuke` launcher rather than from `PATH` still works, and
  the subprocess is the same version as the parent.

  A build compiled with `deno compile` is not Deno. There `Deno.execPath()` is
  the compiled binary, so spawning it re-enters the build instead of running
  Deno — `deno test` becomes the build running itself with `test` as a target,
  and `deno doc <spec>` becomes the build being asked for a target named `doc`.
  The compiled case therefore resolves the bare name and lets the OS find a
  real Deno on `PATH`. `Deno.build.standalone` is what tells the two apart.

  ```ts
  import { denoExecutable } from "@zuke/core";
  const deno = new Deno.Command(denoExecutable(), { args: ["doc", "jsr:@zuke/core"] });
  ```

  `@zuke/cli` answers the same question with one more step — a compiled global
  `zuke` falls back to the launchers' bootstrap directory when `PATH` has no
  Deno — because it is the command a user installs on a machine that may have
  no Deno at all. That fallback is the CLI's, and this is the decision the two
  share.

  @param standalone
      Whether this process is a `deno compile` binary rather than
      Deno itself; defaults to the running host. It is a parameter so both
      answers are reachable from an ordinary `deno test` run, which is never
      standalone.

function describeCli(build: Build, options: DescribeCliOptions): CliDescription
  Describe a build's full CLI surface — reserved commands, option flags, targets
  (with descriptions and dependencies), and declared parameters — as a plain
  object ready for JSON. This is the same data `zuke --list --json` prints, made
  available to tooling and agents that introspect a build in code.

  ```ts
  import { describeCli } from "@zuke/core";
  const surface = describeCli(new MyBuild());
  console.log(surface.targets.map((t) => t.name));
  ```

  Pass `{ omitSecrets: true }` to drop `.secret()` parameters from the result —
  the posture the build registry uses, so a secret never becomes a spawnable
  MCP input or crosses the run boundary (`zuke register` writes this form).

function detectCiHost(env: (name: string) => string | undefined): CiHost
  Detect the CI host from the environment. Recognises GitHub Actions
  (`GITHUB_ACTIONS`), GitLab CI (`GITLAB_CI`), Azure Pipelines (`TF_BUILD`), and
  Bitbucket Pipelines (`BITBUCKET_BUILD_NUMBER`); anything else is `"local"`.
  The reader is injectable so detection can be unit-tested hermetically.

function discoverCiFiles(build: Build): CiFile[]
  Find every {@link CiFile} declared on a build instance. A fan-out file is
  resolved here — its jobs are expanded from the build's targets — so the
  returned files render the same whether they fan out or not.

function discoverGroups(build: Build): Map<string, Group>
  Discover all parallel {@link Group} batches declared on a build instance,
  binding each its property path (for labelling, e.g. in the graph). Groups
  that are not assigned to a build property simply stay unnamed.

function discoverParameters(build: object): Map<string, AnyParameter>
  Discover all parameters declared on a build instance: scan its fields
  (recursing into plain-object component bundles) for {@link Parameter} values,
  bind each its dotted property path, and return a name → parameter map
  preserving declaration order.

function discoverTargets(build: Build): Map<string, TargetBuilder>
  Discover all targets declared on a build instance.

  Scans the instance's fields (recursing into plain-object component bundles)
  for {@link TargetBuilder} values, assigns each its dotted property path, and
  returns a name → target map preserving declaration order.

  @throws
      if two properties reference the same builder instance under different
      names (a programming error that would corrupt naming).

function envBuildRegistry(readEnv: (name: string) => string | undefined, host: StateHost): BuildRegistry | undefined
  Resolve a {@link BuildRegistry} from the environment, or `undefined` when none
  is configured. `ZUKE_REGISTRY_URL` (with an optional `ZUKE_REGISTRY_TOKEN`)
  selects an {@link HttpBuildRegistry}; otherwise `ZUKE_REGISTRY_DIR` selects a
  {@link FileSystemBuildRegistry}.

function envCacheStore(readEnv: (name: string) => string | undefined): RemoteCacheStore | undefined
  Resolve a {@link RemoteCacheStore} from the environment, or `undefined` when
  none is configured. `ZUKE_REMOTE_CACHE_URL` (with an optional
  `ZUKE_REMOTE_CACHE_TOKEN`) selects an {@link HttpCacheStore}; otherwise
  `ZUKE_REMOTE_CACHE_S3_URL` selects an {@link "./s3_cache.ts".S3CacheStore}
  signed with `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (and
  `AWS_SESSION_TOKEN`) in `AWS_REGION` or `AWS_DEFAULT_REGION`; otherwise
  `ZUKE_REMOTE_CACHE_DIR` selects a {@link FileSystemCacheStore}; otherwise,
  on a GitHub Actions job that exposes its `ACTIONS_RUNTIME_TOKEN` and
  `ACTIONS_RESULTS_URL` (the `actions-cache` input of the `zuke-build/zuke`
  action), a {@link "./github_actions_cache.ts".GitHubActionsCacheStore}.
  Whichever is chosen takes `ZUKE_REMOTE_CACHE_MAX_INFLATED_BYTES`, when set,
  as its {@link RemoteCacheStore.maxInflatedBytes}.

function envStateStore(readEnv: (name: string) => string | undefined, host: StateHost): StateStore | undefined
  Resolve a {@link StateStore} from the environment, or `undefined` when none is
  configured. `ZUKE_STATE_URL` (with an optional `ZUKE_STATE_TOKEN`) selects an
  {@link HttpStateStore}; otherwise `ZUKE_STATE_DIR` selects a
  {@link FileSystemStateStore}.

function envVarName(name: string): string
  The environment variable for a parameter: its path in SCREAMING_SNAKE_CASE.

function execSecret(configure: Configure<ExecSecretSettings>): SecretSource
  A {@link SecretSource} that runs a command and takes its standard output as
  the secret value. Configure it through an {@link ExecSecretSettings} lambda.

  ```ts
  parameter("Vault token").secret().from(
    execSecret((s) => s.command("vault").arg("kv", "get", "-field=token", "secret/ci")),
  );
  ```

async function execute(build: Build, root: TargetBuilder, options: ExecuteOptions): Promise<BuildResult>
  Execute the requested target and its transitive dependencies.

  Runs the build's `onStart`/`onFinish` lifecycle hooks around the plan. By
  default targets run sequentially in deterministic order; with `parallel`,
  independent targets run concurrently while dependencies still complete first.
  Stops launching after the first failure, marks unreached targets as skipped,
  and returns a failing result.

function executionSet(root: TargetBuilder): Set<TargetBuilder>
  Compute the execution set for a requested target: the target plus the
  transitive closure of its hard dependencies.

function externalSignal(name: string): WaitTrigger
  A trigger satisfied when a signal named `name` has been delivered to the run
  (via `zuke resume <id> --signal <name>`). The signal's payload is exposed to
  target bodies through {@link "./target.ts".TargetContext} `signals`.

async function extractTarGzip(src: PathLike, destDir: PathLike, options: ExtractOptions): Promise<void>
  Read the `.tar.gz` at `src`, gunzip and unpack it, and write each entry under
  `destDir` (creating parent directories as needed). Symlink entries are
  recreated as symlinks and directory entries as directories; pass
  {@link ExtractOptions.strip} to drop leading path components.

async function extractTarXz(src: PathLike, destDir: PathLike, options: ExtractOptions): Promise<void>
  Read the `.tar.xz` at `src`, decompress and unpack it, and write each entry
  under `destDir` exactly as {@link extractTarGzip} does — the same symlink
  handling, the same zip-slip guards, the same {@link ExtractOptions.strip}.
  The system `xz` decompresses when one is on `PATH`, several times faster
  than the built-in decoder this falls back to, which covers the single LZMA2
  filter chain `xz` writes by default and verifies each block's check. Either
  way Zuke's own tar reader and guards unpack the result.

async function extractZip(src: PathLike, destDir: PathLike, options: ExtractOptions): Promise<void>
  Read the `.zip` at `src`, unpack it, and write each entry under `destDir`
  (creating parent directories as needed) — the zip counterpart of
  {@link extractTarGzip}. Entry names are validated so a malicious archive
  cannot escape `destDir`.

function fail(message: string): never
  Throw an {@link AssertionError} with `message`. Never returns.

function fanOutPipeline(targets: Map<string, TargetBuilder>, base: CiPipeline, options: FanOutOptions): CiPipeline
  Expand a build's target graph into a fanned-out pipeline: one CI job per
  runnable target, wired together with `needs:` edges that mirror the targets'
  `dependsOn` dependencies — so independent targets run in parallel and a
  target's job waits for its prerequisites. Each job runs just its own target;
  upstream outputs are shared through the {@link "./remote_cache.ts" | remote
  cache}, so configure one (e.g. `ZUKE_REMOTE_CACHE_*` on the jobs) to avoid
  rebuilding dependencies in every job.

  `base` contributes the pipeline-level fields (name, triggers, permissions,
  concurrency); its `jobs` are ignored in favour of the generated ones. Targets
  with no body, and (unless {@link FanOutOptions.includeUnlisted}) `unlisted`
  targets, are omitted, and `needs` edges to omitted targets are dropped.

function fileSecret(configure: Configure<FileSecretSettings>): SecretSource
  A {@link SecretSource} that reads a file and takes its content as the secret
  value — for a mounted Kubernetes/Docker secret or a CI-provided file.
  Configure it through a {@link FileSecretSettings} lambda.

  ```ts
  parameter("Registry password").secret().from(
    fileSecret((s) => s.path("/run/secrets/registry_password")),
  );
  ```

function findCycle(targets: Map<string, TargetBuilder>): string[] | null
  Detect a cycle in the hard-dependency (`dependsOn`) graph across all targets.

  @return
      the cycle as a path of names (e.g. `["a", "b", "a"]`) or `null`.

async function forceTarget(build: Build, options: ForceOptions): Promise<ForceResult>
  Record an operator's forced outcome for one target of a run.

  The write is a compare-and-swap, retried against a re-read record, so two
  operators forcing different targets at once cannot lose each other's
  decision. Every refusal is re-checked on each attempt, because the thing that
  beat us to the record may be the target settling.

function generateCi(pipeline: CiPipeline, provider: CiProvider): string
  Render `pipeline` as the YAML configuration for `provider`:
  `.github/workflows/*.yml`, `.gitlab-ci.yml`, `azure-pipelines.yml`, or
  `bitbucket-pipelines.yml`. The pipeline may be empty (`{}`) to accept every
  default.

async function gitChangedFiles(base: string, run: (args: string[]) => Promise<string>): Promise<string[]>
  List the files changed since `base` (default `HEAD`) via git: tracked changes
  versus `base` plus untracked files not covered by `.gitignore`. `run` invokes
  git and returns stdout (defaults to a real `git` subprocess); override it to
  test without a repository.

function glob(pattern: string, options: GlobOptions): Promise<string[]>
  Expand a glob pattern to the matching paths, sorted for determinism. The walk
  starts at the pattern's static prefix, so anchor patterns (e.g.
  `src/**\/*.ts`) to avoid scanning the whole tree. Symlinked directories are
  not followed.

  A relative pattern is resolved against `cwd` and its matches are returned
  relative to it. An absolute pattern (a leading `/`, or a `C:`-style drive)
  names its own root: `cwd` plays no part and the matches come back absolute.

  A directory removed while the walk runs, after its parent was listed and
  before it is read itself, has no matches and is skipped; any other error
  reading a directory rejects.

function globToRegExp(pattern: string): RegExp
  Compile a glob pattern into an anchored {@link RegExp} that matches a full
  path. Exposed (and pure) for testing and custom matching.

function group(): Group
  Create a parallel {@link Group}. Targets join it with
  {@link TargetBuilder.partOf}, and a downstream target can depend on the whole
  batch by passing the group to {@link TargetBuilder.dependsOn}.

  ```ts
  checks = group();
  lint = target().partOf(this.checks).executes(...);
  format = target().partOf(this.checks).executes(...);
  deploy = target().dependsOn(this.checks).executes(...);
  ```

async function gunzip(data: Uint8Array): Promise<Uint8Array>
  Gunzip-decompress `data` using the platform `DecompressionStream`.

async function gzip(data: Uint8Array): Promise<Uint8Array>
  Gzip-compress `data` using the platform `CompressionStream`.

function hostPlatform(): Platform
  The current host's {@link Platform} (from the runtime, with the OS
  normalised) — the analogue of {@link "./host.ts".isCI} for "what machine am I
  running on". Its `os` is a Zuke {@link OperatingSystem} (`macos`, not
  `darwin`); use the `osLabel`/`archLabel` helpers to name it for a download URL.

  ```ts
  const p = hostPlatform();
  p.os;                                          // "linux" | "macos" | "windows"
  const cpu = p.archLabel({ x86_64: "amd64", aarch64: "arm64" });
  ```

async function httpDownload(url: string, dest: PathLike, options: HttpOptions): Promise<void>
  Download `url` to `dest`, streaming the response body to the file. Creates or
  truncates `dest`. Throws {@link HttpError} on a non-2xx status.

async function httpJson<T = unknown>(url: string, options: HttpOptions): Promise<T>
  Fetch `url` and parse its body as JSON. Throws {@link HttpError} on non-2xx.

async function httpText(url: string, options: HttpOptions): Promise<string>
  Fetch `url` and return its body as text. Throws {@link HttpError} on non-2xx.

function initiatorOf(run: RunRecord | RunSummary): string
  Who a run is attributed to for a reader that wants its owner rather than
  its last writer: the recorded initiator, else the actor.

  The fallback is not a guess — on a record written before the initiator
  existed, and on any run that was never resumed, `actor` still holds exactly
  the value the initiator would have been stamped with.

async function installNpmTool(spec: NpmToolSpec, options: InstallNpmToolOptions): Promise<AbsolutePath>
  Provision an npm-registry package as a version-pinned, cached tool and return
  the installed bin's {@link AbsolutePath} — hand it straight to a wrapper's
  `.toolPath(...)`.

  The package installs under `<destDir>/npm/<name>@<version>` via
  `npm install --prefix <dir> --no-save <name>@<version>`; a marker file records
  the pinned `{ name, version }`, so a later run whose marker matches and whose
  bin is still present is reused without invoking npm again. `npm` must be on
  `PATH` (it resolves and downloads the package).

  Throws — without recording a marker — if `spec` is malformed (an unsafe name,
  version, or bin), if npm fails, or if npm succeeds but the expected bin is
  absent (a typo'd `bin`, or a package that ships no executable), so a bad
  install fails loudly here instead of at a later `.toolPath(...)`.

  The marker is written only after the bin is verified present, so a matching
  marker always has its bin — a reader never sees a half-written install.
  Concurrent installs of the same pin into the same directory are not isolated;
  they just do redundant work (the documented ceiling — a build resolves its
  toolchain once, and distinct pins use distinct directories).

async function installRelease(options: InstallReleaseOptions): Promise<AbsolutePath>
  Download and install a release binary, returning its {@link AbsolutePath}.
  The path is ready to hand to a wrapper's `.toolPath(...)` (or `CmdTasks`).

  With a {@link InstallReleaseOptions.checksum}, the download is verified before
  anything is installed, and a matching prior install is reused without
  downloading again — so pinning a checksum makes the install both hermetic
  (tamper-evident) and cached.

async function installTree(options: InstallTreeOptions): Promise<AbsolutePath>
  Download and unpack a whole archive tree — a multi-file runtime such as
  Node.js, which ships `bin/node`, `bin/npm`, `bin/npx`, and
  `lib/node_modules/**` in one tarball — and return the {@link AbsolutePath} of
  its (stripped) root. `installRelease` extracts a single binary; `installTree`
  keeps the entire directory, symlinks included.

  Because {@link AbsolutePath} is callable, the root doubles as an accessor:
  `root("bin", "node")` is the node binary and `root("bin")` is the directory to
  put on `PATH` (with `prependPath`). Files keep the archive's permission bits;
  declared {@link InstallTreeOptions.bins} are also marked executable on POSIX,
  as a fallback. With a {@link InstallTreeOptions.checksum} the
  archive is verified before unpacking and a matching prior install is reused.

function isCI(env: (name: string) => string | undefined): boolean
  Whether the build appears to be running in a CI environment.

  Broader than `detectCiHost(env) !== "local"`, which answers only whether the
  host is one of the four Zuke names: a system it has no specific support for is
  still CI, and this says so.

  @param env
      The environment reader; defaults to the process environment.

function listStoreLocks(store: StateStore): Promise<HeldLockEntry[]>
  The locks `store` holds, or a friendly failure when the backend cannot
  enumerate them.

  An empty array reads as "nobody holds anything", which is the worst possible
  answer to give someone looking at a wedged resource, so a store with no
  {@link StateStore.listLocks} says so rather than answering.

  @throws {Error}
      If the store does not support listing.

function lockKey(...parts: Array<string | number>): string
  Join parts into a lock key that is safe to use as a filename and URL segment.
  Each part is sanitised (non-`[A-Za-z0-9._-]` runs become `_`) and empty parts
  are dropped, so `lockKey("deploy", repo)` is stable and injection-free.

function lockedJsrSpecifiers(lockText: string): LockedSpecifier[]
  The `jsr:` specifiers a lock resolves, in the order the lock lists them.

  Tolerant by design: a lock whose shape is unfamiliar yields no entries
  rather than throwing, because "I could not read your lock" is a worse answer
  to `zuke outdated` than "nothing to report" only if it is silent — and the
  caller distinguishes the two by the specifier count, not by an exception.

function logoLines(color: boolean, options: LogoOptions): string[]
  The logo as printable lines: the {@link ZUKE_LOGO} art painted two-tone when
  `color` is on (letters bright, shadow dimmed), plus the optional tagline.
  Pure — no I/O and no environment reads — so callers that manage their own
  output (like the `zuke` CLI) can route the lines through any sink.

function metadataDocument(settings: ProtectedResourceSettings): Record<string, unknown>
  The metadata document itself, as the JSON object RFC 9728 §2 defines.

  Fields with no values are omitted rather than serialised empty — §3.2 makes
  that a MUST, and an empty `scopes_supported` would in any case advertise
  "this resource accepts no scopes".

function metadataPath(resource: string): string
  The path the metadata document is published at: the well-known suffix with
  the resource's own path inserted after it.

  For a resource that is a bare origin this is the root well-known path, which
  is then the conformant location for that identifier. A trailing slash is
  dropped before insertion, as RFC 9728 §3.1 requires.

function metadataUrl(resource: string): string
  The absolute URL a `WWW-Authenticate` challenge points at: always the
  path-inserted location, which is the one a client can validate under both
  halves of RFC 9728 §3.3.

function operatingSystem(os: HostOs): OperatingSystem
  The operating system as a Zuke {@link OperatingSystem}: `darwin` becomes
  `macos`, `windows` stays `windows`, and every other Unix (`linux`, the BSDs,
  `solaris`, …) is reported as `linux`. Pass a raw {@link HostOs} value to
  normalise it; defaults to the running host — the platform analogue of
  {@link isCI}.

  ```ts
  import { operatingSystem } from "@zuke/core";
  if (operatingSystem() === "macos") { ... }
  ```

function ownsRun(record: RunRecord, buildId: string | undefined): boolean
  Whether a process whose origin is `buildId` may recover `record`.

  True unless both origins are known and differ — see the module documentation
  for why an absent origin abstains rather than refusing.

function parameter(description?: string): Parameter<string, string | undefined>
  Create a new build parameter (a `string` by default). Configure it fluently:
  `.number()`/`.boolean()` change the kind, `.options(...)` restricts a string,
  `.default(v)`/`.required()` set optionality, and `.env(name)` overrides the
  environment variable.

function parseDuration(value: string | number): number
  Parse a duration to milliseconds. Accepts a number (already milliseconds) or a
  string of a non-negative amount and a unit — `ms`, `s`, `m`, `h`, or `d`
  (e.g. `"90s"`, `"4h"`, `"1.5h"`). Throws a friendly error on anything else.

function plan(root: TargetBuilder, extra: readonly OrderingEdge[]): TargetBuilder[]
  Topologically sort the execution set for `root`, honouring hard dependencies
  and the soft `before`/`after` ordering hints (the latter only between nodes
  that are both in the set).

  @return
      target builders in a valid execution order.

  @throws {GraphError}
      if the planned graph contains a cycle (which can happen
      via soft edges even when the hard graph is acyclic).

function prependPath(dir: PathLike, os: HostOs): string
  Prepend `dir` to the process `PATH`, and return the new value. A tool
  provisioned into `dir` (e.g. the `bin` directory of an {@link "./install.ts".installTree}
  runtime) then resolves for the rest of the build: the shell `$`, `Command`,
  and every tool wrapper spawn subprocesses that inherit the environment, so the
  `node_modules/.bin` shims and `NpmTasks` that assume a `node`/`npm` on `PATH`
  find the provisioned one.

  Idempotent — a directory already on `PATH` is left in place, not duplicated —
  and uses the platform separator (`;` on Windows, `:` elsewhere).

  @param dir
      the directory to place first on `PATH`.

  @param os
      the OS whose `PATH` separator to use; defaults to the host (a test
      seam, mirroring {@link operatingSystem}).

  @return
      the resulting `PATH` string.

function protectedResource(resource: string): ProtectedResourceSettings
  Begin a protected-resource declaration for `resource`, the canonical URI of
  this MCP endpoint (`https://build.example.com/mcp`).

  ```ts
  import { Build, protectedResource } from "@zuke/core";

  class CI extends Build {
    override mcpProtectedResource() {
      return protectedResource("https://build.example.com/mcp")
        .authorizationServer("https://acme.eu.auth0.com")
        .scopes("zuke:run")
        .name("Acme build server");
    }
  }
  ```

async function readBytesBounded(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Uint8Array | null>
  Read `body` into memory, or return `null` once it exceeds `limit` bytes.

  Reads incrementally and abandons the stream at the cap, so an oversized
  stream — a chunked HTTP body that declares no `content-length`, or a small
  archive that decompresses to gigabytes — is never buffered whole just to be
  rejected. A `null` body reads as empty.

function redactLine(line: string): string
  Mask every registered secret in `line`, or return it unchanged if none.

function redactUrl(raw: string): string
  Strip userinfo (`user:pass@`) and mask every credential-bearing parameter so
  a URL is safe to put in an error message or a log:

  ```ts
  redactUrl("https://ci:hunter2@host.example/x?token=abc&page=2");
  // "https://host.example/x?token=REDACTED&page=2"
  ```

  Parameters are masked in the query and in the fragment, including
  `;`-separated ones. A parameter whose value carries a credential of its own —
  a `redirect_uri` with userinfo or a token, encoded up to three times, or any
  value with an `@` in it — is masked whole, since only its whole value is
  certain to hide it. Input the URL parser rejects is scrubbed by the same rules
  textually rather than returned as it came: the function fails closed, never
  throws, and costs time linear in its input.

  A parsed URL is re-serialised, which can change its spelling (a lowercased
  host, a percent-encoded path). Run a build's secret redactor over text
  before this, while a declared secret still reads as written. See the
  module documentation for what it does not recognise.

function redactUrls(text: string): string
  `text` with every URL in it passed through {@link redactUrl} — for a message
  that quotes a URL, such as a failed request's error. A URL starts at its
  scheme — `https://`, `postgres://`, `https:\\`, or a web scheme the URL
  parser also reads without slashes (`https:host`) — and runs to the next URL
  or whitespace, less any closing punctuation (`).,"`) the sentence put after
  it. Everything outside a URL is left as written.

function remoteCacheKey(name: string, fingerprint: string): string
  The store key for a target's outputs: its name and input `fingerprint`,
  behind the {@link ARCHIVE_FORMAT} version. The name is sanitised so the key
  is safe as a filename and a URL path segment.

function repoRoot(...segments: string[]): AbsolutePath
  The absolute path of the repository root — the directory containing
  {@link CONFIG_FILE} — with any `segments` appended. The returned value is an
  {@link AbsolutePath}, so it is itself callable for further joining.

  ```ts
  repoRoot();                  // <root>
  repoRoot("src", "main.ts");  // <root>/src/main.ts
  repoRoot().join("dist");     // <root>/dist
  ```

  The root is located by walking up from the current working directory, so the
  path is resolved at runtime and never hard-coded into a committed file.

  @throws
      if no {@link CONFIG_FILE} is found in the cwd or any ancestor.

function reportSummary(pairs: SummaryPairs): void
  Report `key: value` notes into the running target's row of the
  end-of-build summary — the ambient form of
  {@link "./target.ts".TargetContext.reportSummary}, for code that has no
  context in hand: a tool wrapper reporting the counts its tool printed, or a
  helper called from a body.

  ```ts
  reportSummary({ Tests: 837, Passed: 837, Failed: 0 });
  ```

  Notes accumulate across calls in the same target, and reporting a key again
  replaces its value. Outside a running target (a wrapper called from a plain
  script, a compensation) there is no row to report into, so the call is a
  no-op rather than an error — a wrapper never has to ask where it runs.

function reportTestCounts(counts: TestCounts): void
  Report a test run's counts into the running target's row of the
  end-of-build summary, in the shape every test-runner wrapper shares:

  ```text
  test        Succeeded    8.1s  // Tests: 837 · Passed: 835 · Failed: 0 · Skipped: 2
  ```

  `Tests` is the sum of every category; `Passed` and `Failed` always appear,
  and `Skipped`, `Todo` and `Flaky` only when non-zero — mirroring the
  runners, which print their optional counts the same way. The ambient form
  of reporting applies (see {@link reportSummary}): a wrapper calls this from
  its `onOutput` hook with what it parsed, and outside a running target the
  call is a no-op.

function resolveBuildId(readEnv: (name: string) => string | undefined): string | undefined
  The origin of the build running in this process — `ZUKE_BUILD_ID`, else
  `GITHUB_REPOSITORY`, else `undefined` when neither is set.

  Recorded on a run at creation and compared by every recovery path. An empty
  value counts as unset, so an exported-but-empty variable does not become an
  origin that matches nothing.

function resolveBuildRegistry(option: BuildRegistry | false | undefined, declared: BuildRegistry | undefined, options: ResolveRegistryOptions): BuildRegistry | undefined
  Pick the build registry by precedence: an explicit `option` wins (`false`
  disables the registry entirely), then a `declared` registry (a build's
  `registry()` override), then the {@link envBuildRegistry} environment
  fallback, then — only when {@link ResolveRegistryOptions.enableDefault} — a
  filesystem registry under `<root>/.zuke/builds`.

function resolveDocSpec(spec: string, cwd: string): string
  Resolve a `zuke doc` argument to the specifier `deno doc` is given.

  `cwd` is the caller's working directory, taken as an argument rather than
  read here: `deno doc` is run from an isolated empty directory, so a relative
  path has to be made absolute while the caller's directory is still known,
  and passing it keeps this function pure and testable without one.

  Bare names gain the `@zuke` scope (`core` becomes `jsr:@zuke/core`) and a
  scoped name gains only the scheme (`@scope/pkg` becomes `jsr:@scope/pkg`).
  Anything that looks like a path — leading `.`, an embedded `/`, or a module
  file extension — is joined to `cwd` instead, and a specifier that already
  carries a URL scheme or is absolute is returned untouched.

  A joined path comes back normalised, through {@link absolutePath}: the
  `.` and `..` segments are resolved rather than carried into the specifier,
  so `deno doc` is handed a canonical path and an error that echoes it names
  a path the reader recognises. `cwd` must itself be absolute, which is what
  makes that possible; {@link absolutePath} throws if it is not.

function resolveOutputMode(options: OutputModeOptions): OutputMode
  Decide how decorated output should be, from the explicit flags and the
  environment. Pure apart from its two injectable reads.

  What counts as a set variable is {@link envFlag}'s business, so
  `ZUKE_PLAIN=false` and `ZUKE_PLAIN=0` mean "not plain". `NO_COLOR` follows its
  own convention instead: any non-empty value turns colour off.

function resolveRemoteStore(option: RemoteCacheStore | false | undefined, declared: RemoteCacheStore | undefined, readEnv: (name: string) => string | undefined): RemoteCacheStore | undefined
  Pick the remote store for a run by precedence: an explicit `option` wins
  (`false` disables the remote cache entirely), then a `declared` store (a
  build's `remoteCache()` override), then the {@link envCacheStore} environment
  fallback.

function resolveStateStore(option: StateStore | false | undefined, declared: StateStore | undefined, options: ResolveStateOptions): StateStore | undefined
  Pick the state store for a run by precedence: an explicit `option` wins
  (`false` disables state entirely), then a `declared` store (a build's
  `stateStore()` override), then the {@link envStateStore} environment
  fallback, then — only when {@link ResolveStateOptions.enableDefault} — a
  filesystem store under `<root>/.zuke/runs`. A plain build with no durable
  feature and no configuration gets `undefined`, so it carries zero overhead.

async function restoreOutputs(artifact: Uint8Array, host: OutputHost, outputs?: readonly string[], maxBytes: number): Promise<string[]>
  Restore the files in `artifact` (a gzipped tar produced by
  {@link archiveOutputs}) to disk, returning the paths written.

  Every entry is validated before anything is written, so a rejected archive
  leaves no half-written, partially-trusted output tree. An entry is refused
  when its name is absolute or escapes the workspace with `..`, when it is a
  directory entry (which {@link archiveOutputs} never produces), when it lands
  under `.git` or `.zuke` (`.zuke/tools` aside), when it is an install marker
  ({@link isInstallMarker}), when it holds a colon (which names an NTFS
  alternate data stream, so `marker.json::$DATA` would write the marker), when
  — given `outputs` — it falls outside the target's declared outputs, and when the path it would be
  written to passes through, or is, a symlink that already exists on disk.

  A symlink entry is restored only when its target is relative, stays inside
  a declared output root that holds the link (with `..` only before the
  target's first name), and does not resolve into `.git` or `.zuke`; when no
  other entry shares its name or sits under it; and when the host can create
  links at all. Links are created after every file is written, so no write can
  pass through one.

  The on-disk refusal is what makes the confinement real rather than lexical.
  The archive cannot plant a link that a write follows, but a workspace can already hold one at a
  declared output — `dist -> /tmp/build`, a checked-out `bazel-bin`, a Windows
  junction — and `writeFile` follows it. Such a workspace no longer restores
  from the remote cache and rebuilds instead; the link is left alone, because
  the layout is the owner's and silently replacing it would be its own
  surprise.

  @param maxBytes
      The most the artifact may decompress to before it is refused,
      defaulting to 2 GiB; the executor passes the store's
      {@link RemoteCacheStore.maxInflatedBytes}. The bound is applied while decompressing, so a small
      archive that expands without limit is refused rather than buffered first.
      It is larger than the bound a store puts on the compressed bytes because
      outputs compress; both exist to stop memory exhaustion.

  @param outputs
      The declaring target's {@link TargetBuilder.outputs}. Pass them
      whenever they are known, which is what the executor does: an archive built
      from those outputs can only contain paths under them, so anything else is a
      store that has been written to by something other than a Zuke build, and
      restoring it would let that writer choose files anywhere in the workspace —
      a `deno.json`, a lockfile, a script a later target runs. Omitting them keeps
      the older, name-only confinement for a caller that has no output list.

async function resumeCheck(build: Build, options: Omit<ResumeOptions, "runId" | "signal" | "data"> & { runId?: string; }): Promise<{ checked: number; failed: number; }>
  Re-attempt every suspended run in the store (or just `runId`): predicate-based
  waits are re-evaluated and expired waits time out. Signal-based waits with no
  new signal simply re-suspend. Returns the number of runs that ended in
  failure. This is the sweep a cron or webhook drives (`zuke resume --check`).

  A run whose record is {@link "./state/types.ts".RunRecord.degraded} is
  counted as failed on every sweep until an operator resolves it: it cannot
  be advanced without deciding whether its targets are safe to repeat, and a
  non-zero result is the only channel a cron watches. Its refusal is reported
  through the reporter (the console unless silenced) so the cause is visible,
  and it stays `suspended`, so a later sweep with
  {@link ResumeOptions.resumeDegraded} still picks it up.

async function resumeRun(build: Build, options: ResumeOptions): Promise<BuildResult>
  Resume the suspended run `options.runId` for `build`. Transitions it to
  `running` (exactly one resumer wins), optionally delivers a signal, checks the
  graph still matches, and continues via {@link "./executor.ts".execute},
  re-running only the not-yet-succeeded targets.

  @throws {AlreadyResumedError}
      if another process already resumed it.

  @throws
      if the run does not exist, is not suspended, the build lacks its root
      target, the graph drifted (unless {@link ResumeOptions.forceGraph}), or the
      record is degraded (unless {@link ResumeOptions.resumeDegraded}).

function resumeWhen(check: () => boolean | Promise<boolean>, options: ResumeWhenOptions): WaitTrigger
  A trigger satisfied when an async `check` predicate returns `true`. Zuke does
  not poll on its own — the predicate is evaluated when the target is reached
  and on each `zuke resume <id> --check`, so a cron or webhook nudging `--check`
  drives it. Use it to wait on state Zuke can query (a row, a file, an API).

async function run(BuildClass: new () => Build, options: RunOptions): Promise<void>
  Public entry point. Instantiate the build, parse arguments, run, and set the
  process exit code.

  Call it at the bottom of your build file — no `import.meta.main` guard
  needed. `run` acts only when its module is the program's entry point; when
  the file is imported instead (for example under test) it does nothing.

  ```ts
  await run(MyBuild);
  // …with plugins:
  await run(MyBuild, { plugins: [timing] });
  ```

function satisfiesRole(held: readonly string[], required: string): boolean
  Whether a caller holding `held` satisfies a requirement for `required`.

  A built-in role is satisfied by any built-in at or above it; anything else is
  satisfied only by holding that exact name. The two rules cannot be collapsed:
  ordering a name the model does not know would mean guessing where an identity
  provider's group sits in a hierarchy it never agreed to.

function service(): ServiceBuilder
  Create a service target — a long-lived process kept running while its
  dependents execute. Configure it with {@link ServiceBuilder.start} /
  {@link ServiceBuilder.readyWhen} and depend on it from a {@link target}.

async function sha256Hex(data: string | Uint8Array): Promise<string>
  The SHA-256 digest of `data` — a UTF-8 string or raw bytes — as a lowercase
  hex string.

  Bytes are copied into a fresh `ArrayBuffer`-backed view so the digest input
  type is unambiguous whatever buffer the source view sits on (e.g. a
  `SharedArrayBuffer`).

function signJwtEs256(privateKeyPem: string, claims: Readonly<Record<string, unknown>>, keyId?: string): Promise<string>
  Sign `claims` as a compact ES256 JWT with a PEM P-256 private key in
  PKCS#8 — `BEGIN PRIVATE KEY`, as an App Store Connect `AuthKey_<id>.p8`
  holds it.

  The header is `{"alg":"ES256","typ":"JWT"}`, plus `"kid"` when `keyId` is
  given (App Store Connect requires it). The claims are serialised as given:
  the caller sets `iat`, `exp` and the rest. The signature is the raw r‖s
  pair ES256 requires.

  ```ts
  const jwt = await signJwtEs256(p8, { iss: issuerId, iat, exp: iat + 1200 }, keyId);
  ```

  @throws {Error}
      naming the problem — an empty key, a body that is not
      base64, or one that is not a P-256 key — and never quoting the key.

function signJwtRs256(privateKeyPem: string, claims: Readonly<Record<string, unknown>>, keyId?: string): Promise<string>
  Sign `claims` as a compact RS256 JWT with a PEM RSA private key —
  `BEGIN RSA PRIVATE KEY` (PKCS#1) or `BEGIN PRIVATE KEY` (PKCS#8).

  The header is `{"alg":"RS256","typ":"JWT"}`, plus `"kid"` when `keyId` is
  given (a Google service-account key's `private_key_id`). The claims are
  serialised as given: the caller sets `iat`, `exp` and the rest.

  ```ts
  const jwt = await signJwtRs256(pem, { iss: "1234", iat, exp: iat + 540 });
  ```

  @throws {Error}
      naming the problem — an empty key, a body that is not
      base64, or one that is not an RSA key — and never quoting the key.

async function signSigV4(request: AwsSignableRequest, credentials: AwsCredentials, region: string, service: string, now: number): Promise<AwsSignature>
  Sign `request` for `service` in `region` at the instant `now` (epoch ms).
  Pure apart from WebCrypto: the same inputs give the same signature. The
  payload hash is the SHA-256 of `request.body`, unless the caller set the
  `x-amz-content-sha256` header to `UNSIGNED-PAYLOAD`: then the body is not
  hashed and that value is signed, as S3 accepts for a streamed part.

async function syncCiFiles(files: readonly CiFile[], options: CiSyncOptions): Promise<CiSyncResult[]>
  Bring each declared {@link CiFile} on disk in line with its definition. By
  default a changed file is rewritten; in `check` mode it is reported `stale`
  instead (so CI can fail when the committed config has drifted).

function tar(entries: TarEntry[]): Uint8Array
  Create a `ustar` archive from the given entries (in order). A name or
  symlink target past ustar's 100 bytes is carried by a pax extended header
  (typeflag `'x'`) ahead of its member, which {@link untar} and every modern
  `tar` read back.

function target(): TargetBuilder
  Create a new, empty target builder.

async function tcpReachable(address: string): Promise<boolean>
  Whether a TCP `host:port` is accepting connections — the usual readiness
  probe for a server. Resolves `true` once a connection succeeds (it is closed
  immediately), `false` while the port is still refused/unreachable, so it
  plugs straight into {@link ServiceBuilder.readyWhen}.

  ```ts
  .readyWhen(() => tcpReachable("localhost:5432"))
  ```

function toolchain(configure?: (t: Toolchain) => void): Toolchain
  Create a {@link Toolchain}. Configure it inline with a callback, or chain
  {@link Toolchain.tool} on the returned instance.

  ```ts
  const tools = toolchain((t) =>
    t.tool((s) => s.name("helm").url(helmUrl))
     .tool((s) => s.name("kubectl").url(kubectlUrl))
  );
  ```

function untar(archive: Uint8Array): TarEntry[]
  Extract the entries from a tar archive — regular files, symlinks, and
  directories. A path longer than the 100-byte `name` field is reconstructed
  from whichever long-name form the archive uses: the POSIX `ustar` `prefix`
  split, GNU tar's `@LongLink` pseudo-entries (typeflags `'L'` name / `'K'`
  link target, whose data is the following member's value — Node's Linux
  release tarballs use this), or pax extended headers (typeflag `'x'`, with
  `path=`/`linkpath=` records — bsdtar/macOS use this). These metadata
  pseudo-entries accumulate onto the next real member, matching GNU/bsdtar, so a
  mixed archive is read correctly; a pax record wins over a GNU long name, which
  wins over the header's own fields.

  It reads an archive the way GNU tar and node-tar (npm's extractor) do, or
  refuses it, so what a caller inspects is what a real extractor produces: the
  archive ends at two zero blocks (or one at the end of the input), and members
  after a lone zero block throw; a header whose checksum is wrong throws; and a
  global pax header (`'g'`) that sets `path` or `linkpath` throws.

async function unzip(archive: Uint8Array): Promise<TarEntry[]>
  Read the entries of a `.zip` archive, decompressing `stored` and `deflate`
  members. The central directory is the source of truth. Directory entries (a
  trailing `/`) are skipped. An entry from a zip made on Unix keeps its
  permission bits as `mode`, and a Unix symlink entry comes back with its
  target as `linkname`, so {@link extractZip} recreates it. Encrypted, zip64, or otherwise-compressed entries
  throw a friendly error naming the offending entry, and a header or data field
  that runs past the archive is reported as a malformed zip (not a raw
  out-of-bounds error). Every offset read from the archive is bounds-checked;
  for integrity against a tampered download, pin a `.checksum(...)`, which is
  verified before the archive is ever parsed.

function uriEncode(value: string): string
  `value` percent-encoded per RFC 3986 (unreserved characters kept).

function validateGraph(targets: Map<string, TargetBuilder>): void
  Validate the whole graph: unknown references first, then cycles.

  @throws {GraphError}
      with a descriptive message including the cycle path.

async function zip(entries: TarEntry[]): Promise<Uint8Array>
  Create a `.zip` archive from the given entries (in order), each deflated —
  the writer {@link unzip} reads. Like {@link tar}, every entry carries a
  fixed timestamp, so the bytes depend only on the entries.

  Only regular files are written: an entry with a `linkname` throws, since
  zip has no portable symlink, and `mode` is ignored, since zip extractors
  do not agree on reading one. An archive that would need zip64 (an entry or
  the archive past 4 GiB, or 65535 entries or more) throws too.

const ALLOW_INSECURE_ENV: "ZUKE_ALLOW_INSECURE_URL"
  The environment variable that opts a deployment out of {@link
  assertSecureBackendUrl}'s `https:` requirement, for a plaintext endpoint on a
  network the operator has decided to trust.

const AnnounceTasks: AnnounceTasksApi
  Announcement task functions for posting build status to chat platforms.

const BrowserTasks: BrowserTasksApi
  Task functions for the user's browser.

const CHECKOUT_ACTION: "actions/checkout"
  The action a {@link CiCheckout} is generated from when pins are resolved.

const CONFIG_FILE: "zuke.json"
  The Zuke config file name; its presence marks a repository root.

const DEFAULT_POLL_INTERVAL_MS: 200
  How often {@link ServiceBuilder.readyWhen} is polled while waiting.

const DEFAULT_READY_TIMEOUT_MS: 30000
  The default time a service is given to become ready before it fails.

const DEFAULT_TOOLS_DIR: ".zuke/tools"
  The default directory a {@link Toolchain} (and {@link ToolTasks}) installs into.

const EnvTasks: EnvTasksApi
  The process environment, on whichever runtime the build runs on.

  ```ts
  import { EnvTasks } from "@zuke/core";

  const token = EnvTasks.get("GITHUB_TOKEN");
  ```

const FileTasks: FileTasksApi
  Filesystem task functions for build scripts.

const HARDEN_RUNNER_ACTION: "step-security/harden-runner"
  The action a {@link CiHardenRunner} is generated from when pins are resolved.

const INVALID_TOKEN: McpAuthReject
  The refusal for a request that presented a token which did not hold up —
  expired, wrong signature, wrong audience.

  Distinct from {@link UNAUTHORIZED} on purpose: OAuth 2.1 §5.3.1 says a
  challenge SHOULD NOT carry error information when the request had no
  credentials at all, because there is nothing yet to have been wrong. Sending
  `invalid_token` to a client that simply has not logged in tells it its stored
  token was rejected, which is a different and misleading thing.

const NO_BANNER_ENV: "ZUKE_NO_BANNER"
  The environment variable that turns off a run's opening banner.

const NetTasks: NetTasksApi
  TCP sockets, on whichever runtime the build runs on.

const PLAIN_ENV: "ZUKE_PLAIN"
  The environment variable that asks for plain output.

const ProcessTasks: ProcessTasksApi
  Child processes and signals, on whichever runtime the build runs on.

const REDACTED: "[redacted]"
  The placeholder a {@link Redactor} substitutes for each secret value.

const RUN_LEASE_PREFIX: "zuke-run"
  The lease name a run's own claim is taken under.

  Named once because two places have to agree on it exactly: the process
  claiming a run, and any sweep deciding whether that run still has an owner.

const RUN_LEASE_TTL_MS: 60000
  How long a lease lives before a crashed holder's claim lapses.

  The holder renews at half this interval, so a live process keeps its claim
  indefinitely while a dead one becomes reclaimable within the TTL. Sixty
  seconds trades promptness for tolerance: long enough that an ordinary pause —
  a slow step, a busy host, a paused container — does not look like death, short
  enough that a genuinely dead run is picked up on the next sweep rather than
  hours later.

const RuntimeTasks: RuntimeTasksApi
  Facts about the running process, on whichever runtime it is.

const StreamTasks: StreamTasksApi
  Byte streams, on whichever runtime the build runs on.

const ToolTasks: ToolTasksApi
  Provision external CLIs from a build. `ToolTasks.install((s) => …)` fetches a
  single release binary and `ToolTasks.npm(...)` a single npm package; group
  several of either with {@link toolchain}.

const UNAUTHORIZED: McpAuthReject
  The bare `401` challenge: the refusal an authenticator's own failure produces
  (so a throw leaks nothing about why it threw), and the one the transport
  answers an absent static bearer token with. A token that was presented
  and rejected gets {@link INVALID_TOKEN} instead: the two are different facts
  about the caller, and only the second one is about a credential.

const VERSION: string
  The `@zuke/core` version. Kept in sync with deno.json by release-please.

  Annotated `string` rather than left to inference on purpose. Without the
  annotation the declared type is the version itself, as a string literal
  type, and `deno doc` records a declared type verbatim — so the version
  would be baked into `llms-full.txt` and the package README. release-please
  rewrites the marked line below when it cuts a release but cannot run
  `deno doc`, so those generated files would drift on every bump and
  `apiDocsCheck` would fail on the release PR itself. Widening keeps a
  version bump a self-contained edit.

const ZUKE_ACTION: "zuke-build/zuke"
  The name a {@link CiPinResolver} is asked for the prelude action, so a
  repository that pins its own actions can pin this one the same way.

const ZUKE_LOGO: `███████╗██╗   ██╗██╗  ██╗███████╗
╚══███╔╝██║   ██║██║ ██╔╝██╔════╝
  ███╔╝ ██║   ██║█████╔╝ █████╗
 ███╔╝  ██║   ██║██╔═██╗ ██╔══╝
███████╗╚██████╔╝██║  ██╗███████╗
╚══════╝ ╚═════╝ ╚═╝  ╚═╝╚══════╝`
  The Zuke wordmark in FIGlet's ANSI-shadow style. Solid `█` blocks form the
  letters; box-drawing characters draw the shadow.

const cliReporter: Reporter
  The sink every command-surface module writes through, neutralised for a
  GitHub Actions runner.

  These commands echo arguments the invoker chose — a run id, a target name, a
  force reason — and read values another process wrote into the shared state
  store. Under Actions those commonly come from a workflow-dispatch input or an
  issue body rather than from a person at a terminal, and a thrown message
  quotes them straight back.

  A sink rather than a guard at each of the sixty-odd writes, because none of
  them should be exempt: unlike the run's reporter, none of these modules emits
  a workflow command of its own, so there is no half to carve out. The MCP
  command writes only diagnostics here — its protocol never goes through the
  console — so escaping cannot corrupt it.

  The decision is made per line, not once when this module loads. A top-level
  constant would read the environment at import time, before an embedder or a
  test has set it, and the escaping would then silently not apply.

  Public so a companion command surface — `@zuke/cli` is one — can write
  through the same sink instead of composing a copy of it. It is the sink for
  a command's own diagnostics and output, not the `reporter` handed to
  {@link execute}: the run's renderer writes `::group::` and `::endgroup::` of
  its own and wraps only third-party text in {@link escapingReporter} beside
  them, and a sink that neutralises every leading `::` would break that
  grouping.

const defaultRenderer: Renderer
  The built-in renderer: Zuke's ruled headers and summary table.

const defaultStateHost: StateHost
  The real {@link StateHost}, over the file system.

class AlreadyResumedError extends Error
  Raised when a run has already been resumed by another process.

  constructor(runId: string, by: string, at: string)
    Build the error from the run id and who is already running it.
  override name: string
    The error name.
  readonly runId: string
    The run that could not be resumed.
  readonly by: string
    The actor already running it.
  readonly at: string
    ISO-8601 time it went `running`.

class AnnounceError extends Error
  Raised when an announcement is run before it is fully configured.

  constructor(message: string)
    Build the error with an explanatory message.
  override name: string
    The error name.

abstract class AnnouncementSettings
  Fluent settings shared by every announcement: the message content (a body, an
  optional title, a {@link AnnouncementLevel | level}, repeatable detail fields
  and an action link), an optional display name, the webhook destination, and a
  `fetch` seam for tests. All chainers return `this`. Subclasses add any
  platform-specific configuration and render the payload.

  protected text_: string
    The main message body.
  protected title_?: string
    An optional heading shown above the body.
  protected level_: AnnouncementLevel
    The outcome level driving the accent colour and icon.
  protected readonly fields_: AnnouncementField[]
    Repeatable labelled detail fields.
  protected link_?: AnnouncementLink
    An optional action link rendered with the announcement.
  protected username_?: string
    An optional display name for the sender.
  protected webhookUrl_?: string
    The webhook destination URL.
  protected fetch_?: typeof fetch
    A `fetch` seam injected by tests.
  protected token_?: string
    An API/bot-mode token, when opted in with `.bot()`.
  protected channel_?: string
    The target channel in API/bot mode.
  text(text: string): this
    Set the main message body.
  title(title: string): this
    Set an optional heading shown above the body.
  level(level: AnnouncementLevel): this
    Set the outcome the message conveys (default `"info"`).
  success(): this
    Shorthand for `.level("success")`.
  failure(): this
    Shorthand for `.level("failure")`.
  warning(): this
    Shorthand for `.level("warning")`.
  info(): this
    Shorthand for `.level("info")`.
  field(name: string, value: string): this
    Add a labelled detail rendered beside the body. Repeatable.
  link(text: string, url: string): this
    Set an action link rendered with the message.
  username(name: string): this
    Override the display name the message is posted under. Honoured by Slack and
    Discord; ignored by Teams, which has no equivalent field.
  webhook(url: string): this
    Set the incoming-webhook URL to post to. The URL embeds the secret, so
    source it from a secret parameter.
  fetch(impl: typeof fetch): this
    The `fetch` implementation to use. Defaults to the global `fetch`; override
    it to unit-test without network access.
  bot(): this
    Post through the platform's API with a bot/access token instead of an
    incoming webhook. Pair with {@link token} and {@link channel}.
  token(token: string): this
    Set the bot/access token for {@link bot} mode (Slack `xoxb-…`, a Discord bot
    token, or a Microsoft Graph bearer token). Source it from a secret
    parameter; Zuke masks it in CI output. Implies {@link bot}.
  channel(channel: string): this
    Set the channel (id or name) to post to in {@link bot} mode.
  protected announcement(): Announcement
    The structured announcement assembled so far.
  protected requireWebhook(): string
    The webhook URL, or an {@link AnnounceError} if one was never set.
  protected botRequested(): boolean
    Whether the caller opted into bot mode via {@link bot} or {@link token}.
  protected requireToken(): string
    The bot/access token, or an {@link AnnounceError} if one was never set.
  protected requireChannel(): string
    The target channel, or an {@link AnnounceError} if one was never set.
  abstract protected payload(): Record<string, unknown>
    The platform-native JSON payload for a webhook post.
  abstract protected sendBot(): Promise<void>
    Post through the platform's API in {@link bot} mode.
  send(): Promise<void>
    Send the announcement: through the platform's API when {@link bot} mode was
    requested, otherwise by posting the {@link payload} to the webhook.

class AssertionError extends Error
  Raised by the assertion helpers when an expectation fails.

  override name: string
    The error name.

class BrowserOpenSettings extends ToolSettings
  Settings for {@link BrowserTasksApi.open | BrowserTasks.open}. The binary and
  argv are derived from the platform ({@link ToolSettings.os_}); the shared
  chainers (`quiet`, `noThrow`, `toolPath`, …) apply as on any tool.

  constructor(url: string)
    Build settings that open `url` (must be `http:`/`https:`).
  readonly url: string
    The validated URL this invocation opens.
  override protected defaultTool(): string
    The platform opener: `open`, `xdg-open`, or `rundll32`.
  override protected buildArgs(): string[]
    The opener's argv: the URL, behind the protocol handler on Windows.

class Build
  Base class for user-defined builds. Provides no targets of its own; subclasses
  declare targets as properties. Optionally override the lifecycle hooks.

  onStart(): void | Promise<void>
    Called once before any target runs.
  onFinish(_result: BuildResult): void | Promise<void>
    Called once after the run completes (success or failure).
  onTargetStart(_name: string): void | Promise<void>
    Called just before a target's body executes (not for skipped/cached).
  onTargetEnd(_name: string, _status: TargetStatus): void | Promise<void>
    Called after each target settles, with its final status.
  recoverWith(): Remediation[]
    Remediations applied to every target, running after each target's own
    {@link "./target.ts".TargetBuilder.recoverWith} when its body fails. Override
    to attach a global AI fixer once instead of repeating it per target; the
    default is none. Both styles compose — a target's own remediations run
    first, then these.

    ```ts
    class CI extends Build {
      key = parameter("OpenAI API key").secret();
      override recoverWith() {
        return [aiFixer((f) => f.provider("openai").apiKey(this.key))];
      }
      lint = target().executes(() => DenoTasks.lint()); // healed globally
    }
    ```
  remoteCache(): RemoteCacheStore | undefined
    The {@link "./remote_cache.ts".RemoteCacheStore} that shares target
    {@link "./target.ts".TargetBuilder.outputs} across machines. Override to
    declare one in code; the default is none, and — unless overridden — the
    executor falls back to {@link "./remote_cache.ts".envCacheStore} (the
    `ZUKE_REMOTE_CACHE_*` environment variables). Applies to targets that
    declare both `inputs` and `outputs`.

    ```ts
    class CI extends Build {
      override remoteCache() {
        return new HttpCacheStore({ url: this.cacheUrl.value, token: this.cacheToken.value });
      }
      build = target().inputs("src").outputs("dist").executes(...);
    }
    ```
  stateStore(): StateStore | undefined
    The {@link "./state/store.ts".StateStore} that persists this build's run
    records. Override to declare one in code; the default is none, and — unless
    overridden — the executor falls back to the `ZUKE_STATE_URL` /
    `ZUKE_STATE_DIR` environment variables, then (only when the run opts into
    durable state) a filesystem store under `<root>/.zuke/runs`.

    ```ts
    class CD extends Build {
      override stateStore() {
        return new HttpStateStore({ url: this.stateUrl.value, token: this.stateToken.value });
      }
      deploy = target().executes(async (ctx) => { await ctx.state.set({ at: "sit-7" }); });
    }
    ```
  deadline(): string | number | undefined
    A wall-clock budget for a whole run, after which a reaping sweep settles it
    `failed` — a duration like `"45m"` or milliseconds. No deadline by default.

    It bounds running, not existing. A run parked at a `.waitsFor(...)` gate
    is not spending it — the deadline is pushed forward on resume by however
    long the run was parked, so a build with a 72-hour approval gate and a
    45-minute deadline still has its 45 minutes when the approval arrives. The
    waiting is bounded by the gate's own `.timeout()`.

    A run with a live process working on it is never settled for time either:
    the sweep asks whether anyone is still there before it looks at the
    deadline. Nothing this is for escapes that — a hung process stops renewing
    its lease, and a run killed over and over has no holder at all.

    What it is really for is the run that stops making progress without failing
    — a process that hangs, or one killed so hard that its work is repeatedly
    picked up and abandoned again. Without a deadline such a run has no end
    state at all; with one it reaches a terminal status, which is what anything
    downstream is waiting for.

    ```ts
    class Ci extends Build {
      override deadline() {
        return "45m";
      }
    }
    ```
  extraEdges(_targets: Map<string, TargetBuilder>): OrderingEdge[]
    Extra soft ordering edges to impose on the plan, beyond the `dependsOn`
    / `before` / `after` declared on targets. Override to feed an external graph
    — e.g. a monorepo's `dependency-graph.json` — into scheduling without wiring
    every edge by hand. Return `[before, after]` pairs from the passed
    `targets` map (keyed by dotted name); each means `before` runs before
    `after`. Edges whose endpoints are not both in a run's execution set are
    ignored, and a cycle is reported with the usual friendly error.

    These are execution-ordering edges. Like `.before()` / `.after()`, they
    are not reflected in CI generated by `cicd()` — a fan-out job's `needs:`
    mirrors hard `dependsOn` only — so an ordering that CI must also honour has
    to be expressed as a `dependsOn`, not a soft edge.

    ```ts
    class Monorepo extends Build {
      web = target().executes(...);
      api = target().executes(...);
      override extraEdges(t: Map<string, Target>) {
        // `api` must build before `web`, per the external dependency graph.
        const edges: OrderingEdge[] = [];
        const api = t.get("api"), web = t.get("web");
        if (api && web) edges.push([api, web]);
        return edges;
      }
    }
    ```
  orderWith(_targets: Map<string, TargetBuilder>): OrderingEdge[] | Promise<OrderingEdge[]>
    A lazy, per-run provider of soft ordering edges, merged with
    {@link extraEdges}. Unlike `extraEdges` — synchronous, evaluated at
    construction — this may be `async` and is evaluated when a run plans, so
    it can read an external source (a monorepo's `dependency-graph.json`, an
    API) to decide ordering at run time. The consumer keeps ownership of that
    graph; Zuke only binds it in. Return `[before, after]` edges over the run's
    targets; an edge whose endpoints are not both in the execution set is
    ignored, and cycles are reported with the usual friendly error.

    Like `extraEdges`, these are execution-ordering edges only: they are
    honoured by a run and by `zuke cancel` (the compensation order), but not by
    the static `graph`/`--list` views (which never run the provider) nor by
    `cicd()`-generated CI (whose `needs:` mirrors hard `dependsOn`).

    ```ts
    override async orderWith(t: Map<string, Target>): Promise<OrderingEdge[]> {
      const graph = await loadDependencyGraph(); // e.g. dependency-graph.json
      return graph.edges.flatMap(([before, after]) => {
        const from = t.get(before), to = t.get(after);
        return from && to ? [[from, to] as OrderingEdge] : [];
      });
    }
    ```
  registry(): BuildRegistry | undefined
    The {@link "./registry/registry.ts".BuildRegistry} this build registers
    itself in (`zuke register`) and that a registry-backed `zuke mcp` server
    discovers pipelines from. Override to declare one in code; the default is
    none, and — unless overridden — the resolution falls back to the
    `ZUKE_REGISTRY_URL` / `ZUKE_REGISTRY_DIR` environment variables, then (for
    `zuke register`) a filesystem registry under `<root>/.zuke/builds`. Kept a
    separate concern from {@link stateStore} (a run history and a build catalog
    are different things), so a consumer can host a richer catalog as a plugin.

    ```ts
    class CD extends Build {
      override registry() {
        return new HttpBuildRegistry({ url: this.registryUrl.value, token: this.registryToken.value });
      }
    }
    ```
  mcpIdentity(): McpIdentityHook | undefined
    A per-request identity hook for `zuke mcp` — resolve a trusted caller
    from the request context (an authenticating reverse proxy's header) so a
    shared, multi-user server attributes each call to the real engineer rather
    than a client-self-reported label. When set, the resolved actor overrides
    `--actor`, the environment, and the client label for that call, and flows to
    the audit trail, run records, lock holders, and (for a registry-spawned
    build) the child's `ZUKE_ACTOR`; a throwing hook rejects the request before
    anything runs. Default: none — stdio/local use is unchanged.

    ```ts
    class ControlPlane extends Build {
      override mcpIdentity() {
        return (ctx: McpRequestContext) => {
          // The proxy strips any client copy of this header and injects its own.
          const sub = ctx.headers.get("x-forwarded-user");
          if (!sub) throw new Error("no identity from proxy");
          return { actor: sub, via: "oauth-proxy" };
        };
      }
    }
    ```
  mcpAuth(): McpAuthenticator | undefined
    An authenticator for `zuke mcp` — the general form of
    {@link Build.mcpIdentity}, for a server callers reach directly rather than
    through a proxy that has already identified them.

    It runs before any dispatch, may be asynchronous (verifying a signature is),
    and refuses by returning an {@link McpAuthReject} rather than by throwing —
    so over HTTP the refusal is answered with its own status and
    `WWW-Authenticate` challenge, which is how an MCP client discovers where to
    authenticate. The identity it resolves overrides `--actor`, the environment,
    and the client label for that call, and flows to the audit trail, run
    records, lock holders, and (for a registry-spawned build) the child's
    `ZUKE_ACTOR`, `ZUKE_ACTOR_KIND` and `ZUKE_ACTOR_ROLES`. Throwing still
    refuses the request: the seam is fail-closed. Default: none.

    Declare either this or {@link Build.mcpIdentity}; declaring both is
    refused when the server starts, rather than letting one silently win.

    ```ts
    class ControlPlane extends Build {
      override mcpAuth(): McpAuthenticator {
        return {
          authenticate: async (ctx: McpRequestContext) => {
            const claims = await verifyBearer(ctx.headers.get("authorization"));
            if (claims === null) {
              return { status: 401, error: "invalid_token", challenge: "Bearer" };
            }
            return { actor: claims.sub, kind: "human", roles: claims.roles };
          },
        };
      }
    }
    ```
  mcpProtectedResource(): ProtectedResourceSettings | undefined
    Declares this MCP endpoint an OAuth 2.0 protected resource, so a client
    that has never authenticated can find out where to get a token.

    `zuke mcp --http` then publishes the RFC 9728 metadata document and names
    it in every `WWW-Authenticate` challenge, which is the whole of what
    `claude mcp add --transport http <url>` needs to open a browser and
    authenticate with nothing pasted. Zuke issues no tokens and hosts no
    `/authorize`, `/token` or `/register` endpoint — those belong to the
    identity provider named here, and {@link Build.mcpAuth} is where the tokens
    it mints are verified. Default: none, and the server behaves exactly as
    before.

    The one thing to get right is that three strings must agree byte for
    byte: the resource identifier below, the `resource` parameter the client
    sends, and the audience the identity provider puts in the token. When they
    differ every token fails validation, and nothing in the error says why.

    ```ts
    class ControlPlane extends Build {
      override mcpProtectedResource(): ProtectedResourceSettings {
        return protectedResource("https://build.example.com/mcp")
          .authorizationServer("https://acme.eu.auth0.com")
          .scopes("zuke:run")
          .name("Acme build server");
      }
    }
    ```
  unforceable(): TargetBuilder[]
    Targets an operator may not force with `zuke force` — the steps whose
    body must actually run, whatever a live incident looks like.

    Forcing settles a target without executing it: `skipped` takes a step off
    the plan, `succeeded` records that a person did it by hand. That is the
    right tool for a step that cannot succeed and the wrong one for a step
    whose whole purpose is to be the thing that happened — a production apply,
    a signing step, a migration. Naming those here refuses the force rather
    than trusting an operator under pressure to remember which is which.

    Returns target references, not names, so renaming a target keeps the
    list correct instead of silently emptying it.

    ```ts
    class CD extends Build {
      applyProduction = target().executes(() => applyTerraform());
      override unforceable() {
        return [this.applyProduction];
      }
    }
    ```
  mcpAuthorize(identity: McpIdentity, call: McpCall): McpAuthorization
    Decide whether an authenticated MCP caller may make one call — the
    build-level half of authorization (../../docs/mcp.md#authorization).

    The default implementation is {@link defaultMcpAuthorize}: read tools need
    `read`, running a target needs `run` (or whatever the target's
    `requiresRole` asks for), and a run-scoped mutation needs the run's
    initiator or `operator`. Override to express what the engine cannot know —
    a change window, team ownership, a freeze.

    Only consulted when the server authenticates its callers. With no
    `mcpAuth()`/`mcpIdentity()` every caller is treated as holding every role,
    so `--allow-run`, `--protect` and the operator token remain exactly the
    gates they were; a local stdio server is unchanged.

    Called after the allow-list and operator-token checks, so it can only
    narrow what those already permit — an override cannot open a target the
    server was not started to expose.

    ```ts
    class ControlPlane extends Build {
      override mcpAuthorize(identity: McpIdentity, call: McpCall) {
        if (call.tool === "run:promote" && !inChangeWindow()) {
          return { allow: false, reason: "outside the change window" };
        }
        return defaultMcpAuthorize(identity, call);
      }
    }
    ```

class CiFile
  A declared CI file. Assign one (via {@link cicd}) to a build field and Zuke
  keeps the file on disk in sync with the definition when the build runs.

  constructor(spec: CiFileSpec)
    Build the CI file from its spec, filling in the provider's default path.
  readonly provider: CiProvider
    The provider this file renders for.
  readonly path: string
    The output path, once resolved.
  readonly explicitPath: boolean
    Whether {@link path} came from the spec rather than a default.
  readonly pipeline: CiPipeline
    The base pipeline (pipeline-level fields, and the jobs unless fanning out).
  readonly fanOut?: FanOutOptions
    Fan-out options, when this file expands the build's targets into jobs.
  readonly invokes?: readonly CiInvokes[]
    The targets this file runs as jobs, when declared with `invokes`.
  readonly pins?: CiPinResolver
    Resolves pinned action references, so a SHA is stated once per repository.
  get derived(): boolean
    Whether this file's jobs are derived from the build rather than declared.
  pipelineFor(targets: Map<string, TargetBuilder>): CiPipeline
    The pipeline this file renders. Jobs come from the invoked targets, or from
    a full fan-out of the graph, or — failing both — from the declared
    {@link pipeline}.
  at(path: string): CiFile
    The same file bound to `path` — used to name a file from its field.
  render(): string
    Render the file's YAML content (the base pipeline; fan-out is resolved at discovery).

class ConnectSettings
  Where {@link NetTasks.connect} connects.

  hostname_: string
    The address to connect to; see {@link hostname}.
  hostname(address: string): this
    The address to connect to (default `127.0.0.1`, this machine).

class DiscordAnnouncementSettings extends AnnouncementSettings
  Fluent settings for {@link AnnounceTasksApi.discord}. Bot mode
  (`.bot().token(t).channel(c)`) posts through the REST API with a bot token.

  override protected payload(): Record<string, unknown>
    Render the Discord webhook payload.
  override protected sendBot(): Promise<void>
    Post the announcement through the Discord REST API in bot mode.

class ExecSecretSettings
  Fluent settings for {@link execSecret}: a command whose standard output is
  the secret. Configure the binary with {@link ExecSecretSettings.command},
  arguments with {@link ExecSecretSettings.arg}, and optionally the environment
  and working directory. Output is trimmed of surrounding whitespace unless
  {@link ExecSecretSettings.trim} is turned off (some values are
  whitespace-sensitive).

  command(binary: PathLike): this
    The binary to run (e.g. `op`, `vault`, `gcloud`). Required.
  arg(...values: Array<string | number | AbsolutePath>): this
    Append one or more arguments to the command.
  env(record: Record<string, string>): this
    Merge additional environment variables for the process.
  cwd(path: PathLike): this
    Set the working directory for the process.
  trim(on: boolean): this
    Whether to trim surrounding whitespace from stdout (default `true`).
  async resolve_(): Promise<string>
    Run the command and return its captured stdout as the secret. Streaming is
    suppressed (`quiet`) so the value is never echoed to the terminal, and a
    non-zero exit throws a {@link SecretError} naming the command.

class FileSecretSettings
  Fluent settings for {@link fileSecret}: read a secret from a file. Set the
  path with {@link FileSecretSettings.path}; the content is trimmed of
  surrounding whitespace unless {@link FileSecretSettings.trim} is turned off.

  path(path: PathLike): this
    The file to read the secret from. Required.
  trim(on: boolean): this
    Whether to trim surrounding whitespace from the content (default `true`).
  async resolve_(): Promise<string>
    Read the file and return its content as the secret. A missing or
    unreadable file throws a {@link SecretError} naming the path.

class FileSystemBuildRegistry implements BuildRegistry
  A {@link BuildRegistry} that writes one `<id>.json` file per build under a
  directory.

  Security. `dir` is trusted configuration — the location you choose to
  store the build catalog (from `ZUKE_REGISTRY_DIR` or an explicit registry),
  the same posture as {@link "../state/fs_store.ts".FileSystemStateStore}. The
  only untrusted value that reaches a path is the build id, validated at
  every point a path is built, so a traversal cannot be smuggled in via an id.

  constructor(dir: string, host: StateHost)
    Build the registry over `dir` (created on first write). Filesystem access
    goes through `host`, which defaults to
    {@link "../state/store.ts".defaultStateHost}.
  async getBuild(id: string): Promise<{ descriptor: BuildDescriptor; version: string; } | null>
    Fetch a build and the content-hash version of its stored file.
  async register(descriptor: BuildDescriptor, expectedVersion: string | null): Promise<PutBuildResult>
    Publish `descriptor` under an exclusive lock, guarding the expected version.
  async deregister(id: string): Promise<void>
    Remove a registered build under an exclusive lock; a missing file is a no-op.
  async listBuilds(query: BuildQuery): Promise<BuildSummary[]>
    List builds matching `query`, newest first. Unreadable files are skipped.

class FileSystemCacheStore implements RemoteCacheStore
  A {@link RemoteCacheStore} backed by a shared or mounted directory.

  On POSIX an entry is refused (a warned rebuild) unless the current user owns
  it and neither its group nor others may write it: anyone who can replace an
  archive chooses files a later target runs. Windows has no such bits, so the
  check is skipped there.

  constructor(dir: string, options: FileSystemCacheStoreOptions)
    Build the store over a directory.

    @param dir
        The directory archives are read from and written to.

    @param options
        The restore bound.

  readonly maxInflatedBytes?: number
    The most an artifact may decompress to; see {@link RemoteCacheStore.maxInflatedBytes}.
  async get(key: string): Promise<Uint8Array | null>
    Fetch the archived outputs stored under `key`, or `null` if there are none.
  async getStream(key: string): Promise<ReadableStream<Uint8Array<ArrayBuffer>> | null>
    The archive stored under `key` as a stream, or `null` if there is none.
    Refused when another user owns it or it is group- or world-writable.
  put(key: string, artifact: Uint8Array): Promise<void>
    Store `artifact` (a gzipped tar of a target's outputs) under `key`.
  async putStream(key: string, artifact: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void>
    Store the archive `artifact` streams under `key`. It is written under a
    temporary name and renamed into place, so a reader on another machine
    never sees a half-written archive.

class FileSystemStateStore implements StateStore
  A {@link StateStore} that writes one `<id>.json` file per run under a
  directory.

  Security. `dir` is trusted configuration — the location you choose to
  store run state (from `ZUKE_STATE_DIR`, `--state`, or an explicit store), the
  same posture as {@link "../remote_cache.ts".FileSystemCacheStore}. The only
  untrusted value that reaches a path is the run id, which is validated at
  every point a path is built, so a traversal cannot be smuggled in through an
  id.

  constructor(dir: string, host: StateHost)
    Build the store over `dir` (created on first write). Filesystem access goes
    through `host`, which defaults to {@link defaultStateHost}.
  async getRun(id: string): Promise<{ record: RunRecord; version: string; } | null>
    Fetch a run and the content-hash version of its stored file.
  async putRun(record: RunRecord, expectedVersion: string | null): Promise<PutResult>
    Publish `record` under an exclusive lock, guarding the expected version.
  async listRuns(query: RunQuery): Promise<RunSummary[]>
    List runs matching `query`, newest first. Unreadable files are skipped.
  async deleteRun(id: string): Promise<void>
    Delete a run's file (under its lock); a missing run is a no-op.

    The run's lock records are deliberately left alone. It is tempting to take
    them with the run — they are named after it, so once it is gone nothing can
    look them up again — but "expired" does not mean "abandoned" in this store:
    {@link renewLock} extends a lock whenever the token matches, whatever its
    expiry, so a lapsed claim is still the holder's until somebody acquires
    it. Deleting the record instead makes the next renewal answer `false`, which
    the holder reads as the lease being lost, and a run that is merely slow —
    the exact case the lease exists to tell apart from a dead one — stops.
    Pruning must never be able to do that.

    The litter is small and bounded in practice: {@link releaseLock} removes a
    lock's file, and a run releases its lease whenever it settles, so only a
    holder that dies without releasing leaves one behind. Clearing those safely
    belongs to whoever can prove the holder is gone — a reaping sweep, which
    proves it by acquiring — not to a command deleting old records.
  async acquireLock(key: string, holder: LockHolder, ttlMs: number): Promise<LockResult>
    Atomically acquire the lock `key` for `holder`, taking over if expired.
  async renewLock(key: string, token: string, ttlMs: number): Promise<boolean>
    Extend the lock `key` held under `token`; `false` if the token lost it.
  async releaseLock(key: string, token: string): Promise<void>
    Release the lock `key` if still held under `token`; a no-op otherwise.
  async listLocks(): Promise<HeldLockEntry[]>
    Every live lock in the `locks/` directory, ordered by key. `<key>.acq`
    mutex markers and anything else in there are skipped; a record that fails
    to parse is skipped too, since one corrupt file must not hide every other
    lock from someone trying to see who holds what.

class ForEachSettings
  Fluent configuration for {@link TargetBuilder.forEach}, in the settings-lambda
  style: `.forEach(items, factory, (s) => s.concurrency(3).continueOnItemFailure())`.
  Sets the {@link ForEachSettings.concurrency | concurrency} cap and whether one
  item's failure isolates it or stops the whole batch.

  concurrency_?: number
    Max item pipelines in flight at once; set by {@link concurrency}.
  continueOnItemFailure_: boolean
    Isolate a failed item from its siblings; set by {@link continueOnItemFailure}.
  concurrency(limit: number): this
    Cap how many item pipelines run concurrently (default: the host CPU count).
    Clamped to at least 1; `1` runs items one at a time.
  continueOnItemFailure(on: boolean): this
    Keep running the other items when one item's pipeline fails (the failed
    item's later stages are still skipped). The fan-out target still fails at
    the end if any item failed. Without this, the first item failure stops the
    batch — the default.

class ForeignRunError extends Error
  Thrown when a recovery path is handed a run that a different build owns:
  the run's recorded origin and this process's disagree.

  A sweep treats it as "not mine" and moves on rather than counting a failure,
  the same way it treats a run another process has already resumed. A command
  that named one run reports it, because the operator asked about a run that is
  not this build's to touch.

  constructor(runId: string, owner: string, self: string)
    Build the error from the run and the two disagreeing origins.
  override name: string
    The error name.
  readonly runId: string
    The run that was refused.
  readonly owner: string
    The origin recorded on the run.
  readonly self: string
    The origin of the build in this process.

class GitHubActionsCacheStore implements RemoteCacheStore
  A {@link RemoteCacheStore} over the GitHub Actions cache service. A `get`
  asks the service for the entry's signed download URL and fetches it; a `put`
  reserves the entry, uploads the archive to the signed upload URL it is given,
  and finalizes it. A key another job finalized first is left as it is: entries
  are immutable, and both jobs built the same outputs from the same inputs.

  Restores are subject to the Actions cache's own scoping — a run sees entries
  written on its branch and on the default branch — and the service's eviction,
  so a miss after a quiet week is normal and costs one rebuild.

  constructor(options: GitHubActionsCacheStoreOptions)
    Build the store from the service URL, the runtime token, and the `fetch` seam.
  readonly maxInflatedBytes?: number
    The most an artifact may decompress to; see {@link RemoteCacheStore.maxInflatedBytes}.
  async get(key: string): Promise<Uint8Array | null>
    Fetch the archived outputs stored under `key`, or `null` if there are none.
  async getStream(key: string): Promise<ReadableStream<Uint8Array<ArrayBuffer>> | null>
    The archive stored under `key` as a stream, or `null` if there is none.
  put(key: string, artifact: Uint8Array): Promise<void>
    Store `artifact` (a gzipped tar of a target's outputs) under `key`.
  async putStream(key: string, artifact: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void>
    Store the archive `artifact` streams under `key`. A stream that fits one
    part is a single `put`; a larger one goes to the blob in 8 MiB blocks,
    committed by one block list, so memory stays at a few blocks. An upload
    that fails part way leaves uncommitted blocks, which the blob service
    discards, and an entry never finalized, so no half-written archive is
    ever served.

class GraphError extends Error
  Raised when the build graph is invalid (cycle or unknown dependency).

  override name: string
    The error name.

class Group
  A parallel batch of targets, created with {@link group}. Targets join it via
  {@link TargetBuilder.partOf}; its members run concurrently with one another
  (each still awaiting its own dependencies) regardless of the global parallel
  setting. Passing a group to {@link TargetBuilder.dependsOn} depends on every
  member at once.

  readonly members_: TargetBuilder[]
    Members that declared themselves part of this group, in declaration order.
  name_?: string
    Property name, assigned during discovery. Undefined until then.

class HttpBuildRegistry implements BuildRegistry
  A {@link BuildRegistry} backed by HTTP.

  Security. The `url` and `token` are trusted configuration — build
  descriptors (structural CLI metadata plus a launch location) are sent to that
  host, so point it only at a service you control and prefer a secret parameter
  or environment variable over a hard-coded value.

  constructor(options: HttpBuildRegistryOptions)
    Build the registry from its URL, optional token, and `fetch` seam.
  async getBuild(id: string): Promise<{ descriptor: BuildDescriptor; version: string; } | null>
    `GET /builds/:id` → descriptor + `ETag`; a `404` is a miss.
  async register(descriptor: BuildDescriptor, expectedVersion: string | null): Promise<PutBuildResult>
    `PUT /builds/:id` guarded by `If-Match` / `If-None-Match`; `412` → conflict.
  deregister(id: string): Promise<void>
    `DELETE /builds/:id`; a missing build (`404`) is not an error.
  async listBuilds(query: BuildQuery): Promise<BuildSummary[]>
    `GET /builds?name=&since=` → an array of {@link BuildSummary}.

class HttpCacheStore implements RemoteCacheStore
  A {@link RemoteCacheStore} backed by HTTP: `GET <url>/<key>` fetches an
  artifact (a `404` means a miss) and `PUT <url>/<key>` stores one. Works with
  any object store or cache server that speaks plain HTTP GET/PUT — an S3, GCS,
  or R2 bucket behind a URL, or a self-hosted cache endpoint.

  Security. The `url` (and `token`) are trusted configuration: outputs are
  uploaded to that host and archives are extracted from it, so point it only at
  a cache you control, and prefer a {@link "./params.ts" | secret parameter} or
  an environment variable over a hard-coded value. On CI, restrict egress to
  the cache host so a misconfigured or overridden URL can't exfiltrate
  artifacts. A restored archive cannot name a path outside the workspace, cannot
  carry a link or directory entry, and is refused if the path it would land on
  passes through a symlink the workspace already holds — so a poisoned store
  cannot write outside the workspace (see {@link restoreOutputs}). An artifact
  larger than {@link HttpCacheStoreOptions.maxArtifactBytes} is refused before
  it is buffered, and {@link restoreOutputs} separately bounds what it
  decompresses to. Within the declared outputs, though, a store writer
  chooses what is restored unless `ZUKE_REMOTE_CACHE_SIGNING_KEY` is set
  ({@link "./cache.ts".OpenCacheOptions.signingKey}).

  constructor(options: HttpCacheStoreOptions)
    Build the store from its URL, optional token, size caps, and `fetch` seam.
  readonly maxInflatedBytes?: number
    The most an artifact may decompress to; see {@link RemoteCacheStore.maxInflatedBytes}.
  async get(key: string): Promise<Uint8Array | null>
    Fetch the archived outputs stored under `key`, or `null` if there are none.
  async getStream(key: string): Promise<ReadableStream<Uint8Array<ArrayBuffer>> | null>
    The archive stored under `key` as a stream, or `null` if there is none.
    It is bounded as it arrives rather than measured after: a store that
    answers with an endless body would otherwise exhaust memory or disk
    before there was anything to reject.
  async put(key: string, artifact: Uint8Array): Promise<void>
    Store `artifact` (a gzipped tar of a target's outputs) under `key`.
  async putStream(key: string, artifact: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void>
    Store the archive `artifact` streams under `key`. For an Azure Blob SAS
    URL a stream larger than one part is uploaded in 8 MiB blocks, so memory
    stays at a few blocks; uncommitted blocks of a failed upload are discarded
    by the service. Any other server may refuse a body of unknown length, so
    the archive is buffered and sent with {@link HttpCacheStore.put}.

class HttpError extends Error
  Raised when an HTTP request returns a non-2xx status. The URL appears in the
  message and on {@link url}, so it is passed through {@link redactUrl} first —
  userinfo and credential query params never reach a log.

  constructor(status: number, url: string)
    Build the error from the failing response's status and URL.
  override name: string
    The error name.
  readonly status: number
    The HTTP status code of the failing response.
  readonly url: string
    The requested URL, with any credentials redacted.

class HttpStateStore implements StateStore
  A {@link StateStore} backed by HTTP.

  Security. The `url` and `token` are trusted configuration — run
  records (which include resolved non-secret parameters and target metadata)
  are sent to that host, so point it only at a service you control and prefer a
  {@link "../params.ts" | secret parameter} or environment variable over a
  hard-coded value.

  constructor(options: HttpStateStoreOptions)
    Build the store from its URL, optional token, and `fetch` seam.
  async getRun(id: string): Promise<{ record: RunRecord; version: string; } | null>
    `GET /runs/:id` → record + `ETag`; a `404` is a miss.
  async putRun(record: RunRecord, expectedVersion: string | null): Promise<PutResult>
    `PUT /runs/:id` guarded by `If-Match` / `If-None-Match`; `412` → conflict.
  async listRuns(query: RunQuery): Promise<RunSummary[]>
    `GET /runs?status=&target=&since=` → an array of {@link RunSummary}.
  deleteRun(id: string): Promise<void>
    `DELETE /runs/:id`; a missing run (`404`) is not an error.
  async acquireLock(key: string, holder: LockHolder, ttlMs: number): Promise<LockResult>
    `POST /locks/:key` → `201 { token }`, or `409` with the current holder.
  async renewLock(key: string, token: string, ttlMs: number): Promise<boolean>
    `PUT /locks/:key` renews; a `409`/`404` means the token lost the lock.
  async listLocks(): Promise<HeldLockEntry[]>
    `GET /locks` → the live locks the server holds. A server that has not
    implemented the endpoint (`404`/`501`) is told apart from one that holds
    nothing: an empty listing is an answer, and a missing endpoint is not.
  async releaseLock(key: string, token: string): Promise<void>
    `DELETE /locks/:key` releases; a missing lock (`404`) is not an error.

class InsecureBackendUrlError extends Error
  Raised by {@link assertSecureBackendUrl} when a backend is configured with a
  plaintext URL. A distinct type so the CLI can report it as the configuration
  mistake it is — a named message and exit code 1 — rather than letting a stack
  trace escape as if the build had crashed.

  constructor(setting: string, message: string)
    Build the error from the offending setting and the full explanation.
  override name: string
    The error name.
  readonly setting: string
    The environment variable (or setting) carrying the plaintext URL.

class ListenSettings
  Where {@link NetTasks.listen} listens.

  hostname_: string
    The address to listen on; see {@link hostname}.
  port_: number
    The port to listen on; see {@link port}.
  hostname(address: string): this
    The address to listen on (default `127.0.0.1`, reachable only from this
    machine). `0.0.0.0` accepts connections from anywhere the network allows.
  port(number: number): this
    The port to listen on (default `0`, which lets the system choose).

class LockConflictError extends Error
  Raised when a target's lock is already held by another run. Its `message` is
  the rendered guidance (from the target's `onConflict`, else a default), so it
  surfaces verbatim in the CLI failure footer and the run record; `holder`
  carries the structured identity for programmatic surfaces (e.g. MCP).

  constructor(holder: LockHolder, guidance: string)
    Build the error from the current holder and the rendered guidance.
  override name: string
    The error name.
  readonly holder: LockHolder
    Who currently holds the contended lock.

class LockSettings
  Fluent configuration for {@link TargetBuilder.lock}, in the settings-lambda
  style: `.lock((s) => s.lockKey("deploy", repo).withTtl("4h"))`. Set the key
  (composed from sanitised parts with {@link LockSettings.lockKey}, or directly
  with {@link LockSettings.key}), the {@link LockSettings.withTtl | TTL}, and an
  optional {@link LockSettings.onConflict} message. The lambda runs after
  parameters resolve, so the key may read `this.<param>.value`.

  key_?: string
    The resolved lock key; set by {@link key} or {@link lockKey}.
  ttl_?: string | number
    The TTL (a duration string or milliseconds); set by {@link withTtl}.
  onConflict_?: (holder: LockHolder) => string
    The conflict-guidance renderer; set by {@link onConflict}.
  waitUpTo_?: string | number
    How long to wait for a held lock; set by {@link waitUpTo}.
  pollEvery_?: string | number
    How often to retry while waiting; set by {@link pollEvery}.
  holdForRun_: boolean
    Hold the lock until the run settles; set by {@link holdForRun}.
  lockKey(...parts: Array<string | number>): this
    Set the lock key from parts, sanitised and joined via
    {@link "./state/lock.ts".lockKey} — e.g. `s.lockKey("deploy", repo)`.
  key(key: string): this
    Set the lock key directly (must be filename-safe; prefer {@link lockKey}).
  withTtl(ttl: string | number): this
    How long the lock survives a killed holder — a duration string like `"4h"`
    / `"30m"` (see the duration parser) or raw milliseconds. A live holder
    renews it while it runs, so it never expires under it.
  waitUpTo(duration: string | number): this
    Wait up to this long for a held lock instead of failing at once — a
    duration string like `"30m"` or raw milliseconds. The target queues, and
    takes the lock when the run holding it finishes; it fails with a
    {@link "./state/lock.ts".LockConflictError} only once the wait is spent.

    Set this for a shared resource a developer wants to use — one dev
    environment, one database, one port — where failing fast just makes them
    run the command again. Leave it off for a resource where a second run is a
    mistake worth reporting immediately, which stays the default.

    Waiting runs retry independently, so a queue of them is not served in
    arrival order: a run that has waited longer has no claim over one that
    arrived a moment ago.
  pollEvery(duration: string | number): this
    How often to retry while {@link waitUpTo} waits (default `"5s"`). Alone it
    does nothing — without a wait there is no retry to pace.
  onConflict(render: (holder: LockHolder) => string): this
    Render the guidance shown to a run that loses the lock. Receives the
    current {@link "./state/lock.ts".LockHolder}; the returned string becomes
    the failure message. Defaults to a generic "held by … then retry" line.
    Used while the holder's run is live: once that run has been settled
    (cancelled, say) and its process is only stopping, the message says so
    instead, since advice to stop the run would no longer apply.
  holdForRun(): this
    Hold the lock for the rest of the run, not just while this target's
    body runs: it is released when the run settles — succeeded, failed or
    cancelled — and kept while the run is parked at a `.waitsFor(...)` gate.
    Use it for a resource a whole multi-step run must own, such as one rollout
    of a service at a time, where a target-scoped lock would free itself the
    moment the first step ends.

    The lock is recorded on the run record, so a resumed process renews it and
    every path that settles the run releases it. While the run is parked no
    process heartbeats it, so {@link withTtl} is how long a parked run keeps
    the lock with no process touching it; each `zuke resume --check` that
    re-parks the run renews it. A resume that finds the lock lapsed and taken
    by another run refuses to continue and leaves the run suspended. A
    `zuke cancel` of a run still working leaves the lock with that run's
    process until its body stops, rather than freeing it beside a running
    deploy.

    Any later target in the same run declaring the same key — run-held or
    not, sequentially or in parallel — reuses the held lock rather than
    conflicting with the run itself. The lock is taken where a lock is: just
    before the body, so a target the incremental cache skips, a `.waitsFor`
    gate or a `.forEach` fan-out takes none — put it on a step that always
    runs. Requires a state store, like any lock.

class Parameter<K extends ParamValue = ParamValue, T extends K | K[] | undefined = K | undefined> implements AnyParameter
  A typed build parameter. Declare one with {@link parameter} and configure it
  with the fluent methods; each method returns a new parameter whose `value`
  type reflects the configuration (`string`, `number`, `boolean`, and whether
  it can be `undefined`).

  `K` is the underlying value kind; `T` is the exposed `value` type, which is
  `K` for required/defaulted parameters and `K | undefined` for optional ones.

  constructor(spec: ParamSpec<K, T>)
    Build a parameter from its resolved constructor spec.
  name_?: string
    Property name, assigned during discovery. Undefined until then.
  readonly description_?: string
    Human-readable description shown in `--help`/`--list`.
  readonly kind_: ParamKind
    The runtime value kind.
  readonly required_: boolean
    Whether a value must be supplied (no default).
  readonly options_?: readonly string[]
    The allowed string choices, if restricted with {@link Parameter.options}.
  readonly envName_?: string
    An explicit environment variable name override.
  readonly flagName_?: string
    An explicit CLI flag name override, without the leading dashes.
  readonly hasFallback_: boolean
    Whether the parameter has a declared default value.
  readonly secret_: boolean
    Whether the value is sensitive and should be masked in CI output.
  readonly array_: boolean
    Whether the value is a comma-separated / repeatable list (`.array()`).
  readonly source_?: SecretSource
    A provider that resolves the value when no flag/env supplied one.
  readonly default_?: string
    The declared default rendered as a string (an array default is joined with
    commas), or `undefined` when the parameter has no default or an empty-list
    one. For display in tool schemas and `--list`; never a secret value.
  get value(): T
    The resolved value. Throws if read before the build resolves parameters.
  isSet_(): boolean
    Whether the parameter resolved to a defined value (used by `.requires()`).
  stringValue_(): string | undefined
    The resolved value as a string, or `undefined` if unset (for masking).
  secret(): Parameter<K, T>
    Mark the value as sensitive: it is masked in CI output (`::add-mask::`) and
    redacted from all of Zuke's reporter output. Pair with {@link Parameter.from}
    to resolve the value from a secret manager rather than the environment.
  from(source: SecretSource): Parameter<K, T>
    Resolve the value from a {@link SecretSource} (see {@link execSecret} /
    {@link fileSecret}) when neither a `--flag` nor an environment variable
    supplied one — the source is a fallback provider, consulted before the
    declared default. Typically paired with {@link Parameter.secret} so the
    resolved value is redacted.
  number(this: Parameter<string, string | undefined>): Parameter<number, number | undefined>
    Parse the value as a number (e.g. `--workers 4`).
  boolean(this: Parameter<string, string | undefined>): Parameter<boolean, boolean>
    Treat the parameter as a boolean flag (e.g. `--verbose`); defaults to false.
  options(this: Parameter<string, string | undefined>, ...values: string[]): Parameter<string, string | undefined>
    Restrict a string parameter to a fixed set of choices.
  default(this: Parameter<K, K | undefined>, value: K): Parameter<K, K>
    Provide a default, making `value` non-optional (`K`).
  required(this: Parameter<K, K | undefined>): Parameter<K, K>
    Require a value, making `value` non-optional (`K`); errors if unsupplied.
  env(name: string): Parameter<K, T>
    Override the environment variable read as a fallback for this parameter.
  flag(name: string): Parameter<K, T>
    Override the CLI flag this parameter is set by. The leading `--` is
    optional, so `.flag("--skip-e2e")` and `.flag("skip-e2e")` are the same.

    The declared spelling replaces the derived one: only it is accepted on
    the command line, and it is what `--help`, the JSON build surface, shell
    completions and the registry descriptor all show. Reach for this when the
    name-to-flag rule produces something you would not have chosen — a name
    containing an initialism that ends in a digit is the usual case, since the
    digit ends the run of capitals and `skipE2E` derives `--skip-e2-e`.

    The environment variable is derived separately and is unaffected; override
    it with {@link env}.
  array(this: Parameter<E, E | undefined>): Parameter<E, E[]>
    Accept a comma-separated list (or a repeated flag), exposing `value` as an
    array. `--tags a,b` and `--tags a --tags b` both yield `["a", "b"]`; blank
    entries are dropped, and an unsupplied optional list defaults to `[]`
    (a required one is reported missing — see below).

    Each element is parsed by this parameter's own element parser, so it
    composes: `.options("a", "b").array()` validates every element against
    the choices, and `.number().array()` yields a `number[]`, rejecting a
    non-numeric entry. (Apply `.options()`/`.number()` before `.array()`.)

    `.array()` composes last, after `.required()` too: a
    `.required().array()` list stays required, so an unsupplied value is
    reported as missing rather than silently resolving to the empty-list
    default. An optional (non-required) list defaults to `[]`.
  resolve_(raw: string | undefined): void
    Resolve from a raw input (or `undefined` when none was supplied).

class ParameterError extends Error
  Raised when a parameter value is invalid or read before resolution.

  override name: string
    The error name.

class ProcessSettings
  How a child process is started, for `ProcessTasks.spawn` and
  `ProcessTasks.run`:

  ```ts
  const output = await ProcessTasks.run("git", (s) =>
    s.args("rev-parse", "HEAD").cwd(repo).stdout("piped"));
  ```

  With nothing set, the child gets no arguments, the parent's working
  directory and environment, and inherits all three standard streams.

  args_: string[]
    The arguments; see {@link args}.
  cwd_: string | undefined
    The working directory; see {@link cwd}.
  env_: Record<string, string>
    Variables added to the environment; see {@link env}.
  clearEnv_: boolean
    Whether to start from an empty environment; see {@link clearEnv}.
  stdin_: ProcessStdio
    How stdin is connected; see {@link stdin}.
  stdout_: ProcessStdio
    How stdout is connected; see {@link stdout}.
  stderr_: ProcessStdio
    How stderr is connected; see {@link stderr}.
  signal_: AbortSignal | undefined
    What terminates the child when aborted; see {@link signal}.
  args(...values: string[]): this
    Arguments, one per value: nothing re-splits or re-quotes them.
    Accumulates across calls.
  cwd(path: string): this
    The working directory (default: the parent's).
  env(name: string, value: string): this
    Set `name` to `value` in the child's environment, on top of what it
    inherits. Accumulates across calls.
  clearEnv(): this
    Start from an empty environment, so the variables set with {@link env}
    are all the child sees. On Windows under Node the variables the system
    needs are still passed on.
  stdin(how: ProcessStdio): this
    How the child's stdin is connected (default `inherit`).
  stdout(how: ProcessStdio): this
    How the child's stdout is connected (default `inherit`); `piped` to read
    or collect it.
  stderr(how: ProcessStdio): this
    How the child's stderr is connected (default `inherit`); `piped` to read
    or collect it.
  signal(abort: AbortSignal): this
    Terminate the child when `abort` is aborted.

class ProtectedResourceError extends Error
  Raised when a protected-resource declaration cannot produce a valid document.

  constructor(message: string)
    Construct the error with `message`.
  override name: string
    The error name.

class ProtectedResourceSettings
  A build's protected-resource declaration, configured fluently.

  The resource identifier is the single value everything else has to agree
  with, so it is a direct argument to {@link protectedResource}; the rest are
  setters. It must be the canonical URI of this MCP endpoint — the same
  string the client sends as its RFC 8707 `resource` parameter, and the same
  string the identity provider mints into the token's `aud`. Those three
  agreeing byte for byte is the whole contract; when they disagree every token
  fails validation, and the error says nothing about why.

  constructor(resource: string)
    Construct the settings for `resource`, the canonical endpoint URI.
  resource_: string
    The canonical resource identifier of this MCP endpoint.
  authorizationServers_: string[]
    Issuer identifiers of the authorization servers that issue for it.
  scopes_: string[]
    Scope values a caller may request for this resource.
  resourceName_?: string
    Human-readable name of the resource, for a consent screen.
  documentation_?: string
    URL of human-readable documentation for the resource.
  authorizationServer(issuer: string): this
    Add an authorization server by its issuer identifier — `https://acme.eu.auth0.com`,
    not its metadata URL. It must string-match the `issuer` in that server's own
    metadata document, or a client is required to reject it. At least one is
    required: RFC 9728 marks the field optional, but MCP raises it to required.
  scopes(...values: string[]): this
    Declare the scope values a caller may request. These are advertised to
    clients, which request them wholesale when a challenge names none, so keep
    the list to what this server actually distinguishes rather than the whole
    catalogue of a shared identity provider.
  name(value: string): this
    Set the human-readable resource name shown on a consent screen.
  documentation(url: string): this
    Set the URL of human-readable documentation for this resource.

class Redactor
  Collects secret values and masks them in text. Register a value with
  {@link Redactor.add} and rewrite a line with {@link Redactor.redact}; empty
  strings are ignored (they would match everywhere) and duplicates are recorded
  once. Longer secrets are applied first so a secret that contains another is
  masked whole rather than partially.

  add(value: string): void
    Register a secret value to mask. Ignores empty strings and duplicates.

    A multi-line value registers each of its lines as well as the whole
    string, because redaction runs a line at a time and a whole-value pattern
    can never match one line of it. Lines are trimmed, and a very short one is
    skipped so it cannot mask ordinary text wherever it appears.
  redact(line: string): string
    Replace every registered secret in `line` with {@link REDACTED}.
  get size(): number
    The number of distinct patterns registered. A single-line secret
    contributes one; a multi-line secret contributes the whole value plus each
    of its qualifying lines.

class RunNotSuspendedError extends Error
  Raised when a run is no longer `suspended` by the time a resume reaches it —
  it has been settled, or a cancellation is in progress.

  The counterpart to {@link AlreadyResumedError}, which covers a run another
  process is currently driving. This covers one that already finished, and a
  sweep treats it the same way: not its run to advance, and not a failure. Two
  sweeps racing the same run is the normal case — one wins, and the loser
  reading `succeeded` has discovered a success, not a fault. Counting it would
  put a false alarm in the exit code a cron watches.

  constructor(runId: string, status: RunStatus)
    Build the error from the run id and the status found instead.
  override name: string
    The error name.
  readonly runId: string
    The run that could not be resumed.
  readonly status: RunStatus
    The status it was in instead of `suspended`.

class S3CacheStore implements RemoteCacheStore
  A {@link RemoteCacheStore} over an S3-compatible bucket: the HTTP store's
  `GET`/`PUT <url>/<key>`, each request carrying `x-amz-content-sha256` and
  a SigV4 `Authorization` for the service `s3`.

  A miss is a `404`, which S3 answers only to a caller allowed `s3:ListBucket`
  on the bucket; without it a missing key is a `403`, reported as a lookup
  failure (and a rebuild) rather than a miss. Grant `s3:GetObject`,
  `s3:PutObject` and `s3:ListBucket`; a streamed upload larger than one part
  is a multipart upload, aborted on failure, which needs `s3:AbortMultipartUpload`
  to clean up (add a lifecycle rule aborting incomplete multipart uploads as
  a backstop). Entries are never evicted by the store:
  put a lifecycle rule on the prefix.

  constructor(options: S3CacheStoreOptions)
    Build the store from the bucket URL, region, credentials and seams.
  readonly maxInflatedBytes?: number
    The most an artifact may decompress to; see {@link RemoteCacheStore.maxInflatedBytes}.
  get(key: string): Promise<Uint8Array | null>
    Fetch the archived outputs stored under `key`, or `null` if there are none.
  getStream(key: string): Promise<ReadableStream<Uint8Array<ArrayBuffer>> | null>
    The archive stored under `key` as a stream, or `null` if there is none.
  put(key: string, artifact: Uint8Array): Promise<void>
    Store `artifact` (a gzipped tar of a target's outputs) under `key`.
  putStream(key: string, artifact: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void>
    Store the archive `artifact` streams under `key`. A stream that fits one
    8 MiB part is a single `PUT`; a larger one is a multipart upload, each
    part signed `UNSIGNED-PAYLOAD`, so memory stays at a few parts. If any
    request fails, the upload is aborted, so no parts are left to be billed.

class SecretError extends Error
  Raised when a {@link SecretSource} cannot produce a value.

  override name: string
    The error name.

class ServiceBuilder extends TargetBuilder
  A long-lived {@link target}. Configure how it starts ({@link
  ServiceBuilder.start}), how to tell it is ready ({@link
  ServiceBuilder.readyWhen}), and — when the started handle is not
  self-stopping — how it stops ({@link ServiceBuilder.stop}). It inherits the
  ordering methods (`dependsOn`, `before`, `after`, `description`) from
  {@link TargetBuilder}; a service has no `.executes` body.

  override effect(name: string, fn: EffectFn): this
    Refuse a crash-durable effect on a service.

    A service target's whole job is launching a process; it runs no body, so
    there is no point at which its effects would be driven and they would be
    dropped without a word. Inherited from {@link TargetBuilder} only because
    this is a subclass of it, so the refusal is stated here rather than left to
    be discovered.
  start(fn: () => ServiceHandle | Promise<ServiceHandle>): this
    How to start the process. Return a {@link ServiceHandle} (e.g.
    `$\`…`.spawn()`) so the service can be stopped on teardown; provide a
    custom {@link ServiceBuilder.stop} if the handle is not self-stopping.
  readyWhen(fn: () => boolean | Promise<boolean>): this
    A readiness probe, polled until it returns `true` (or the timeout is hit).
    Without one, the service is considered ready the moment it starts. See
    {@link tcpReachable} for the common "is the port accepting connections?".
  readyTimeout(ms: number): this
    Override how long to wait for {@link ServiceBuilder.readyWhen} (default 30s).
  stop(fn: (handle: ServiceHandle) => void | Promise<void>): this
    Custom teardown, given the handle {@link ServiceBuilder.start} returned.
  async launch_(name: string): Promise<RunningService>
    INTERNAL: start the service and wait until it is ready, returning a handle
    the executor stops on teardown. Throws {@link ServiceError} if no start was
    configured, or if the service does not become ready in time (the
    just-started process is stopped first so it is not leaked).

class ServiceError extends Error
  Raised when a service cannot start or does not become ready in time.

  override name: string
    The error name.

class ServiceRegistry
  Holds the services started during a run and stops them in reverse order on
  teardown. Stopping never throws — a failure to stop one service is reported
  and the rest are still stopped.

  register(running: RunningService): void
    Record a started service to stop later.
  get size(): number
    The number of services currently held.
  async stopAll(report: (line: string) => void): Promise<void>
    Stop every registered service, newest first, reporting each outcome.

class SlackAnnouncementSettings extends AnnouncementSettings
  Fluent settings for {@link AnnounceTasksApi.slack}. Bot mode
  (`.bot().token(t).channel(c)`) posts through the Web API (`chat.postMessage`).

  override protected payload(): Record<string, unknown>
    Render the Slack webhook payload.
  override protected sendBot(): Promise<void>
    Post the announcement through the Slack Web API in bot mode.

class SlackApiError extends Error
  Raised when the Slack Web API accepts the request but reports a logical
  failure (`{ ok: false }`), carrying Slack's machine-readable error code (e.g.
  `channel_not_found`, `not_in_channel`, `invalid_auth`).

  constructor(error: string)
    Build the error from Slack's machine-readable error code.
  override name: string
    The error name.
  readonly error: string
    Slack's `error` code from the `chat.postMessage` response.

class TargetBuilder
  The fluent builder returned by {@link target}. All configuration methods are
  chainable and return `this`. A body (via {@link TargetBuilder.executes}) is
  required before a target can be executed.

  description_?: string
    Human-readable summary shown in `--list`.
  readonly dependsOn_: TargetBuilder[]
    Hard prerequisites: these run (transitively) before this target.
  readonly before_: TargetBuilder[]
    Soft ordering: this runs before the listed targets if both are planned.
  readonly after_: TargetBuilder[]
    Soft ordering: this runs after the listed targets if both are planned.
  fn_?: TargetFn
    The target body.
  readonly effects_: DeclaredEffect[]
    Crash-durable effects, in declaration order (set by {@link effect}).
  name_?: string
    Property name, assigned during discovery. Undefined until then.
  group_?: Group
    The parallel batch this target belongs to, if any (set by {@link partOf}).
  readonly inputs_: string[]
    Input files/directories whose contents key the cache (set by {@link inputs}).
  readonly outputs_: string[]
    Output files/directories that must exist for a cache hit (set by {@link outputs}).
  readonly onlyWhen_: Condition[]
    Conditions gating execution; all must hold or the target is skipped.
  readonly triggers_: TargetBuilder[]
    Targets pulled in and run after this one (set by {@link triggers}).
  readonly requires_: AnyParameter[]
    Parameters that must be set for this target (set by {@link requires}).
  proceedAfterFailure_: boolean
    Continue the build if this target fails (set by {@link proceedAfterFailure}).
  always_: boolean
    Run even after the build has failed (set by {@link always}).
  unlisted_: boolean
    Hide this target from `--list`/`--help` (set by {@link unlisted}).
  readOnly_: boolean
    Advertise this target as query-only over MCP (set by {@link readOnly}).
  requiresRole_?: string
    The role an MCP caller needs to run this target (set by {@link requiresRole}).
  dryRunnable_: boolean
    Run this target's body under `--dry-run` with `$` echoed (set by {@link dryRunnable}).
  readonly cacheKeys_: Array<() => string | Promise<string>>
    Extra cache-key contributors beyond input files (set by {@link cacheKey}).
  readonly produces_: string[]
    Artifact paths this target produces (set by {@link produces}).
  skipDependencies_: boolean
    When skipped by a condition, also skip dependencies (set by {@link whenSkipped}).
  timeout_?: number
    Per-attempt timeout in milliseconds, if set by {@link timeout}.
  retries_: number
    Number of extra attempts on failure, set by {@link retry}.
  retryDelay_: number
    Delay between retry attempts in milliseconds.
  readonly validateBefore_: Validation[]
    Validations run before the body (set by {@link validateBefore}).
  readonly validateAfter_: Validation[]
    Validations run after the body (set by {@link validateAfter}).
  validateDuring_?: Configure<ValidateDuringSettings>
    Validations run on an interval while the body runs (set by {@link validateDuring}).
  readonly recoverWith_: Remediation[]
    Remediations run after the body fails (set by {@link recoverWith}).
  recoverAttempts_: number
    Max fix-then-rerun cycles when the body fails (set by {@link recoverAttempts}).
  lock_?: Configure<LockSettings>
    Cross-run lock settings lambda, set by {@link lock} and run after params resolve.
  waitsFor_?: Configure<WaitSettings>
    External-event wait settings lambda, set by {@link waitsFor} and run when reached.
  forEach_?: ForEachSpec
    Fan-out spec, set by {@link forEach}: materialises per-item sub-target pipelines.
  onCancel_?: () => TargetBuilder
    Compensation thunk, set by {@link onCancel}: runs on cancel iff this target succeeded.
  onFailure_?: OnFailure
    Failure disposition thunk, set by {@link onFailure}: what this target's failure does to the run.
  description(text: string): this
    Set the human-readable description shown in `zuke --list`.
  dependsOn(...targets: Array<TargetBuilder | Group>): this
    Declare hard prerequisites. References sibling targets via `this.x`, or a
    {@link group} (which expands to every member that has joined it).
  partOf(group: Group): this
    Join a parallel {@link group}. Members of the same group run concurrently
    with one another (each still awaiting its own dependencies) even when the
    build is otherwise sequential. Declare the group before the targets that
    join it.
  inputs(...paths: PathLike[]): this
    Declare input files or directories (directories are hashed recursively).
    A target with inputs is incremental: it is skipped (reported `cached`)
    when its inputs are unchanged since the last successful run and all its
    {@link outputs} still exist. Repeatable.
  outputs(...paths: PathLike[]): this
    Declare output files or directories. A cache hit also requires every output
    to still exist, so deleting an output forces a rebuild. Repeatable.
  onlyWhen(condition: Condition): this
    Run only when `condition` holds; otherwise the target is skipped (and its
    dependents still run). The predicate may be async and can read resolved
    parameters or the environment. Repeatable — all conditions must hold.

    ```ts
    deploy = target()
      .onlyWhen(() => this.environment.value === "production")
      .executes(...);
    ```
  effect(name: string, fn: EffectFn): this
    Declare a crash-durable effect: `fn` runs only after the intent to run
    it has been written to the run record, so a process killed anywhere inside
    it leaves evidence that it was owed.

    That evidence is what a resume uses to drive it again. Note the precondition
    as it stands today: a resume only picks up a run recorded `suspended`, and a
    process killed outright leaves its run `running`, so an effect owed by a
    killed process is re-driven once something moves that run back to
    `suspended` — a reaping sweep, or an operator. An effect owed by a run that
    suspended for any other reason is re-driven by the ordinary resume.

    The guarantee is at-least-once, not exactly-once: a process that dies
    after the side effect but before recording it will repeat the effect. Write bodies that tolerate that, either because repeating is
    harmless or because the far side converges (an upsert rather than an
    append).

    ```ts
    gate = target().dependsOn(this.checks).always()
      .effect("post-gate", async (ctx) => {
        await postCheckRun(ctx.outcomeOf("checks")?.status === "succeeded");
      });
    ```

    Pin the inputs. A re-drive happens later, sometimes much later, so a
    body that looks up "the current value" of anything acts on a world that has
    moved on. Read what the effect acts on from durable state instead —
    `ctx.state` or `ctx.stateOf(...)`, written by an earlier target — which is
    replayed from the record and cannot be overridden from outside.

    A parameter is nearly as good and not quite: the record seeds a resume, so
    a parameter nobody re-supplies keeps the value the run started with, but a
    resume that passes one explicitly overrides it (the only way to re-supply a
    secret, since secrets are kept out of the record). For a value that must not
    drift across a re-drive, prefer state.

    Effects run after the body, in declaration order, and are repeatable. A
    target may declare effects and no body at all. Requires a state store, which
    is enabled automatically — an intent that cannot be recorded is a target
    that fails before its effect runs, by design.
  executes(fn: TargetFn): this
    Set the target body. May be async.
  before(...targets: TargetBuilder[]): this
    Run before the listed targets if both are in the plan (soft ordering).
  after(...targets: TargetBuilder[]): this
    Run after the listed targets if both are in the plan (soft ordering).
  triggers(...targets: TargetBuilder[]): this
    Pull the listed targets into the plan and run them after this one. The
    inverse of {@link dependsOn}: running this target triggers the others.
  dependentFor(...targets: TargetBuilder[]): this
    Declare this target as a prerequisite of the listed targets — the reverse
    of {@link dependsOn}: each listed target gains this one as a dependency,
    so this runs before them. Declare the listed targets above this one.
  requires(...params: AnyParameter[]): this
    Require that the given parameters resolve to a value before this target
    runs; otherwise the target fails with a message naming the missing one.
    Use it when a target needs a parameter that is optional build-wide.
  proceedAfterFailure(): this
    Keep running the rest of the build even if this target fails. The build
    still reports failure, and this target's own dependents are skipped.
  unlisted(): this
    Hide this target from `--list` and `--help` (it can still be run by name).
  readOnly(): this
    Mark this target query-only for MCP: its `run:` tool advertises MCP's
    `readOnlyHint` instead of the default `destructiveHint`, and it is exempt
    from `--confirm-destructive`. A hint about intent only — the target still
    runs its real body — so declare it on targets that inspect rather than
    mutate (a status check, a report).
  requiresRole(role: string): this
    The role an MCP caller must hold to run this target — the per-target half
    of authorization (../../docs/mcp.md#authorization).

    The built-in roles are ordered `read` < `run` < `operator`, so an operator
    satisfies a requirement for `run`; any other name is matched exactly, so an
    identity provider's own group (`sre`, `release-manager`) works here without
    being ranked into a hierarchy it never agreed to.

    Only meaningful when the server authenticates its callers — a build with no
    `mcpAuth()`/`mcpIdentity()` is gated by `--allow-run` and `--protect` as
    before, and this is inert. It raises the bar for one target; it cannot
    lower it, so a target requiring `read` still needs `run` to be executed.

    ```ts
    promote = target().requiresRole("operator").executes(() => deployProd());
    ```
  always(): this
    Run this target even after the build has failed — for cleanup, teardown, or
    an aggregate that has to report on the failure.

    It still waits for its own dependencies, but waits for them to settle
    rather than to succeed: a dependency that failed releases it, the same as
    one that passed or was skipped. Anything else would make the modifier
    unusable for the case it exists for, since a target that depends on the work
    it is cleaning up would be held back by exactly the failure that should
    trigger it. Use {@link TargetContext.outcomeOf} to see what actually
    happened.

    A dependency parked at a `.waitsFor(...)` gate is the exception: it has not
    settled, so the target waits for the resume rather than reporting on a run
    that is still in progress.

    The build's overall result is unchanged — an `always` target that passes
    does not rescue a failed build. Repeatable conditions/inputs apply.
  dryRunnable(): this
    Run this target's body under `--dry-run` instead of skipping it, with the
    `$` shell in echo mode: each command (awaited or `.spawn()`ed) prints its
    resolved argv and returns an empty success without starting a process.
    Opt-in, because Zuke can only intercept `$`/{@link "./shell.ts".Command} —
    any other side effect a body performs (writing a file, calling an API
    directly) still happens under a dry run. Use it for bodies that are
    shell-command orchestration, to preview the exact commands a real run would
    execute. Without it, a dry run skips the body entirely (the default).

    Because an echoed command returns empty stdout and exit code 0, a body
    whose control flow or command arguments depend on a command's output
    (`await $\`git rev-parse HEAD`.text()`, a `.code()`loop) should branch on the {@link "./executor.ts".TargetContext}`dryRun` flag rather than trust the
    echoed result.
  cacheKey(fn: () => string | Promise<string>): this
    Contribute an extra value to this target's cache fingerprint, beyond its
    input files — e.g. a parameter value, tool version, or git commit. The
    target is up-to-date only when its inputs and every cache key are
    unchanged. The function may be async. Repeatable.

    ```ts
    compile = target()
      .inputs("src")
      .cacheKey(() => this.configuration.value)
      .executes(...);
    ```
  produces(...paths: PathLike[]): this
    Declare artifact files/directories this target produces (metadata).
  consumes(...targets: Array<TargetBuilder | Group>): this
    Depend on the listed targets and consume their artifacts: equivalent to
    {@link dependsOn} for ordering, expressing that this target uses what they
    {@link produces}.
  whenSkipped(behavior: "run-dependencies" | "skip-dependencies"): this
    When this target is skipped by an {@link onlyWhen} condition, also skip its
    dependencies that no other planned target needs. Because the dependencies
    would otherwise run first, the condition is evaluated up front, so it must
    not depend on state produced by other targets during the run.
  timeout(ms: number): this
    Fail the target if its body runs longer than `ms` milliseconds (per attempt).
  retry(times: number, delayMs: number): this
    Retry the target body up to `times` more attempts on failure, optionally
    pausing `delayMs` between attempts. Combined with {@link timeout}, each
    attempt is bounded by the timeout.
  validateBefore(...validations: Validation[]): this
    Run one or more {@link Validation}s before the target body. Each runs in
    declaration order; the first to throw fails the target and the body never
    runs. Repeatable. A cached/skipped target runs no validations.

    ```ts
    deploy = target()
      .validateBefore(this.securityReview) // gate before deploying
      .executes(...);
    ```
  validateAfter(...validations: Validation[]): this
    Run one or more {@link Validation}s after the target body completes
    successfully. Each runs in declaration order; the first to throw fails the
    target. Repeatable.
  validateDuring(configure: Configure<ValidateDuringSettings>): this
    Run {@link Validation}s on an interval while the body runs, so a long
    body — a canary bake, a soak test — stops as soon as a check goes red
    instead of reporting the failure at the end.

    ```ts
    bake = target()
      .executes((ctx) => soak(ctx.signal))
      .validateDuring((s) => s.every("1m").check(errorRate, healthProbe));
    ```

    Each round runs the checks in order with the context the other
    validations get, the run's redactor included, plus a `signal` that aborts
    when the target ends or the run is cancelled. The first check to throw
    fails the target with its error: the body's `ctx.signal` fires and its
    shell commands are stopped, and the target does not wait for a body that
    ignores the signal. That failure is the target's failure like any other, so
    `.onFailure(...)` sees it and retries do not repeat it. No round starts
    once the body settles; after a body that succeeded, a round still running
    is awaited and its verdict counts. The checks never run under a dry run. The lambda runs when
    the target starts, so it may read `this.<param>.value`.
  recoverWith(...remediations: Remediation[]): this
    Attach one or more {@link Remediation}s that run only if the body fails.
    Each is given the failure; if any returns `{ retry: true }`, the executor
    re-runs the body and, when it now passes, the target succeeds. This is the
    hook the AI fixer in `@zuke/ai` uses for self-healing builds. Repeatable.

    ```ts
    test = target()
      .executes(() => DenoTasks.test((s) => s.allowAll()))
      .recoverWith(aiFixer((f) => f.provider("claude").apiKey(this.key)));
    ```
  recoverAttempts(times: number): this
    The maximum number of fix-then-rerun cycles attempted when the body fails
    and {@link recoverWith} remediations are configured (default 1). Each cycle
    runs every remediation, then re-runs the body once; the count bounds how
    many times that repeats before the failure is final. Clamped to at least 1.
  lock(configure: Configure<LockSettings>): this
    Hold a cross-run lock while this target runs: only one run may hold
    `key` at a time, so a second run that tries to acquire it fails with a
    {@link "./state/lock.ts".LockConflictError} naming the current holder. The
    lock is released when the target settles — success, failure, or
    cancellation — and expires after `options.ttl` as a backstop should the
    holder be killed (a live holder renews it as it runs).

    `key` may be a thunk, evaluated after parameters resolve, so it can depend
    on `this.<param>.value`; compose composite keys with
    {@link "./state/lock.ts".lockKey}. Requires a state store (a build that
    uses `.lock()` gets a `.zuke/runs` filesystem store by default).

    ```ts
    promote = target()
      .lock((s) =>
        s.lockKey("deploy", this.repo.value)
          .withTtl("4h")
          .onConflict((h) =>
            `${this.repo.value} is being deployed by ${h.actor} (run ${h.runId}).`))
      .executes(...);
    ```
  waitsFor(configure: Configure<WaitSettings>): this
    Suspend the run at this target until an external event occurs, then let the
    run be resumed later (in a different process) — a settings lambda in the
    same style as {@link lock}. The target is a gate (no body): when its
    trigger is already satisfied it passes and dependents run; otherwise the
    run's state is saved, the run is marked suspended, its independent branches
    finish, and the process exits 0. Requires a state store.

    ```ts
    awaitApproval = target()
      .dependsOn(this.deploy)
      .waitsFor((s) =>
        s.on(externalSignal("testing-approved"))
          .timeout("72h")
          .onTimeout(() => this.rollback));
    ```
  onCancel(compensation: OnCancel): this
    Register a compensation target that undoes this target's effect when the
    run is later cancelled (via `zuke cancel <run-id>`, an MCP `cancel_run`, or a
    timed-out wait). The compensation runs iff this target succeeded — a
    target that never ran, was skipped, or failed has nothing to undo. On
    cancellation, compensations run in reverse order of the targets that
    succeeded, so later work is unwound before the work it built on.

    `compensation` is a sibling target, or a thunk returning one (use the thunk
    form to reference a target declared below this one — class fields
    initialise top-to-bottom). The compensation body receives a normal
    {@link TargetContext} whose `state` exposes this target's persisted
    metadata, so a deploy that recorded `{ slot: "sit-7" }` in `ctx.state` can be
    rolled back from exactly that slot. Compensation failures are recorded but do
    not stop the walk (cleanup is maximal). Requires a state store.

    On a {@link forEach} sub-target, the compensation is per item: cancel
    runs it for every item that had succeeded (or was still in-flight), each with
    its own item-scoped context — see the fan-out section of
    `docs/orchestration.md`.

    ```ts
    deploy = target()
      .executes((ctx) => ctx.state.set({ slot: "sit-7" }))
      .onCancel(() => this.rollback);
    rollback = target()
      .executes((ctx) => tearDown(ctx.state.get().slot)); // reads deploy's meta
    ```
  onFailure(disposition: OnFailure): this
    Decide what this target's failure does to the run. By default
    (`"fail"`) a failed target fails the run, and nothing is undone. With
    `"cancel-run"` the failure cancels the run instead: every target that
    had succeeded has its {@link onCancel} compensation run, in reverse order —
    the same walk `zuke cancel`, Ctrl-C and a timed-out wait take. A thunk
    returning a sibling target runs that target as a compensation first (its
    `ctx.state` holds this target's persisted metadata), then cancels.

    The disposition applies once retries and remediations are exhausted, to the
    target's final failure. A run that is already being cancelled is not
    cancelled twice, and in-flight siblings are stopped as on any cancellation.
    A named target is an extra step before the walk, not a replacement: the
    failed target itself is never compensated, so name a cleanup for its
    partial work, not a predecessor's rollback (which would then run twice).

    The thunk is evaluated once, before the run starts. One that throws,
    returns anything but `"fail"`, `"cancel-run"` or a target declared on the
    build, names this target itself, or cancels on a target that is also
    {@link proceedAfterFailure} refuses the run with a message naming the target.
    The run settles `cancelled` with the target's error, so the record says both
    that it was rolled back and why. Requires a state store, which a build using
    it enables by default, exactly as for {@link onCancel}.

    It is the counterpart of {@link WaitSettings.onTimeout}: a deploy chain
    whose health check fails should unwind through the same rollback as an
    operator's cancel, not through a second copy of it.

    ```ts
    deploy = target()
      .executes((ctx) => ctx.state.set({ revision: "api-00042" }))
      .onCancel(() => this.rollback);
    verify = target()
      .dependsOn(this.deploy)
      .executes(() => checkHealth())
      .onFailure(() => "cancel-run"); // a failed check rolls the deploy back
    rollback = target().executes((ctx) => undo(ctx.state.get().revision));
    ```
  forEach(items: () => readonly Item[], factory: ForEachFactory<Item>, configure?: Configure<ForEachSettings>): this
    Fan out over a runtime list: for each item, build an ordered pipeline of
    sub-targets and run them with per-item failure isolation and bounded
    concurrency. `items` is a thunk (evaluated when the target runs, so it can
    read `this.<param>.value`); `factory` returns a record of sub-targets per
    item, each implicitly depending on the one before it. Items run
    concurrently, each item's stages sequentially — the pipeline model.

    The sub-targets are materialised at run time (named
    `parent[item].stage`) — `--list`/`graph` show only the one fan-out node —
    and each is a first-class target with its own status in the summary and the
    run record. The fan-out target fails if any item's pipeline fails.

    A fan-out cannot contain a wait gate: neither the fan-out target itself
    nor any stage may use {@link waitsFor} — a materialised sub-target has no
    resume path, so the gate would be silently swallowed. Combining them fails
    the target with guidance. Gate a fan-out by putting the wait on a separate
    target that the fan-out `.dependsOn(...)`.

    ```ts
    deployBatch = target()
      .forEach(
        () => this.repos.value, // string[]
        (repo) => ({
          checks: target().executes(() => checkDeployable(repo)),
          deploy: target().executes((ctx) => applyToSit(repo, ctx)),
        }),
        (s) => s.concurrency(3).continueOnItemFailure(),
      );
    ```

class TeamsAnnouncementSettings extends AnnouncementSettings
  Fluent settings for {@link AnnounceTasksApi.teams}. Bot mode
  (`.bot().token(t).team(id).channel(c)`) posts through Microsoft Graph with a
  bearer token.

  team(team: string): this
    Set the Teams team (group) id to post to in bot mode (Microsoft Graph).
  override protected payload(): Record<string, unknown>
    Render the Teams webhook payload.
  override protected sendBot(): Promise<void>
    Post the announcement through Microsoft Graph in bot mode.

class TempDirectorySettings
  How `FileTasks.makeTempDirectory` names the directory:

  ```ts
  const dir = await FileTasks.makeTempDirectory((s) => s.prefix("zuke-pack-"));
  ```

  prefix_: string | undefined
    How the directory's name starts; see {@link prefix}.
  dir_: string | undefined
    Where the directory goes; see {@link dir}.
  prefix(start: string): this
    How the directory's name starts (default `zuke-`).
  dir(parent: string): this
    The directory to make it in (default the system's temporary directory),
    for scratch space a tool must find under a project, such as a formatter
    that reads the project's configuration.

class TempFileSettings
  How `FileTasks.makeTempFile` names its file.

  prefix_: string | undefined
    How the file's name starts; see {@link prefix}.
  suffix_: string | undefined
    How the file's name ends; see {@link suffix}.
  prefix(start: string): this
    How the file's name starts (default `zuke-`).
  suffix(end: string): this
    How the file's name ends, such as an extension (default none).

class ToolInstallSettings
  Fluent settings for installing a release tool. Configure it in a
  settings-lambda (`(s) => s.name(...).url(...)`), the same shape as Zuke's tool
  wrappers. `name` and `url` are required; everything else is optional and
  mirrors {@link InstallReleaseOptions}.

  name_?: string
    The tool name, and the installed filename. Set by {@link name}.
  url_?: (platform: Platform) => string
    Resolves the per-platform download URL. Set by {@link url}.
  destDir_?: PathLike
    Install directory (overrides the toolchain's). Set by {@link destDir}.
  archive_?: DownloadFormat | ((platform: Platform) => DownloadFormat)
    Download format (or a per-platform resolver). Set by {@link archive}.
  binaryPath_?: string | ((platform: Platform) => string)
    The binary's path within an archive (or a resolver). Set by {@link binaryPath}.
  strip_?: number
    Leading path components to strip on a tree install. Set by {@link strip}.
  bins_?: string[]
    Executable bins within a tree install. Set by {@link bins}.
  checksum_?: string | ((platform: Platform) => string)
    Expected SHA-256 (or a per-platform resolver). Set by {@link checksum}.
  platform_?: InstallPlatform
    The platform to resolve for. Set by {@link platform}.
  download_?: DownloadFn
    The download implementation. Set by {@link download}.
  name(name: string): this
    The tool name; also the installed binary's filename (`.exe` on Windows).
  url(resolve: (platform: Platform) => string): this
    Resolve the download URL for the target {@link Platform}.
  destDir(dir: PathLike): this
    The directory to install the binary into (created if missing).
  archive(format: DownloadFormat | ((platform: Platform) => DownloadFormat)): this
    Treat the download as a `"tar.gz"`, `"tar.xz"` or `"zip"` to unpack
    (default `"raw"`, the bare binary). Pair with {@link binaryPath} for the binary inside. Pass a
    `(platform) => format` resolver when the format is per-platform, as it is
    for most Go and Rust releases — `.tar.gz` on Linux and macOS, `.zip` on
    Windows (see {@link InstallReleaseOptions.archive}).
  binaryPath(path: string | ((platform: Platform) => string)): this
    For an archive, the binary's path within it (defaults to the name). Also
    accepts a `(platform) => path` resolver, for the usual case of a `.exe`
    inside the Windows archive only.
  strip(components: number): this
    For a tree install ({@link ToolTasksApi.installTree} / {@link Toolchain.tree}),
    drop this many leading path components while unpacking — `1` unwraps a
    release tarball's `tool-v1.2.3/` directory. Ignored by a single-binary install.
  bins(...paths: string[]): this
    For a tree install, the paths (relative to the stripped root) to mark
    executable on POSIX — a runtime's `bin/node`, `bin/npm`, … Extraction
    already keeps the archive's mode bits, so this is a fallback for an
    archive that ships them without the executable bit. Ignored by a
    single-binary install.
  checksum(sha256: string | ((platform: Platform) => string)): this
    The expected SHA-256 (hex) of the downloaded artifact — verifies and caches
    the install. Pass a `({ os, arch }) => string` resolver to pin it per
    platform (see {@link InstallReleaseOptions.checksum}).
  platform(platform: InstallPlatform): this
    Resolve for a specific platform instead of the host (a foreign install).
  download(fn: DownloadFn): this
    Override the downloader (defaults to an HTTPS download; a test seam).
  options_(fallbackDestDir: PathLike): InstallReleaseOptions
    Build the {@link InstallReleaseOptions}, using `fallbackDestDir` when no
    {@link destDir} was set. Throws if a required field is missing.
  treeOptions_(fallbackDestDir: PathLike): InstallTreeOptions
    Build the {@link InstallTreeOptions} for a tree install, using
    `fallbackDestDir` when no {@link destDir} was set. A tree always ships
    packed, so the archive defaults to `"tar.gz"` and `"raw"` is rejected. Throws
    if a required field is missing.

class Toolchain
  A declared set of external tools. Add tools with {@link Toolchain.tool} (a
  {@link ToolInstallSettings} lambda) and fetch them all with
  {@link Toolchain.install}. Build one with {@link toolchain}.

  tool(configure: Configure<ToolInstallSettings>): this
    Add a release tool, configured through a settings-lambda. Chainable.
  tree(configure: Configure<ToolInstallSettings>): this
    Add a multi-file runtime tree (see {@link ToolTasksApi.installTree}),
    configured through a settings-lambda with `.strip(...)`/`.bins(...)`. In
    {@link install}'s result its entry is the extracted tree's root — a callable
    {@link AbsolutePath}, so `root("bin")` is the directory to put on `PATH`.
    Chainable.
  npm(spec: NpmToolSpec): this
    Add an npm-registry package to provision as a version-pinned tool —
    installed under `<destDir>/npm/<name>@<version>` and keyed in
    {@link install}'s result by its {@link NpmToolSpec.name}. See
    {@link installNpmTool}. Chainable.
  get tools(): readonly ToolInstallSettings[]
    The configured release tools, in declaration order.
  get trees(): readonly ToolInstallSettings[]
    The configured runtime trees, in declaration order.
  get npmTools(): readonly NpmToolSpec[]
    The configured npm-package tools, in declaration order.
  async install(options: ToolchainInstallOptions): Promise<Map<string, AbsolutePath>>
    Install every declared tool concurrently — reusing a cached copy where a
    release tool's or tree's pinned checksum, or an npm tool's `name@version`
    marker, matches — and return a map of tool name to installed
    {@link AbsolutePath}. A {@link tree}'s entry is its extracted root directory.

class ValidateDuringSettings
  Fluent configuration for {@link TargetBuilder.validateDuring}: how often to
  run the checks while the body runs, and which {@link Validation}s they are —
  `.validateDuring((s) => s.every("1m").check(errorRate, probe))`.

  every_?: string | number
    The interval between rounds of checks; set by {@link every}.
  readonly checks_: Validation[]
    The validations each round runs, in order; set by {@link check}.
  every(interval: string | number): this
    Run a round of checks this often while the body runs — a duration string
    like `"1m"` or raw milliseconds (required). The first round runs one
    interval after the body starts, and a round still running when the next is
    due delays it rather than overlapping it.
  check(...validations: Validation[]): this
    The validations each round runs, in declaration order; repeatable, at least one.

class WaitSettings
  Fluent configuration for {@link TargetBuilder.waitsFor}:
  `.waitsFor((s) => s.on(externalSignal("approved")).timeout("72h"))`. Set the
  {@link WaitSettings.on | trigger}, an optional {@link WaitSettings.timeout},
  and an optional {@link WaitSettings.onTimeout} disposition. The lambda runs
  when the target is reached, so the trigger may read `this.<param>.value`.

  trigger_?: WaitTrigger
    The trigger deciding when the wait is satisfied; set by {@link on}.
  timeout_?: string | number
    The deadline duration (string or ms); set by {@link timeout}.
  onTimeout_?: OnTimeout
    The timeout disposition thunk; set by {@link onTimeout}.
  on(trigger: WaitTrigger): this
    Set the {@link "./wait.ts".WaitTrigger} the wait is satisfied by.
  timeout(duration: string | number): this
    Give the wait a deadline (a duration like `"72h"` or milliseconds).
  onTimeout(disposition: OnTimeout): this
    What to do when the deadline passes: a thunk returning a sibling
    compensation target (a thunk, so it can reference a target declared below
    this one), or the string `"fail"` / `"cancel-run"`. Defaults to `"fail"`.

class WriteSettings
  How a file is written, for `FileTasks.writeText`, `FileTasks.writeBytes`
  and `StreamTasks.toFile`:

  ```ts
  await FileTasks.writeText("key.pem", pem, (s) => s.mode(0o600).createNew());
  ```

  With nothing set, the file is created or replaced with the system's default
  permissions.

  mode_: number | undefined
    The permission bits to give the file; see {@link mode}.
  createNew_: boolean
    Whether to refuse a path already taken; see {@link createNew}.
  append_: boolean
    Whether to add to the end of the file; see {@link append}.
  mode(bits: number): this
    The file's permission bits, such as `0o600`, applied to a file that
    already exists too. Windows has none and ignores it.
  createNew(): this
    Fail with an `AlreadyExists` when anything is at the path, instead of
    replacing it. The check and the create are one step, so of several
    writers racing for a path exactly one succeeds.
  append(): this
    Add to the end of the file instead of replacing what it holds, creating
    it when it is missing, as a step's `$GITHUB_OUTPUT` is written.

interface AbsolutePath
  An immutable, absolute filesystem path with a fluent API.

  Build one with {@link absolutePath}. The value itself is callable —
  `path(...segments)` returns a new path with those segments appended — and the
  equivalent {@link AbsolutePath.join} method does the same. `toString()`
  yields the path string, so an `AbsolutePath` can be interpolated into the
  `$` shell helper and passed straight to tool `args()`.

  (...segments: string[]): AbsolutePath
    Append path segments, returning a new path (the callable form of {@link join}).
  readonly path: string
    The normalised path string (forward slashes, `.`/`..` resolved).
  readonly name: string
    The final segment, e.g. `"main.ts"` (or `""` for a root).
  readonly stem: string
    The final segment without its extension, e.g. `"main"` (`".gitignore"` has none).
  readonly extension: string
    The extension including the dot, e.g. `".ts"` (or `""` if none).
  readonly isRoot: boolean
    Whether this path is a filesystem root (`"/"`, `"C:/"`).
  join(...segments: string[]): AbsolutePath
    Append path segments, returning a new path.
  parent(): AbsolutePath
    The parent directory; a root is its own parent.
  relativeTo(base: AbsolutePath | string): string
    This path expressed relative to `base` (e.g. `"src/main.ts"`, `"../lib"`).
  equals(other: AbsolutePath | string): boolean
    Whether `other` resolves to the same normalised path.
  toString(): string
    The normalised path string.

interface AffectedOptions
  Configure {@link ExecuteOptions.affected}: the base revision and diff seam.

  base?: string
    The git revision to diff against. Defaults to `HEAD` (uncommitted changes).
  changedFiles?: ChangedFilesFn
    How to list changed files. Defaults to {@link gitChangedFiles}.

interface AnnounceTasksApi
  The shape of {@link AnnounceTasks}.

  slack(configure?: Configure<SlackAnnouncementSettings>): Promise<void>
    Announce to Slack. Configure a {@link SlackAnnouncementSettings}: set a
    `.webhook(url)` (or `.bot().token(t).channel(c)` for the Web API) and the
    message content.
  teams(configure?: Configure<TeamsAnnouncementSettings>): Promise<void>
    Announce to Microsoft Teams. Configure a {@link TeamsAnnouncementSettings}:
    set a `.webhook(url)` (or `.bot().token(t).team(id).channel(c)` to post
    through Microsoft Graph) and the message content.
  discord(configure?: Configure<DiscordAnnouncementSettings>): Promise<void>
    Announce to Discord. Configure a {@link DiscordAnnouncementSettings}: set a
    `.webhook(url)` (or `.bot().token(t).channel(c)` to post through the REST
    API with a bot token) and the message content.

interface Announcement
  A structured announcement assembled by an {@link AnnouncementSettings}.

  text: string
    The main message body.
  title?: string
    An optional heading rendered above the message.
  level: AnnouncementLevel
    The outcome level driving the accent colour and icon.
  fields?: AnnouncementField[]
    Labelled details rendered beside the message.
  link?: AnnouncementLink
    A clickable action rendered with the announcement.

interface AnnouncementField
  A labelled detail rendered beside the message (e.g. a version or environment).

  name: string
    The field's label.
  value: string
    The field's value.

interface AnnouncementLink
  A clickable action rendered with the announcement (e.g. a link to a release).

  text: string
    The link's visible text.
  url: string
    The link's target URL.

interface AnyParameter
  The non-generic view of a parameter, used by discovery and resolution.

  name_?: string
    Property name, assigned during discovery. Undefined until then.
  readonly description_?: string
    Human-readable description shown in `--help`/`--list`.
  readonly kind_: ParamKind
    The runtime value kind.
  readonly required_: boolean
    Whether a value must be supplied (no default).
  readonly options_?: readonly string[]
    The allowed string choices, if restricted with {@link Parameter.options}.
  readonly envName_?: string
    An explicit environment variable name override.
  readonly flagName_?: string
    An explicit CLI flag name override, without the leading dashes.
  readonly hasFallback_: boolean
    Whether the parameter has a declared default value.
  readonly secret_: boolean
    Whether the value is sensitive and should be masked in CI output.
  readonly array_: boolean
    Whether the value is a comma-separated / repeatable list (`.array()`).
  readonly source_?: SecretSource
    A provider that resolves the value when no flag/env supplied one.
  readonly default_?: string
    The declared default rendered as a string (an array default is joined with
    commas), or `undefined` when the parameter has no default or an empty-list
    one. For display in tool schemas and `--list`; never a secret value.
  resolve_(raw: string | undefined): void
    Resolve from a raw input (or `undefined` when none was supplied).
  isSet_(): boolean
    Whether the parameter resolved to a defined value (used by `.requires()`).
  stringValue_(): string | undefined
    The resolved value as a string, or `undefined` if unset (for masking).

interface AwsCredentials
  An AWS access key, with the session token temporary credentials carry.

  readonly accessKeyId: string
    The access key id (`AKIA…` long-term, `ASIA…` temporary).
  readonly secretAccessKey: string
    The secret access key. Never sent; only used to derive the signing key.
  readonly sessionToken?: string
    The session token of temporary credentials.

interface AwsSignableRequest
  The outgoing request a signature is computed over — exactly what will be
  sent, so the signature verifies.

  readonly method: string
    The HTTP method.
  readonly url: string
    The absolute URL, including the query string, percent-encoded as sent.
  readonly headers: Readonly<Record<string, string>>
    The headers set so far, with lower-case names. Every one of them is
    signed, so a header added after signing fails the request.
  readonly body: Uint8Array
    The exact body bytes; empty for a request without one.

interface AwsSignature
  What signing produced: the intermediate strings and the headers to add.

  readonly canonicalRequest: string
    The canonical request (step 1).
  readonly stringToSign: string
    The string to sign (step 2).
  readonly headers: Readonly<Record<string, string>>
    The headers to add: `x-amz-date`, `x-amz-security-token`, `authorization`.

interface BearerChallenge
  The parts of a `WWW-Authenticate: Bearer` challenge Zuke emits.

  metadataUrl?: string
    Absolute URL of the protected resource metadata document (RFC 9728).
  scopes?: readonly string[]
    Scopes required for the attempted operation — all of them, in one go.
  error?: ChallengeError
    The failure, omitted for a request that presented no credentials.
  description?: string
    Developer-facing explanation; never shown to an end user.

interface BrowserTasksApi
  The shape of {@link BrowserTasks}.

  open(url: string, configure?: Configure<BrowserOpenSettings>): Promise<CommandOutput>
    Open `url` in the default browser. Resolves when the opener process exits
    (browsers detach, so this is launch, not page load).

    ```ts
    await BrowserTasks.open("https://github.com/zuke-build/zuke");
    ```

interface BuildCache
  The incremental cache used by the executor to skip up-to-date targets.

  upToDate(target: TargetBuilder): Promise<boolean>
    Whether `target` is up-to-date: it declares inputs, their fingerprint
    matches the last successful run, and every declared output still exists.
  record(target: TargetBuilder): Promise<void>
    Record `target`'s current fingerprint after a successful run.
  save(): Promise<void>
    Persist the store if anything changed.

interface BuildDescriptor
  A versioned snapshot of one registered build. Persisted as JSON; a registry's
  opaque `version` (an ETag / content hash) drives compare-and-swap writes so
  two registrations racing at the same version cannot both win.

  id: string
    Stable id of the build (its class name, unless overridden).
  name: string
    Human-facing build name (the build class name).
  location: BuildLocation
    Where the build lives, so a runner can launch it.
  surface: CliDescription
    The build's CLI surface, exactly as {@link "../describe.ts".describeCli} produces it.
  actor: string
    Who registered the build (a resolved actor; secrets never appear here).
  createdAt: string
    ISO-8601 timestamp when the build was first registered.
  updatedAt: string
    ISO-8601 timestamp of the last registration write.

interface BuildQuery
  Filters for {@link "./registry.ts".BuildRegistry.listBuilds}; all fields optional.

  name?: string
    Keep only builds whose `name` equals this.
  since?: string
    Keep only builds registered at or after this ISO-8601 timestamp.

interface BuildRegistry
  Pluggable persistence for {@link BuildDescriptor}s. `version` is an opaque
  token (an ETag or content hash) used for optimistic concurrency: a write only
  lands if the stored version still matches the one the writer last read, so two
  registrations racing at the same version cannot both win.

  getBuild(id: string): Promise<{ descriptor: BuildDescriptor; version: string; } | null>
    Fetch a build and its current version, or `null` if it is not registered.
  register(descriptor: BuildDescriptor, expectedVersion: string | null): Promise<PutBuildResult>
    Write `descriptor` only if the stored version equals `expectedVersion`
    (`null` meaning "must not exist yet"). Returns the new version, or a conflict
    when the stored version has moved on — the caller re-reads and retries.
  deregister(id: string): Promise<void>
    Remove a registered build by id; a missing build is not an error.
  listBuilds(query: BuildQuery): Promise<BuildSummary[]>
    List registered builds matching `query`, newest first (by `createdAt`, then `id`).

interface BuildResult
  Result passed to the {@link Build.onFinish} lifecycle hook.

  ok: boolean
    Whether every executed target succeeded (also `true` for a suspended run).
  executed: string[]
    Names of the targets that ran, in execution order.
  error?: unknown
    The error that aborted the run, if any. On a run a target's
    `.onFailure(...)` cancelled, it is that target's error, set alongside
    {@link cancelled}.
  suspended?: boolean
    True when the run suspended at a `.waitsFor(...)` gate rather than
    finishing — its state is saved and it can be resumed later. The process
    still exits 0.
  cancelled?: boolean
    True when the run was cancelled — via `options.signal` / Ctrl-C, by
    another process running `zuke cancel`, or by a failed target whose
    `.onFailure(...)` cancels the run (then {@link error} holds that failure).
    Its compensations have run and the record is `cancelled`. `ok` is `false`.
  runId?: string
    The run's id, when a run identity was established (always, in practice —
    every {@link "./executor.ts".execute} generates one). Lets the caller point
    a follow-up (`zuke runs show`, `zuke cancel`) at this run.

interface BuildSummary
  A compact registry listing row, returned by {@link "./registry.ts".BuildRegistry.listBuilds}.

  id: string
    The build id.
  name: string
    The build name.
  actor: string
    Who last registered the build.
  createdAt: string
    ISO-8601 first-registration timestamp.
  updatedAt: string
    ISO-8601 timestamp of the last registration write.

interface CancelOptions
  Options for {@link cancelRun}.

  runId: string
    The id of the run to cancel.
  stateStore?: StateStore | false
    Durable store the run lives in. Defaults to the same resolution as a normal
    run (explicit → `stateStore()` override → env → `.zuke/runs`); cancel always
    needs one.
  actor?: string
    Who to attribute the cancellation to in the audit trail.
  readEnv?: (name: string) => string | undefined
    Reads an environment variable (secrets re-resolve from here for compensations).
  silent?: boolean
    Suppress progress output.
  reporter?: Reporter
    Custom reporter; overrides `silent`.
  also?: string[]
    Extra compensation target names to run first (a timed-out wait whose
    `onTimeout` names a specific compensation target routes through here).
  expiredWait?: { target: string; message: string; }
    The wait whose expired deadline caused this cancellation, when one did:
    the target's name and the message describing the miss. Recorded on that
    target's row as it settles, so the terminal record still says why.

interface CancelResult
  The outcome of {@link cancelRun}.

  runId: string
    The run that was cancelled.
  status: RunStatus
    The run's status after cancelling (`cancelled`, or the terminal status on a no-op).
  noop: boolean
    True when the run was already terminal and nothing was done.
  compensated: string[]
    Names of compensation targets whose bodies ran.
  failures: CompensationFailure[]
    Compensations that threw (recorded, non-fatal).
  ownerStopping: boolean
    Another process is still executing the run. It notices the settlement
    within its status poll, stops the bodies it is running (their own
    cleanup, such as a `catch` that rolls back, runs there), and then
    releases the locks the run holds. Until it has, a target that needs
    those locks is refused.

interface ChildProcess
  A started child process: what the shell reads, writes and waits on. A
  stream is there to use only when its {@link ProcessStdio} was `piped`;
  reading one that was not throws.

  readonly pid: number
    The operating-system process id; `-1` for a child that never started.
  readonly status: Promise<CommandStatus>
    Resolves when the process exits. Rejects if it could not be started.
  readonly stdin: WritableStream<Uint8Array>
    The child's input.
  readonly stdout: ReadableStream<Uint8Array>
    The child's output.
  readonly stderr: ReadableStream<Uint8Array>
    The child's error output.
  kill(signal?: Signal): void
    Deliver a signal to the process, and to everything it started when it was
    started as a {@link ProcessOptions.tree}. Throws if the process has
    already exited.

interface CiActionRef
  A pinned action reference, and the version its commit corresponds to.

  The version is emitted as a trailing `# v1.2.3` comment, which is not
  decoration: Dependabot reads it to know which version a pinned SHA is, and
  rewrites both together when it bumps. A generated workflow that dropped it
  would leave automated bumps with no version to track.

  ref: string
    The pinned reference, `owner/repo@<sha>`.
  version?: string
    The version the SHA corresponds to, e.g. `v7.0.1`.

interface CiBootstrap
  The single step every GitHub job starts with: the `zuke-build/zuke` composite
  action, which hardens the runner, checks the repository out, and installs
  Deno if asked — the three steps a Zuke job used to spell out separately.

  It is the default because those three are not three decisions. They are one
  prelude whose parts only work in one order, and writing them out three times
  per workflow meant three pinned SHAs to keep current in every generated file
  rather than one, inside an action that is itself versioned and tested.

  The {@link CiHardenRunner} and {@link CiCheckout} options are still how a job
  configures it — they become the action's inputs. What changes is how many
  steps that renders, not what a build declares. A job that opts out of either
  with `harden: false` or `checkout: false` falls back to the separate steps,
  since one action cannot do half of itself.

  action?: CiUses
    The pinned action reference. Defaults to the release this version of Zuke
    was built against, or to whatever a `pins` resolver returns for
    {@link ZUKE_ACTION} — which is the form to prefer, because a pin baked into
    a published package goes stale between releases and a bot's bump to the
    generated file would be reverted by the next regeneration.
  denoVersion?: string
    Install this Deno version, for a job that runs `deno` directly rather than
    through the `./zuke` launcher (which bootstraps its own).
  nodeVersion?: string
    Install this Node version, for a build whose `zuke.json` says
    `"runtime": "node"` and a job that runs `node` or `npm` directly rather
    than through the `./zuke` launcher (which bootstraps its own).
  actionsCache?: boolean
    Expose the GitHub Actions cache to the build, so `envCacheStore` shares
    target outputs through it with no further configuration. The runner hands
    the cache service's token and URL to JavaScript actions only; this has the
    action export them to the job.
  name?: string
    The step name. Defaults to `"Harden and check out with Zuke"`.

interface CiCheckout
  The repository checkout, emitted as an `actions/checkout` step after any
  {@link CiHardenRunner} and before the job's own steps. Like hardening, the
  pinned {@link action} reference is required.

  action?: CiUses
    The pinned action reference. Omit it when the file supplies a `pins` resolver.
  persistCredentials?: boolean
    Keep the token in git config so a later step can push. Defaults to `false`:
    a job that does not push should not leave a credential behind.
  ref?: string
    The ref to check out. Defaults to the one that triggered the run.
  fetchDepth?: number
    How much history to fetch. `0` means the full history — needed by anything
    that walks past commits, such as a secret scan.
  name?: string
    The step name. Defaults to `"Checkout"`.

interface CiConcurrency
  A concurrency group: at most one run per group, optionally cancelling the prior one.

  group: string
    The group key (often interpolated, e.g. `ci-${{ github.ref }}`).
  cancelInProgress?: boolean
    Cancel an in-progress run in the same group when a new one starts.

interface CiEnvironment
  A deployment environment a job runs in, by name and optionally the URL the
  deployment is reachable at. See {@link CiJob.environment}.

  name: string
    The environment's name, as the repository's settings define it.
  url?: string
    The deployment's URL, shown on the run and the environment page. A literal
    or a provider expression; rendered verbatim either way.

interface CiFileSpec
  A CI configuration file declared on a build: a pipeline bound to a path.

  provider?: CiProvider
    The provider to render for. Defaults to `"github"`, which is what the
    `.github/workflows` default path assumes anyway.
  pins?: CiPinResolver
    Resolves each action's pinned reference by name, so hardening and checkout
    can be requested without restating a SHA.

    With a resolver, every job is hardened and checked out by default — the
    prelude nearly every job needs — and a job opts out with `harden: false` or
    adjusts the policy without naming the action again.
  path?: string
    The output path (relative to the working directory).

    Defaults to the field name the file is declared on, in the provider's
    conventional directory: `releaseWorkflow = cicd({...})` writes
    `.github/workflows/release.yml`. A trailing `Workflow`/`Ci`/`Yaml` is
    dropped, and camelCase becomes kebab-case. Recovering the name from the
    field is how `target()` works too, so a workflow needs no more ceremony
    than a target.

    Falls back to the provider's single conventional file
    (`.github/workflows/ci.yml`, `.gitlab-ci.yml`, …) when the name is not
    available — a file built outside a build class.
  pipeline?: CiPipeline
    The pipeline to render. Defaults to a single `build` job that runs the build.
  fanOut?: boolean | FanOutOptions
    Fan the build's targets out into one CI job per target, wired by their
    dependencies (see {@link fanOutPipeline}). `true` uses the defaults; pass
    {@link FanOutOptions} to customise. When set, {@link pipeline} supplies the
    pipeline-level fields (name, triggers, …) and its `jobs` are ignored.
  invokes?: readonly CiInvokes[]
    The targets this workflow runs — one job each, in place of hand-written
    {@link CiPipeline.jobs}.

    This is the intended way to declare a workflow. A job is almost entirely
    implied by its target, so naming the targets is usually the whole
    declaration: the id, the display name, the `./zuke <target>` command, and
    the `needs:` edges between jobs all come from the build graph. Pass a
    {@link CiInvocation} instead of a bare target only for what the runner
    decides rather than the build — a matrix, token scopes, an egress policy.

    Each job runs its target's whole subgraph in one process, exactly as
    `./zuke <target>` does locally — so dependencies inside a target run
    in-process and need no cache to share their output. Use {@link fanOut}
    instead to give every target in the graph its own job, which does need a
    remote cache.

    Targets are passed as references (`this.ci`), not names, so a rename is a
    compile error rather than a workflow that silently runs nothing. As with
    `dependsOn`, that means the declaration must appear below the targets it
    invokes — class fields initialise top-to-bottom, so a forward reference is
    `undefined`. Declaring workflows last is the simplest way to satisfy it.

interface CiHardenRunner
  Runner hardening, emitted as a `step-security/harden-runner` step before
  anything else in the job.

  This cannot move into the build: the point of the step is to install an egress
  control before build code runs, so a build that set it up itself would be
  the very code it is meant to contain. Generating it is the next best thing —
  the policy is declared in one place, in code, next to the job it protects.

  The pinned {@link action} reference is required rather than defaulted. A
  default would mean either a floating tag (which supply-chain scanners reject
  as an unpinned use) or a commit SHA baked into `@zuke/core` that goes stale
  between releases. Passing it makes the pin the caller's — and lets a build
  source it from wherever its bumps are automated.

  action?: CiUses
    The pinned action reference, e.g. `step-security/harden-runner@<sha>`.
    Omit it when the file supplies a {@link CiFileSpec.pins} resolver, which is
    the better arrangement: the SHA is then stated once for the repository
    rather than at every use.
  egress?: "audit" | "block"
    `"audit"` records outbound connections; `"block"` drops everything outside
    {@link allowedEndpoints}. Defaults to `"audit"` — the safe choice for a job
    with no secrets, where a false block would be worse than an unrecorded call.
  allowedEndpoints?: string[]
    The hosts a `"block"` policy permits, as `host:port`. Ignored when auditing.
    Every entry should be traceable to something the build actually reaches.
  name?: string
    The step name. Defaults to `"Harden the runner"`.

interface CiInvocation
  One job's worth of a workflow, derived from a target.

  A job's shape is almost entirely implied by the target it runs: the id and
  display name come from the target, the command is `./zuke <target>`, and the
  `needs:` edges come from the target's `dependsOn`. So an invoked target
  usually needs nothing said about it at all — pass the target and the job is
  generated.

  The fields here are the residue that genuinely cannot be inferred, because
  they are properties of the runner rather than of the work: which OS matrix
  to fan out over, which token scopes the job needs, how much egress to permit,
  how long to allow. Set one only when the default is wrong.

  target: TargetBuilder
    The target this job runs.
  id?: string
    Override the job id (defaults to the target's name, CI-sanitised).
  name?: string
    Override the display name (defaults to the target's description, else its name).
  runsOn?: string
    The runner, when it differs from the pipeline default.
  matrix?: CiMatrixAxes
    A build matrix — fanning one target out over several OSes, say.
  matrixInclude?: CiMatrixRow[]
    Matrix rows to add (see {@link CiJob.matrixInclude}).
  matrixExclude?: CiMatrixRow[]
    Matrix combinations to remove (see {@link CiJob.matrixExclude}).
  failFast?: boolean
    Let the other matrix legs finish when one fails.
  permissions?: Record<string, string>
    The token permissions this job needs (see {@link CiJob.permissions}).
  timeoutMinutes?: number
    Fail the job after this many minutes.
  harden?: CiHardenRunner | false
    Harden this job's runner, overriding the pipeline default.
  checkout?: CiCheckout | false
    Check out in this job, overriding the pipeline default.
  bootstrap?: CiBootstrap | false
    The prelude action for this job, overriding the pipeline default.
  if?: string
    A condition gating the job.
  environment?: string | CiEnvironment
    The deployment environment the job runs in (see {@link CiJob.environment}).
  outputs?: Record<string, string>
    Values the job hands to the jobs that need it (see {@link CiJob.outputs}).
  env?: Record<string, string>
    Environment variables for the target's own step — where a secret is mapped
    in, e.g. `{ GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}" }`.
  after?: readonly TargetBuilder[]
    Extra `needs:` edges beyond those implied by the target's `dependsOn`. Use
    it to order two invoked targets that are independent in the build graph but
    must not run concurrently in CI.
  before?: CiStep[]
    Steps to run before the target, for something no target can do (see below).
  then?: CiStep[]
    Steps to run after the target.
  steps?: CiStep[]
    Replace the generated `./zuke <target>` step entirely. The escape hatch of
    last resort — prefer {@link before}/{@link then}, and prefer moving the work
    into the target over either.

interface CiJob
  A job: a named unit of work with steps, optionally fanned out by a matrix.

  id?: string
    Stable identifier, used as the job key and as a dependency target. Defaults to `"build"`.
  name?: string
    Human-readable job name.
  runsOn?: string
    The runner. Interpreted per provider: a GitHub runner label and Azure
    `vmImage` (default `ubuntu-latest`), or a GitLab Docker image (runner
    default when omitted). Ignored on GitHub when every matrix combination
    sets `os`, which then picks the runner.
  needs?: string[]
    Other jobs (by {@link id}) that must finish before this one.
  matrix?: CiMatrixAxes
    A build matrix: each key fans out over its values.
  matrixInclude?: CiMatrixRow[]
    Matrix rows to add — GitHub's `matrix.include`. A row that agrees with an
    axis combination on every axis it names extends that combination with its
    other keys; a row that fits none becomes a combination of its own. With no
    {@link matrix} at all, the rows are the matrix — the way to run exactly
    the combinations you list (four Node lines on Ubuntu plus one on macOS)
    rather than every pairing of two axes.

    Rendered natively on GitHub. GitLab and Azure receive the expanded
    combinations, so each provider runs the same jobs; Bitbucket has no matrix.
  matrixExclude?: CiMatrixRow[]
    Axis combinations to remove — GitHub's `matrix.exclude`. Each row is a
    partial match over the {@link matrix} axes (`{ os: "windows-latest" }`
    drops every Windows combination), and naming a key that is not an axis is
    an error. Applied before {@link matrixInclude}, as on GitHub.
  failFast?: boolean
    Let the other matrix legs finish when one fails (`fail-fast: false`). Default
    GitHub behaviour cancels them, which hides whether a failure is
    platform-specific — the thing a cross-OS matrix exists to answer.
  permissions?: Record<string, string>
    The token permissions this job's `GITHUB_TOKEN` carries. Set it per job
    rather than pipeline-wide so a job holds only what it needs — the isolation
    that lets one job push commits while another only reads. GitHub only.
  harden?: CiHardenRunner | false
    Harden the runner before this job's steps. Overrides
    {@link CiPipeline.harden}; pass `false` to opt this job out of a
    pipeline-wide default.
  checkout?: CiCheckout | false
    Check the repository out before this job's steps. Overrides
    {@link CiPipeline.checkout}; pass `false` to opt out.
  bootstrap?: CiBootstrap | false
    The prelude action for this job. Overrides {@link CiPipeline.bootstrap};
    pass `false` to render hardening and checkout as separate steps instead.
  env?: Record<string, string>
    Environment variables for the job.
  environment?: string | CiEnvironment
    The deployment environment the job runs in: a name, or a name and the URL
    the deployment is reachable at (often an expression such as
    `${{ steps.deployment.outputs.page_url }}`, rendered verbatim). Not to be
    confused with {@link env}: an environment is what the provider's
    protection rules, required reviewers and environment-scoped secrets attach
    to, and a GitHub Pages deployment needs one.

    Declaring it grants nothing on its own — the provider still enforces the
    environment's rules. Rendered on GitHub and GitLab, whose `environment:`
    takes the same name and URL. Azure (whose environments belong to a
    separate deployment-job form) and Bitbucket refuse it with an error rather
    than drop it, because a job silently stripped of its environment would
    also be stripped of the approval gate guarding it.
  outputs?: Record<string, string>
    Values this job hands to the jobs that `needs` it — GitHub's job
    `outputs:`, keyed by output name, each usually a step output expression
    (`${{ steps.deployment.outputs.page_url }}`). A consumer reads one as
    `${{ needs.<job>.outputs.<name> }}`. Expressions are rendered verbatim.
    GitHub only: the other providers have no job outputs, so they refuse it
    with an error rather than render a pipeline whose consumers read nothing.
  if?: string
    A condition gating the job. A raw provider expression: GitHub `if:`, Azure
    `condition:`. Ignored on GitLab. Use it to e.g. skip forked pull requests.
  timeoutMinutes?: number
    Fail the job if it runs longer than this many minutes.
  concurrency?: CiConcurrency
    A concurrency group for this job alone (GitHub only), as opposed to the
    pipeline-level {@link CiPipeline.concurrency}. A job the `if:` skips never
    enters its group, whereas a run whose every job is skipped still enters the
    pipeline's — and, with `cancelInProgress`, cancels the run it shares the
    group with. Use it when a trigger can fire runs that do no work.
  steps?: CiStep[]
    The steps to run, in order. Defaults to a single step that runs the build.

interface CiPipeline
  A complete, provider-agnostic CI pipeline.

  name?: string
    The pipeline name. Defaults to `"CI"`.
  triggers?: CiTriggers
    When it runs. Defaults to push and pull request on `main`; pass an empty
    object (`{}`) for a pipeline triggered only by external means.
  permissions?: Record<string, string>
    Workflow-level token permissions (GitHub only), e.g.
    `{ contents: "read", "pull-requests": "write" }`. Ignored elsewhere.

    Defaults to `{ contents: "read" }` — least privilege, and what a workflow
    that only reads the repository needs. A job that needs more declares it, so
    the wider scope sits next to the job that justifies it. Pass `{}` for no
    permissions at all, which is stricter than the default rather than absent.
  concurrency?: CiConcurrency
    Limit concurrent runs (GitHub only). Ignored elsewhere.
  harden?: CiHardenRunner
    Harden every job's runner, unless a job overrides it or opts out with
    `harden: false`. Declared once here rather than repeated per job, since the
    policy is usually uniform across a workflow. GitHub only.
  checkout?: CiCheckout
    Check the repository out in every job, unless a job overrides it or opts out
    with `checkout: false`. GitHub only.
  bootstrap?: CiBootstrap | false
    The prelude action every job starts with, unless a job says otherwise with
    `bootstrap: false`. Defaults to the `zuke-build/zuke` action; see
    {@link CiBootstrap}. GitHub only.
  jobs?: CiJob[]
    The jobs to run. Defaults to a single `build` job that runs the build.

interface CiStep
  A single step in a job.

  name?: string
    Human-readable step name.
  id?: string
    A stable identifier for the step, so later steps can read its outputs
    (`${{ steps.<id>.outputs.x }}`). GitHub only.
  if?: string
    A condition gating this step — a raw provider expression, e.g.
    `runner.os == 'Windows'` or `always()`. GitHub only.
  shell?: string
    The shell to run `run` with (`bash`, `pwsh`, `sh`, …). Omit for the runner's
    default, which differs per OS. GitHub only.
  continueOnError?: boolean
    Continue the job even when this step fails (`continue-on-error`). GitHub only.
  run?: string
    A shell command to run. Portable across all providers.
  uses?: CiUses
    A GitHub Action reference (e.g. `actions/checkout@v4`). Rendered only for
    GitHub; skipped for GitLab and Azure.
  with?: Record<string, string>
    Inputs for a {@link uses} Action (GitHub only).
  env?: Record<string, string>
    Environment variables for this step. Rendered as `env:` on GitHub Actions
    and on Azure Pipelines `script` steps; ignored on GitLab (which sources
    variables from project settings, not the job YAML).

interface CiSyncOptions
  Filesystem seams for {@link syncCiFiles} (overridable for tests).

  check?: boolean
    Verify instead of write: report an out-of-date file as `stale` rather than
    overwriting it. Intended for CI, where committed config must match the build.
  read?: (path: string) => Promise<string | null>
    Read a file's contents, or `null` when it does not exist.
  write?: (path: string, content: string) => Promise<void>
    Write a file, creating parent directories as needed.

interface CiSyncResult
  The outcome of syncing one {@link CiFile}.

  path: string
    The file's path.
  status: CiSyncStatus
    Whether it was written, already current, or (in check mode) out of date.

interface CiTriggers
  When the pipeline runs.

  push?: string[]
    Branches whose pushes trigger the pipeline. An empty array means every
    branch (no filter); omit the field to disable the push trigger.
  pullRequest?: string[]
    Branches whose pull/merge requests trigger the pipeline. An empty array
    means every branch (no filter); omit the field to disable the trigger.
  pushPaths?: CiPathFilter
    Run the {@link push} trigger only for pushes that change these paths (see
    {@link CiPathFilter}). Requires {@link push}. Rendered as `paths` /
    `paths-ignore` on GitHub, `trigger.paths` on Azure and a `changes:` rule on
    GitLab, which can express `paths` but not `pathsIgnore`; Bitbucket has no
    trigger-level path filter, so a filter for either of those is an error
    rather than a pipeline that runs on every change.
  pullRequestPaths?: CiPathFilter
    Run the {@link pullRequest} trigger only for pull/merge requests that change
    these paths (see {@link CiPathFilter}). Requires {@link pullRequest}.
    Provider support as for {@link pushPaths}.
  pullRequestTypes?: string[]
    Which pull-request activity types fire the pipeline, on top of the branch
    filter — GitHub's default is `opened`, `synchronize`, `reopened`. Add
    `edited` when a gate reads the pull request's own description, since editing
    it changes what a check should see without pushing a commit. GitHub only.
  pullRequestTarget?: string[]
    Base branches whose pull requests trigger the pipeline through
    `pull_request_target`: the run uses the base branch's workflow and
    checkout, never the pull request's, and holds the repository's secrets —
    for a fork's pull request too. A job behind it must never execute the pull
    request's code; read it as data, and gate the job on the head repository
    when it must not run for forks. An empty array means every branch; omit
    the field to disable the trigger. GitHub only.
  pullRequestTargetTypes?: string[]
    Which pull-request activity types fire the {@link pullRequestTarget}
    trigger — GitHub's default is `opened`, `synchronize`, `reopened`. GitHub
    only.
  manual?: boolean
    Allow manual runs (workflow dispatch / web).
  issueComment?: string[]
    Run when a comment is created, edited, or deleted on an issue or a pull
    request (`issue_comment`), filtered to these activity types — an empty
    array means every type. A comment on a pull request arrives as an issue
    comment too, which is what lets a maintainer's comment start a job; the job
    runs on the default branch, so its `if:` must decide who may start it.
    GitHub only.
  branchProtectionRule?: boolean
    Run when a branch protection rule is created, edited, or deleted
    (`branch_protection_rule`) — a supply-chain scan wants to re-score when the
    repository's own protections change. GitHub only.
  schedule?: ScheduleEntry[]
    Timezone-aware scheduled runs. Each entry is a 5-field cron in an optional
    IANA timezone (`{ cron: "30 9 * * 1-5", tz: "Europe/Sofia" }`). Fully
    supported on GitHub (compiled to UTC crons, with a generated guard step
    for daylight-saving zones) and Azure (native `schedules:`, UTC/fixed
    offset only); ignored on GitLab and Bitbucket, whose schedules are
    configured in the provider UI, not in-file. See {@link "./ci_schedule.ts"}.

interface CliCommandInfo
  A reserved command (`graph`, `generate-ci`, `completions`).

  readonly name: string
    The command word.
  readonly description: string
    One-line summary.

interface CliDescription
  A build's full CLI surface, suitable for JSON serialization.

  readonly commands: CliCommandInfo[]
    The reserved positional commands.
  readonly flags: CliFlagInfo[]
    The built-in option flags.
  readonly targets: CliTargetInfo[]
    The build's targets, in declaration order.
  readonly parameters: CliParameterInfo[]
    The build's declared parameters, in declaration order.

interface CliFlagInfo
  A built-in option flag.

  readonly name: string
    The flag, with leading dashes.
  readonly description: string
    One-line summary.

interface CliParameterInfo
  A parameter declared on the build.

  readonly name: string
    The parameter's property name — the key an MCP tool call and `execute`'s
    `params` map use (e.g. `skipE2e`). Distinct from {@link flag}, which is its
    kebab-case form.
  readonly flag: string
    The CLI flag (without leading dashes), e.g. `skip-e2e`.
  readonly description: string
    The parameter's description, or `""` when none was set.
  readonly required: boolean
    Whether a value is required.
  readonly kind: "string" | "number" | "boolean"
    The parameter's value kind.
  readonly boolean: boolean
    Whether the flag is a value-less boolean.
  readonly array: boolean
    Whether repeated flags accumulate into a list.
  readonly options: string[]
    The allowed values, when the parameter is constrained to a set.
  readonly default?: string
    The declared default rendered as a string, when the parameter has one.

interface CliTargetInfo
  A target declared on the build.

  readonly name: string
    The target's name (its field name on the build).
  readonly description: string
    The target's description, or `""` when none was set.
  readonly dependsOn: string[]
    The names of its direct dependencies, in declaration order.
  readonly default: boolean
    Whether this is the conventional `default` target.
  readonly unlisted: boolean
    Whether the target is hidden from `--list` (still runnable by name).

interface CompensationFailure
  A compensation that threw during the cancel walk (recorded, non-fatal).

  target: string
    The compensation target that failed.
  forTarget: string
    The original target whose compensation this was.
  error: string
    The failure message.

interface ConditionContext
  The context a condition receives.

  Deliberately narrower than a {@link TargetContext}. A condition on a
  `.whenSkipped("skip-dependencies")` target is evaluated before the run
  starts, to decide what the run prunes — at which point the run's identity,
  its durable state handles, and its cancellation signal do not exist yet. This
  type carries only what is available at every moment a condition can be
  called.

  readonly target: string
    Dotted name of the target this condition gates.
  plan(): RunPlan
    The resolved shape of this run — which targets it plans, and how they
    relate. Lets a condition gate on the graph ("only when `deploy` was asked
    for") rather than only on the environment.

    Reports the plan, not the outcome, which matters most here: a condition can
    be one of the things deciding what runs, so the plan deliberately does not
    claim to know what will execute. See {@link "./run_plan.ts".RunPlan}.

interface CopyOptions
  Options for {@link FileTasksApi.copy}.

  overwrite?: boolean
    Overwrite an existing destination file (default `true`).

interface CreateDirectoryOptions
  Options for {@link FileTasksApi.createDirectory}.

  recursive?: boolean
    Create parent directories as needed (default `true`).

interface DeclaredEffect
  One effect declared on a target: its name and its body.

  name: string
    The effect's name, unique within the target and stable across runs.
  fn: EffectFn
    The body run once the intent is durably recorded.

interface DescribeCliOptions
  Options for {@link describeCli}.

  omitSecrets?: boolean
    Drop `.secret()` parameters from the surface (used for registry descriptors).

interface DirectoryEntry
  One entry of a directory, as {@link FileTasksApi.readDirectory} lists it.

  name: string
    Its name, without the directory's path.
  isFile: boolean
    Whether it is a regular file; a link to one is not.
  isDirectory: boolean
    Whether it is a directory; a link to one is not.
  isSymlink: boolean
    Whether it is a symbolic link, whatever it points at.

interface EffectContext extends TargetContext
  The context an effect body receives: the target's own context, plus which
  effect this is and whether it has been driven before.

  readonly effect: string
    The effect's declared name.
  readonly redriven: boolean
    True when a previous attempt at this effect already committed its intent —
    so its side effect may have happened, wholly or partly, and this run is
    repeating it.

    Effects are at-least-once. A body that can tell the difference should say
    so in what it writes, rather than assume it is the first to get here.

interface EffectState
  The durable intent-and-completion row for one of a target's effects.

  There is no idempotency key here. An effect is identified by where it sits —
  the run, the target, and its declared name — which the record already spells
  out structurally, so a key would be a second spelling of the same fact and a
  place for a secret to end up.

  status: EffectStatus
    How far the effect got.
  intentAt: string
    ISO-8601 time the intent was committed — always before the body ran.
  settledAt?: string
    ISO-8601 time it settled, if it has.
  error?: string
    The failure message when `status` is `failed`.
  attempts: number
    How many times the body has been driven. Above one means it was re-driven.

interface EnvTasksApi
  The shape of {@link EnvTasks}.

  get(name: string): string | undefined
    The value of the environment variable `name`, or `undefined` when it is
    not set. A runtime that denies reading the environment, as Deno can, reads
    as unset rather than throwing.
  set(name: string, value: string): void
    Set the environment variable `name` to `value` for this process and the
    processes it starts from now on.
  delete(name: string): void
    Remove the environment variable `name`; a no-op when it is not set.

interface ExecuteOptions
  Options for {@link execute}.

  silent?: boolean
    Suppress all banner/summary output (used by tests).
  banner?: boolean
    Print the opening banner — the wordmark (off CI), the framework, runtime
    and platform versions, and this run's id and directory. Defaults to on;
    `false` is the CLI's `--no-banner`, and `ZUKE_NO_BANNER` turns it off from
    the environment. Plain output (`ZUKE_PLAIN`, or the CLI's `--plain`) turns
    it off as well, whatever this says.

    Only ever printed when the run writes to the real console. A `silent` run
    or one given its own {@link ExecuteOptions.reporter} is embedding the
    executor, and gets no banner whatever this says.
  reporter?: Reporter
    Custom reporter; overrides `silent`.
  plugins?: Plugin[]
    Lifecycle observers invoked alongside the build's own hooks, in order.
    Lets third-party packages report/time/notify without subclassing the build.
  skip?: string[]
    Target names to skip even if they appear in the plan (CLI `--skip`).
  parallel?: boolean | number
    Run independent targets concurrently. `false`/omitted runs sequentially in
    deterministic order; `true` uses the host's CPU count; a number sets the
    maximum concurrency. Dependencies still complete before their dependents.
  cache?: boolean | BuildCache
    Incremental caching: skip targets whose declared {@link TargetBuilder.inputs}
    are unchanged since the last successful run (and whose outputs still exist).
    Defaults to on; pass `false` to disable (CLI `--no-cache`). A {@link
    BuildCache} may be supplied directly (used in tests).
  remoteCache?: RemoteCacheStore | false
    A {@link RemoteCacheStore} that shares target {@link TargetBuilder.outputs}
    across machines: a local cache miss restores outputs from it, and a
    successful run uploads them. `false` disables it (CLI `--no-remote-cache`).
    When omitted, the build's `remoteCache()` override is used, falling back to
    the `ZUKE_REMOTE_CACHE_*` environment variables. Ignored when `cache` is a
    supplied {@link BuildCache} or is `false`.
  params?: Record<string, string>
    Raw parameter values from the command line, keyed by parameter (property)
    name. Each declared {@link Parameter} is resolved from this map, then the
    environment, then its declared default before any target runs.
  readEnv?: (name: string) => string | undefined
    Reads an environment variable as a parameter fallback. Defaults to
    the process environment (returning `undefined` when env access is unavailable);
    overridable so parameter resolution can be tested hermetically.
  prompt?: (flag: string, description: string | undefined) => string | undefined
    Prompt for a missing required parameter, returning the entered value (or
    `undefined` to leave it unset). Defaults to an interactive terminal prompt
    when stdin is a TTY and the build is not on CI; overridable for testing.
  dryRun?: boolean
    Plan only: resolve and print every target that would run (honouring
    `--skip` and `onlyWhen` conditions) without executing any body or touching
    the cache (CLI `--dry-run`).
  preflightOnly?: boolean
    Run only the preflight phase — every planned validation's
    {@link Validation.preflight} — and stop, executing no target (CLI
    `--preflight`). The result is ok when every preflight passed. Missing or
    invalid parameters do not fail it: the step that asks is meant to run
    without the secrets they come from.
  affected?: AffectedOptions
    Restrict the run to the targets affected by files changed since a base git
    revision (CLI `--affected[=<base>]`). A target is affected when a changed
    file falls inside its declared {@link TargetBuilder.inputs} or a dependency
    is affected; a target that declares no inputs is always considered affected.
    Unaffected targets are skipped. The base revision defaults to `HEAD`; supply
    `changedFiles` to inject the diff (used in tests).
  github?: boolean
    Force GitHub Actions output formatting on or off. Auto-detected from the
    `GITHUB_ACTIONS` environment variable when omitted.
  color?: boolean
    Force ANSI colour on or off. Auto-detected (a TTY with `NO_COLOR` unset,
    outside GitHub Actions) when omitted; off by default with a custom reporter.
  renderer?: Renderer
    Renderer for the per-target banners and the end-of-build summary. Defaults
    to Zuke's built-in {@link "./renderer.ts".defaultRenderer}; `@zuke/console`
    exports an alternative a build can inject to restyle its output.
  signal?: AbortSignal
    Cancel the run when this signal aborts (wired to Ctrl-C/SIGTERM by the CLI,
    or fired by another process running `zuke cancel`). Every target body's
    {@link "./target.ts".TargetContext} `signal` mirrors it, and it is applied
    as the shell's ambient default so an in-flight `$` command is terminated
    (SIGTERM) on cancellation. When the run is cancelled, the compensations of
    every target that had succeeded run in reverse order (see
    {@link "./target.ts".TargetBuilder.onCancel}) and the result is a non-ok
    `cancelled` outcome. A body that ignores its signal still runs to
    completion, so promptly-cancellable work should pass `ctx.signal` to its
    shell commands.
  stateStore?: StateStore | false
    Durable run state (see {@link "./state/store.ts".StateStore}). A supplied
    store is used directly; `false` disables state entirely. When omitted, the
    build's `stateStore()` override is used, falling back to `ZUKE_STATE_URL` /
    `ZUKE_STATE_DIR`, and finally — only when {@link state} is set — a
    filesystem store under `<root>/.zuke/runs`.
  state?: boolean
    Opt a plain build into durable state (CLI `--state`): fall back to a
    `.zuke/runs` filesystem store when nothing else is configured. Ignored when
    a store is resolved from {@link stateStore}, the build, or the environment.
  actor?: string
    Who to attribute the run to in its state record (CLI `--actor`). Falls back
    to `ZUKE_ACTOR`, then the CI actor, then `"anonymous"`.
  actorKind?: ActorKind
    Whether a person or a machine asked for the run (CLI `--actor-kind`). Falls
    back to `ZUKE_ACTOR_KIND`, else `"human"`. Recorded on the run's immutable
    initiator, never inferred from the actor's name.
  resume?: ResumeState
    Continue a suspended run instead of starting a fresh one. Set by
    {@link "./resume.ts".resumeRun} after it has transitioned the run to
    `running`; carries the existing record, its store version, and the targets
    already succeeded (which are not re-run). Not for direct use — call
    `resumeRun`.
  statusPollMs?: number
    How often a run with durable state re-reads its own record, in
    milliseconds, to notice that another process cancelled or settled it.
    Defaults to five seconds. A body that writes nothing for minutes still
    stops within this interval of a `zuke cancel` elsewhere: the run's signal
    aborts, which ends its `$` commands. Must be a positive whole number.

interface ExtractOptions
  Options common to {@link extractTarGzip}, {@link extractTarXz} and {@link extractZip}.

  strip?: number
    Drop this many leading path components from every entry (like tar's
    `--strip-components`). An entry left with no path — e.g. the archive's
    single top-level directory — is skipped. Defaults to `0`. Use `1` to unpack
    a release tarball that wraps everything in a `tool-v1.2.3/` directory.

interface FanOutOptions
  Options for {@link fanOutPipeline}: how a build's targets become parallel CI
  jobs.

  command?: (target: string) => string
    The command a job runs for its target, given the target name. Defaults to
    the `./zuke <target>` launcher (which bootstraps Deno). Each job runs only
    its own target; its dependencies run in their own jobs and are shared via
    the {@link "./remote_cache.ts" | remote cache}, so pair fan-out with one.
  setupSteps?: CiStep[]
    Steps prepended to every job — tool setup, cache restore. None by default:
    the prelude action every job starts with already hardens the runner and
    checks the repository out (and GitLab and Azure check out on their own), so
    a job's steps are just `Run <target>` unless you add to them. Provide `env`
    for `ZUKE_REMOTE_CACHE_*` here or via {@link env}.
  runsOn?: string
    The runner for every job (see {@link CiJob.runsOn}).
  includeUnlisted?: boolean
    Include targets hidden from `--list` via `.unlisted()`. Defaults to false.
  env?: Record<string, string>
    Environment variables set on every job (e.g. the remote-cache config).

interface FileSystemCacheStoreOptions
  Configuration for a {@link FileSystemCacheStore}.

  maxInflatedBytes?: number
    The most a fetched artifact may decompress to, in bytes — see
    {@link RemoteCacheStore.maxInflatedBytes}. Defaults to 2 GiB.
  uid?: () => number | null
    The current user's id, or `null` where the platform has none (Windows).
    Defaults to the user the process runs as; overridable for tests.

interface FileTasksApi
  The shape of {@link FileTasks}.

  exists(path: PathLike): Promise<boolean>
    Whether `path` exists.
  homeDirectory(): string
    The current user's home directory, read from `$HOME` (falling back to
    `$USERPROFILE` on Windows). Throws a clear error when neither is set or
    environment access is unavailable, so callers get a path or a useful
    failure — never an `undefined` to thread through.
  createDirectory(path: PathLike, options?: CreateDirectoryOptions): Promise<void>
    Create the directory at `path`. Creates parents by default
    ({@link CreateDirectoryOptions.recursive}); a recursive create is a no-op
    when the directory already exists.
  cleanDirectory(path: PathLike): Promise<void>
    Remove everything inside the directory at `path`, leaving an empty
    directory. A no-op if `path` does not exist (it is not created).
  remove(path: PathLike, options?: RemoveOptions): Promise<boolean>
    Remove `path`, tolerating a missing target the way `rm -f` does: a
    `NotFound` resolves to `false` instead of throwing. Any other error (e.g. a
    non-empty directory removed without {@link RemoveOptions.recursive}) is
    rethrown.

    @return
        `true` if something was removed, `false` if `path` did not exist.

  copy(source: PathLike, destination: PathLike, options?: CopyOptions): Promise<void>
    Copy a file or directory tree from `source` to `destination` (directories
    are copied recursively).
  move(source: PathLike, destination: PathLike): Promise<void>
    Move (rename) `source` to `destination`.
  symlink(target: PathLike, path: PathLike, options?: SymlinkOptions): Promise<void>
    Create a symbolic link at `path` pointing to `target`.

    `target` is stored in the link verbatim, so a relative one resolves
    against the link's own directory — which is what makes a link between two
    sibling checkouts survive both being moved together.

    With {@link SymlinkOptions.force} an entry already at `path` is replaced
    atomically, which is the `ln -sfn` case a re-run of an idempotent target
    needs; without it an existing entry is an `AlreadyExists` error. A
    directory at `path` is never replaced.
  readLink(path: PathLike): Promise<string>
    The target of the symbolic link at `path`, exactly as stored in the link —
    relative if it was created relative, and not checked for existence.

    Throws if `path` is not a symbolic link, which is the same answer
    `Deno.readLink` gives.
  readText(path: PathLike): Promise<string>
    Read the UTF-8 text content of the file at `path`.
  writeText(path: PathLike, content: string, configure?: Configure<WriteSettings>): Promise<void>
    Write `content` to the file at `path`, creating or truncating it.
  readJson(path: PathLike): Promise<T>
    Read and parse the JSON file at `path`.
  readBytes(path: PathLike): Promise<Uint8Array>
    Read the file at `path` as bytes.
  writeBytes(path: PathLike, data: Uint8Array, configure?: Configure<WriteSettings>): Promise<void>
    Write `data` to the file at `path`, replacing it unless `createNew`.
  stat(path: PathLike): Promise<PathInfo>
    What `path` resolves to, following a final link.
  statSync(path: PathLike): PathInfo
    {@link FileTasksApi.stat}, without waiting.
  lstat(path: PathLike): Promise<PathInfo>
    What is at `path` itself: a final link is described, not followed.
  realPath(path: PathLike): Promise<string>
    `path` with every link in it resolved, as an absolute path.
  readDirectory(path: PathLike): Promise<DirectoryEntry[]>
    The entries of the directory at `path`, in no particular order.
  makeTempDirectory(configure?: Configure<TempDirectorySettings>): Promise<string>
    Create a directory of its own under the system's temporary directory, or
    the directory `dir` names, and return its path. Removing it is the
    caller's job.
  makeTempFile(configure?: Configure<TempFileSettings>): Promise<string>
    Create an empty file of its own under the system's temporary directory
    and return its path. Removing it is the caller's job.
  chmod(path: PathLike, mode: number): Promise<void>
    Set the permission bits of `path`. Not for Windows, which has none.
  isNotFound(error: unknown): error is Error
    Whether `error` means the path was not there, on any runtime: the check
    a caller makes before treating a missing file as empty.
  isAlreadyExists(error: unknown): error is Error
    Whether `error` means something was already at the path, on any runtime:
    the check a caller makes when a create that must be new loses a race.

interface ForEachItem
  One materialised fan-out item: a unique label plus its pipeline stages.

  key: string
    A label unique within the fan-out, used to name the item's sub-targets.
  stages: Record<string, TargetBuilder>
    The item's ordered pipeline stages, keyed by stage name.

interface ForEachSpec
  The internal fan-out spec stored by {@link TargetBuilder.forEach}. Its
  {@link ForEachSpec.materialize} closure captures the item type, so the runtime
  list and factory are erased to concrete {@link ForEachItem}s the executor can
  run without knowing the item type.

  materialize: () => ForEachItem[]
    Produce the per-item sub-target pipelines from the runtime list.
  configure?: Configure<ForEachSettings>
    Optional fan-out settings (concurrency, per-item failure isolation).

interface ForceOptions
  Options for {@link forceTarget}.

  runId: string
    The run to act on.
  target: string
    The dotted target name to force.
  outcome: ForcedOutcome
    What the target should settle to without running.
  reason?: string
    Why — recorded on the override and shown by `zuke runs show`.
  actor?: string
    Who to attribute the decision to (`--actor`); resolved as for a run.
  stateStore?: StateStore | false
    The durable store the run lives in; resolved as for a run when absent.
  readEnv?: (name: string) => string | undefined
    Reads an environment variable (injectable for tests).

interface ForceResult
  The result of a {@link forceTarget} call.

  ok: boolean
    Whether the override was recorded.
  denial?: ForceDenial
    Why it was refused, when it was.
  message: string
    A message naming the target and the rule, suitable for an operator.
  override?: TargetOverride
    The override as recorded, when it was.

interface GitHubActionsCacheStoreOptions
  Configuration for a {@link GitHubActionsCacheStore}.

  url: string
    The cache service's base URL: the job's `ACTIONS_RESULTS_URL`.
  token: string
    The job's `ACTIONS_RUNTIME_TOKEN`, sent as a bearer token to the service.
  fetch?: typeof fetch
    The `fetch` implementation; defaults to the global. Overridable for tests.
  maxArtifactBytes?: number
    The most a fetched artifact may weigh on the wire, in bytes, before it is
    refused. Defaults to 2 GiB — larger than the HTTP store's 512 MiB, because
    this store is written only by the repository's own workflows and the
    outputs worth caching here are the big ones (a 1.5 GB SDK). What the bytes
    decompress to is bounded separately, by `restoreOutputs`.
  maxInflatedBytes?: number
    The most a fetched artifact may decompress to, in bytes — see
    {@link RemoteCacheStore.maxInflatedBytes}. Defaults to 2 GiB.

interface GlobOptions
  Options for {@link glob}.

  cwd?: string
    Directory to resolve the pattern against (default: the working directory). Ignored
    for an absolute pattern, which names its own root.

interface HeldLease
  A held lease. Release it when the work it covers is over.

  readonly lost: AbortSignal
    Aborts if the lease is lost — the store reports the claim is no longer this
    holder's, which means something else has taken the work over.

    A signal rather than a callback because a holder is not always ready to
    receive one at the moment it acquires: a resume takes the lease before the
    run it will drive exists. A signal can be read late and still be true.
  release(): Promise<void>
    Stop the heartbeat and release the claim (best-effort).

interface HeldLockEntry
  One live lock, as reported by {@link "./store.ts".StateStore.listLocks} — the
  key, who holds it, and when it lapses if the holder disappears.

  Deliberately not the stored record: the acquisition token is the holder's
  proof of ownership, and a read-only listing has no business handing it out.

  key: string
    The lock key, as it was acquired.
  holder: LockHolder
    Who holds it.
  expiresAt: number
    Epoch-millisecond expiry: when it frees itself if the holder is gone.

interface HttpBuildRegistryOptions
  Configuration for an {@link HttpBuildRegistry}.

  url: string
    The base URL build endpoints are built under (any trailing slash is ignored).
  token?: string
    A bearer token sent as `Authorization: Bearer <token>`, if set.
  fetch?: typeof fetch
    The `fetch` implementation; defaults to the global. Overridable for tests.

interface HttpCacheStoreOptions
  Configuration for an {@link HttpCacheStore}.

  url: string
    The base URL keys are appended to (any trailing slash is ignored). A query
    string is kept and the key goes before it, so an Azure Blob container's
    SAS URL (`https://acct.blob.core.windows.net/container?sv=…`) works as
    is.
  token?: string
    A bearer token sent as `Authorization: Bearer <token>`, if set.
  headers?: Record<string, string>
    Headers sent on every request: basic auth for a Gradle-protocol or WebDAV
    cache, GitLab's `JOB-TOKEN`, or whatever else a server wants. The store's
    own headers (the bearer token, the content type) win on a clash.
  fetch?: typeof fetch
    The `fetch` implementation; defaults to the global. Overridable for tests.
  maxArtifactBytes?: number
    The most a fetched artifact may weigh on the wire, in bytes, before it is
    refused. Defaults to 512 MiB. Raise it for a target whose compressed
    outputs are genuinely larger; a refusal is a warned rebuild, not a build
    failure. What the bytes decompress to is bounded separately, by
    {@link restoreOutputs}.
  maxInflatedBytes?: number
    The most a fetched artifact may decompress to, in bytes — see
    {@link RemoteCacheStore.maxInflatedBytes}. Defaults to 2 GiB.

interface HttpOptions
  Options shared by the HTTP helpers.

  headers?: Record<string, string>
    Extra request headers (e.g. an `Authorization` token).
  fetch?: typeof fetch
    The `fetch` implementation to use. Defaults to the global `fetch`;
    override it to unit-test without network access.

interface HttpStateStoreOptions
  Configuration for an {@link HttpStateStore}.

  url: string
    The base URL run endpoints are built under (any trailing slash is ignored).
  token?: string
    A bearer token sent as `Authorization: Bearer <token>`, if set.
  fetch?: typeof fetch
    The `fetch` implementation; defaults to the global. Overridable for tests.

interface InstallNpmToolOptions
  Options for {@link installNpmTool}.

  destDir?: PathLike
    The root tools directory; the package installs under
    `<destDir>/npm/<name>@<version>`. Defaults to
    {@link "./tool.ts".DEFAULT_TOOLS_DIR} (`.zuke/tools`).
  run?: NpmRunner
    The npm-install runner. Defaults to the ambient `npm`; a test seam.
  os?: OperatingSystem
    The OS whose bin-shim filename to return (`.cmd` on Windows). Defaults to
    the host; a test seam for the Windows shim path.

interface InstallPlatform
  The host identity: a Zuke {@link OperatingSystem} and {@link Architecture}.

  os: OperatingSystem
    The operating system (normalised: `macos`, not `darwin`).
  arch: Architecture
    The CPU architecture.

interface InstallReleaseOptions
  Options for {@link installRelease}.

  name: string
    The tool name; also the installed binary's filename (`.exe` on Windows).
  url: (platform: Platform) => string
    Resolve the download URL for the target {@link Platform}.
  destDir: PathLike
    The directory to install the binary into (created if missing).
  archive?: DownloadFormat | ((platform: Platform) => DownloadFormat)
    The download format. `"raw"` (default) treats the download as the binary
    itself; `"tar.gz"`, `"tar.xz"` and `"zip"` unpack it and take
    {@link binaryPath} from inside. Many release assets ship one or the other.

    Like {@link url} and {@link checksum} this accepts a resolver, because the
    format is routinely per-platform: a Go or Rust project typically publishes
    `.tar.gz` for Linux and macOS and `.zip` for Windows. Pass
    `(p) => p.os === "windows" ? "zip" : "tar.gz"` rather than declaring one
    format that is wrong on a third of the platforms.
  binaryPath?: string | ((platform: Platform) => string)
    For a packed archive, the binary's path within the archive.
    Defaults to {@link name}.

    Also resolver-friendly, for the same reason: the same release usually names
    the binary `tool` inside its Unix archive and `tool.exe` inside its Windows
    one, so `(p) => p.os === "windows" ? "tool.exe" : "tool"` is the common
    shape. (The installed filename gets its `.exe` automatically — this is the
    path to copy out of the archive.)
  platform?: InstallPlatform
    The platform to resolve the URL for. Defaults to {@link hostPlatform}.
    Override it to install a foreign binary or to unit-test URL resolution.
  download?: DownloadFn
    The download implementation. Defaults to {@link httpDownload}; override it
    to unit-test without network access.
  checksum?: string | ((platform: Platform) => string)
    The expected SHA-256 (hex) of the downloaded artifact — the `.tar.gz`
    for an archive, or the binary itself for a `"raw"` download; this is what
    release pages publish as the checksum. When set, the download is verified
    against it (a mismatch throws and nothing is installed) and the checksum
    doubles as a cache key: a prior install whose recorded checksum matches
    is reused without downloading again. Omit it and the tool is downloaded
    every time and not verified.

    Because {@link url} resolves a different artifact per platform, each has its
    own hash — so pass a resolver `(platform) => string` (like `url`) to pin a
    checksum per platform, or a plain string when a single artifact is installed.

interface InstallTreeOptions
  Options for {@link installTree}.

  name: string
    The tool name; the extracted tree lands in `<destDir>/<name>`.
  url: (platform: Platform) => string
    Resolve the download URL for the target {@link Platform}.
  destDir: PathLike
    The directory the tree is installed under (created if missing).
  archive: ArchiveFormat | ((platform: Platform) => ArchiveFormat)
    The archive format — a multi-file runtime always ships packed. Accepts a
    per-platform resolver for the usual `.tar.gz` on Unix / `.zip` on Windows
    split (see {@link InstallReleaseOptions.archive}); `"tar.xz"` covers the
    Flutter SDK and Zig, which ship only that.
  strip?: number
    Leading path components to drop while unpacking (tar's `--strip-components`).
    A release tarball wraps everything in a `tool-v1.2.3/` directory, so `1`
    unwraps it; {@link bins} and the returned tree root are then relative to the
    stripped tree. Defaults to `0`.
  bins?: readonly string[]
    Paths (relative to the stripped tree root) to mark executable on POSIX — a
    runtime's `bin/node`, `bin/npm`, … Extraction keeps the archive's mode
    bits, so this is a fallback for an archive that ships a binary without the
    executable bit. Chmod follows a symlink to its real target, so listing
    a symlinked bin makes the script it points at executable too.
  platform?: InstallPlatform
    The platform to resolve for. Defaults to {@link hostPlatform}.
  download?: DownloadFn
    The download implementation. Defaults to {@link httpDownload}; a test seam.
  checksum?: string | ((platform: Platform) => string)
    The expected SHA-256 (hex) of the downloaded archive — verified before
    anything is unpacked, and used as the cache key (see
    {@link InstallReleaseOptions.checksum}). Omit it and the tree is downloaded
    every time and not verified.

interface LockHolder
  Who holds a lock — surfaced to the loser of a conflict so it can act.

  actor: string
    The actor that acquired the lock.
  runId: string
    The run that holds it (`zuke cancel <runId>` releases it).
  since: string
    ISO-8601 timestamp when it was acquired.
  runUrl?: string
    A link to the holding run (e.g. its CI job), when known.

interface LockedSpecifier
  One package a lock resolves: a `jsr:` entry of `deno.lock`'s `specifiers`
  map, or a dependency `package-lock.json` resolves.

  specifier: string
    The specifier as written, e.g. `jsr:@zuke/git@^1`.
  name: string
    The package it names, e.g. `@zuke/git`.
  resolved: string
    The version the lock resolves it to.

interface LogoOptions
  Options for {@link logoLines} and `ConsoleTasks.logo`.

  tagline?: string
    A line printed dimmed under the art (e.g. a version or strapline).
  letterStyle?: readonly StyleName[]
    Styles for the solid letter blocks. Defaults to `["cyan", "bold"]`.
  shadowStyle?: readonly StyleName[]
    Styles for the shadow characters. Defaults to `["dim"]`.

interface McpAuthReject
  Why a request was refused, and how the transport should say so.

  The status and challenge are what make OAuth discovery work: an MCP client
  learns where to authenticate from a `401` carrying `WWW-Authenticate`, which a
  JSON-RPC error inside a `200` can never tell it.

  status: number
    The HTTP status to answer with — a client error, `401` or `403` in practice.
  error: string
    A short reason, machine-readable where there is a standard code for it (an
    OAuth authenticator's `"invalid_token"`, say). It becomes the JSON-RPC
    error message on the refusal, so it is read by people too.
  detail?: string
    A short human-readable detail. Never a secret: it is returned to the caller.
  challenge?: string
    The `WWW-Authenticate` header value to challenge with, when one applies. A
    value a header cannot carry (a newline, a NUL, a character outside Latin-1)
    is dropped rather than sent, so it cannot turn the refusal into a fault.

interface McpAuthenticator
  Authenticates one request for the MCP server.

  Invoked once per message, before any dispatch: a rejection stops the request
  outright, so nothing executes and nothing is written to state. Returning an
  {@link McpIdentity} accepts the caller; returning an {@link McpAuthReject}
  refuses it. Throwing also refuses it — the seam is fail-closed, so a bug in an
  authenticator denies rather than admits.

  Configure one with `override mcpAuth()` on the build.

  authenticate(ctx: McpRequestContext): Promise<McpIdentity | McpAuthReject> | McpIdentity | McpAuthReject
    Resolve the caller's identity from the request, or refuse the request.

interface McpCall
  What is being authorized — one MCP tool call, described for a policy.

  tool: string
    The tool name, e.g. `run:deploy`, `cancel_run`, `list_runs`.
  target?: string
    The target a `run:` call names, when it names one.
  requiredRoles?: readonly string[]
    Every role declared with `.requiresRole(...)` anywhere in the plan this
    call would execute — not just on the target it names.

    Invoking a target runs its dependencies, so a requirement that only guarded
    the entry point would be bypassed by invoking anything that depends on it.
    This mirrors `--protect`, which is enforced across the whole plan for the
    same reason. The caller must satisfy all of them.
  run?: RunSummary
    The run a run-scoped call acts on, when it acts on one. Absent for a sweep
    over every run, which no single run's owner can authorize.

interface McpIdentity
  A trusted caller identity, resolved per request by an
  {@link McpAuthenticator}. Its {@link McpIdentity.actor} is the
  highest-precedence attribution — it overrides `--actor`, the environment, and
  the client's self-reported label for the call.

  actor: string
    The authenticated actor — an OAuth subject, a GitHub login, a service name.
  kind?: "human" | "service"
    Whether a person or a machine is calling. Absent is read as `"human"`, the
    conservative default: a policy that treats service callers differently must
    see the claim stated rather than inferred.
  roles?: readonly string[]
    The roles this caller holds.

    Omitting it means this authenticator does not speak roles: the
    role policy (../../docs/mcp.md#authorization) then does not constrain the
    caller, and the server's allow-list, `--protect` globs and operator token
    remain the only gates — what a server did before roles existed. An empty
    list is the opposite claim: the question was considered and nothing was
    granted, so the policy denies.

    Role names are passed through as given; the comma-separated environment
    variable a registry-spawned child reads escapes them rather than this
    dropping them, so sanitisation cannot turn a granted set into an empty one.
  via?: string
    How the identity was established (e.g. `"oauth-proxy"`); informational.

interface McpRequestContext
  The per-request context a transport hands the message handler, and the only
  thing an authenticator sees of the request. Empty on the stdio transport,
  which has no request to describe.

  readonly headers: Headers
    The request headers; an empty {@link Headers} on stdio.
  readonly request?: Request
    The HTTP request the caller arrived on, when it did — so an authenticator
    can read its method and URL, not just its headers. Absent on the stdio
    transport, which has no request.

    Its body is deliberately empty: the body belongs to the transport, which
    reads it once to parse the JSON-RPC message, and a credential never lives
    there. Everything else — method, URL, headers — is the real request's.
  readonly signal?: AbortSignal
    Aborts when the caller is gone: the stdio input ended, the HTTP server is
    shutting down, or the HTTP client went away where the runtime reports it.
    A long call, such as `wait_run`, stops waiting when it aborts.

interface NetConnection
  One TCP connection, accepted or opened.

  readonly readable: ReadableStream<Uint8Array>
    What the other side sends. It ends when the other side closes its half,
    and errors when the connection is reset.
  write(bytes: Uint8Array): Promise<void>
    Send `bytes`, resolving once they are handed to the operating system.
  closeWrite(): Promise<void>
    Close this side's half: the other side reads an end, and may still send.
  close(): void
    Close the connection in both directions, at once.

interface NetListener
  A TCP port being listened on.

  readonly port: number
    The port, which the system chose when `0` was asked for.
  accept(): Promise<NetConnection>
    The next connection, as it arrives.

    @throws
        once the listener is closed.

  close(): void
    Stop listening. Connections already accepted stay open.

interface NetServer
  An HTTP server {@link NetTasks.serve} started.

  readonly port: number
    The port, which the system chose when `0` was asked for.
  close(): Promise<void>
    Stop serving, resolving once the server has closed.

interface NetTasksApi
  The shape of {@link NetTasks}.

  listen(configure?: Configure<ListenSettings>): Promise<NetListener>
    Listen as `configure` says: on loopback, on a port the system chooses,
    unless set otherwise. Every accepted connection sends a
    short message at once rather than holding it for more.

    ```ts
    const listener = await NetTasks.listen((s) => s.port(8080));
    ```
  connect(port: number, configure?: Configure<ConnectSettings>): Promise<NetConnection>
    Connect to `port`, on loopback unless `configure` names another host.

    ```ts
    const connection = await NetTasks.connect(8080);
    ```

    @throws
        when nothing accepts the connection.

  serve(handler: FetchHandler, configure?: Configure<ListenSettings>): Promise<NetServer>
    Answer HTTP requests with `handler`, listening where `configure` says, as
    {@link listen} does, until the server is closed.

    ```ts
    const server = await NetTasks.serve(() => new Response("ok"));
    await fetch(`http://127.0.0.1:${server.port}/`);
    await server.close();
    ```

interface NpmToolSpec
  A specification of an npm-registry package to provision as a tool.

  name: string
    The npm package to install, e.g. `"vitest"` or `"@nestjs/cli"`.
  version: string
    The exact version to pin, e.g. `"4.1.9"` — installed as `name@version`.
  bin?: string
    The bin to resolve, when it differs from the package name — `@nestjs/cli`
    publishes the `nest` bin, so `{ name: "@nestjs/cli", bin: "nest" }`.
    Defaults to {@link name}.

interface OpenCacheOptions
  Optional extras for {@link openCache}: a remote store and a warning sink.

  remote?: RemoteCacheStore
    A {@link RemoteCacheStore} to restore outputs from (on a local miss) and
    upload them to (after a successful run). Applies only to targets that
    declare {@link TargetBuilder.outputs}.
  warn?: (message: string) => void
    Report a non-fatal remote-cache error (a get/put failure never fails the build).
  signingKey?: string
    A secret that authenticates the remote store's artifacts — the executor
    passes `ZUKE_REMOTE_CACHE_SIGNING_KEY`. With it, each upload is stored
    with an HMAC-SHA256 trailer under a key of its own (`<key>.signed`), and
    an artifact whose MAC is missing or wrong is refused and rebuilt, so
    writing to the store no longer chooses what a restore writes. Without it,
    anything under the plain key is restored, and signed artifacts are never
    read.

interface OutputHost
  Filesystem effects used to archive and restore a target's outputs.

  readFile(path: string): Promise<Uint8Array | null>
    File contents, or `null` if the path does not exist.
  stat(path: string): Promise<{ isDirectory: boolean; mode?: number; } | null>
    Whether a path exists and is a directory, or `null` if it is missing. A
    host that has permission bits reports them as `mode`, so an archived
    binary is restored executable; one that does not (Windows, a test double)
    leaves it out and the entry takes the archive's default.
  lstat(path: string): Promise<{ isSymlink: boolean; isDirectory: boolean; } | null>
    Describe a path without following a final symlink, or `null` if it is
    missing. Distinct from {@link OutputHost.stat}, which resolves a link and so
    cannot see one: {@link restoreOutputs} refuses to write through a link,
    which is a question only an `lstat` can answer.
  readDir(path: string): Promise<string[]>
    The entry names within a directory.
  writeFile(path: string, bytes: Uint8Array, mode?: number): Promise<void>
    Write a file, creating parent directories as needed, with the permission
    bits `mode` where the platform has them.
  readLink?(path: string): Promise<string>
    The raw target of the symlink at `path`. A host without it archives every
    link as a copy of what it points at, as older Zuke releases did.
  symlink?(target: string, path: string, type: "file" | "dir"): Promise<void>
    Create a symlink at `path` pointing at `target`, creating parent
    directories as needed. `type` is what Windows needs to know and POSIX
    ignores. A host without it refuses an archive that carries a link, so the
    target rebuilds.
  realPath?(path: string): Promise<string>
    The canonical path of `path`, every symlink resolved. Lets the archive walk
    notice a directory link that loops back to a directory it is already
    inside; a host without it cannot, and such a loop recurses until the OS
    refuses the path.

interface OutputMode
  What {@link resolveOutputMode} decides.

  rich: boolean
    Decorate informational output — panels, glyphs, coloured headings. Only on
    an interactive terminal that is not CI, and never when plain.
  color: boolean
    Emit ANSI colour: a terminal, `NO_COLOR` unset, and not plain.
  banner: boolean
    Print a run's opening banner: not plain, and not turned off.

interface OutputModeOptions
  Inputs to {@link resolveOutputMode}; every field has a real default.

  plain?: boolean
    An explicit `--plain`. Wins over `ZUKE_PLAIN` in both directions, the way
    every explicit flag here wins over a standing preference in the shell.
  banner?: boolean
    An explicit banner choice (`--no-banner` is `false`). Wins over
    `ZUKE_NO_BANNER`, but never over plain: plain means no banner.
  readEnv?: (name: string) => string | undefined
    Reads an environment variable; defaults to the process environment.
  isTerminal?: () => boolean
    Whether stdout is an interactive terminal; defaults to asking the system.

interface PathInfo
  What is at a path, as {@link FileTasksApi.stat} and its kin report it.

  isFile: boolean
    Whether it is a regular file.
  isDirectory: boolean
    Whether it is a directory.
  isSymlink: boolean
    Whether it is a symbolic link; only ever true from `lstat`.
  size: number
    Its size in bytes.
  mode: number | null
    Its permission and type bits, or `null` on Windows, whose files have no
    POSIX permissions to report.
  uid: number | null
    The id of the user who owns it, or `null` on Windows, which has none.

interface Platform extends InstallPlatform
  A platform with helpers to name it the way a tool's downloads do. `osLabel`
  and `archLabel` map the `os`/`arch` to a tool's own naming, falling back to
  the value itself for anything not in the alias map — so a `url` callback reads
  `p.osLabel({ macos: "darwin" })` (for a tool that spells macOS "darwin")
  instead of a hand-written `os === …` ternary. This is what the
  {@link InstallReleaseOptions.url} and {@link InstallReleaseOptions.checksum}
  callbacks receive.

  osLabel(aliases?: Partial<Record<OperatingSystem, string>>): string
    The OS named for downloads: `aliases[os]`, else the {@link InstallPlatform.os} itself.
  archLabel(aliases?: Partial<Record<Architecture, string>>): string
    The arch named for downloads: `aliases[arch]`, else the {@link InstallPlatform.arch} itself.

interface Plugin
  A lifecycle observer. Every hook is optional; implement only the ones you
  need. Hooks may be async — the executor awaits each before continuing.

  name?: string
    A name for diagnostics (optional).
  onStart?(run: RunInfo): void | Promise<void>
    Called once before any target runs, with the run's {@link RunInfo}.
  onTargetStart?(target: string, run: RunInfo): void | Promise<void>
    Called just before a target's body executes (not for skipped/cached), with
    the target name and the run's {@link RunInfo}.
  onTargetEnd?(target: string, status: TargetStatus, timing: TargetTiming): void | Promise<void>
    Called after each target settles, with its final status and its
    {@link TargetTiming} (run id + duration).
  onFinish?(result: BuildResult, run: RunInfo): void | Promise<void>
    Called once after the run completes (success or failure), with the result
    and the run's {@link RunInfo}.
  onRunStateChange?(record: RunRecord): void | Promise<void>
    Called on each run-level durable status change — the run going
    `running`, `suspended`, `succeeded`, `failed`, `cancelling`, or `cancelled`
    — with the current {@link "./state/types.ts".RunRecord}. It carries the full
    record (per-target timings, waits, the audit trail), so a metrics exporter
    can derive spans, wait durations, and counters from a single source.
    Only fires when a state store is configured (the record's home); a plain
    build with no store never produces one, and this hook stays silent.

    The record is the secret-free projection: `secret()` parameters are
    omitted, and `ctx.state` metadata, target errors, and audit arguments are
    run through the redactor before they reach it — the same data already
    persisted to the store and shown by `zuke runs show`. It is safe to export.

    A run cancelled in-process (Ctrl-C / its `signal`) is observed as
    `running` → `cancelling` → `cancelled`. When another process cancels the
    run (`zuke cancel`), this process observes it through `cancelling` and stops
    — the canceller's process owns the final `cancelled` — so treat `cancelling`
    as run-ended for the owning process.

interface ProcessOutput extends CommandStatus
  How a process run to its end finished, and what it wrote to its pipes.

  stdout: Uint8Array
    What it wrote to stdout; empty unless stdout was `piped`.
  stderr: Uint8Array
    What it wrote to stderr; empty unless stderr was `piped`.

interface ProcessTasksApi
  The shape of {@link ProcessTasks}.

  spawn(command: string, configure?: Configure<ProcessSettings>): ChildProcess
    Start `command` and return the running child.

    @throws
        when the command cannot be started and the runtime knows at once.
        Where it learns later, the child's `status` rejects.

  run(command: string, configure?: Configure<ProcessSettings>): Promise<ProcessOutput>
    Run `command` to its end, collecting what it writes to the streams that
    are `piped`.

    @throws
        when the command cannot be started.

  addSignalListener(signal: Signal, handler: () => void): void
    Call `handler` each time this process receives `signal`. On Windows only
    `SIGINT` and `SIGBREAK` arrive, and Deno refuses a listener for any other
    there, so a portable caller listens for those two on Windows.
  removeSignalListener(signal: Signal, handler: () => void): void
    Stop calling `handler` for `signal`.

interface Remediation
  A recovery step plugged into a target with {@link TargetBuilder.recoverWith}.
  It runs only after the target body fails, receives the failure, and may
  attempt to repair it — returning `{ retry: true }` to ask the executor to
  re-run the body (the real build command is the verifier). Implemented, for
  example, by the AI fixer in `@zuke/ai`, but any object with a `remediate`
  method qualifies.

  name?: string
    A name for diagnostics (optional).
  remediate(context: RemediationContext): RemediationResult | Promise<RemediationResult>
    Inspect (and optionally repair) the failure; report whether to retry.

interface RemediationContext
  Context passed to a {@link Remediation} after a target body fails.

  target: string
    The name of the failed target.
  attempt: number
    The 1-based recovery attempt (the body has already failed `attempt` times).
  error: unknown
    The failure being remediated. When a target fails through the shell this is
    a `CommandError` carrying the failed command and its captured `stderr`.
  redact(text: string): string
    Mask every resolved `secret` parameter in `text`.

    A remediation that publishes anywhere — a pull-request comment, a job
    summary, a file it writes — has to run its output through this first. What
    it is publishing is typically a model's response to a prompt built from the
    failure, and that prompt carries the failed command and its output, so a
    secret the build holds can come back in the reply.

    Zuke's own reporter and run record redact what they emit, but a
    remediation that posts over the network is not going through either of them:
    this is the only thing between such a value and a comment that cannot be
    taken back.

    Masks the same values {@link "./params.ts".parameter} marked secret, so a
    credential the build never declared is not covered — declare it.

interface RemediationResult
  The outcome of one {@link Remediation} attempt.

  retry: boolean
    Re-run the target body after this remediation? `true` asks the executor to
    retry (the remediation changed something — e.g. applied a fix); `false`
    leaves the failure standing (e.g. a diagnose-only remediation that only
    explained the failure).
  summary?: string
    A one-line description of what was diagnosed or done, for diagnostics.

interface RemoteCacheStore
  A content-addressed store for archived target outputs, keyed by
  {@link remoteCacheKey}. Both operations are best-effort from the build's
  point of view: the executor never fails a build because the store is
  unreachable — it just rebuilds and, where it can, re-uploads.

  readonly maxInflatedBytes?: number
    The most an artifact from this store may decompress to, in bytes, before
    {@link restoreOutputs} refuses it. Defaults to 2 GiB; raise it for a target
    whose outputs are genuinely larger, such as a whole SDK. The restore streams
    the inflated archive rather than holding it, so raising the bound does not
    raise its memory use.
  get(key: string): Promise<Uint8Array | null>
    Fetch the archived outputs stored under `key`, or `null` if there are none.
  put(key: string, artifact: Uint8Array): Promise<void>
    Store `artifact` (a gzipped tar of a target's outputs) under `key`.
  getStream?(key: string): Promise<ReadableStream<Uint8Array<ArrayBuffer>> | null>
    {@link RemoteCacheStore.get} as a stream, or `null` if there is nothing
    under `key`: the executor writes it straight to a temporary file and
    restores from there, so a large artifact is never held in memory. A store
    without it is read with `get`.
  putStream?(key: string, artifact: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void>
    {@link RemoteCacheStore.put} from a stream, so the archive is written as
    it is compressed rather than buffered first. A store without it is given
    the whole artifact through `put`.

interface RemoveOptions
  Options for {@link FileTasksApi.remove}.

  recursive?: boolean
    Remove a directory and its contents recursively, like `rm -r`.

interface Renderer
  How the executor renders a build's output. Each method is pure — it returns
  the lines to print rather than writing them — so a custom renderer stays
  unit-testable and the executor keeps control of the output streams.

  targetHeader(style: Style, name: string): string[]
    The banner that opens a target's section (a `::group::` under Actions).
  targetPassFooter(style: Style, name: string, ms: number): string[]
    The footer printed after a target body succeeds.
  targetFailFooter(style: Style, name: string, ms: number, error: unknown): { info: string[]; error: string[]; }
    The footer printed after a target body fails, split into `info` (stdout)
    and `error` (stderr) so the caller can fan the lines out correctly.
  targetDryRunFooter(style: Style, name: string): string[]
    The footer printed for a dry-run target that was never executed.
  summaryBlock(style: Style, reports: TargetReport[], totalMs: number, ok: boolean): string[]
    The end-of-build summary block: the aligned table and closing verdict.
  jobSummaryMarkdown(reports: TargetReport[], totalMs: number, ok: boolean): string
    The GitHub Actions job-summary Markdown mirroring the terminal summary.

interface Reporter
  Sink for executor output, defaulting to the console. Overridable in tests.

  info(line: string): void
    Write an informational line.
  error(line: string): void
    Write an error line.

interface ResolveRegistryOptions
  Inputs {@link resolveBuildRegistry} needs to build the default filesystem registry.

  readEnv: (name: string) => string | undefined
    Reads an environment variable (injectable for tests).
  host: StateHost
    Filesystem effects for the default/env filesystem registry.
  defaultDir: string
    Directory the default filesystem registry writes to (`<root>/.zuke/builds`).
  enableDefault: boolean
    Fall back to the default filesystem registry when nothing else is
    configured. `zuke register` sets this so the command works out of the box.

interface ResolveStateOptions
  Inputs {@link resolveStateStore} needs to build the default filesystem store.

  readEnv: (name: string) => string | undefined
    Reads an environment variable (injectable for tests).
  host: StateHost
    Filesystem effects for the default/env filesystem store.
  defaultDir: string
    Directory the default filesystem store writes to (`<root>/.zuke/runs`).
  enableDefault: boolean
    Fall back to the default filesystem store when nothing else is configured.
    Set when the run opts into durable state (`--state`, or — from a later
    milestone — a durable feature like a lock or a wait).

interface ResumeOptions
  Options for {@link resumeRun}.

  runId: string
    The id of the suspended run to resume.
  stateStore?: StateStore | false
    Durable store the run lives in. Defaults to the same resolution as a normal
    run (explicit → `stateStore()` override → env → `.zuke/runs`); resume always
    needs one.
  signal?: string
    Deliver a signal by this name before resuming (satisfies `externalSignal`).
  data?: JsonValue
    The signal's JSON payload (defaults to `{}`); ignored without {@link signal}.
  params?: Record<string, string>
    Non-secret parameter overrides; the rest come from the record.
  banner?: boolean
    Print the opening banner (see {@link "./executor.ts".ExecuteOptions.banner}).
  color?: boolean
    Force ANSI colour on or off (see {@link "./executor.ts".ExecuteOptions.color}).
  readEnv?: (name: string) => string | undefined
    Reads an environment variable (secrets re-resolve from here).
  actor?: string
    Who to attribute the resumption to (stamped on the run).
  forceGraph?: boolean
    Continue even if the build graph changed since the run was suspended.
  resumeDegraded?: boolean
    Resume even though the record is {@link "./state/types.ts".RunRecord.degraded}
    — a state write was permanently lost, so a target that succeeded may still
    be recorded `running` or `pending`. The resume trusts the record as written,
    which means such a target runs again; passing this accepts that risk,
    on the grounds that the operator — not Zuke — knows whether the target is
    safe to repeat.
  silent?: boolean
    Suppress banner/summary output.
  reporter?: Reporter
    Custom reporter; overrides `silent`.
  plugins?: Plugin[]
    Lifecycle observers for the resumed run. Because a resume keeps the original
    run id, a plugin sees the continuation under the same identity — so an
    exporter's spans join one trace across the suspend/resume boundary.

interface ResumeState
  The continuation state {@link resumeRun} hands to {@link execute} on a resume.

  record: RunRecord
    The run being continued (already transitioned to `running`).
  version: string
    Its current store version, for the writer to continue from.
  done: ReadonlySet<string>
    Names of targets recorded `succeeded` — seeded as done, never re-run.
  lease?: HeldLease
    The lease the resumer took before moving the record out of `suspended`.

    Held by the resumer rather than acquired here, because the record must never
    read `running` in the store without its lease already held — that pairing is
    what tells a sweep the difference between a live run and an abandoned one.

interface ResumeWhenOptions
  Options for {@link resumeWhen}.

  interval?: string | number
    How often `zuke resume --check` should re-evaluate the predicate.

interface RunEvent
  One entry in a run's audit trail: an MCP tool call, who made it, and how it
  ended. Appended (never mutated) so the trail is a chronological record. The
  MCP server records a {@link RunEvent} for every mutating or denied tool call;
  `zuke runs show` prints them.

  at: string
    ISO-8601 time the call was recorded.
  tool: string
    The tool called (e.g. `run:deploy`, `signal_run`).
  actor: string
    Who made the call (a resolved actor; see {@link "./record.ts".resolveActor}).
  outcome: RunEventOutcome
    Whether the call ran, was denied by authorization, or errored.
  args: Record<string, string>
    The call's arguments, redacted — secret values masked, tokens dropped.
  detail?: string
    A short, redacted human detail (e.g. a denial reason), when present.
  roles?: readonly string[]
    The roles the caller held, when the server authenticated them. What makes a
    denial answerable afterwards: the actor and the reason say who was refused
    and by which rule, and this says what they were carrying at the time.
    Absent on a server with no authenticator, which knows of no roles.

interface RunGraphNode
  One entry of a run's graph-shape snapshot.

  name: string
    The target's dotted name.
  dependsOn: string[]
    The dotted names of its direct dependencies.

interface RunInfo
  Run identity passed to a plugin's lifecycle hooks, so an observer can group a
  run's events (e.g. under one trace id) — stable across a suspend/resume
  boundary, since a resumed run keeps the original id.

  readonly runId: string
    The run id, stable for every target in the run (and across a resume).
  readonly dryRun: boolean
    True when the run is a dry run (no target body executes).

interface RunInitiator
  Who asked for a run, stamped once when it is created and never rewritten.

  Distinct from {@link RunRecord.actor}, which every resume overwrites with
  whoever picked the run up — so on a run that suspended and was resumed by a
  sweep, `actor` is the sweep's service account and this is still the engineer
  who started it. That is the subject a run-scoped authorization rule means by
  "whoever started this run", and the difference a notification needs to tell a
  person's deploy from a scheduler's.

  actor: string
    Who asked for the run, resolved once at creation.
  kind: ActorKind
    Whether a person or a machine asked. Stated, never inferred from the actor.
  at: string
    ISO-8601 time this attribution was fixed. The run's `createdAt` for a run
    stamped at creation, and the original run's `createdAt` for one backfilled
    when a resume was about to overwrite the evidence — so it dates the
    attribution, not the write that recorded it.

interface RunLock
  One run-held lock on a {@link RunRecord}: the key, the store's ownership
  token for it, the TTL it is renewed with, and the target that took it.

  key: string
    The lock key, as it was acquired.
  token: string
    The store's ownership token, which renewal and release present.
  ttlMs: number
    The TTL, in milliseconds, the lock is renewed with.
  target: string
    The dotted name of the target whose `.lock(...)` took it.

interface RunOptions
  Options for {@link run}.

  args?: string[]
    Command-line arguments. Defaults to the arguments the process was started with.
  plugins?: Plugin[]
    Lifecycle observers to run alongside the build's own hooks.
  renderer?: Renderer
    Renderer for the per-target banners and end-of-build summary. Defaults to
    Zuke's built-in look; inject `consoleRenderer` from `@zuke/console` (or a
    custom {@link Renderer}) to restyle a build's output.

interface RunPlan
  The resolved shape of this run: the class-field targets it plans, in order,
  and the dependencies between them.

  This describes the plan, not the outcome. A target is in the plan because
  the graph put it there; it may still be skipped by a condition, by
  `--affected`, or by an operator's forced outcome, and a run that fails early
  never reaches its later targets at all. Ask {@link RunPlan.includes} what the
  run set out to do, and `ctx.outcomeOf(...)` what actually became of a target
  once it settled.

  Two things the plan is not.

  It is not every target that will appear in the run record. A `.forEach()`
  fan-out expands into its sub-targets while the run executes, long after the
  graph is planned, so `fan[us].prep` has an outcome and a summary row but is
  absent from the plan — only the `fan` target that produced it is in
  there. For a fan-out, `outcomeOf` sees more than `includes` does.

  It is not a promise that holds across processes. The plan is the graph as
  this process resolved it, and it is fixed for the whole of this process: two
  bodies, and both evaluations of a condition, always agree. A second process —
  a resume, or a `zuke cancel` running compensations — re-resolves the graph
  from the build class it was given, so it can legitimately differ: the class
  may have changed since the run was suspended (which is what `--force-graph`
  is for), and a lazy `orderWith` provider may answer differently or, if it is
  unreachable, be degraded to the base topological order.

  readonly targets: readonly string[]
    Every planned target's dotted name, in the run's deterministic execution
    order.

    The build summary can list more rows than this: a `.forEach()` fan-out's
    sub-targets are created during execution and get their own rows, but are
    not part of the planned graph.
  includes(target: string): boolean
    Whether `target` is part of this run's planned set.

    The question a body asks to decide whether its work is needed by something
    else in the run — "am I building for a `deploy` that was actually asked
    for?". An unknown name is `false`, never an error, so probing for an
    optional target does not need a guard.
  dependenciesOf(target: string): readonly string[]
    The targets that must complete before `target` may start: everything the
    planner treats as a predecessor — declared `dependsOn` dependencies, the
    targets this one `triggers`, and the soft `before`/`after`, `extraEdges`
    and `orderWith` edges that apply within this run's set.

    Empty for a target with no predecessors and for a name that is not in
    the plan — use {@link RunPlan.includes} to tell those apart.

interface RunQuery
  Filters for {@link "./store.ts".StateStore.listRuns}; all fields are optional.

  status?: RunStatus
    Keep only runs with this status.
  target?: string
    Keep only runs whose graph contains a target with this dotted name.
  since?: string
    Keep only runs created at or after this ISO-8601 timestamp.
  limit?: number
    Return at most this many runs (the newest, since listing is newest-first).
    Applied server-side so a large store stays listable; `0` returns none.

interface RunRecord
  A versioned snapshot of one run. Persisted as JSON; a store's opaque
  `version` (an ETag / content hash) drives compare-and-swap writes.

  id: string
    Unique run ID (matches {@link "../target.ts".TargetContext} `runId`).
  build: string
    The build class name.
  buildId?: string
    Which build instance this run belongs to — `ZUKE_BUILD_ID`, else
    `GITHUB_REPOSITORY`, resolved once at creation. Absent when neither was set
    (and on every record written before this field existed).

    The class name above cannot identify a build: a `zuke.ts` templated across
    a dozen services shares its name, its target names and its graph shape, so
    every shape-based check passes and one service's recovery sweep would drive
    another's runs with its own target bodies. This is what a recovery path
    compares; see {@link "../ownership.ts"}.
  rootTarget: string
    The dotted name of the requested (root) target.
  status: RunStatus
    The run's lifecycle status.
  actor: string
    The run's last writer (resolved from `--actor`, `ZUKE_ACTOR`, or CI
    env). Every resume overwrites it with whoever picked the run up, so it
    answers "who touched this most recently", not "whose run is this" — see
    {@link RunRecord.initiator} for that.
  initiator?: RunInitiator
    Who asked for the run, stamped once at creation and immutable thereafter.

    Absent on a record written before this field existed; such a record's
    {@link RunRecord.actor} is the closest answer available, and is exactly the
    right one on a run that was never resumed.
  overrides?: Record<string, TargetOverride>
    Operator-forced target outcomes, keyed by dotted target name (see
    {@link TargetOverride}). Absent until something is forced.

    Read when the executor reaches the target, so an override lands for any
    target the run has not started yet — in practice on the next resume, since
    that is the process that loads the record after the force was written.
  createdAt: string
    ISO-8601 timestamp when the run was created.
  updatedAt: string
    ISO-8601 timestamp of the last write.
  graph: RunGraphNode[]
    The graph shape the run planned, in declaration order.
  params: Record<string, string>
    Resolved parameter values, keyed by name. Secrets are always omitted.

    The values the run was launched with, and they are not rewritten. A
    resume may supply different ones, in which case the run executes under two
    sets and this field cannot hold both — so it keeps the launch's, which is
    what the targets that ran before the suspension used, and what a
    cancellation resolves each compensation body from. A resume that changed
    anything records it in {@link RunRecord.events} instead.
  targets: Record<string, TargetRunState>
    Per-target progress, keyed by dotted target name.
  signals: Record<string, SignalRecord>
    External signals received so far, keyed by name (see `.waitsFor(...)`).
  events: RunEvent[]
    Append-only audit trail of MCP tool calls against this run (see {@link RunEvent}).
  degraded?: boolean
    True when at least one state write for this run was permanently lost —
    a conflicting write from another process could not be re-applied within the
    writer's retry budget. Writes are best-effort, so the run itself carried on;
    the flag is how a later reader learns that a transition which really
    happened may be missing from the record. In particular a target that
    succeeded can still be recorded `running` or `pending`, so a resume would
    re-run it — which is why a resume refuses a degraded record unless
    `--resume-degraded` overrides it (see
    {@link "../resume.ts".ResumeOptions.resumeDegraded}) — and why a
    cancellation compensates every target whose success the record cannot rule
    out, rather than only those recorded `succeeded` (see
    {@link "../cancel.ts".runCompensations}).

    It is set by the writer when it loses a write and persisted by the next
    write that lands — the failing one, by definition, could not carry it. A
    drop that leaves the mutation in memory for a later write to re-persist does
    not set it. Absent (or `false`) means no write is known to be missing.
  deadlineAt?: string
    ISO-8601 wall-clock deadline for the whole run, stamped once at creation
    from `Build.deadline()`. Absent when the build sets none.

    A budget for running, not for existing. A run parked at an approval gate
    is not spending it — its budget there is the wait's own timeout — so only a
    sweep over `running` runs consults this.
  intendedTerminal?: RunStatus
    The terminal status the process that moved this run to `cancelling` means
    to leave it in. Absent means `cancelled`, which is what an ordinary
    `zuke cancel` intends and what every record written before this field
    existed meant.

    Recorded rather than inferred, because the settlement can be finished by a
    different process than the one that began it: a canceller that crashes
    leaves the run `cancelling`, and whoever recovers it has no other way to
    know whether an operator was cancelling the run or a sweep was failing an
    abandoned one.
  locks?: RunLock[]
    The run-held locks this run owns (see
    {@link "../target.ts".LockSettings.holdForRun}), in acquisition order.
    Absent when it holds none, and removed when the run settles.

    Recorded so the lock outlives the process that took it: a resumed process
    renews each one with its token, and whatever settles the run — the executor,
    `zuke cancel`, a timed-out wait, a reaping sweep — releases them. The token
    proves ownership of the lock to the state store, so it is masked wherever a
    record is shown — `zuke runs show` and the MCP `show_run` tool — as a lock
    listing never includes it either.

interface RunSummary
  A compact run listing row, returned by {@link "./store.ts".StateStore.listRuns}.

  id: string
    The run ID.
  build: string
    The build class name.
  rootTarget: string
    The dotted name of the requested (root) target.
  status: RunStatus
    The run's lifecycle status.
  actor: string
    The run's last writer (see {@link RunRecord.actor}).
  initiator?: RunInitiator
    Who asked for the run (see {@link RunRecord.initiator}). Absent on a record
    written before the field existed, and from a store that does not project
    it — {@link RunSummary.actor} is the fallback in both cases.
  createdAt: string
    ISO-8601 creation timestamp.
  updatedAt: string
    ISO-8601 timestamp of the last write.

interface RunningService
  A started service the executor holds until it tears it down.

  readonly name: string
    The service's target name, for diagnostics.
  stop(): Promise<void>
    Stop the service; never rejects (failures are the registry's concern).

interface RuntimeFacts
  What is known about the runtime the process is running on.

  name: "deno" | "node"
    The runtime's name, as a person would type it.
  version: string
    Its version, e.g. `2.8.3`.
  typescript: string | undefined
    The TypeScript version it bundles, where it says.
  standalone: boolean
    Whether the process is a compiled binary with the runtime inside it,
    and not the runtime started on a script.

interface RuntimeTasksApi
  The shape of {@link RuntimeTasks}.

  facts(): RuntimeFacts
    Which runtime this is, its version, and whether it is a compiled binary.
  os(): HostOs
    The operating system, by the names Deno uses: `windows`, `darwin`, …
  execPath(): string
    The path of the executable running this process.
  mainModule(): string
    The URL of the module the process was started on.
  args(): string[]
    The arguments the process was started with, after the module.
  userId(): number | null
    The id of the user this process runs as, or `null` on Windows.
  arch(): string
    The CPU architecture: `x86_64` or `aarch64`, by the names Deno uses, on
    every runtime. Any other CPU is named as the runtime's `process.arch`
    reports it.
  cwd(): string
    The process's current working directory.
  chdir(path: PathLike): void
    Make `path` the process's working directory.
  isTerminal(stream: StandardStream): boolean
    Whether `stream` is connected to a terminal.
  confirm(question: string): boolean
    Ask `question` with a ` [y/N]` hint and return whether the answer was `y`
    or `yes` (any case). Anything else, and the end of input, is `false`. When
    stdin is not a terminal nothing is asked and the answer is `false`, on
    every runtime, so piped input is never taken as consent. The question is
    shown as given.
  prompt(message: string): string | null
    Show `message` and return the line typed in answer, without its line
    break; `null` when stdin ends first. When stdin is not a terminal nothing
    is shown or read and the answer is `null`, on every runtime, so a piped or
    closed stdin never blocks and is never taken as an answer. Works on Node,
    which has no global `prompt`, as well as Deno. The message is shown as
    given.
  exit(code: number): never
    End the process with exit `code`.

    @throws {RangeError}
        when `code` is not an integer.

interface S3CacheStoreOptions
  Configuration for an {@link S3CacheStore}.

  url: string
    The bucket URL keys are appended to, with any prefix:
    `https://my-bucket.s3.eu-west-1.amazonaws.com/zuke-cache` on AWS, or
    `https://<account>.r2.cloudflarestorage.com/my-bucket` (path-style) on
    R2, MinIO and the like.
  region: string
    The signing region: the bucket's on AWS, `auto` on R2.
  credentials: AwsCredentials
    The access key the requests are signed with.
  fetch?: typeof fetch
    The `fetch` implementation; defaults to the global. Overridable for tests.
  now?: () => number
    The clock the signatures are dated by (epoch ms); defaults to `Date.now`.
  maxArtifactBytes?: number
    The most a fetched artifact may weigh on the wire, in bytes, before it is
    refused. Defaults to 512 MiB — see
    {@link "./remote_cache.ts".HttpCacheStoreOptions.maxArtifactBytes}.
  maxInflatedBytes?: number
    The most a fetched artifact may decompress to, in bytes — see
    {@link RemoteCacheStore.maxInflatedBytes}. Defaults to 2 GiB.

interface ScheduleEntry
  A scheduled trigger: a 5-field cron expression in an optional IANA timezone.

  cron: string
    A standard 5-field cron expression (`minute hour day-of-month month day-of-week`).
  tz?: string
    An IANA timezone (e.g. `Europe/Sofia`) the `cron` is expressed in. Omitted
    (or `UTC`) means the cron is already UTC and is emitted verbatim.

interface SecretSource
  A provider that resolves a secret's value on demand. Built by
  {@link execSecret} or {@link fileSecret} and attached to a parameter with
  `.from(source)`; the framework calls {@link SecretSource.resolve} during
  parameter resolution.

  resolve(): Promise<string>
    Produce the secret value, or throw {@link SecretError} on failure.

interface ServiceHandle
  A running service — whatever {@link ServiceBuilder.start} returns. Its
  {@link ServiceHandle.stop} tears it down; a {@link
  https://jsr.io/@zuke/core SpawnedProcess} is one, so
  `.start(() => $\`…`.spawn())` needs no explicit stop.

  stop(): void | Promise<void>
    Terminate the service. Called on teardown unless `.stop()` overrides it.

interface SignalRecord
  A payload received for an external signal (see {@link RunRecord.signals}).

  data: JsonValue
    The signal's JSON payload (`{}` when none was sent).
  receivedAt: string
    ISO-8601 timestamp when the signal was recorded.

interface StateHost
  Injected filesystem effects for {@link "./fs_store.ts".FileSystemStateStore},
  so it stays unit-testable. The default implementation is
  {@link defaultStateHost}.

  readText(path: string): Promise<string | null>
    File contents, or `null` when the file does not exist.
  writeText(path: string, content: string): Promise<void>
    Write a file's contents, creating parent directories as needed.
  rename(from: string, to: string): Promise<void>
    Rename a file (used to publish a temp file atomically).
  createExclusive(path: string): Promise<boolean>
    Create `path` exclusively: resolve `true` if it was created, `false` if it
    already existed. Used as an atomic lock marker.
  remove(path: string): Promise<void>
    Remove a file; a missing file is not an error.
  listDir(path: string): Promise<string[]>
    The entry names in a directory, or `[]` when the directory is absent.
  mkdirp(path: string): Promise<void>
    Create a directory and any missing parents.
  now(): number
    The current time in epoch milliseconds — the clock for lock expiry (injectable for tests).

interface StateStore
  Pluggable persistence for run records. `version` is an opaque token (an ETag
  or content hash) used for optimistic concurrency: a write only lands if the
  stored version still matches the one the writer last read, so two writers
  racing at the same version cannot both win.

  getRun(id: string): Promise<{ record: RunRecord; version: string; } | null>
    Fetch a run and its current version, or `null` if it does not exist.
  putRun(record: RunRecord, expectedVersion: string | null): Promise<PutResult>
    Write `record` only if the stored version equals `expectedVersion` (`null`
    meaning "must not exist yet"). Returns the new version, or a conflict when
    the stored version has moved on — the caller re-reads and retries.
  listRuns(query: RunQuery): Promise<RunSummary[]>
    List runs matching `query`, newest first (by `createdAt`, then `id`).
  deleteRun(id: string): Promise<void>
    Delete a run permanently. A missing run is not an error (delete is
    idempotent). Backs `zuke runs prune`; on the HTTP backend this maps to a
    `DELETE /runs/:id` a server may leave unimplemented (retention there is the
    server's job — see `docs/state-api.md`).
  acquireLock(key: string, holder: LockHolder, ttlMs: number): Promise<LockResult>
    Atomically acquire the lock `key` for `holder`, expiring after `ttlMs`. An
    expired lock is taken over. Returns a `token` on success, or the current
    holder when the lock is live.
  renewLock(key: string, token: string, ttlMs: number): Promise<boolean>
    Extend the lock `key` held under `token` by another `ttlMs`. Returns `false`
    if the token no longer owns it (expired and taken over), so a heartbeat can
    detect a lost lock.
  releaseLock(key: string, token: string): Promise<void>
    Release the lock `key` if still held under `token`; a no-op otherwise.
  listLocks?(): Promise<HeldLockEntry[]>
    Every lock currently held, keyed and ordered by key — the read-only answer
    to "who holds this, and until when?". Expired records are not held locks
    and are left out: reporting one as held is the failure this exists to
    prevent.

    Optional, so a store implemented outside this repository does not break by
    not having one. A caller that needs the listing rather than an empty result
    should go through {@link listStoreLocks}, which fails with a message naming
    the backend instead of pretending the store holds nothing.

interface StreamTasksApi
  The shape of {@link StreamTasks}.

  toFile(path: PathLike, data: ReadableStream<Uint8Array>, configure?: Configure<WriteSettings>): Promise<void>
    Write everything `data` carries to the file at `path`, as `configure`
    says: replacing it unless `createNew`, in which case nothing is read from
    a stream whose path is taken. A stream that fails leaves the file with
    what had arrived, and the failure is thrown.

    ```ts
    await StreamTasks.toFile("app.zip", response.body, (s) => s.createNew());
    ```

interface SummaryEntry
  One rendered `key: value` note on a target's summary row.

  readonly key: string
    The note's label, as reported (whitespace collapsed to one line).
  readonly value: string
    The note's value, rendered as text (whitespace collapsed to one line).

interface SymlinkOptions
  Options for {@link FileTasksApi.symlink}.

  force?: boolean
    Replace an existing entry at the link path, the way `ln -sfn` does
    (default `false`, which throws an `AlreadyExists` as `Deno.symlink` does).

    The replacement is atomic: the new link is created under a sibling temp
    name and renamed over the path, so a concurrent reader sees either the old
    entry or the new link and never a missing path. A directory at the
    path is never replaced — the rename refuses it, empty or not — so forcing
    a link cannot cost a caller a directory.
  type?: "file" | "dir"
    What the link points at: `"file"` or `"dir"`. Windows needs the
    distinction and ignores nothing else; POSIX ignores the option entirely.
    Pass `"dir"` when linking a directory, or the link is unusable on Windows.

interface TarEntry
  A single entry within a tar archive — a regular file or a symbolic link.

  name: string
    The entry's path inside the archive.
  data: Uint8Array
    The file contents (empty for a symlink entry).
  linkname?: string
    For a symbolic-link entry, its target; absent for a regular file. Node's release tarballs, for one, ship `bin/npm`/`bin/npx` as symlinks
    into `lib/node_modules`, so extracting a runtime tree must preserve them.
  mode?: number
    A regular file's permission bits, written into its header: `0o755` for an
    executable, so a binary shipped in the archive runs once extracted. The
    extractors apply them on POSIX, always owner-readable and -writable and
    never group- or world-writable.
    Defaults to `0o644`. Ignored for a symlink entry, which is always
    `0o777`.

interface TargetContext
  The context passed to every target body. Optional to receive — an existing
  zero-argument `.executes(() => …)` stays valid, since a zero-argument
  function is assignable to this one-parameter type — but a body that wants the
  run's identity, a cancellation signal, or durable per-target state reads them
  here.

  readonly runId: string
    Unique ID of this run, stable for every target in the run.
  readonly initiator?: RunInitiator
    Who asked for this run — stamped once when the run was created, and
    unchanged by any later resume, so it still names the engineer who started a
    deploy that a sweep has since picked up several times.

    Absent when the run has no durable record to have stamped one (no state
    store), and on a record written before the field existed.
  readonly target: string
    Dotted name of the executing target.
  readonly signal: AbortSignal
    Aborted when the run is cancelled (see {@link "./executor.ts".ExecuteOptions}
    `signal`). Pass it to a shell command's `.signal()` to have that command
    terminated on cancellation; the executor also applies it as the shell's
    ambient default, so a plain `$` in the body is terminated too.
  readonly state: TargetStateHandle
    Durable per-target metadata. Persisted to the run's state store when one is
    configured (see {@link "./state/store.ts".StateStore}), and an in-memory
    no-op otherwise. The carrier for state that must survive across a
    suspend/resume boundary — do not put secrets in it.
  readonly signals: ReadonlyMap<string, SignalRecord>
    Payloads of the external signals received so far, keyed by name (see
    `.waitsFor(...)` and {@link "./wait.ts".externalSignal}). Empty until a
    signal is delivered by `zuke resume <id> --signal <name>`.
  readonly dryRun: boolean
    True when the run is a dry run (bodies do not execute under a dry run).
  stateOf(target: string): TargetStateHandle
    The durable state handle of another target in this run — the seam a body
    reads a dependency's published metadata through (e.g. the result a
    `.waitsFor(githubWorkflow(...))` gate recorded to its state). `stateOf(this target)` is equivalent to {@link state}. It reads the run's current
    record, so it sees writes a dependency made earlier in the run — including
    across a suspend/resume, since the record is durable.
  outcomeOf(target: string): TargetOutcomeView | undefined
    What another target in this run did, or `undefined` if it has no outcome
    yet — it has not run, or is running now.

    The seam for a target that must decide on the run's results rather than
    merely follow them: an aggregate gate reporting one verdict for a fan of
    checks, some of which are allowed to fail. `.dependsOn(...)` alone cannot
    express that, because a failed dependency never lets its dependents run;
    pair this with `.always()` and `.proceedAfterFailure()` on the checks.

    It reads what this run has settled so far, whichever process settled it:
    outcomes from a previous process come back after a resume, because they
    are in the durable record. A sibling running concurrently has no
    outcome yet — depend on what you intend to read.
  outcomes(): ReadonlyMap<string, TargetOutcomeView>
    Every outcome this run has settled so far, keyed by dotted target name — a
    snapshot, not a live view. Targets that have not settled are absent rather
    than present with a placeholder status.
  plan(): RunPlan
    The resolved shape of this run — which targets it plans, and how they
    relate. The seam for a body whose work depends on what else was asked
    for: a build that signs its artifact only when `deploy` is in the run.

    Reports the plan, not the outcome — see {@link "./run_plan.ts".RunPlan}.
  reportSummary(pairs: SummaryPairs): void
    Report `key: value` notes into this target's row of the end-of-build
    summary — where a count or a version belongs once the body is done:

    ```text
    test        Succeeded    8.1s  // Tests: 837 · Passed: 837 · Failed: 0
    ```

    Notes accumulate across calls, and reporting a key again replaces its
    value in place. Each key and value is rendered on one line (whitespace
    collapsed, control sequences removed). Library code with no context in
    hand — a tool wrapper reporting the counts its tool printed — reports
    through the ambient {@link "./summary_note.ts".reportSummary}, and those
    notes land in the same row. A failed target keeps its notes:
    a red `test` row still says how many failed. A compensation (see
    {@link TargetBuilder.onCancel}) has no row, so its calls are dropped.

interface TargetOutcomeView
  What another target in this run did, as {@link TargetContext.outcomeOf}
  reports it.

  The status is the record's vocabulary, not the summary's: a target whose
  body ran and one served from the cache both read `"succeeded"`, because that
  is the distinction the durable record keeps. A body branching on this wants
  "did it work", which both answer the same way.

  readonly status: TargetRunStatus
    The target's status: `succeeded`, `failed`, `skipped`, `waiting`, …
  readonly error?: string
    The failure's message, when it failed. Redacted like every stored string.
  readonly startedAt?: string
    When it started, ISO-8601, if it did.
  readonly endedAt?: string
    When it settled, ISO-8601, if it has.
  readonly summary?: readonly SummaryEntry[]
    The notes it reported into its row of the build summary (see
    {@link TargetContext.reportSummary}), when it reported any — so an
    aggregating target can read a dependency's test counts, not only its
    verdict. Durable: present after a resume too.

interface TargetOverride
  An operator's decision to settle a target without running it — recorded on
  the run so the executor honours it and the trail says who decided.

  Two shapes of intervention, both of which a build cannot express itself:
  `skipped` takes a step off the plan that cannot succeed, and `succeeded`
  marks one that a person completed by hand. Dependents proceed either way; the
  difference is what a later cancellation compensates, since only the second
  asserts that the target's effects exist.

  outcome: ForcedOutcome
    What the target settles to when the executor reaches it.
  actor: string
    Who forced it (a resolved actor).
  at: string
    ISO-8601 time the override was recorded.
  reason?: string
    Why, when the operator gave a reason.

interface TargetReport
  One row of the end-of-build summary.

  name: string
    The target's name.
  status: TargetStatus
    The target's terminal status.
  ms: number
    The target's wall-clock duration in milliseconds.
  summary?: SummaryEntry[]
    The notes the target reported into its row (see
    {@link "./target.ts".TargetContext.reportSummary}) — present only when it
    reported at least one, so a note-less row stays `{ name, status, ms }`.

interface TargetRunState
  The recorded progress of a single target.

  status: TargetRunStatus
    The target's current status within the run.
  meta: Record<string, JsonValue>
    Durable metadata written via {@link "../target.ts".TargetStateHandle}.
  startedAt?: string
    ISO-8601 timestamp when the body started, if it has.
  endedAt?: string
    ISO-8601 timestamp when the target settled, if it has.
  error?: string
    The failure message when `status` is `failed`.
  waitingFor?: WaitState
    The pending wait when `status` is `waiting` (set by `.waitsFor(...)`).
  effects?: Record<string, EffectState>
    The declared effects of this target, keyed by effect name — present only
    once at least one has been armed.
  summary?: SummaryEntry[]
    The notes the target reported into its row of the build summary (see
    {@link "../target.ts".TargetContext.reportSummary}), in the order they
    were first reported — present only when it reported at least one, and
    redacted like every other stored string. What lets `zuke runs show` and
    `ctx.outcomeOf` say a target ran 4094 tests, not only that it succeeded.

interface TargetStateHandle
  A target's durable, per-target metadata, surfaced on {@link TargetContext} as
  `state`. Writes are persisted to the run's state store (see
  {@link "./state/store.ts".StateStore}) and are visible to later runs — e.g. a
  resuming process reading what a suspended target recorded. When no store is
  configured, the handle is an in-memory no-op scoped to the current run.

  Never store a secret here — state is persisted in plain JSON and read
  back by later runs and by `zuke runs show`.

  set(patch: Record<string, JsonValue>): Promise<void>
    Merge a JSON patch into this target's persisted metadata (awaits the write).
  trySet(patch: Record<string, JsonValue>): Promise<boolean>
    {@link set}, reporting whether the patch was recorded: `true` when it
    reached the store, `false` when the write was dropped.

    A write can be dropped — conflicted away for good, or refused by a store
    that errored — and {@link set} resolves the same either way, so a body
    that needs the value to be durable cannot tell. This is the seam for the
    cases that do need to know: before an irreversible step that depends on
    the value, or before handing a compensation something it will have to read
    back.

    Do not read `false` as "it may still land": a dropped write is sometimes
    re-persisted by a later one, but nothing guarantees it, so treat `false`
    as not recorded. A dropped write also warns, and one that is definitely
    unrecoverable marks the run {@link "./state/types.ts".RunRecord.degraded}
    so a later resume knows the record is missing something.

    A handle with nothing durable behind it always answers `true` — a build
    with no state store, and a compensation, whose state is in-memory by
    design. Nothing is persisted, but nothing is dropped either.
  get(): Record<string, JsonValue>
    Read this target's persisted metadata (from prior attempts/runs too).

interface TargetTiming
  Timing for a settled target, passed to {@link Plugin.onTargetEnd}.

  readonly runId: string
    The run id (see {@link RunInfo}).
  readonly durationMs: number
    The target's wall-clock duration in milliseconds (0 for skipped/cached).

interface TestCounts
  The counts a test run produced — the one shape every test-runner wrapper
  maps its runner's own summary line onto, so `DenoTasks.test`,
  `VitestTasks.run`, `JestTasks.run` and the rest all put the same labels on
  their rows. `passed` and `failed` are always known; the rest are the
  optional categories a runner may or may not have, left out when it has none.

  readonly passed: number
    Tests that passed.
  readonly failed: number
    Tests that failed.
  readonly skipped?: number
    Tests the run selected but did not execute: skipped, ignored, pending.
  readonly todo?: number
    Tests marked as still to be written.
  readonly flaky?: number
    Tests that failed and then passed on a retry (Playwright's "flaky").

interface ToolTasksApi
  The task surface of {@link ToolTasks}.

  install(configure: Configure<ToolInstallSettings>): Promise<AbsolutePath>
    Install a single release tool, configured through a
    {@link ToolInstallSettings} lambda, and resolve to its installed path.
    Defaults the install directory to `.zuke/tools`.
  installTree(configure: Configure<ToolInstallSettings>): Promise<AbsolutePath>
    Install a multi-file runtime tree (Node.js, a JDK, …) from one archive,
    configured through a {@link ToolInstallSettings} lambda, and resolve to the
    extracted tree's root {@link AbsolutePath}. Because that path is callable,
    `root("bin", "node")` is a binary and `root("bin")` a directory to put on
    `PATH`. Use `.strip(...)` and `.bins(...)`; defaults the install directory to
    `.zuke/tools`. See {@link installTree}; group several with
    {@link Toolchain.tree}.
  npm(spec: NpmToolSpec, options?: InstallNpmToolOptions): Promise<AbsolutePath>
    Provision a single npm-registry package as a version-pinned, cached tool and
    resolve to its installed bin path. Defaults the install root to
    `.zuke/tools`. See {@link installNpmTool}; group several with
    {@link Toolchain.npm}.

interface ToolchainInstallOptions
  Options for {@link Toolchain.install}.

  destDir?: PathLike
    Where tools without their own `destDir` install. Defaults to `.zuke/tools`.
  download?: DownloadFn
    The download implementation for every release tool (defaults per {@link installRelease}).
  npmRun?: NpmRunner
    The npm-install runner for npm-package tools (defaults to the ambient `npm`; a test seam).

interface Validation
  A check plugged into a target with {@link TargetBuilder.validateBefore} or
  {@link TargetBuilder.validateAfter}. The target decides when it runs; the
  validation decides what it checks. Throw from {@link Validation.validate} to
  fail the target (and break the build). Implemented, for example, by the AI
  reviewers in `@zuke/ai`, but any object with a `validate` method qualifies.

  name?: string
    A name for diagnostics (optional).
  validate(context: ValidationContext): void | Promise<void>
    Run the check; throw to fail the target. May be async.
  preflight?(context: ValidationContext): void | Promise<void>
    Decide whether the run may happen at all — called once per run, for every
    validation in the plan, before any target starts, its dependencies
    included. Throw to refuse the run: nothing executes, and no run record is
    opened. Optional; most validations have nothing to decide this early. It
    is the seam for a check that must stand in front of everything, such as
    who may start a comment-triggered run. `zuke <target> --preflight` runs
    only this phase. Skipped by a dry run, which executes nothing to guard.

interface ValidationContext
  Context passed to a {@link Validation} when it runs.

  target: string
    The name of the target the validation is attached to.
  signal?: AbortSignal
    Set only for a `.validateDuring(...)` check: aborted when the target ends
    or the run is cancelled, so a check that waits on the network — a metrics
    query, a health probe — should pass it on (`fetch(url, { signal })`). A
    `$` command the check runs is bound to it already.
  runId?: string
    The identity of the run the validation belongs to — the same id the run
    record and `zuke runs` show, kept across a resume. Lets validations that
    coordinate with each other (the `@zuke/ai` reviewers sharing their
    reactions on a pull request) scope that to one run, even in a process
    that executes several, such as `zuke mcp`. Set by the scheduler; absent
    when a caller drives `validate(...)` directly.
  peers?: readonly Validation[]
    The validations attached beside this one: the whole list it was given in
    — one `.validateBefore(...)` or `.validateAfter(...)` — in the order they
    run, itself included. Lets validations that publish together find each
    other without the build wiring them up: the `@zuke/ai` reviewers of one
    target post one combined pull-request comment rather than one each, and
    the last of them is the one that knows it is last. Set by the scheduler
    for the before and after lists; absent for a `.validateDuring(...)` check
    and when a caller drives `validate(...)` directly, where a validation
    acts alone.
  redact(text: string): string
    Mask every resolved `secret` parameter in `text`.

    A validation that publishes anywhere — a pull-request comment, a review
    thread, a job summary, a file it writes — has to run its output through
    this first. What it is publishing is typically a model's assessment of a
    diff, or of a failure, and the prompt behind it carries the command output
    that a secret the build holds can appear in; the secret then comes back in
    the reply.

    Handed over rather than left for the validation to find, for the same
    reason {@link RemediationContext.redact} is: the validation that most needs
    it lives in another package and cannot reach core's internals. Zuke's own
    reporter and run record redact what they emit, but a validation that
    posts over the network goes through neither.

    Masks the same values {@link "./params.ts".parameter} marked secret, so a
    credential the build never declared is not covered — declare it.

interface WaitContext
  The durable context a {@link WaitTrigger} may use while deciding whether its
  event has occurred. Its {@link WaitContext.state} handle is the awaiting
  target's persisted metadata — it survives a suspend/resume, even across
  processes — so a stateful trigger (e.g. "dispatch a GitHub workflow, then poll
  it") can remember what it started and hand a result to the target's body. The
  built-in triggers ignore it.

  readonly state: TargetStateHandle
    The awaiting target's durable state handle (the same one its body receives
    as `ctx.state`). Reads and writes here persist with the run and are visible
    to a later resume in another process.
  readonly runId: string
    The run id — stable across a resume, so a natural correlation key.
  readonly target: string
    The awaiting target's dotted name.

interface WaitState
  The pending wait recorded on a suspended target (see {@link TargetRunState.waitingFor}).

  trigger: string
    A human-readable descriptor of what is awaited (e.g. `signal:approved`).
  deadline?: string
    ISO-8601 deadline after which {@link onTimeout} applies, if a timeout was set.
  onTimeout: WaitDisposition
    What happens when the deadline passes.

interface WaitTrigger
  Decides whether the event a target waits for has occurred. `descriptor` is a
  short, JSON-safe label recorded on the suspended target; `isSatisfied` is
  evaluated against the run's received signals (and a durable {@link
  WaitContext}) when the target is reached and again on each resume attempt.

  readonly descriptor: string
    A short label recorded on the wait (e.g. `signal:approved`).
  readonly pollIntervalMs?: number
    Poll interval hint (ms) for predicate triggers driven by `zuke resume --check`.
  isSatisfied(signals: ReadonlyMap<string, SignalRecord>, context: WaitContext): boolean | Promise<boolean>
    Whether the awaited event has occurred, given the run's received signals
    and a durable {@link WaitContext}. The context lets a trigger persist
    correlation state across a suspend/resume; a trigger that only inspects
    signals may ignore it (fewer parameters stay assignable).

type ActorKind = "human" | "service"
  Whether a person or a machine asked for a run (see {@link RunInitiator}).

type AnnouncementLevel = "success" | "failure" | "warning" | "info"
  The outcome an announcement conveys. It drives the accent colour and the icon
  prepended to the message; defaults to `"info"`.

type Architecture = "x86_64" | "aarch64"
  The CPU architectures Zuke recognises.

type ArchiveFormat = "tar.gz" | "tar.xz" | "zip"
  A packed download format, unpacked after the checksum is verified.

type BuildLocation = { kind: "module"; module: string; runtime?: BuildRuntime; cwd: string; repo?: string; } | { kind: "command"; command: string[]; cwd: string; repo?: string; }
  Where a registered build lives, so a runner can launch it. Two forms: a
  `module` (the entry file its runtime executes — the form `zuke register`
  writes) or an explicit `command` (a launch argv, for a build fronted by a
  wrapper script). Both carry the working directory and, in CI, the repository.

type BuildRuntime = "deno" | "node"
  The runtimes a registered {@link BuildLocation} module can launch on.

type ChallengeError = "invalid_token" | "insufficient_scope"
  How a bearer challenge names the failure, when there is one to name.

type ChangedFilesFn = (base: string) => Promise<string[]>
  Lists the files changed since `base` (a git revision), each path relative to
  the repository root. The seam behind {@link ExecuteOptions.affected}; defaults
  to {@link gitChangedFiles} and is overridable so the affected plan can be
  tested without a real git repository.

type CiHost = "github" | "gitlab" | "azure" | "bitbucket" | "local"
  The CI host a build is running on, or `"local"` when not on CI. The names
  match {@link CiProvider} so they compose with CI generation and per-host
  integrations (e.g. posting a review to the right pull-request API).

type CiInvokes = TargetBuilder | CiInvocation
  A target to invoke, bare when the derived job needs no adjustment.

type CiMatrixAxes = Record<string, Array<string | number>>
  A matrix's independent axes: each key fans out over its values.

type CiMatrixRow = Record<string, string | number>
  One matrix combination, as an `include` or `exclude` entry spells it:
  `{ node: "26", os: "macos-latest" }`.

type CiPathFilter = { paths: string[]; pathsIgnore?: never; } | { pathsIgnore: string[]; paths?: never; }
  Narrow a trigger to the changed files that matter: run only when a changed
  file matches one of `paths`, or skip when every changed file matches one of
  `pathsIgnore`. Exactly one of the two, as GitHub requires; the patterns are
  passed through in the provider's own glob syntax.

  Mind required status checks: a workflow the filter skips never reports, so a
  check it would have produced stays pending and blocks the merge. Filter
  workflows whose checks are not required, or decide inside the run instead.

type CiPinResolver = (action: string) => CiUses
  Resolves an action's pinned reference by name, e.g. `"actions/checkout"`.

  Supplying one is what lets a workflow declare hardening and checkout by
  intent rather than by repeating a SHA at every use. Without it each
  {@link CiHardenRunner} and {@link CiCheckout} must carry its own `action`.

type CiProvider = "github" | "gitlab" | "azure" | "bitbucket"
  The CI providers {@link generateCi} can target.

type CiSyncStatus = "written" | "unchanged" | "stale"
  What {@link syncCiFiles} did to a file.

type CiUses = string | CiActionRef
  A step's `uses:` value — a bare reference, or one carrying its version.

type Condition = (ctx: ConditionContext) => boolean | Promise<boolean>
  A predicate gating whether a target runs; may be synchronous or async.

  Receiving the context is optional — a zero-argument
  `.onlyWhen(() => …)` stays valid, since a zero-argument function is
  assignable to this one-parameter type.

type DownloadFn = (url: string, dest: PathLike) => Promise<void>
  A download function: fetch `url` into the file at `dest`.

type DownloadFormat = "raw" | ArchiveFormat
  How a downloaded artifact is treated: `"raw"` is the binary itself, an
  {@link ArchiveFormat} is unpacked and one path taken from inside.

type EffectFn = (ctx: EffectContext) => unknown | Promise<unknown>
  The body of a declared effect (see {@link TargetBuilder.effect}).

type EffectStatus = "pending" | "done" | "failed"
  Where one declared effect has got to (see `.effect(...)`).

  `pending` is the load-bearing one: it means the intent was committed and the
  body may or may not have run. A process that dies mid-effect leaves exactly
  that, which is what tells a later resume to drive it again.

type FetchHandler = (request: Request) => Response | Promise<Response>
  A handler that answers a web request with a web response.

type ForEachFactory<Item> = (item: Item, index: number) => Record<string, TargetBuilder>
  Builds one item's ordered pipeline of sub-targets for {@link TargetBuilder.forEach}.
  The returned record's keys are stage names and its values are targets; each
  stage implicitly depends on the one declared before it, so an item's stages
  run in insertion order.

type ForceDenial = "unknown_run" | "run_terminal" | "unknown_target" | "already_settled" | "unforceable" | "has_effects" | "foreign_run" | "write_failed"
  Why a force was refused. Each maps to a message naming the target, so an
  operator learns which rule stopped them rather than that "it failed".

type ForcedOutcome = "skipped" | "succeeded"
  What an operator may force a target to, without running it.

type HostOs = "darwin" | "linux" | "android" | "windows" | "freebsd" | "netbsd" | "aix" | "solaris" | "illumos"
  The host operating system by its raw name, before {@link operatingSystem}
  normalises it: the names the Rust target triples use, which are the ones
  Zuke has always passed around.

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue; }
  A JSON-serialisable value — the only thing that may be persisted in a
  target's {@link TargetStateHandle}, since run state is stored as JSON.

type LockResult = { ok: true; token: string; } | { ok: false; holder: LockHolder; }
  The result of {@link StateStore.acquireLock}: a `token` proving ownership, or
  the current `holder` when the lock is already held.

type McpAuthorization = { readonly allow: true; } | { readonly allow: false; readonly reason: string; }
  A policy's verdict on one call.

type McpIdentityHook = (ctx: McpRequestContext) => McpIdentity
  Resolve a trusted {@link McpIdentity} from a request's context. The original,
  synchronous identity seam, kept as sugar for the common case of trusting a
  header an authenticating reverse proxy injected: throwing rejects the whole
  request. {@link authenticatorFromHook} adapts one onto
  {@link McpAuthenticator}, which is what the server actually runs.

type NpmRunner = (args: string[]) => Promise<void>
  Runs `npm install <args>` — the injectable subprocess seam. Defaults to
  spawning the ambient `npm`; a test injects a fake that records the argv and
  plants the expected bin, so provisioning stays hermetic and network-free.

type OnCancel = TargetBuilder | (() => TargetBuilder)
  A compensation registered with {@link TargetBuilder.onCancel}: either a
  sibling target directly, or a thunk returning one. The thunk form defers
  evaluation so a compensation declared below the target it cleans up (class
  fields initialise top-to-bottom) can still be referenced.

type OnFailure = OnTimeout
  What a target does when it fails — resolved from {@link TargetBuilder.onFailure}.
  `"fail"` (the default) fails the run as usual; `"cancel-run"` cancels it,
  running the compensations of every target that succeeded; a thunk returning a
  sibling target runs that target as a compensation first, then cancels.

  The same shape as {@link OnTimeout} by design — the two are the failure and
  deadline halves of one disposition vocabulary — so it is an alias, not a copy.

type OnTimeout = () => TargetBuilder | "fail" | "cancel-run"
  What a timed-out wait does — resolved from {@link WaitSettings.onTimeout}.

type OperatingSystem = "linux" | "macos" | "windows"
  The operating systems Zuke recognises — the raw {@link HostOs} names
  normalised to a friendly set (notably `darwin` → `macos`). Used across the
  ecosystem so builds branch on `"macos"` rather than the surprising `"darwin"`.

type OrderingEdge = readonly [TargetBuilder, TargetBuilder]
  A soft ordering edge `[before, after]`: `before` must run before `after`,
  with no data dependency. Returned by {@link "./build.ts".Build.extraEdges} to
  feed a consumer's dependency graph (e.g. a monorepo's `dependency-graph.json`)
  into planning; an edge whose endpoints are not both in the run's execution set
  is ignored, and cycles are reported like any other.

type ParamKind = "string" | "number" | "boolean"
  A parameter's runtime kind tag.

type ParamValue = string | number | boolean
  The value kinds a parameter can hold.

type PathLike = string | AbsolutePath
  A filesystem path accepted by Zuke APIs: either a plain string or an
  {@link AbsolutePath}. Anywhere a tool wrapper or build helper takes a path,
  it accepts a `PathLike` and coerces it to a string.

type ProcessStdio = "inherit" | "piped" | "null"
  How one of a child's standard streams is connected.

type PutBuildResult = { ok: true; version: string; } | { ok: false; conflict: true; }
  The result of a {@link BuildRegistry.register} compare-and-swap write.

type PutResult = { ok: true; version: string; } | { ok: false; conflict: true; }
  The result of a {@link StateStore.putRun} compare-and-swap write.

type RunEventOutcome = "ok" | "denied" | "error"
  The outcome recorded for an audited MCP tool call (see {@link RunEvent}).

type RunStatus = "running" | "suspended" | "cancelling" | "succeeded" | "failed" | "cancelled"
  The lifecycle status of a whole run. `cancelling` is the transient state a
  cancellation moves through — the run has been asked to stop and its
  compensations are running — before it settles as `cancelled`.

type StandardStream = "stdin" | "stdout" | "stderr"
  A standard stream of the process, for {@link RuntimeTasksApi.isTerminal}.

type SummaryPairs = Readonly<Record<string, SummaryValue>>
  The notes a target reports, keyed by their label — `{ Passed: 837, Failed: 0 }`.
  Keys render in the order they are first reported.

type SummaryValue = string | number
  A value a summary note may carry; a number is rendered as written.

type Target = TargetBuilder
  A configured target. Alias of {@link TargetBuilder} — the same object both
  builds and represents the target. Exposed as `Target` for use in signatures.

type TargetFn = (ctx: TargetContext) => unknown | Promise<unknown>
  The executable body of a target. May be synchronous or asynchronous, and any
  returned value is ignored — so a body can return a tool-wrapper call directly
  (`.executes(() => DenoTasks.lint())`, which resolves to a `CommandOutput`)
  without wrapping it in an `async` block just to discard the result. A single
  returned promise is awaited before dependents run; a returned array of
  promises is not (it is not a thenable), so `await Promise.all([...])` inside
  the body when you fan work out, rather than returning the array.

type TargetRunStatus = "pending" | "running" | "waiting" | "succeeded" | "failed" | "skipped"
  The status of one target within a run record. `waiting` (a suspended
  external-event wait) is produced only from a later milestone; the executor
  records the others.

type TargetStatus = "passed" | "failed" | "skipped" | "cached" | "waiting"
  The outcome of a single target, reported in the summary and lifecycle hooks.
  `waiting` marks a `.waitsFor(...)` gate whose event has not occurred — the run
  suspends there.

type WaitDisposition = "fail" | "cancel-run" | { target: string; }
  What a timed-out wait does: fail, cancel the run, or run a compensation target.

Ergonomic process execution, exposed as the `$`
tagged template.

```ts
await $`deno test -A`;                            // throws on non-zero exit
const out = await $`git rev-parse HEAD`.text();   // trimmed stdout
const code = await $`flaky-cmd`.noThrow().code();  // exit code, no throw
await $`build`.env({ NODE_ENV: "prod" }).cwd("./app");
```

Interpolated values become discrete argv entries — they are never spliced
into a shell string — so there is no shell-injection surface. Arrays expand
to multiple arguments.
@module

function $(strings: TemplateStringsArray, ...values: Interpolatable[]): Command
  Run an external command, ergonomically.

  @example
      `await $\`deno test -A``

function joinShellArgs(argv: readonly string[]): string
  Render `argv` as a single command line a POSIX shell parses back into
  exactly the same argv — for showing an operator a command to paste, or for
  handing a command to something that runs it through `sh`.

  Each token is written as it is when it holds only characters no shell treats
  specially (letters, digits and `_@%+=:,./-`). Anything else — an empty token,
  whitespace, a newline, `$`, a backtick, a quote, a glob character — is
  wrapped in single quotes, with each embedded `'` written as `'\''`. Nothing
  inside single quotes is special to the shell, so a token can never expand a
  variable, substitute a command, or become a second command. Tokens are
  joined by single spaces.

  ```ts
  joinShellArgs(["gcloud", "run", "services", "describe", "my svc"]);
  // gcloud run services describe 'my svc'
  joinShellArgs(["echo", "it's", ""]);
  // echo 'it'\''s' ''
  ```

  The output round-trips through {@link splitShellArgs}. The quoting governs
  how each token is split and expanded, not the grammar of the command
  position: the first token should be the program to run, since a shell reads
  a leading `NAME=value` as an assignment and a leading `if` as a keyword.

  @param argv
      The tokens to render, in order.

  @return
      The command line; an empty string for an empty argv.

function splitShellArgs(input: string): string[]
  Split `input` into argv the way a POSIX shell would, honouring the quoting
  rules only:

  - Unquoted runs of whitespace separate arguments; leading, trailing, and
    repeated whitespace produce no empty arguments.
  - Single quotes are fully literal — no escape sequences at all, so `'a\b'`
    yields `a\b`.
  - Inside double quotes a backslash escapes only `"`, `\`, ```, `$`, and a
    newline; before anything else it stays literal, so `"\d+"` yields `\d+`
    rather than silently losing the backslash.
  - Outside quotes a backslash escapes the following character, so `a\ b` is one
    argument.
  - A backslash-newline pair is a line continuation and is removed, both
    unquoted and inside double quotes; a backslash at the very end of the input
    is a dangling continuation and is dropped.
  - Adjacent segments concatenate (`a"b c"d` → `ab cd`) and a quoted empty
    string is a real, empty argument (`''` → `[""]`).

  Non-goals, deliberately not implemented — the input is turned into argv,
  never interpreted: no variable expansion (`"$HOME"` stays `$HOME`), no
  globbing, no tilde expansion, no command substitution, and no operator
  handling of any kind (`|`, `&&`, `;`, `>` are ordinary characters). A caller
  that needs those must split on them itself, or run a real shell.

  `\r` is treated as a separator alongside space, tab, and newline so a command
  line read from a CRLF file cannot smuggle an invisible carriage return into an
  argument.

  @param input
      The command string to split.

  @return
      The argv entries, in order; an empty array for blank input.

  @throws {ShellArgsError}
      If a single or double quote is never closed.

function tokenize(strings: ReadonlyArray<string>, values: ReadonlyArray<Interpolatable>): string[]
  Tokenise a tagged-template invocation into an argv array.

  Literal whitespace separates arguments; interpolated values are appended as
  atomic tokens (so `--flag=${x}` and `pre${x}` work), and arrays expand to one
  argument per element. Interpolated values are never re-split on whitespace,
  which is what keeps command construction injection-free.

class Command implements PromiseLike<CommandOutput>
  A lazily-executed command. Built by the `$` tagged template. The process does
  not start until the command is awaited or a terminal method (`text`, `lines`,
  `code`) is called; the result is memoised so repeated reads are cheap.

  constructor(argv: string[])
    Build a command from a discrete argv array (binary first).
  env(record: Record<string, string>): this
    Merge additional environment variables.
  cwd(path: PathLike): this
    Set the working directory for the process.
  noThrow(): this
    Do not throw on a non-zero exit; combine with {@link code}.
  quiet(): this
    Suppress live stdout/stderr streaming to the terminal.
  killAfter(ms: number): this
    Kill the process if it runs longer than `ms` milliseconds, raising a
    {@link CommandTimeoutError}. Fires even under {@link noThrow}.
  stdin(text: string): this
    Write `text` to the child's standard input, then close it.

    The reason this exists is credentials. A tool that takes a password or token
    as an argument puts it in the process table, where any local user reading
    `/proc` or running `ps` can see it, and in whatever transcript the command
    line is echoed into. Tools that care offer a stdin form instead — `docker login --password-stdin` is the canonical one — and without this there was no
    way to use it: the secret had nowhere to go but argv.

    The text never reaches {@link Command.commandLine}, because it is not part
    of the command line. That is the point, not a side effect.

    Only affects the run paths. A {@link Command.spawn}ed long-running process
    keeps its inherited stdin, since a service that reads from the terminal is a
    different thing from a one-shot that takes a secret.
  stdoutToFile(path: PathLike, configure: Configure<WriteSettings>): this
    Write the process's stdout to the file at `path`, as the shell's `cmd > path` does: byte for byte, as it arrives, neither echoed to the terminal
    nor captured, so {@link CommandOutput.stdout} is empty and a binary or
    multi-gigabyte output is written whole. stderr streams and is captured as
    usual. `configure` takes the {@link WriteSettings} `FileTasks.writeText`
    takes: `(s) => s.append()` adds to the file, as `>>` does.

    The file is opened before the process starts, so a path that cannot be
    written fails the command without running it; once open, it is replaced
    (or added to) even if the process then fails, as the shell's redirect is.
    A relative `path` resolves against the build's working directory, not
    {@link cwd}. A dry run writes nothing.

    Whatever reads stdout sees none: `.text()` is empty, and a tool wrapper
    that parses its output or registers the secrets it prints for redaction
    gets nothing to work on. So send a credential-printing command's output
    to a file only when nothing will print that file.

    @throws {StdoutFileError}
        When the file cannot be opened.

        Only affects the run paths, as {@link stdin} does.

        ```ts
        await $`marked-man man/marked.1.md`.stdoutToFile("man/marked.1");
        ```

  maxCapturedBytes(bytes: number): this
    Cap how much of each captured stream is kept in memory, in bytes
    (default 8 MiB). Capture keeps the newest bytes: once the cap is reached the
    oldest are dropped, {@link CommandOutput.truncated} is set, and
    {@link CommandOutput.text} prefixes a notice. Raise it for a command whose
    whole output you must parse; lower it to bound a chatty one. Live streaming
    to the terminal is never capped — every byte still reaches it.

    @throws {RangeError}
        If `bytes` is not a positive whole number.

  signal(signal: AbortSignal): this
    Terminate the process (via `SIGTERM`) when `signal` aborts — for example
    when the enclosing run is cancelled. Overrides the executor's ambient
    run signal for this command. Composes with {@link killAfter}: either the
    timeout or the abort kills the process, whichever fires first.
  get commandLine(): string
    The command line, for diagnostics — argv joined by spaces, then the
    {@link stdoutToFile} redirect as the shell writes it, with the resolved
    value of every `secret` parameter of the enclosing run masked. This is the
    only rendered form of the command (the echo under `--dry-run`, a
    {@link CommandError} message), so a secret passed as an argv token cannot
    leak through one. The argv given to the operating system is unchanged.
  then(onfulfilled?: ((value: CommandOutput) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2>
    Await support: run the command and resolve to a {@link CommandOutput}.
  async text(): Promise<string>
    Run and resolve to trimmed stdout — prefixed with a truncation notice if the
    capture cap was hit. Throws on non-zero unless `noThrow`.
  async lines(): Promise<string[]>
    Run and resolve to stdout split into lines (trailing blank dropped).
  async code(): Promise<number>
    Run and resolve to the numeric exit code. Never throws on non-zero.
  spawn(): SpawnedProcess
    Start the command as a long-lived process without waiting for it to
    exit, returning a {@link SpawnedProcess} handle. Use this for a service —
    a dev server, a database, `docker compose up` — that must keep running
    while other targets execute; stop it with {@link SpawnedProcess.stop}.
    stdout/stderr are inherited so the process's output is visible. Inside a
    target that runs alongside others they are piped into that target's block
    instead, so the service's output does not land in another target's block.
    A piped service is not attached to a terminal, so it may drop colours or
    buffer its output, and one still running when the build exits loses its
    output stream: stop it in teardown rather than leaving it behind.

class CommandError extends Error
  Raised when a command exits non-zero and throwing was not suppressed.

  constructor(command: string, code: number, stderr: string)
    Build the error from the failed command line, exit code, and stderr.
  override name: string
    The error name.
  readonly command: string
    The command line that failed (argv joined by spaces).
  readonly code: number
    The process exit code.
  readonly stderr: string
    Captured stderr, if any.

class CommandOutput
  The resolved result of a command, available when awaiting a {@link Command}.

  constructor(code: number, stdout: string, stderr: string, truncated: boolean, maxCapturedBytes: number)
    Build the output from the process exit code and captured streams.
  readonly code: number
    The process exit code.
  readonly stdout: string
    Captured standard output.
  readonly stderr: string
    Captured standard error.
  readonly truncated: boolean
    Whether either captured stream hit the capture cap, in which case it holds
    only its tail — the newest bytes — and its beginning is gone. See
    {@link Command.maxCapturedBytes}.
  readonly maxCapturedBytes: number
    The per-stream capture cap that applied, in bytes.
  text(): string
    Trimmed stdout, prefixed with a one-line notice when {@link truncated} — so
    a caller reading the output cannot mistake a tail for the whole of it. A
    truncated capture also loses its first line, which the cap cut part-way
    (so output with no newline at all reads as the notice alone); read
    {@link stdout} for the raw tail.

class CommandTimeoutError extends Error
  Raised when a command is killed for exceeding its {@link Command.killAfter}
  budget. Thrown regardless of {@link Command.noThrow}, since a timeout is a
  distinct, exceptional outcome from a normal non-zero exit.

  constructor(command: string, timeoutMs: number)
    Build the error from the command line and the elapsed-time budget.
  override name: string
    The error name.
  readonly command: string
    The command line that timed out (argv joined by spaces).
  readonly timeoutMs: number
    The elapsed-time budget, in milliseconds, that was exceeded.

class ShellArgsError extends Error
  Raised when {@link splitShellArgs} reaches the end of the input with a quote
  still open. Names the offending quote character and the offset at which it was
  opened so the bad spot in a long command line is findable.

  constructor(quote: string, offset: number)
    Build the error from the unclosed quote character and its offset.
  override name: string
    The error name.
  readonly quote: string
    The quote character that was never closed — `'` or `"`.
  readonly offset: number
    The zero-based index in the input at which that quote was opened.

class SpawnedProcess
  A long-lived process started with {@link Command.spawn} — the handle a
  {@link https://jsr.io/@zuke/core service} keeps alive. Unlike awaiting a
  {@link Command}, spawning does not wait for the process to exit; call
  {@link SpawnedProcess.stop} to terminate it (which is also the default
  service teardown). Its stdout/stderr are inherited so the process's own
  output is visible, except while its target runs alongside others: then the
  output goes to that target's block, and passes through live once the block
  has been printed.

  constructor(child: ChildProcess | undefined, commandLine: string)
    Wrap a spawned child process (or none, for a stub) and its command line.
  readonly commandLine: string
    The command line the process was started with (argv joined by spaces).
  get pid(): number
    The operating-system process id (`-1` for a dry-run stub).
  get status(): Promise<CommandStatus>
    Resolves when the process exits (immediate success for a dry-run stub).
  stop(signal: Signal, graceMs: number): Promise<void>
    Terminate the process and wait for it to exit. Sends `signal` (default
    `SIGTERM`); if the process has not exited within `graceMs` (default 5s), it
    escalates to `SIGKILL` so a process that ignores `SIGTERM` cannot hang
    teardown. A process that has already exited is treated as stopped. A
    dry-run stub (no child) is a no-op. Rejects with the reason for a process
    that could not be started, where that was not already thrown by `spawn`.

class StdoutFileError extends Error
  Raised when the file a command's stdout is sent to ({@link
  Command.stdoutToFile}) cannot be opened. The command has not run. Its
  `cause` is the file system's own error, such as a missing directory, so the
  message names the file rather than reading as a tool that was not found.

  constructor(command: string, path: string, cause: unknown)
    Build the error from the command line, the file and why it failed.
  override name: string
    The error name.
  readonly command: string
    The command line that was not run, redirect included.
  readonly path: string
    The file that could not be opened.

interface CommandStatus
  How a process ended.

  success: boolean
    Whether it exited with code 0.
  code: number
    Its exit code.
  signal: Signal | null
    The signal that ended it, or `null` when it exited on its own.

type Interpolatable = string | number | AbsolutePath | Array<string | number | AbsolutePath>
  A value that may be interpolated into a `$` template.

type Signal = "SIGABRT" | "SIGALRM" | "SIGBREAK" | "SIGBUS" | "SIGCHLD" | "SIGCONT" | "SIGEMT" | "SIGFPE" | "SIGHUP" | "SIGILL" | "SIGINFO" | "SIGINT" | "SIGIO" | "SIGPOLL" | "SIGUNUSED" | "SIGKILL" | "SIGPIPE" | "SIGPROF" | "SIGPWR" | "SIGQUIT" | "SIGSEGV" | "SIGSTKFLT" | "SIGSTOP" | "SIGSYS" | "SIGTERM" | "SIGTRAP" | "SIGTSTP" | "SIGTTIN" | "SIGTTOU" | "SIGURG" | "SIGUSR1" | "SIGUSR2" | "SIGVTALRM" | "SIGWINCH" | "SIGXCPU" | "SIGXFSZ"
  A POSIX signal name, as a process is sent one or reports dying of one.

Foundations for typed tool wrappers (settings-lambda task functions).

A tool package (e.g. `@zuke/deno`, `@zuke/npm`) defines one settings class
per subcommand by extending {@link ToolSettings}: `buildArgs()` assembles
the subcommand argv purely (no I/O), while the base contributes the common
fluent chainers (`env`, `cwd`, `noThrow`, `quiet`, `toolPath`, `args`) and
the execution logic, which reuses {@link Command} so argv stays an array
end-to-end — there is no shell string and no injection surface.

```ts
class MyToolSettings extends ToolSettings {
  protected defaultTool() { return "mytool"; }
  protected buildArgs() { return ["build", "--fast"]; }
}
await runSettings(new MyToolSettings(), (s) => s.cwd("app"));
```
@module

function defineTool(tool: string, options: DefineToolOptions): ToolTask
  Define a fluent task for a CLI that has no dedicated `@zuke` wrapper. Returns
  a task that runs the tool, configured through a {@link DynamicToolSettings}
  lambda — the same settings-lambda style as the built-in wrappers, with
  `arg`/`flag`/`option` for argv and the shared `cwd`/`env`/`noThrow`/… chainers.

  ```ts
  import { defineTool } from "@zuke/core/tooling";

  const terraform = defineTool("terraform");
  await terraform((s) => s.arg("plan").option("out", "plan.tfplan"));
  // → terraform plan --out plan.tfplan

  const helmUpgrade = defineTool("helm", { subcommand: "upgrade" });
  await helmUpgrade((s) => s.arg("api", "./chart").flag("install"));
  // → helm upgrade api ./chart --install
  ```

function runSettings<S extends ToolSettings>(settings: S, configure?: Configure<S>): Promise<CommandOutput>
  Construct-configure-run: the shared shape of every task function.

  ```ts
  export const MyTasks = {
    build: (configure?: Configure<MyBuildSettings>) =>
      runSettings(new MyBuildSettings(), configure),
  };
  ```

function shimFallbackArgv(argv: ReadonlyArray<string>, os: HostOs): string[] | null
  On Windows, wrap an argv in a `cmd /c` invocation so `.cmd`/`.bat` shims
  (such as npm's) become spawnable; returns `null` on other platforms.

  @deprecated
      Unsafe, and no longer used. The wrapped argv is handed to
      `cmd.exe` as one command line quoted by C-runtime rules, which quote on
      spaces but not on the metacharacters cmd.exe acts on, so an operand
      containing `&`, `|` or `^` and no space is re-parsed as further commands.
      Nothing needs the wrapper: `Deno.Command` spawns a `.cmd`/`.bat` directly,
      escaping for the command processor as it does. Scheduled for removal in the
      next major.

function windowsCmdShim(argv: ReadonlyArray<string>, os: HostOs): string[]
  On Windows, wrap a resolved `.cmd`/`.bat` shim in `cmd /c`. Returns `argv`
  unchanged on other platforms or when the binary is not a batch shim.

  @deprecated
      Unsafe, and no longer used. Its premise — that `Deno.Command`
      cannot launch a batch shim — does not hold: Deno spawns one through the
      command processor itself, quoting each argument for it. Wrapping instead
      makes `cmd.exe` the direct child, whose command line is quoted by C-runtime
      rules that leave `&`, `|` and `^` bare, so a caller operand carrying one is
      re-parsed as a command. Scheduled for removal in the next major.

class DynamicToolSettings extends ToolSettings
  Fluent settings for a {@link defineTool} tool: build the argv with
  {@link DynamicToolSettings.arg}/{@link DynamicToolSettings.flag}/{@link
  DynamicToolSettings.option} (in call order), plus all the shared chainers
  (`cwd`, `env`, `noThrow`, `quiet`, `toolPath`, `args`).

  constructor(tool: string, initial: string[])
    Build settings for `tool`, seeded with any `initial` subcommand tokens.
  override protected defaultTool(): string
    The configured tool binary.
  arg(...values: Array<string | number>): this
    Append raw positional/argument tokens.
  flag(name: string): this
    Append a boolean flag, e.g. `flag("verbose")` → `--verbose` (or `-v`).
  option(name: string, value: string | number): this
    Append a flag and its value as two tokens, e.g. `--output dist`.
  override protected buildArgs(): string[]
    The argv assembled from the `arg`/`flag`/`option` calls, in order.

class SecretOutputSettings
  What a wrapper knows about the output of a command that prints a secret —
  which field the secret comes back under, and whether the caller reshaped the
  answer — configured through the lambda handed to
  `ToolSettings.markSecretsInOutput`:

  ```ts
  protected override onOutput(output: CommandOutput): void {
    this.markSecretsInOutput(output.stdout, (s) =>
      s.keys("SecretString", "SecretBinary").queried(this.queried));
  }
  ```

  Neither setting is required: with no keys, a JSON answer has every scalar of
  eight or more characters registered, and an answer that is not JSON (a bare
  token) is registered whole.

  keys_: string[]
    The field names the command returns its secret under; see {@link keys}.
  queried_: boolean
    Whether the caller reshaped the output; see {@link queried}.
  keys(...names: string[]): this
    The field names the command returns its secret under, at any depth of the
    JSON it prints — `SecretString`, `accessToken`, `value`. A string found
    under one is registered whatever its length, since it is the secret.
    Accumulates across calls.
  queried(reshaped: boolean): this
    Whether the caller passed a query (`--query`, a JMESPath projection) that
    may have reshaped the output — renamed a key, or moved the secret under
    another. When it did, the expected keys are no longer trusted to hold the
    secret: every scalar of eight or more characters in the answer is
    registered, and a short value under an expected key is treated like any
    other derived value — `{accessToken: tokenType}` must not register
    `Bearer`.

abstract class SubcommandSettings extends ToolSettings
  Base for a wrapper over a CLI organised into subcommand groups — a command
  path built with {@link command} plus repeatable `--flag [value]` options built
  with {@link flag}. The agent and cloud wrappers (`gh`, `gcloud`, `claude`,
  `gemini`, `codex`) share this shape; each sets its binary via
  {@link ToolSettings.defaultTool} and, when needed, a fixed prefix via
  {@link leadingTokens} or between-command global flags via {@link middleTokens}.

  The argv is assembled as
  `[...leadingTokens(), ...command, ...middleTokens(), ...flags]`, keeping every
  token a discrete argv entry so command construction stays injection-free.

  command(...parts: Array<string | number>): this
    Append command-path tokens — the group, verb, and operands — in order.
  flag(name: string, value?: string | number): this
    Add an arbitrary flag. With a value it renders `--name value`; without one
    the bare `--name`. Repeatable.
  protected leadingTokens(): string[]
    Fixed token(s) placed before the command path (e.g. a subcommand-group
    name). Empty by default; override to prepend a constant prefix.
  protected middleTokens(): string[]
    Token(s) placed between the command path and the trailing flags (e.g. a
    wrapper's common global flags). Empty by default; override to insert them.
  override protected buildArgs(): string[]
    Assemble the argv: leading tokens, command path, middle tokens, then flags.

class ToolNotFoundError extends Error
  Raised when a tool's binary cannot be found on the system.

  constructor(tool: string, sawNodeModules: boolean)
    Build the error naming the tool binary that could not be found.
  override name: string
    The error name.
  readonly tool: string
    The binary that could not be resolved.

abstract class ToolSettings
  Abstract fluent base for tool settings. Subclasses provide the binary
  ({@link defaultTool}) and the pure subcommand argv ({@link buildArgs});
  the base provides the shared chainers and {@link run}.

  os_: HostOs
    The platform identifier used when resolving a tool from `node_modules`,
    which on Windows means looking for the `.cmd` shim rather than the bare
    name.

    In production this is always the running host's. It is exposed as a public
    field — rather than read inline — so that tests can
    pin a specific platform without spawning a subprocess or touching the
    environment:

    ```ts
    const s = new MyToolSettings();
    s.os_ = "windows"; // resolve as Windows would, on any host
    ```

    The trailing underscore signals an internal test seam: do not rely on this
    field in production code.
  protected markSecret(value: string): void
    Register `value` with the run's redactor, so every rendered form of this
    command masks it.

    For the credential a tool will only take as an argument. Prefer
    {@link "./shell.ts".Command.stdin} wherever the tool offers a stdin form:
    this masks the rendering, not the argv, so the value is still visible in
    the process table to anyone on the same host. It is what to reach for when
    there is no better option, not instead of the better option.

    Protected because it is for a wrapper to call while building its own
    settings — the wrapper is what knows which of its fields is a credential.
    A build marks its own values by declaring them with
    {@link "./params.ts".parameter} and `.secret()`, which is the same redactor.
    Under GitHub Actions, on the real console, registering a value also prints
    `::add-mask::` for it, as a `.secret()` parameter's value is, so the runner
    masks it in a later command's own output as well.

    Does nothing outside a run, where there is no redactor to register with —
    a wrapper used standalone in a script still works, it simply has nothing
    masking its output.
  protected markSecretsInOutput(stdout: string, configure?: Configure<SecretOutputSettings>): void
    Register the secrets in what a credential-bearing command printed, so the
    build cannot print them back. Call it from {@link onOutput}, which sees the
    output of every run — a failed one too:

    ```ts
    protected override onOutput(output: CommandOutput): void {
      this.markSecretsInOutput(output.stdout, (s) =>
        s.keys("SecretString").queried(this.queried));
    }
    ```

    The lambda describes the output ({@link SecretOutputSettings}): the field
    the secret comes back under, and whether the caller reshaped the answer
    with a query. What is registered errs towards masking without masking
    ordinary words, by what makes each value a secret:

    - the answer — output that is not JSON, a JSON string, a number as
      written; after a query, or with no expected key present, the document
      whole and its only string — whatever its length;
    - a keyed value — under an expected key or a credential name
      (`password`, `clientSecret`, `accountKey`, `connectionString`, `auth`,
      …) anywhere in the document, or any scalar of a document with none of
      the expected keys (the secret moved, so `id` or `type` may hold it) —
      from three characters, never a word such as `true` or `enabled`;
    - a derived value — any other scalar of a queried document that still
      has an expected key — from eight characters, never under ordinary
      vocabulary such as `region`, `type`, an id, a date or an `error`, and at
      most 2000 per output.

    Each secret's parts are registered too: the leaves of a secret that is
    itself JSON, the credential pairs of a connection string, query string,
    dotenv, YAML or XML file, the password of a `scheme://user:pass@host` URL,
    and the decoded text of a base64 credential. Every value is registered
    trimmed as well, and in the JSON-escaped spellings the raw output carries.

    Every value goes through {@link markSecret}, so it shares its scope: the
    base one does nothing outside a run, and then the output is not even read.
    Reading the output never throws, whatever it holds, as {@link onOutput}
    must not.
  abstract protected defaultTool(): string
    The binary to spawn when {@link toolPath} is not set.
  abstract protected buildArgs(): string[]
    The subcommand argv. Must be pure — no I/O, no environment reads.
  protected onOutput(_output: CommandOutput): void
    Called by {@link run} with the process's output once it has exited —
    before a non-zero exit becomes a `CommandError`, so a wrapper sees the
    output of a failed run too. The base does nothing. A wrapper overrides it
    to read a result its tool prints and report it, e.g. a test runner's
    pass/fail line into the build summary via `reportSummary`; it must not
    throw. Not called when the process times out or could not be spawned.
  protected stdinInput(): string | undefined
    Hook: the text to write to the tool's standard input, or `undefined` to
    leave it inherited. The base supplies none.

    The reason it exists is credentials. A secret in argv is readable by every
    local user through `/proc` or `ps`, and tools that care offer a stdin form
    instead — `docker login --password-stdin` is the canonical one. Without a
    hook here a wrapper could not use that form: {@link
    "./shell.ts".Command.stdin} exists, but {@link run} builds its `Command`
    privately, so a subclass had no way to reach it and had to put the secret
    on the command line regardless.

    Not named after that flag, because it is not docker's alone — other tools
    read secrets from stdin too, and what this returns is simply what the tool
    reads.

    The guarantee {@link "./shell.ts".Command.stdin} makes carries through: the
    text is not part of the command line, so it reaches neither
    {@link "./shell.ts".Command.commandLine}, a dry-run echo, nor a
    {@link CommandError} message. Prefer it over {@link markSecret}, which
    masks only how the argv is rendered and leaves the value in the process
    table.
  protected defaultResolution(): ToolResolution
    The wrapper's default binary-resolution strategy. The base returns
    `"path"` (bare name on `PATH`); a JS-ecosystem wrapper whose binary is
    almost always installed under `node_modules` overrides this to
    `"node_modules"`. A per-call {@link fromNodeModules}/{@link fromPath} and
    the ambient `ZUKE_TOOL_RESOLUTION` both take precedence over this default.
  env(record: Record<string, string>): this
    Merge additional environment variables for the process.
  cwd(path: PathLike): this
    Set the working directory for the process.
  noThrow(): this
    Do not throw on a non-zero exit; inspect `code` on the output instead.
  get throwsOnError(): boolean
    Whether a failure should throw — the default, or `false` after
    {@link noThrow}. A task that layers its own validation on top of the
    subprocess (e.g. a coverage-threshold gate) reads this to decide whether a
    gate failure throws or is merely reported.
  quiet(): this
    Suppress live stdout/stderr streaming to the terminal.
  killAfter(ms: number): this
    Kill the tool if it runs longer than `ms` milliseconds, raising a
    `CommandTimeoutError`. Fires even under {@link noThrow}.
  maxCapturedBytes(bytes: number): this
    Cap how much of each captured stream the run keeps in memory, in bytes
    (default 8 MiB). Once the cap is reached the oldest bytes are dropped,
    `CommandOutput.truncated` is set, and `CommandOutput.text` prefixes a
    notice. Raise it for a tool whose whole output must be parsed — a coverage
    report, a `--json` dump — and lower it to bound a chatty one. Live
    streaming to the terminal is never capped.

    @throws {RangeError}
        If `bytes` is not a positive whole number.

  stdoutToFile(path: PathLike, configure?: Configure<WriteSettings>): this
    Write the tool's stdout to the file at `path`, as the shell's `tool > path` does: byte for byte, neither echoed nor captured, so the output's
    `stdout` is empty. `(s) => s.append()` adds to the file, as `>>` does. The
    file is opened before the tool starts; a relative `path` resolves against
    the build's working directory, not {@link cwd}. See
    {@link "./shell.ts".Command.stdoutToFile}.

    ```ts
    await CmdTasks.exec("marked-man", (s) =>
      s.args("man/marked.1.md").stdoutToFile("man/marked.1"));
    ```
  toolPath(path: PathLike): this
    Override the binary to run (e.g. an absolute path to the tool).
  fromNodeModules(): this
    Resolve the binary npx-style: walk up from the working directory looking
    for `node_modules/.bin/<tool>`, falling back to `PATH` on a miss. Overrides
    both the wrapper default and the ambient `ZUKE_TOOL_RESOLUTION`. Has no
    effect once {@link toolPath} is set (an explicit path always wins).
  fromPath(): this
    Resolve the binary from `PATH` only, ignoring any `node_modules/.bin`.
  args(...extra: Array<string | number | AbsolutePath>): this
    Escape hatch: append raw arguments after all typed options.
  argv(): string[]
    The full argv (binary first). Pure — useful for tests and diagnostics.
  resolvedArgv(): string[]
    The argv {@link run} will actually spawn — like {@link argv}, but with the
    `node_modules/.bin` resolution applied (so it performs I/O). Useful for
    tests and diagnostics: it reveals whether a wrapper resolved to a local
    shim or fell back to the bare name on `PATH`.
  async run(): Promise<CommandOutput>
    Run the configured tool, raising a {@link ToolNotFoundError} naming it when
    the binary is missing.

    The argv is spawned as it was resolved, on every platform. Windows batch
    shims used to be wrapped in `cmd /c` here, which silently gave up the
    argv-boundary guarantee every wrapper relies on: `Deno.Command` hands
    `cmd.exe` a single command line built with C-runtime quoting, which quotes
    on spaces but not on `&`, `|` or `^`, so cmd.exe re-parsed an operand like
    `A=1&whoami` as a second command. Spawning the shim itself instead keeps
    that decision where it belongs: Deno resolves a bare name through `PATHEXT`
    and launches a `.cmd`/`.bat` through the command processor with quoting
    hardened for it, so the operand stays one argument.

interface DefineToolOptions
  Options for {@link defineTool}.

  subcommand?: string | string[]
    Leading subcommand token(s) prepended to every invocation.

type Configure<S> = (settings: S) => S
  A lambda that configures a settings instance and returns it.

type ToolResolution = "node_modules" | "path"
  How {@link ToolSettings.run} locates a wrapper's binary when no explicit
  {@link ToolSettings.toolPath} is set:

  - `"path"` — spawn the bare tool name and let the OS resolve it on `PATH`
    (the default, matching a native/global install);
  - `"node_modules"` — npx-style: walk up from the working directory looking
    for `node_modules/.bin/<tool>`, falling back to `PATH` on a miss (so a
    package hoisted to a monorepo root runs with no `.toolPath()`).

type ToolTask = (configure?: Configure<DynamicToolSettings>) => Promise<CommandOutput>
  A ready-to-run task for a {@link defineTool} tool.

A conformance kit for tool-wrapper tests.

Every `@zuke/*` wrapper package owes its unit test the same three checks: the
settings class spawns the binary it claims to, it resolves that binary the way
the wrapper intends (bare on `PATH`, or npx-style from `node_modules/.bin`),
and a missing binary surfaces as a
{@link "./tooling.ts".ToolNotFoundError} rather than some raw
`Deno.errors.NotFound`. Hand-written per package, that is a temp-directory /
`ZUKE_TOOL_RESOLUTION` save-and-restore dance copied dozens of times — and a
wrapper that quietly forgets the resolution check keeps passing.

{@link assertWrapperConformance} runs all three, hermetically (nothing real is
ever spawned), and takes the expected resolution mode as a required
argument so each wrapper asserts its default instead of remembering it:

```ts
Deno.test("biome conforms", async () => {
  await assertWrapperConformance(() => new BiomeCheckSettings(), "biome", {
    resolution: "node_modules",
  });
});
```
@module

async function assertWrapperConformance(makeSettings: () => ToolSettings, tool: string, options: WrapperConformanceOptions): Promise<void>
  Assert that a tool wrapper conforms: `makeSettings()` spawns `tool`, resolves
  it per `options.resolution`, and reports a missing binary as a
  {@link "./tooling.ts".ToolNotFoundError}.

  `makeSettings` is called once per check, so each check gets a pristine
  instance. The resolution check runs against a throwaway temp directory holding
  a fake `node_modules/.bin/<tool>` shim, with `ZUKE_TOOL_RESOLUTION` unset for
  the duration and restored afterwards; no real subprocess is ever launched.

  A wrapper whose `run()` resolves something at run time must have that pinned
  inside `makeSettings` — `() => new DockerComposeUpSettings().usePlugin()`,
  say — or the missing-binary check would probe the ambient host. It reports a
  `ToolNotFoundError` raised for any binary other than the planted one as a
  failure, so such a wrapper cannot pass by accident on a host that lacks the
  real tool.

  @throws {Error}
      naming the wrapper and the fix, on the first failed check.

function missingTool<S extends ToolSettings>(settings: S): S
  Point `settings` at a binary that cannot exist, so running it raises a
  {@link "./tooling.ts".ToolNotFoundError} without ever launching a real
  process — the way a wrapper test proves each of its task functions reaches
  execution.

  The platform is pinned to `linux` so the assertion reads the same on every
  runner, rather than depending on how the host reports a missing binary:

  ```ts
  await assertRejects(() => BiomeTasks.check(missingTool), ToolNotFoundError);
  ```

interface WrapperConformanceOptions
  Options for {@link assertWrapperConformance}.

  resolution: ToolResolution
    The resolution strategy the wrapper must use when nothing overrides it:
    `"node_modules"` for a JS-ecosystem tool installed under `node_modules`,
    `"path"` for a natively installed one. Required, with no default: an
    npm-distributed wrapper that forgot to override `defaultResolution()` is
    exactly the bug this kit exists to catch, and a default would let that
    wrapper's test pass by saying nothing.

Primitive terminal rendering, shared by the executor's build reporting
(`./report.ts`) and the `@zuke/console` package: ANSI styling, terminal-width
detection, duration formatting, and the reusable `line`/`box`/`table`
primitives that draw a build's output — plus the palette the CLI's
informational output is painted with ({@link cliPaint}) and its version
panel ({@link versionPanel}), so the global `zuke` command paints with the
same ones as the build.

Everything here is pure — no I/O, no process state — so argv-free output can
be unit-tested and reused without duplicating escape codes. Cells may already
carry ANSI codes; width is measured on the visible text ({@link visibleWidth})
so painted content still aligns.
@module

function box(style: Style, content: string | readonly string[], options: BoxOptions): string[]
  A bordered panel around `content` (a string, split on newlines, or an array
  of lines). Content may carry ANSI codes; padding is measured on the visible
  text so the border stays flush.

function cliPaint(mode: Pick<OutputMode, "rich" | "color">): CliPaint
  The palette for `mode`: {@link PLAIN_PAINT} unless output is rich. Colour
  follows `mode.color` separately, so `NO_COLOR` on a terminal still gets the
  glyphs without the escape codes.

function detectWidth(): number
  Read the terminal width if available, clamped to a sane range.

function escapeData(value: string): string
  Escape a value interpolated into the body of a GitHub Actions workflow
  command (`::error::<data>`).

  A workflow command is terminated by the end of its line, so a value carrying
  a newline continues into what the runner parses as a fresh command. A
  target's failure message embeds a subprocess's stderr verbatim, which is not
  ours to trust: a tool that writes `::stop-commands::` on a line of its own
  would otherwise suspend the runner's command processing, and one that writes
  `::error::` would forge an annotation. Percent-encoding is the escape the
  Actions spec defines for exactly this, and `%` is encoded first so the
  encoding cannot be spoofed by a literal `%0A` in the input.

function escapeLine(text: string): string
  Neutralise workflow commands in text that is printed as itself on a stream
  the GitHub Actions runner parses — a failure message, a target name, a
  summary row — rather than interpolated into a command's body.

  {@link escapeData} is the wrong tool there. It answers the same threat, but
  by encoding every newline, which would fold a multi-line compiler dump into
  one unreadable `%0A`-joined line: correct, and useless to the person reading
  the log. This keeps the text as it was written and disarms only the two
  sequences the runner acts on.

  Both forms are covered, because the runner accepts both. A line whose first
  non-blank characters are `::` opens a command, and leading whitespace is
  trimmed before that test, so indenting the text defends nothing. The legacy
  `##[command]` form is recognised anywhere in a line, so it needs no newline
  to reach at all.

  "Blank" is the runner's idea of it, not this language's. The two sets differ
  by exactly one character in the direction that matters: NEXT LINE (U+0085),
  which the runner trims and `\s` does not match. It is not a line terminator
  for the reader the runner uses, so it travels inside a line and disappears
  only when the command is parsed, which would let `::` reach the front of a
  line that looked indented here. It is matched explicitly for that reason.

  Ordinary output is returned unchanged; only text that would have been
  executed as a command comes back visibly encoded.

function escapeLineIf(github: boolean, text: string): string
  {@link escapeLine}, applied only when something is parsing this process's
  output for workflow commands.

  The condition is not a security gate — the runner parses every line a step
  writes, whatever this process believes about its own style. It is a
  readability one: `escapeLine` leaves ordinary text alone, but a compiler
  dump that legitimately begins a line with `::` would come back encoded, and
  on a developer's terminal that is noise protecting against nothing.

  It exists so the decision has one implementation. It was written out at more
  than a dozen call sites, in three shapes that had already drifted apart — two
  asking the style, one asking the environment — which is how a site gets added
  without it.

function escapeProperty(value: string): string
  Escape a value interpolated into a workflow command's property list
  (`::error title=<property>::`). Properties are comma-separated and
  colon-terminated, so those two characters need encoding on top of what
  {@link escapeData} handles.

function formatDuration(ms: number): string
  Format a duration in milliseconds as `1.2s`.

function isStyleName(name: string): name is StyleName
  Whether a string names one of the {@link SGR} styles.

function line(style: Style, options: LineOptions): string
  A horizontal rule spanning the style's width (dimmed by default).

function pad(text: string, width: number, align: "left" | "right"): string
  Pad `text` to `width` visible columns, aligning left (default) or right.

function paint(color: boolean, codes: string, text: string): string
  Wrap text in ANSI codes when colour is enabled, otherwise return it as-is.

function sgrCodes(names: readonly StyleName[]): string
  Concatenate the escape codes for `names` (an unknown name contributes none).

function stripAnsi(text: string): string
  Strip ANSI escape sequences, leaving the visible text.

function stylize(color: boolean, names: readonly StyleName[], text: string): string
  Paint `text` in the named styles when `color` is enabled.

function table(style: Style, columns: readonly TableColumn[], rows: readonly (readonly string[])[], options: TableOptions): string[]
  An aligned text table: a styled header row, an optional dividing rule, then
  one line per row. Column widths fit the widest visible cell; cells may already
  carry ANSI colour. Rows shorter than the columns are padded with empty cells.

function versionPanel(rows: readonly VersionRow[], paint: CliPaint): string
  A version panel: a box titled `zuke` with one aligned row per entry, the
  first value emphasised. Colour follows `paint`, so `NO_COLOR` keeps the box
  and drops the escape codes. The global `zuke` command prints its own
  `--version` with it, so both panels look the same.

  @param rows
      The rows to print, in order; the first value is emphasised.

  @param paint
      The palette, from `cliPaint`.

function visibleWidth(text: string): number
  The printable width of `text`, ignoring any ANSI colour codes it carries.

const PLAIN_PAINT: CliPaint
  Paint nothing: plain mode, and the default for every formatter.

const SGR: { reset: string; bold: string; dim: string; italic: string; underline: string; black: string; red: string; green: string; yellow: string; blue: string; magenta: string; cyan: string; white: string; gray: string; }
  ANSI select-graphic-rendition codes, keyed by style name.

interface BoxOptions
  Options for {@link box}.

  title?: string
    A title embedded in the top border.
  padding?: number
    Horizontal padding inside the border, in spaces. Defaults to `1`.
  width?: number
    Force an inner width; widened automatically to fit content and title.
  border?: readonly StyleName[]
    Styles for the border characters. Defaults to `["dim"]`.
  titleStyle?: readonly StyleName[]
    Styles for the title text. Defaults to `["bold"]`.

interface CliPaint
  How each kind of text in the CLI's informational output is painted.

  rich: boolean
    Whether decoration (glyphs, panels) is on, as opposed to colour alone.
  color: boolean
    Whether ANSI colour is on.
  heading(text: string): string
    A section heading such as `Commands:`.
  command(text: string): string
    A reserved command's name.
  flag(text: string): string
    A flag or parameter, such as `--plain`.
  target(text: string): string
    A target's name.
  muted(text: string): string
    Secondary detail: dependencies, tags, hints.
  brand(text: string): string
    The program's own name in a title line.
  ok(text: string): string
    A line reporting success: a green ✔ before it when rich.
  fail(text: string): string
    A line reporting failure or unfinished work: a red ✖ before it when rich.

interface LineOptions
  Options for {@link line}.

  char?: string
    The character to repeat. Defaults to `═`.
  width?: number
    The rule width. Defaults to the style's width.
  style?: readonly StyleName[]
    Styles applied to the whole rule. Defaults to `["dim"]`.

interface Style
  How a run renders its output.

  github: boolean
    Wrap target output in `::group::`/`::endgroup::` and emit `::error::`.
  color: boolean
    Emit ANSI colour codes (off when piped, under `NO_COLOR`, or in CI).
  width: number
    Width of horizontal rules and boxes, in characters.

interface TableColumn
  One column of a {@link table}.

  header: string
    The column header.
  align?: "left" | "right"
    Cell alignment. Defaults to `left`.

interface TableOptions
  Options for {@link table}.

  separator?: string
    Column separator. Defaults to two spaces.
  divider?: boolean
    Draw a dividing rule under the header. Defaults to `true`.
  headerStyle?: readonly StyleName[]
    Styles for the header row. Defaults to `["bold"]`.
  dividerStyle?: readonly StyleName[]
    Styles for the divider rule. Defaults to `["dim"]`.

type StyleName = keyof typeof SGR
  A style name understood by {@link sgrCodes}, {@link paint}, and markup.

type VersionRow = readonly [string, string]
  One row of a version panel: its label and its value.

A backend conformance kit for the state-api (`docs/state-api.md`).

A hosted {@link "./state/store.ts".StateStore} / {@link
"./registry/registry.ts".BuildRegistry} backend must implement the same
compare-and-swap, listing, and TTL-lock semantics the filesystem backend
does — the exactly-once resume, lock takeover, and one-writer-wins guarantees
the core relies on ride on them. This module extracts those semantics into
store-agnostic scenarios you can point at any implementation: Zuke's own test
lane runs them against the filesystem store, and a backend author runs them
against a live service:

```sh
ZUKE_STATE_TOKEN=… ZUKE_REGISTRY_TOKEN=… \
  deno run -A jsr:@zuke/core/conformance --url http://localhost:8080
```

Both variables are optional — set them only when the backend requires a
bearer token. There is no `--token` argument: passing one is refused, because
a credential in argv is readable by every local process and lands in the
transcript of whatever invoked the kit.

Every scenario uses freshly-generated ids, so it is safe to run against a
shared, persistent service; the lock-takeover scenario uses a short real TTL
and a brief sleep, so it takes a beat of wall-clock time. A backend that
passes is compatible with
{@link "./state/http_store.ts".HttpStateStore} /
{@link "./registry/http_registry.ts".HttpBuildRegistry}; one that violates
CAS fails loudly.
@module

async function checkBuildRegistry(make: BuildRegistryFactory): Promise<ConformanceResult[]>
  Run the build-registry conformance scenarios against the registry `make` builds.

async function checkStateStore(make: StateStoreFactory, options: ConformanceOptions): Promise<ConformanceResult[]>
  Run the state-store conformance scenarios against the store `make` builds.

async function runConformanceCli(args: string[], deps: ConformanceCliDeps): Promise<number>
  Run the conformance kit as a CLI: `--url <base>` (required) names the backend
  and both suites run against it. Prints a `PASS`/`FAIL` line per scenario and
  resolves to a process exit code — `0` when every scenario passes, `1` when any
  fails, `--url` is missing, or a credential was passed as an argument.

  The bearer token comes from the environment, `ZUKE_STATE_TOKEN` and
  `ZUKE_REGISTRY_TOKEN`, exactly as every other consumer of these stores reads
  it. It used to be a `--token` argument, which put a credential that can forge
  run records, the audit trail and lock exclusivity into the process table for
  any local user to read, and into the transcript of whatever invoked it.

  `--token` is now refused rather than ignored: an invocation that still
  passes one would otherwise authenticate as anonymous and fail somewhere less
  obvious, and the credential would already have been exposed by the time it
  did.

interface ConformanceCliDeps
  Injectable dependencies for {@link runConformanceCli} (tests override them).

  makeStateStore?: (url: string, token?: string) => StateStore
    Build the {@link StateStore} for a url/token (default {@link HttpStateStore}).
  makeBuildRegistry?: (url: string, token?: string) => BuildRegistry
    Build the {@link BuildRegistry} for a url/token (default {@link HttpBuildRegistry}).
  log?: (line: string) => void
    Emit a line of output (default `console.log`).
  readEnv?: (name: string) => string | undefined
    Read an environment variable (default the process environment).

interface ConformanceOptions
  Tuning options for the conformance scenarios.

  lockTtlMs?: number
    The lock TTL (ms) the takeover scenario acquires with; it then waits a bit
    longer than this for the lock to expire. Raise it for a slow backend.
    Default 200.

interface ConformanceResult
  The outcome of one conformance scenario.

  readonly name: string
    The scenario's name.
  readonly ok: boolean
    Whether the backend satisfied it.
  readonly error?: string
    The failure detail when `ok` is false.

type BuildRegistryFactory = () => BuildRegistry | Promise<BuildRegistry>
  A `() =>` factory the kit calls once to obtain the registry under test.

type StateStoreFactory = () => StateStore | Promise<StateStore>
  A `() =>` factory the kit calls once to obtain the store under test.
````

</details>

<!-- ZUKE:API:END -->
