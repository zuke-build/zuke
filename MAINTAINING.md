# Maintaining Zuke

The mechanics behind the rules in [`AGENTS.md`](./AGENTS.md): what the gate
runs, how a package is added, how the agent skills ship, and how AI-review
findings are answered. `AGENTS.md` states the rules; read the section here that
matches what a change touches. Releasing itself is in
[`RELEASING.md`](./RELEASING.md).

## Toolchain and the gate

- **Node** runs the gate: `node build.ts ci` is exactly what the `ci` job in
  `ci.yml` runs, on all three OSes, after `npm ci` installs the workspace. There
  is one gate, not a hand-maintained subset that can drift from it.
- **Deno** is the second lane: `deno task ci` (`deno run -A --frozen build.ts
  ci`) is the same gate on Deno. The `Tests` jobs run `deno check` and the whole
  suite on Deno on the three OSes, with Deno's coverage gate on Linux (`./zuke
  coverage`).
- dprint, Oxlint, `tsc` and cspell are pinned in the npm workspace
  (`package.json`), which the gate's `npmInstall` target installs. `npmBuild`
  uses npm to install `tsc` and compile the packages for npm. The steps that
  still run Deno itself (`apiDocs`, `docLint`, `apiReference`, `publishJsr`) use
  the Deno release the launchers pin, installed checksum-verified into
  `.zuke/tools` (`build/deno_tool.ts`). release-please is installed from npm on
  demand by `installCli`; the root `deno.json` imports `@std/yaml` for `build/`.
- **Coverage** is enforced twice on Linux: the gate's `nodeTest` target runs the
  suite on Vitest with the thresholds in `vitest.config.ts`, and the Deno lane's
  `coverage` target uses `DenoTasks.coverage(...).threshold()`. Both hold each
  file to a 50% line floor; Node's leaves out `build/`, whose tests are mostly
  Deno-only.
- **Gate targets** (a snapshot; `build.ts`'s `ci` target is authoritative):
  `format`, `lint`, `oxlint`, `tsc`, `spell`, `nodeTest`, `coverageUpload`
  (skips without a `CODECOV_TOKEN`), `apiDocsCheck`, `docLint`, `snippetsCheck`,
  `examplesCheck`, `hclSyncCheck`, `pluginSyncCheck`, `launcherSyncCheck`,
  `packageJsonSyncCheck`, `skillsCheck`, `graphDocCheck`, `toolSpecCheck`,
  `pluginVersionCheck`, `prBodyLint`, `actionPinCheck`, `npmSmoke`,
  `npmSigstoreCheck`, `security`, `lockCheck`.
- `./zuke coreFloorCheck` verifies each package's declared `@zuke/core` floor
  (needs network). `deno task cov:report` prints a readable coverage table.

### The lock

Every entrypoint that loads `build.ts` — both launchers and the root tasks —
passes `--frozen`, so a run cannot quietly heal a stale `deno.lock`. A green
gate used to be able to mean "the lock resolves _now that we fixed it_" while
CI, with the committed lock, failed with "The lockfile is out of date". `deno
task` resolves the workspace before running its command, so it can still rewrite
the lock ahead of a frozen run; `lockCheck` closes that by failing if the run
left the lock modified.

## TypeScript 7

TypeScript 7.0 shipped on 2026-07-08, and the native Go compiler is the `tsc` in
the ordinary `typescript` package; `@typescript/native-preview` and the `tsgo`
binary name now mean the nightly channel. Deno can run it with `deno check
--unstable-tsgo` (`DENO_UNSTABLE_TSGO=1`, or `"unstable": ["tsgo"]`), but its
docs call that an unstable preview that may report different results and say not
to rely on it for CI or release builds. So `deno check` with the default
compiler stays the type-checker of the `check` task and the Deno lane (status as
of 2026-07-30).

The Node gate's `tsc` target runs TypeScript 7's own `tsc`, pinned in
`package.json` (#993). It checks what `tsconfig.json` includes — the same roots
as `deno check` except the examples, which `examplesCheck` checks with Deno. The
npm workspace links every package into `node_modules` as `@zuke/<name>`, and
`tsconfig.json`'s `paths` send the `jsr:@zuke/*` specifiers a test reaches
through an example to the same workspace members.

## Test layers in CI

Integration tests (`tests/integration/`) are ordinary `*_test.ts` files: they
run on Node in the gate (ci.yml's `ci` and `gate` jobs) and on Deno in its
`test` job, each on all three OSes. The e2e suite (`tests/e2e/*_e2e.ts`) runs
only through the `integration` build target, which the generated
`.github/workflows/integration.yml` fans out over the three OS runners. That
target globs `tests/e2e/*_e2e.ts`, so a new file is picked up on its own. The
Deno lane's `test` target splits files across processes in
`build/test_shards.ts`.

## Adding a package

Membership is declared in six places that must stay in lock-step:

1. the `deno.json` workspace;
2. `.release-please-config.json`;
3. `.release-please-manifest.json`;
4. the `PACKAGES` array in `build/packages.ts` (the JSR publish loop; a
   dependent comes after its dependencies);
5. the package table in `README.md`;
6. the landing-page catalogue in `build/website_tools.ts` (`TOOL_GROUPS` for a
   CLI wrapper, `CORE_PACKAGES` for an engine or plugin package).

Add it to `skills/zuke-write-build/references/catalogue.md` too. Run
`tests/release_config_test.ts` and `tests/build_tools_test.ts`, which enforce
that the six agree (`build/packages.ts` is the list the others are compared
with).

**Register a new package at version `0.0.0`**, in the manifest and its
`deno.json` alike. release-please reads the manifest as the last released
version, so a package added at `1.0.0` would first release as `1.1.0`. At
`0.0.0` the first release is `1.0.0`, and `publishJsr` skips the package until
then. Omitting `build/packages.ts` means released but never published; omitting
the `README.md` table hides it; omitting `build/website_tools.ts` fails the
gate.

A `@zuke/*` import between packages other than core must be listed in
`PACKAGE_DEPENDENCIES`. The core-floor check resolves a listed sibling from the
local workspace (it is released from the same commit) while still pinning core
to its published floor.

## Agent skills and the plugin

`skills/` is the source of truth for `zuke-setup`, `zuke-write-build` and
`zuke-run-build`, published to three harnesses: `plugins/zuke/` is the Claude
Code plugin (whose manifests Codex also reads, alongside
`plugins/zuke/.codex-plugin/plugin.json` and
`.agents/plugins/marketplace.json`), and the root `gemini-extension.json` makes
the repo a Gemini CLI extension. `skillsCheck` validates `skills/` against the
Agent Skills spec (frontmatter `name` must match the folder). Keep each
`SKILL.md` short and put detail in a reference file.

After changing a skill, in order:

1. Run `./zuke pluginSync` to regenerate `plugins/zuke/skills/`. Never hand-edit
   the copies; `pluginSyncCheck` fails on drift.
2. **Bump the plugin version by hand in all four manifests:**
   `plugins/zuke/.claude-plugin/plugin.json`,
   `plugins/zuke/.codex-plugin/plugin.json`, the entry in
   `.claude-plugin/marketplace.json`, and `gemini-extension.json` (the
   `VERSIONED_MANIFESTS` list in `build/plugin_version_check.ts`). Clients use
   the version to decide whether an installed plugin is stale. release-please
   does not manage `plugins/`. Additive content is a minor bump; a correction is
   a patch.

`pluginVersionCheck` fails when a published skill changed against the base
branch and the version did not move **up** (so resolving a conflict by keeping
the lower number is refused); `tests/plugin_manifest_test.ts` fails when the
manifests disagree. The check compares against `origin/<PR base>`, or
`ZUKE_PLUGIN_BASE_REF`; it reports itself skipped in a clone with no base, and
**on CI a skip is fatal**. On a push to master it compares the merge commit with
its parent (`HEAD^`), the only place a collision shows: two branches that both
bump `1.2.0` to `1.3.0` merge cleanly and neither PR's check saw the other. With
several skill-touching PRs open, give each a distinct version, or bump once more
after the last one lands.

## Answering AI-review findings

The `@zuke/ai` reviewers post a security and a code-quality assessment on every
push, in **append mode**, so each run's assessment stays on the thread.

- Each finding has a short id (listed in the `Dismiss a false positive` block,
  e.g. `` `m5aqoc5dxg5g` ``). Quote it in the reply and in the commit message of
  any fix it prompted. A maintainer comment quoting an id is weighed as a
  rebuttal on the next run, and an accepted refutation stays dismissed. The ids
  in `build.ts`'s `suppressions(...)` list are the same identifiers, used as the
  hard override for cross-branch false positives.
- The reviewers run on a push, so a reply with no push is read by nobody until
  the next run. After such a reply, post a new general comment whose whole text
  is `@zuke-build review`. On a same-repository PR it re-runs the PR's own `AI
  review` run; a fork's PR is reviewed by the command job itself. Skip it when a
  push follows anyway.
