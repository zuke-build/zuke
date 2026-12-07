# AGENTS.md

Guidance for working in this repository. Read this before making changes.

Zuke is a code-first, strongly-typed build automation system for TypeScript, on
Node or Deno.

> This file is the single source of truth for both humans and agents;
> `CLAUDE.md` is a pointer to it. It holds the rules. The mechanics behind the
> release, plugin, review and gate processes are in
> [`MAINTAINING.md`](./MAINTAINING.md): read the matching section there when a
> task touches one of them.

## Using Zuke — the API, without guessing

**Do not guess the API and do not fall back to `Deno.Command` or a shell.**

- **Check the package catalogue before writing any command:** the `## Packages`
  section of [`llms.txt`](./llms.txt) and
  [`skills/zuke-write-build/references/catalogue.md`](./skills/zuke-write-build/references/catalogue.md).
  Using `CmdTasks.exec` or a raw `$` for a tool that has a `@zuke/<tool>`
  package is a **bug**: it discards typed flags, argv purity and tool
  resolution.
- The whole typed surface is in [`llms-full.txt`](./llms-full.txt); one package
  is `deno doc jsr:@zuke/<package>`. The CLI surface and the build's targets are
  `./zuke --help` (`--list --json` for tools); see
  [`docs/cli.md`](./docs/cli.md).
- A build **extends `Build`**; each target is a class field made with
  `target()`. Dependencies are `this.<field>` references, never strings, and
  only to siblings **declared above**. End the file with `await run(MyBuild)` —
  no `if (import.meta.main)` guard; `run` no-ops when the module is imported.
- Import `@zuke/*` by bare specifier mapped in `package.json`
  (`npm:@zuke-build/<name>@^1`) or `deno.json` (`jsr:@zuke/<name>@^1`); never
  inline a `jsr:` specifier (`no-import-prefix` fails it).
- `llms.txt`, `llms-full.txt` and each README's `## API` block are **generated**
  by `./zuke apiDocs`; `apiDocsCheck` fails on drift, so a public-API change
  regenerates them in the same PR.

## Tech stack

- **Node** runs the gate (`node build.ts ci`); **Deno** 2.x is the second lane.
  Formatting is dprint, linting is `deno lint` plus Oxlint, type-checking is
  `deno check` plus TypeScript 7's `tsc`; spelling is cspell.
- **TypeScript, strict mode.** 72 packages published to JSR as `@zuke/*` and
  (all but `@zuke/engine`) to npm as `@zuke-build/*`.
- **No runtime dependencies in published packages.** No `packages/*/deno.json`
  declares any; nothing under `packages/` may import a build-layer dependency
  (cspell, release-please, `@std/yaml`, …). Tests use `tests/_assert.ts`, not a
  third-party assert library.

### TypeScript 7 / `tsgo`

`deno check --unstable-tsgo` is a preview Deno says not to rely on for CI. Try
it locally if you like, but do not put it in the `check` task or the gate until
Deno drops the unstable flag. Background:
[`MAINTAINING.md`](./MAINTAINING.md#typescript-7).

## Each SDK runs on its own stack (hard requirement)

A Zuke build in one language never needs another language's toolchain — not to
install, scaffold, run, or on CI. Every change must keep it:

- A build another SDK hosts runs on the standalone `zuke` binary. `zuke setup
  --sdk` writes launchers that download the pinned release, checksum-verified,
  never a Deno (`packages/cli/src/binary_launcher.ts`).
- The binary never falls back to Deno for such a build; a pin it cannot serve is
  refused with how to get one that can (`packages/cli/src/dispatch.ts`).
- Nothing setup, import or generated CI writes for an SDK project, and no
  message the user sees, names a tool from another stack. Docs and skills for an
  SDK user describe their own stack only.
  `packages/cli/tests/binary_launcher_test.ts` and the setup tests fail on a
  launcher that mentions Deno.

## As little YAML as possible (hard requirement)

Zuke exists to move build logic out of YAML and into typed, tested code. So
every piece of logic lives in Zuke code, **always**, and YAML is kept to the
least a CI host forces on us. This holds for the workflows this repository
commits, and for every workflow, pipeline or job a package generates for someone
else's project:

- A step is a `./zuke <target>` call (or a pinned action GitHub requires, such
  as the checkout). It never carries a script: no multi-line `run: |`, no `gh
  api`, no `jq`, no shell parsing or conditionals.
- The YAML holds only what the host cannot take from code: triggers,
  permissions, concurrency, secrets passed as `env`, and `if:` gates on event
  metadata or on a step output a target set.
- A decision a step needs is made by a target and handed back as an output or an
  exit code, never computed in the workflow. The comment-command re-run is the
  model: it was a shell step, and is now the reviewers' preflight, through
  `@zuke/ai`'s code, with unit and integration tests.
- When a change would add logic to YAML, add a target, a `*Tasks` method or a
  build phase instead. A missing typed API is a reason to add one, not to drop
  to shell.

## Coding guidelines (non-negotiable)

Source comments cite these by number; keep the numbering stable.

1. **Strict, strongly-typed TypeScript.** Never `any` (`no-explicit-any` is on).
   Never `as` to force a type, and avoid the non-null `!`; narrow with control
   flow and type guards (`value instanceof Error ? value.message :
   String(value)`). The one sanctioned escape is `// @ts-expect-error` **in a
   test** that exercises a runtime guard against type-unsafe input, with a
   comment saying why — never in `src/`.
2. **The gate is always green.** `npm ci` then `node build.ts ci` before
   committing (`deno task ci` is the Deno lane).
3. **Coverage stays at 95%+ lines and branches**, with a 50% per-file line
   floor, enforced on both lanes. New code needs new tests in the same change
   (see [Testing](#testing)).
4. **JSDoc on every public symbol** — every export **and every public member of
   an exported class or interface**: methods, fields (trailing-underscore ones
   included), constructors, and an error class's `override name`. A first-party
   type in a public signature is itself exported and documented. Verify with
   `deno doc --lint` over **all of a package's entrypoints in one invocation**
   (for `@zuke/core`: `.`, `./shell`, `./tooling`, `./tooling/conformance`,
   `./render`, `./conformance`), so cross-entrypoint references resolve. The
   bar: zero `missing-jsdoc`, zero `private-type-ref` to a first-party type. The
   one accepted residual is a `private-type-ref` into another published
   `@zuke/*` package; **never re-export a dependency's type to silence it.**
   Match the existing density and tone.
5. **Tests are hermetic and fast.** No network, no ambient tools. A test that
   needs a subprocess runs `RuntimeTasks.execPath()`.
6. **Public API is task-shaped.** Operations live on a namespaced `*Tasks`
   object, never as bare exported functions; internal helpers stay unexported.
   CLI wrappers build argv with `ToolSettings`/`buildArgs`; task groups that run
   no subprocess (e.g. `FileTasks`) take direct arguments plus an options
   object. Group related operations under one task object. (`Build`, `target`,
   `group`, `run` are the deliberate exception.)
7. **Mirror the real CLI.** Task methods and settings are named after the real
   subcommands and flags (`CspellTasks.lint` runs `cspell lint`).
8. **One domain per file.** Split a package by class and concern (types, errors,
   each settings class, transport, parsing, orchestrator) and re-export from
   `mod.ts`. Break a file up as it grows, not later. Reuse core primitives
   (`FileTasks`, `glob`, `$`/`Command`, the HTTP helpers) instead of
   re-implementing them.
9. **Every source file starts with the license header** — every `.ts` file
   (tests, fixtures and generated-file _templates_ included) and any launcher or
   script, after the shebang if any:

   ```ts
   // Copyright (c) 2026 the Zuke contributors
   // SPDX-License-Identifier: MIT
   ```

   Shell/PowerShell use `#`. `tests/license_headers_test.ts` enforces it. A
   generated file gets the header from its template; never hand-edit generated
   output.

10. **No dead code.** Remove unreachable branches, unused helpers and exports,
    and fallbacks that can never fire. Make the impossible state unrepresentable
    (tighten the type, drop the `?`, `Exclude<...>`) rather than guard it.
    Narrowing the **type system** forces (`map.get(x) ?? fallback`, the
    `instanceof Error` check, `undefined` after `.find`) is not dead code. Never
    write a test just to cover a dead arm — delete the arm. A branch is dead
    only when it is unreachable _after_ the types are as tight as the call sites
    allow.

11. **Configuration is a fluent settings lambda, not an options object.** Beyond
    trivial configuration, take a `Configure<S> = (s: S) => S` over a chainable
    settings class: `.lock((s) => s.lockKey(...).withTtl("4h"))`, not
    `.lock(key, { ttl })`. Setters return `this`; fields use the trailing
    underscore and are JSDoc'd; the lambda runs at call time so it sees resolved
    parameter values. A single required scalar may stay a direct argument.

12. **Reuse the helper; never paste a second copy.** Check first:
    `packages/core/src/internal.ts` (`messageOf`, `readEnv`, `sha256Hex`, file
    helpers), `tooling.ts` (`ToolSettings`, `SubcommandSettings`, `defineTool`,
    `ToolNotFoundError`), `shell.ts`, `file.ts`, `path.ts`, `glob.ts`,
    `http.ts`, `yaml.ts`, `secret.ts`, `render.ts`, `compression.ts`, and the
    package's own unexported modules (`packages/gh/src/api.ts` and
    `credentials.ts` are the pattern: one transport, one credential resolution).

    A near-copy differing by a constant, flag or message is a copy-paste:
    parameterise it. Copies drift, and the drift is where bugs live — real cases
    here were two zip-slip guards, two Markdown escapers where only one
    collapsed newlines (allowing Markdown injection into a PR comment), two
    loopback checks disagreeing about `[::1]`, and two `env()` readers
    disagreeing about an empty token. **A guard or escape must have exactly one
    implementation.**

    Where it goes, in order: an unexported module in the same package; an
    existing `@zuke/core` export; a new core export only for a genuinely
    cross-package need (with JSDoc, clean `deno doc --lint`, regenerated API
    docs). A wrapper depends only on `@zuke/core` — never another wrapper or
    `@std/*`. A rich feature package that orchestrates tools (`@zuke/cli`,
    `@zuke/ai`) calls existing wrappers instead of copying them, and each such
    edge is listed in `PACKAGE_DEPENDENCIES` (`build/packages.ts`), enforced by
    `tests/package_dependencies_test.ts`; a dependent comes after its
    dependencies in `PACKAGES` (the publish order). Share logic as internal
    functions, not an unexported base class (that is a `private-type-ref`).

    Do not unify what only looks alike: two wrappers with `.cwd()` mirror two
    CLIs. Reject an abstraction larger than the duplication, one with a
    parameter no caller varies, or one that reorders generated output. Prefer
    few, large, certain consolidations over many speculative ones.

13. **SOLID, in this codebase's shapes.**
    - **Single responsibility** — one domain per file; split a class or method
      that fuses several named responsibilities (length alone is not the
      defect).
    - **Open/closed** — extend through the settings lambda and new `*Tasks`
      methods, not a flag that switches a function between behaviours.
    - **Liskov** — a settings subclass never weakens its base; `buildArgs()`
      stays pure everywhere.
    - **Interface segregation** — a task takes the narrow type it needs, not a
      whole settings object.
    - **Dependency inversion** — depend on the seam (`StateHost`/`StateStore`,
      an injected `fetch`, `EnvReader`), not `Deno.*` or a global. This is also
      what keeps tests hermetic.

## Testing

**Every change ships a unit _and_ an integration test in the same PR**; a bigger
feature (a new flow mechanism, cross-process or cross-OS behaviour) adds e2e.

- **Files run concurrently** (one `deno test` process per CPU). Never write to a
  fixed path another file could use — work in a `withTemp` directory. Name test
  modules `*_test.ts`.
- **Tests reach the runtime and framework only through our seams.** No `Deno.*`,
  no `node:` module, no test library: runtime operations go through `FileTasks`,
  `EnvTasks`, `RuntimeTasks`, `ProcessTasks`, `NetTasks`; register with `test()`
  from `tests/_testing.ts`; assert with `tests/_assert.ts`. If core has no task
  for what a test needs, add one to core (as `EnvTasks.set` and
  `RuntimeTasks.chdir` were). Only what serves tests alone (temp scopes, the
  harness's unhandled-rejection guard) goes in a root `tests/_*.ts` helper;
  those helpers are the only test code that may call the runtime directly, and
  they too use core wherever it reaches. The other exceptions are tests of
  core's own file, stream and stdio layers, and fixture scripts a test runs as a
  subprocess.
- A test that needs Deno itself is marked `denoOnly` (the test, not the file).

1. **Unit — `packages/<pkg>/tests/*_test.ts`.** One module, with fakes. For a
   wrapper, assert the pure `buildArgs()` argv (never run the real tool) and
   call `assertWrapperConformance` from `@zuke/core/tooling/conformance`; the
   wrapper must declare its `resolution`: `"node_modules"` for a JS-ecosystem
   tool, `"path"` for a native one.
2. **Integration — `tests/integration/*_test.ts`.** A real build through
   `main()` via `tests/integration/_harness.ts` (`runCli`, `withStateDir` for an
   isolated `ZUKE_STATE_DIR`), with small `Build` fixtures defined in the test.
   Runs in the normal lanes and counts toward coverage.
3. **E2E — `tests/e2e/*_e2e.ts`.** Only for real inter-process behaviour or OS
   boundaries: spawn `RuntimeTasks.execPath()` against a temp `ZUKE_STATE_DIR`;
   the fixture (in `tests/e2e/fixtures/`) is a runnable `Build` ending in `await
   run(...)`. The `*_e2e.ts` name keeps them out of the fast gate; the
   `integration` build target (confusingly named) runs them.

## Adversarial review (every feature)

**Every feature gets an adversarial review before the PR is opened**, not just a
green gate. Have independent reviewers try to **break** the change — bypasses,
leaks, races, unhandled throws, untested security branches. **Verify each
finding against the real code** (reproduce the path; default to refuted if you
can't), then fix the confirmed ones **with a regression test each** before
opening the PR. On the MCP authz work this caught an authorization bypass, a
secret-redaction gap and a transport-crashing throw that had passed lint, types
and 95% coverage. It complements — never replaces — the test layers and reading
every reviewer comment.

## Commands

| Task                         | Command                                        |
| ---------------------------- | ---------------------------------------------- |
| Pre-commit gate (same as CI) | `node build.ts ci` (Deno lane: `deno task ci`) |
| Run tests / coverage gate    | `deno task test` / `deno task cov`             |
| Type-check                   | `deno task check`                              |
| Format / check formatting    | `deno task fmt` / `deno task fmt:check`        |
| Lint / spell-check           | `deno task lint` / `deno task spell`           |
| Regenerate `deno.lock`       | `deno task lock`                               |

`build.ts`'s `ci` target is the authoritative list of gate checks. **The lock is
part of the gate:** runs use `--frozen` and `lockCheck` fails if the lock
changed, so a deliberate dependency change runs `deno task lock`, reviews the
diff, and commits the lock **in the same change**.

## Repository layout

`packages/<name>/` (72 packages: `mod.ts`, `src/`, `tests/`),
`tests/integration/` and `tests/e2e/`, `examples/`, `build.ts` + `build/`
(Zuke's own build), `docs/`, `skills/` (source of the agent skills) and
`plugins/zuke/` (generated from them). The `zuke`/`zuke.ps1` launchers and
`plugins/zuke/skills/` are **generated** — never edit them by hand: the
launchers come from `packages/cli/src/launcher.ts` via `./zuke launcherSync`,
the plugin skills from `skills/` via `./zuke pluginSync`.

## Architecture notes

- **Targets are class fields**, named by `discoverTargets`; a forward reference
  is `undefined` and `validateReferences` reports it. Ordering is a
  declaration-stable DFS topological sort (`graph.ts`) with cycle detection —
  keep output deterministic.
- **The shell `$` tokenises interpolated values into discrete argv entries**,
  never a concatenated shell string, so command construction is injection-free.
  Keep it that way.
- **The global `zuke` command forwards** to the nearest `zuke.json` above the
  working directory (#578, accepted design), bounded by a trust gate modelled on
  git's `safe.directory` (`packages/cli/src/dispatch.ts`). Review the gate's
  implementation; the forwarding itself is not a finding.
- **Tool wrappers** extend `ToolSettings` from `@zuke/core/tooling`;
  `buildArgs()` is pure (no I/O); execution reuses `Command`.

## Good open-source practices to follow

- **Every change starts with an issue**, from a template in
  `.github/ISSUE_TEMPLATE/`; the PR says `Closes #<n>`. Agents too: file the
  issue first, never open a PR that closes nothing.
- **Small, focused changes**; imperative commit messages that explain the why.
- **PR titles are conventional commits** (`feat(core): …`, `fix(deno): …`) — the
  repo squash-merges and release-please reads only that subject. A release needs
  a `feat`/`fix` title **and** a changed file under `packages/<name>/`.
- **No code snippets in commit bodies** — parentheses can make release-please
  drop the commit.
- **Update docs with code** — `README.md`, JSDoc, `docs/` and the
  spec/acceptance criteria, in the same PR. A change to the authoring surface or
  a documented guarantee (a new `target()` method, a new `Build` override,
  changed CLI or authorization semantics) also updates the skill it concerns —
  `skills/zuke-write-build/SKILL.md` and the matching `references/` file for
  authoring, `skills/zuke-run-build/` for CLI, run and MCP semantics.
- **Process checklists live in [`MAINTAINING.md`](./MAINTAINING.md)** — follow
  them when the task touches: adding a package, changing `skills/` (sync and
  version bump), or answering AI-review findings.
- **Read every reviewer comment on every PR**, after each push, and address or
  answer each finding **quoting its id**, in the reply and in the commit message
  of any fix it prompted. A reply with no push needs a `@zuke-build review`
  comment after it.
- **No secrets or machine-specific paths** in the repo or commits; never commit
  coverage artifacts.
- **Friendly errors:** name the offending target and explain the fix.
- **Don't expand the public API casually.** Internal fields use a trailing
  underscore; add to `mod.ts` deliberately, and export and document any type a
  public signature needs (guideline 4).
