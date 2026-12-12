# Getting started

A Zuke build is a TypeScript file, and it runs on [Node](https://nodejs.org/) or
on [Deno](https://deno.com/). Node is the default for a new project. Builds on
Deno are supported until **October 2027**; to move one, see
[Moving to Node](./moving-to-node.md).

> [!NOTE]
> Every `@zuke/*` package — the 72-package workspace: `@zuke/core`, the
> `@zuke/cli` command, a generic `@zuke/cmd` fallback, and 50+ typed tool
> wrappers and plugins (`@zuke/npm`, `@zuke/docker`, `@zuke/ai`, …) — is
> published from CI via release-please and OIDC (see
> [`RELEASING.md`](../RELEASING.md)), to npm as `@zuke-build/<name>` and to
> [JSR](https://jsr.io/@zuke) as `@zuke/<name>`. The `@zuke` scope on npm
> belongs to someone else, so a Node project installs each package under the
> alias `@zuke/<name>`, and a build's imports read the same on both runtimes.

## Scaffold a project with `zuke setup`

Install the CLI once, then scaffold the project:

```sh
npm install -g @zuke-build/cli              # once (Node 24.12 or newer)
zuke setup                                  # in your project
./zuke                                      # run the build
```

On macOS or Linux, `brew install zuke-build/tap/zuke` installs the same CLI as a
signed standalone binary instead, and on Windows `choco install zuke` installs
it through Chocolatey (not Authenticode-signed yet). Every route is covered,
with how to verify a download, in [installing](./install.md).

The build runs on Node 26, which strips TypeScript types natively. Setup writes
a starter `build.ts` (the wizard asks for the name, `--build-file <name>`
answers up front), a `package.json` (created, or merged: `type` and the
`@zuke/core` dependency, `npm:@zuke-build/core@^1`, are added only when absent),
a `zuke.json` with `"runtime": "node"` (which also marks the repo root — see
[paths](./paths.md#repo-root-reporoot)), Node launchers that bootstrap a pinned,
checksum-verified Node when none is on `PATH`, and a `.gitignore` covering
`node_modules/`. No `deno.json`, and no Deno anywhere. With `--mcp`, `.mcp.json`
registers `node <build file> mcp`, which works on every platform once Node 26 or
newer is on `PATH` and a first `./zuke` run has installed the dependencies.

`zuke add docker` then installs `@zuke/docker` from npm (as the alias for
`npm:@zuke-build/docker`), and `zuke remove`, `zuke cache` and `zuke relock` run
npm too: the `npm` on `PATH`, or else the one beside the Node `./zuke`
downloaded.

In an existing Deno project, `zuke setup --runtime node` converts it in place,
with or without `--force`. It adds `"runtime": "node"` to `zuke.json`, keeping
its other fields, rewrites the launchers for Node, and declares in
`package.json` `@zuke/core` and every other `@zuke/*` package `deno.json` or the
build file's inline `jsr:` specifiers import, through their npm aliases. The
`zuke` server in `.mcp.json`, when it runs the build with `deno run`, is pointed
at `node`. The build file and `deno.json` are kept: a note names what else
`deno.json` imports, which the build no longer sees, and setup stops with a
manual step if the build file still imports a `jsr:` specifier, which Node
cannot load. Setup does not move a Node project back to Deno.

## A Deno project with `zuke setup --runtime deno`

Builds on Deno are supported until **October 2027**, and every run of one says
so on stderr. A re-run of `zuke setup` in an existing Deno project keeps it on
Deno; [Moving to Node](./moving-to-node.md) moves it.

`zuke setup --runtime deno` scaffolds a starter `build.ts`, the `./zuke`
launchers, a `deno.json` task, and a `zuke.json` config (which marks the repo
root — see [paths](./paths.md#repo-root-reporoot)) into any directory. The build
file is `build.ts` for a new project; the wizard asks, `--build-file <name>`
answers up front, and the name is recorded in `zuke.json`. A project that
already has a `zuke.ts` keeps it:

```sh
deno install -A -g -n zuke jsr:@zuke/cli   # once, the CLI on Deno
zuke setup --runtime deno                   # in your project
zuke                                        # run the build
```

On macOS or Linux without Deno, `brew install zuke-build/tap/zuke` installs the
same CLI as a signed standalone binary instead, and on Windows `choco install
zuke` installs it through Chocolatey (not Authenticode-signed yet); the `./zuke`
launcher that `zuke setup` writes then installs Deno the first time `zuke` runs
the build. Every route is covered, with how to verify a download, in
[installing](./install.md).

Without installing, the same wizard runs via `deno run -A jsr:@zuke/cli setup`.
Its flags are `--dir <path>`, `--name <Class>`, `--force`, `--yes`, `--mcp` and
`--bootstrap` / `--no-bootstrap`, and all but the last two apply to a Node
project too, whose launchers always bootstrap Node. Pass `--mcp` to also write a
`.mcp.json` that registers the build's [MCP server](./mcp.md), so Claude Code,
Codex or any stdio MCP client can list the targets and run one through typed
calls from day one (`--allow-run` lets the agent execute targets, not just
inspect them). The wizard asks which launchers you want: by default they
bootstrap a pinned, checksum-verified Deno when none is on `PATH` — the same
scripts this repository runs on — so a clone needs nothing installed first;
`--no-bootstrap` writes launchers that require Deno on `PATH` and fail closed
without it. If a `zuke/` directory already occupies the launcher's name, setup
stops with an actionable error — pass `--launcher-name <name>` to write the
launcher (and its `.ps1`) under a different name.

Already have a `@zuke/*` package's API in hand? `zuke doc <package>` prints it
(`zuke doc core`, `zuke doc @scope/pkg`), running `deno doc` in an isolated
directory so a surrounding Node project's `@types/node` resolution doesn't drown
the output.

## Scaffold a Python project with `zuke setup --sdk python`

A build can be written in Python with the
[`zuke` package](https://github.com/zuke-build/zuke-python) and run on
`@zuke/engine`, which hosts it as a worker. The same wizard scaffolds that
shape:

```sh
zuke setup --sdk python                     # in your project
zuke                                        # run the build
```

It writes a starter `build.py` (with inline script metadata, so `uv run
build.py` installs the SDK by itself), a `zuke.json` naming the worker command
and the exact `@zuke/engine` release to run it on, the launchers and a
`.gitignore`, and no `deno.json`. A Python project needs **no Deno, anywhere**:
only the standalone `zuke` binary, which carries the engine and every tool
wrapper. uv provides Python and the SDK, and when the worker command runs `uv`
and there is none on `PATH`, `zuke` offers to install a pinned uv (into
`~/.zuke/uv`, checksum-verified): it asks on a terminal, and installs with a
notice where there is no terminal to ask on, such as CI.

The launchers pin one `zuke` release, by default the one that ran the setup
(`--zuke <version>` names another). `zuke.json` pins the engine inside it. On
first use a launcher downloads that release from GitHub, verifies it against the
SHA-256 it pins and keeps it in `~/.zuke`, so a clone, a CI job included, needs
nothing installed up front. `--no-bootstrap` writes launchers that require
`zuke` on `PATH` instead. Move the project to a newer release later with `zuke
upgrade --engine [<version>]`, which rewrites the launchers and the pin. The
other `setup` flags apply as they do for a TypeScript build. `--mcp` registers
the build's MCP server as `zuke mcp`, which needs no Deno either.

With the `zuke` command installed, a Python build is driven exactly as a
TypeScript one, from anywhere inside the project and with no launcher: `zuke
<target>`, `zuke --list`, `zuke graph`, `zuke generate-ci`, `zuke mcp`, and
`zuke --version`, which names the `zuke.json` and the engine release it runs.
The launchers are for a machine without the CLI, such as a CI runner. `zuke
add`, `remove`, `cache` and `relock` work on a TypeScript project's own
dependencies, so they refuse a Python build: its tool wrappers come with the
SDK, as `zuke.tools`.

## Migrate an existing project with `zuke import`

Already have `package.json` scripts or a `Makefile`? `zuke import` reads them
and generates a `build.ts` with a target per task — a working starting point you
then refine into typed wrappers, instead of a blank page:

```sh
zuke import                 # auto-detects package.json, then a Makefile, then pyproject.toml
zuke import --from makefile  # or pin the source
```

Each script/target becomes a `target()`:

- A command whose tool has a typed wrapper becomes that wrapper's task, with the
  rest of the command as `.args(...)`: `eslint .` is `EslintTasks.lint`, `tsc
  --build` is `TscTasks.build`, `vitest run` is `VitestTasks.run`, `git push` is
  `GitTasks.push`, and the build declares the `@zuke/<tool>` package. Any other
  command maps to `CmdTasks.exec(...)`; check
  [the package list](../README.md#packages) for a wrapper before keeping it.
- A `package.json` script's tools resolve the way `npm run` resolves them:
  `node_modules/.bin` first, then `PATH`. A `CmdTasks.exec` call gets
  `.fromNodeModules()`; a typed wrapper for a JavaScript tool already resolves
  that way. A Makefile's tools come from `PATH`, as `make` finds them.
- An `&&` chain becomes sequential steps. The script delegations a script starts
  with (`npm run x`, `npm test`, `pnpm x`, `yarn x`, `bun run x`) become
  `.dependsOn(...)`, and an `extraEdges()` override keeps them in the order
  written: `npm run clean && npm run compile` runs `clean`, then `compile` and
  whatever `compile` runs first. A delegation after one of the script's own
  commands stays a command at that point, so it still runs after it. `deno task
  x` stays a command too: it runs `deno.json`'s task `x` before any
  `package.json` script of that name. A Makefile prerequisite becomes
  `.dependsOn(...)`.
- A command that writes its stdout to a file, `cmd args > file` (or `>> file` to
  append), becomes the call with `.stdoutToFile("file")` (`(w) => w.append()`
  for `>>`): the bytes reach the file as the shell writes them, and stderr still
  shows. Only that simple form is translated: one `>` or `>>` after a space,
  then a single plain file name at the end of the command.
- A command too shell-specific to translate (pipes, any other redirect such as
  `2>`, `2>&1` or `<`, a target the shell would expand such as `$OUT` or
  `*.log`, env assignments, comments) is preserved behind a `// TODO` so the
  file still compiles and the tricky bits are flagged. A Python project's import
  keeps a `>` redirect as a `# TODO` too.

Two differences from npm remain. A script that several scripts in one chain each
run first runs once, before the first of them, where npm runs it again for each.
And the order a chain sets holds in every run that includes both targets, not
only in that chain's own; when two scripts chain the same pair in opposite
orders, the import keeps the first and flags the other with a `// TODO`.

The generated build file follows Zuke's layout, not your project's. When the
project's `package.json` declares Prettier, Biome, dprint, ESLint or Oxlint,
import's output names the command that formats or fixes the new file; run it
before committing, or the project's own format check flags it.

It also scaffolds the rest exactly like `zuke setup`, on the same runtime: Node
for a new project, so the launchers and `package.json`, or the project's own
when it has a `zuke.json` already. Flags: `--from
<package.json|makefile|pyproject>`, `--runtime deno|node`, plus the same
`--dir`, `--name`, `--force`, `--yes`.

A Python project's `pyproject.toml` (poe, pdm, hatch, taskipy or rye tasks) is
read last, and becomes a `build.py` scaffolded as `zuke setup --sdk python`
does, each command run through `await ctx.sh(...)`; `--zuke <version>` pins the
`zuke` release its launchers run. See
[the CLI reference](./cli.md#the-global-zuke-cli-jsrzukecli).

## Run it yourself

Or write the build file by hand: put a `build.ts` in your project root beside a
`zuke.json` holding `{ "build": "build.ts" }` (the file marks the root — see
[paths](./paths.md#repo-root-reporoot) — and names the build file; with no
`build` field the build file is `zuke.ts`), and run it:

```sh
zuke <target>
```

With no launcher in the root, `zuke` runs the build as `node build.ts` on a Node
project, whose launchers bootstrap Node; Node strips the types itself. On a Deno
project it runs `deno run -A build.ts`: the `-A` grants permissions (your
targets typically run processes, read/write files, etc.).

## `./zuke` launcher (no runtime required up front)

On a machine without the CLI — a CI runner — the committed launchers run the
build: [`zuke`](../zuke) (bash) and [`zuke.ps1`](../zuke.ps1) (PowerShell),
which `zuke setup` and `zuke import` write into your repo root. They locate the
project, **install the project's runtime on first use if it's missing** (Node by
default; Deno for a Deno project, pinned and verified against a per-platform
SHA-256, which `DENO_VERSION` plus `DENO_SHA256` override), then run `build.ts`
— so a fresh checkout needs nothing but the script:

```sh
./zuke ci          # full gate          (Windows: .\zuke.ps1 ci)
./zuke test        # type-check + tests  (Windows: .\zuke.ps1 test)
```

`--no-bootstrap` scaffolds launchers that use the runtime on `PATH` instead and
fail closed without it. On a Deno project, `deno task zuke <target>` (via the
`zuke` task in `deno.json`) does the same thing.

Day to day you don't call the launcher yourself: `zuke <target>`, from anywhere
inside the project, runs the same build and installs the same runtime and
dependencies by itself (the [CLI reference](./cli.md) has the rules). Shell
completions (`zuke completions install <shell>`) register the words `zuke` and
`./zuke`, so both forms complete targets; `deno task zuke <target>` does not,
because the shell matches the completion on the first word of the line.

## Quick start

<!-- check -->

```ts
// build.ts
import { Build, FileTasks, run, target } from "@zuke/core";
import { NpmTasks } from "@zuke/npm";

class MyBuild extends Build {
  clean = target()
    .description("Remove build artifacts")
    .executes(async () => {
      await FileTasks.remove("dist", { recursive: true });
    });

  restore = target()
    .description("Install dependencies")
    .executes(async () => {
      await NpmTasks.ci();
    });

  compile = target()
    .description("Type-check and build")
    .dependsOn(this.clean, this.restore)
    .executes(async () => {
      await NpmTasks.run((s) => s.script("build"));
    });

  test = target()
    .description("Run the test suite")
    .dependsOn(this.compile)
    .executes(async () => {
      await NpmTasks.test();
    });

  // Optional: runs when you invoke `./zuke` with no target.
  default = target().dependsOn(this.test).executes(() => {});
}

await run(MyBuild);
```

```sh
zuke test     # clean → restore → compile → test
zuke          # runs `default` (→ test)
zuke --list   # show all targets
```

Example output:

```
▶ clean
✔ clean (0.0s)
▶ restore
✔ restore (0.3s)
▶ compile
✔ compile (1.1s)
▶ test
✔ test (2.4s)

Build summary:
  ✔ clean    0.0s
  ✔ restore  0.3s
  ✔ compile  1.1s
  ✔ test     2.4s

✔ SUCCESS — 4/4 targets in 3.8s
```

Every run ends with a summary listing each target's status (`✔` passed, `✘`
failed, `⊘` skipped) and duration, plus the total.

In a terminal, consecutive targets are separated by a blank line and the output
is coloured (bold headers, green/red/dim status). Colour is used when stdout is
a TTY and `NO_COLOR` is unset; piped output stays plain.

## GitHub Actions

When Zuke detects it's running under GitHub Actions (`GITHUB_ACTIONS=true`), it
switches to that runner's log conventions automatically — no configuration:

- each target becomes a **collapsible log group**, so the workflow log is tidy
  and every target is easy to find;
- a failing target emits an **`::error::` annotation** (surfaced on the run and
  in the diff); and
- the per-target summary is also written to the **job summary** as a table.

### The `zuke-build/zuke` action

The steps every Zuke job starts with — harden the runner, check out, run a
target — are published as a composite action, so a workflow does not repeat
them:

```yaml
jobs:
  ci:
    runs-on: ubuntu-latest
    steps:
      - uses: zuke-build/zuke@v1
        with:
          target: ci
```

It is the **first** step: a remote action is fetched by the runner, not from
your workspace, so it needs no checkout before it — which is the point, since
[`step-security/harden-runner`](https://github.com/step-security/harden-runner)
only governs what runs after it.

| Input                 | Default | What it does                                                                                                                    |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `target`              | `""`    | The Zuke target to run. Omit to harden and check out only.                                                                      |
| `egress-policy`       | `audit` | `audit` records outbound traffic; `block` enforces `allowed-endpoints`.                                                         |
| `allowed-endpoints`   | `""`    | Space-separated `host:port` list permitted under `block`.                                                                       |
| `persist-credentials` | `false` | Leave the token in git config, for a later push.                                                                                |
| `fetch-depth`         | `1`     | Commits to fetch. `0` is the full history, which a secret scan needs.                                                           |
| `ref`                 | `""`    | Branch, tag or SHA to check out. Empty follows the event — the base or default branch on a secret-bearing one. See below.       |
| `deno-version`        | `""`    | Install this Deno. Usually unnecessary — the `./zuke` launcher bootstraps its own.                                              |
| `node-version`        | `""`    | Install this Node, for a build that runs on Node. Usually unnecessary — a Node project's `./zuke` launcher bootstraps its own.  |
| `actions-cache`       | `false` | Expose the Actions cache service to the build, so its [remote cache](./caching.md#on-github-actions) shares outputs through it. |

Running a target needs a committed `./zuke` launcher in the repository (that is
what `zuke setup` writes); the step fails with an annotation saying so if there
isn't one. A job that only wants the hardening and the checkout omits `target`
and gets neither requirement.

#### Pin it, as you would any other action

`@v1` is a tag that moves. Whoever can move it can run code in your job — and
because you have delegated your hardening to this step, a moved tag could simply
not harden. Pin the full commit SHA, with the version beside it, exactly as this
repository pins the actions it consumes and as
[its Scorecard](https://scorecard.dev/viewer/?uri=github.com/zuke-build/zuke)
grades it for:

```yaml
- uses: zuke-build/zuke@<40-character-sha> # v1.0.0
  with:
    target: ci
```

Dependabot bumps that line for you and writes the new version into the comment.
The `@v1` form above is the shorter thing to read in a snippet; it is not the
thing to commit.

#### `egress-policy` starts at `audit`, not `block`

Note the divergence: harden-runner's own default is `block`, and this action's
is `audit`. That is deliberate — `block` with an empty `allowed-endpoints` fails
a build on its first outbound request, which is a poor first run — but it means
the default configuration **records** egress rather than enforcing it. To
actually enforce, run once on `audit`, take the endpoint list from the run's
insights, and then set both:

```yaml
# cspell:ignore npmjs
- uses: zuke-build/zuke@<40-character-sha> # v1.0.0
  with:
    target: ci
    egress-policy: block
    allowed-endpoints: "registry.npmjs.org:443 nodejs.org:443 jsr.io:443 deno.land:443 dl.deno.land:443"
```

One caveat worth confirming before you rely on it: harden-runner's blocking
support has historically been Linux-only on GitHub-hosted runners, degrading to
audit on macOS and Windows rather than failing. A matrix job that sets `block`
may therefore be enforcing on one leg and recording on the others. Check
[harden-runner's own docs](https://github.com/step-security/harden-runner) for
the version you have pinned.

#### `ref` is refused on every secret-bearing event

`ref` checks out something other than what the event points at — the head branch
of a pull request, say, so a job can push a fix back to it. On `pull_request`
that is ordinary: the token is read-only and secrets are absent.

On **`pull_request_target`** it is not. That event runs with the base
repository's secrets and a writable token, so a `ref` aimed at a contributor's
head puts _their_ `build.ts` in the workspace — and the last step executes it.
No configuration makes that safe, so the action refuses it outright:

```
Error: Refusing to check out a custom ref on a pull_request_target event: it
runs with this repository's secrets and a writable token, so checking out a ref
a contributor controls hands them both. Use 'pull_request', or drop the 'ref'
input.
```

The guard is an **allow-list, not a deny-list for one event**. A custom `ref` is
permitted only on `pull_request`, `push`, `merge_group`, `workflow_dispatch`,
`schedule` and `release`; every other event — `issue_comment`, `workflow_run`,
and anything GitHub adds later — is refused. A deny-list of what is dangerous
today would be silently wrong the moment the list grew.

It is also **not keyed on `target`**: a `ref` checkout with no target is refused
just the same, because a caller who omits it and writes `run: ./zuke ci` in
their own next step reaches the identical outcome.

**Leaving `ref` empty is the safe default, on those events too**, and the guard
deliberately does not touch it. An empty `ref` is passed straight through to
`actions/checkout`, which then follows `GITHUB_REF`/`GITHUB_SHA` — and on
`pull_request_target` that pair is the **base** branch and its tip, not the
contributor's head; on `issue_comment` and `workflow_run` it is the default
branch. So the workspace holds code that is already trusted, which is what makes
the standard base-checkout pattern possible at all. Refusing an empty `ref`
would refuse every such job while protecting nothing: what a pwn-request needs
is a `ref` pointing at the head, and that is the case the guard rejects.

Zuke's own six workflows all start with the published action — the generated
YAML opens with `uses: zuke-build/zuke@<sha>`, so the repository dogfoods the
same entry point it ships.

---

Next: [Core concepts](./concepts.md) · [Authoring API](./authoring.md) ·
[Tools](./tools.md)
