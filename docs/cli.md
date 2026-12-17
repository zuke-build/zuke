# CLI reference

"zuke" names **two different programs**, and this reference is split to match:

- **The global `zuke` CLI** (`@zuke-build/cli` on npm, `jsr:@zuke/cli` on JSR),
  installed once with `npm install -g @zuke-build/cli`, `deno install -A -g -n
  zuke jsr:@zuke/cli`, or as a standalone binary with `brew install
  zuke-build/tap/zuke` or `choco install zuke` — see [installing](./install.md)
  owns the commands that scaffold and inspect projects — `setup`, `import`,
  `doc`, `upgrade`, the project commands `add`, `remove`, `cache` and `relock`,
  `--help` and `--version` — and **forwards everything else to your build**:
  inside a project (a `zuke.json` in the current directory or any parent), `zuke
  ci` runs the project's `build.ts` on Node or Deno, installing that runtime
  first when the machine has none.
- **Your build's own CLI** — the `build.ts` in your repo, reached as `zuke
  <command>` through that forwarding (or, on a machine without the CLI such as a
  CI runner, through the `./zuke` launcher that `zuke setup` or `zuke import`
  drops into it) — is what runs targets and everything else: `graph`, `--list`,
  `generate-ci`, `completions`, `mcp`, `resume`, `runs`, `cancel`, `register`,
  its own `doc`.

If a command isn't in the first table, it belongs to the second one: run it as
`zuke <command>` from anywhere inside the project. The forwarding runs the build
file itself from the directory holding `zuke.json`: `node build.ts <command>`
for a build on Node, `deno run -A build.ts <command>` (with `--frozen` once a
`deno.lock` exists beside it) for one on Deno. It never runs the project's
`./zuke` launcher, so `zuke` needs nothing in the project but the build. Stdio
is inherited so `zuke mcp` and prompts work, and the command exits with the
build's code. The build file is the one `zuke.json` names in its `build` field
(`{ "build": "build.ts" }`, which is what `zuke setup` writes); a `zuke.json`
with no `build` field means `zuke.ts`, so a project scaffolded before the field
existed keeps working. The forwarding, `zuke relock` and `zuke cache` run the
file it names, and `zuke setup` re-run in such a project writes launchers, the
`deno.json` task and the `.mcp.json` entry for it. The name must be a plain file
name of letters, digits, dots, dashes and underscores, ending in `.ts` and not
starting with a dash; anything else is refused. A bare `zuke` inside a project
runs the default target.

A `runtime` field picks what runs the build file: `"node"` (`{ "build":
"build.ts", "runtime": "node" }`, which `zuke setup` writes for every new
project) or `"deno"`, the default when the field is absent so that older Deno
projects keep working. On Node, Node runs the TypeScript file itself and
resolves its `@zuke/*` imports from `node_modules`, installed from npm. A build
another SDK hosts (below) ignores the field. Any other value is refused, naming
the field.

`zuke` needs none of the project's launcher scripts: whatever `./zuke` does
before a build, `zuke` does itself.

The runtime is the one on `PATH`, else the pinned release `zuke` installs: Node
in `ZUKE_NODE_HOME/v<version>` (`~/.zuke/node`), Deno in `DENO_INSTALL/bin`
(`~/.deno/bin`). A `node` on `PATH` counts only when its major version is at
least the pinned one's. The chosen runtime's directory goes first on the build's
`PATH`, so the `npm` and `npx` a build runs are that Node's. `NODE_VERSION` with
`NODE_SHA256`, or `DENO_VERSION` with `DENO_SHA256`, installs another exact
release; one without its checksum is refused. A failed download is tried four
times in all. When neither is there, `zuke` offers to install the pinned release
— the same Node or Deno, at the same SHA-256, that the launchers `zuke setup`
writes download — and runs the build with it. On a terminal it asks first,
whichever runtime `zuke` itself runs on, and a no stops with how to install one
yourself. With no terminal to ask on (CI, a pipe, an MCP client, or stdout sent
to a file) it installs and says so on stderr. `zuke add`, `remove`, `cache`,
`relock` and `doc` install it the same way.

On Node, `zuke` then installs the build's dependencies when they are missing or
out of date, before it runs anything, `--list` and `mcp` included. Only `zuke
--help` and `zuke --version` install nothing. It runs `npm ci --ignore-scripts`
when `package-lock.json` is newer than the last install that succeeded, and `npm
install --ignore-scripts` when there is a `package.json` with no lockfile and
nothing is installed yet. npm's output goes to stderr, so stdout stays the
build's. When npm fails, the build is not run and the exit code is npm's. The
launchers follow the same rules and share the same marker
(`node_modules/.zuke-installed`) and lock (`.zuke/install.lock`), so a `zuke`
and a `./zuke` started together install once. A project with no
`package-lock.json` that pnpm, yarn or bun locks, itself or in a directory above
it in the repository, is left to that package manager: install its dependencies
with it before running `zuke`.

A root with no TypeScript build file holds a build another SDK hosts, a Python
build say: its `zuke.json` names the worker to start under `sdk` (`{ "command":
["uv", "run", "build.py"] }`) and, under `engine`, the exact
[`@zuke/engine`](https://jsr.io/@zuke/engine) release that runs it (`"1.2.3"`,
never a range). Such a project needs nothing from Deno's stack, on a laptop or a
CI runner. Each SDK runs on its own stack only: a Python user never needs Deno,
just as a TypeScript user never needs Python.

It runs on the standalone `zuke` binary (Homebrew, Chocolatey, the release
downloads), which is compiled with `@zuke/engine` and every wrapper release
inside it. The binary runs the build on that engine itself when it serves the
pin: the same major version, at the pinned release or newer. A typed wrapper
call is served by the same rule from the releases it carries. One it cannot
serve, such as a Python SDK newer than the binary asking for a newer wrapper, is
refused mid-build, naming the fix: a newer `zuke`, which for the project's
launchers is `zuke upgrade --engine`. A pin the built-in engine cannot serve is
refused, saying how to get a `zuke` that serves it (`brew upgrade zuke`, the
release downloads) or to move the project with `zuke upgrade --engine`. It never
falls back to Deno. `zuke --version` names the built-in engine. When the worker
command starts with `uv`, the binary uses the `uv` on `PATH`, else the pinned uv
it installs into `ZUKE_UV_HOME/v<version>` (`~/.zuke/uv`), installing that one
first when neither is there: the PyPI wheel Astral publishes for the platform,
checked against the SHA-256 the CLI pins. It asks first on a terminal and
installs with a stderr notice without one, as for Node and Deno. uv then
provides the Python the build's `requires-python` asks for, the SDK, and the
build's other packages, installing whatever is missing or changed on every run,
with its output on stderr. It reads them from one place: the `dependencies` of
the script metadata atop `build.py` when there is one, as `zuke setup --sdk
python` writes it, else the project's `pyproject.toml` and `uv.lock`, with the
`dev` group. It never reads a `requirements.txt`. A worker command that does not
start with `uv` is started as written, and installs nothing.

The project's `./zuke` and `zuke.ps1` launchers pin one `zuke` release, with the
SHA-256 of each platform's archive from that release's `SHA256SUMS`. On first
use they download the archive from the GitHub release, verify it against the pin
and keep the binary under `ZUKE_INSTALL` (default `~/.zuke`). Then they run it.
`ZUKE_RELEASES_URL` names a mirror, whose download is verified the same way.
Generated CI calls the launchers, so a CI job needs no Deno either. A launcher
starts `zuke` with `ZUKE_LAUNCHER_ROOT` set to its own directory, and the
discovery trust gate does not judge that root: running the launcher named the
project, as it does in a container job whose checkout another user owns. The
`zuke` command itself never runs a launcher.

Under `deno install`, where the `zuke` command is itself a Deno program, the
forwarding runs `deno run -A jsr:@zuke/engine@<version>`. Only a user who chose
Deno's stack takes that path.

`--help`/`-h` shows **both** surfaces inside a project, under headings that say
which is which: the global CLI's own commands, which work anywhere, and then the
build's — its commands, options, live targets and parameters. The build's half
is produced by running the build's own `--help`, so the two cannot disagree.
Outside a project the second half is replaced by a line saying there is no
`zuke.json` here to describe. `zuke -- --help` still reaches the build alone:
the build's parser skips the `--`, so anything after it, flag or target, reaches
the build unread by the global CLI. Outside any project the bare `zuke` prints
the global usage, and any other command reports itself unknown along with the
missing `zuke.json`. The one name both CLIs claim is `doc`, and the global one
answers it; the two do the same isolated `deno doc`, so nothing is lost. A
machine with no `zuke` at all, a CI runner say, can still use the `./zuke`
launcher `zuke setup` writes, which bootstraps the same pinned runtime and
installs the same dependencies.

Discovery has a trust gate, because it runs code you never named: a `zuke.json`
planted in a shared parent (`/tmp`, a shared checkout tree) would otherwise have
`zuke ci` in any directory below it run a stranger's `build.ts` with `-A`. So,
as git's `safe.directory` does, the forwarding refuses a build whose root
directory is owned by another user or is world-writable, and one whose
`zuke.json`, `zuke.ts`, named build file, `deno.lock`, `package-lock.json`,
`.npmrc` or config file is owned by another user or writable by everyone. A
symlinked file is judged by its target. Deno then does a walk of its own — it
discovers `deno.json`, `deno.jsonc` and `package.json` in the root's ancestors,
and an import map planted there rewrites what `build.ts` imports — and npm
installs a workspace's member from the `package-lock.json` and `.npmrc` at the
workspace's top. So any such ancestor file owned by another user is refused too.
The error names what was refused and the way forward: make the files yours, or
stop them being writable by everyone. The gate judges ownership, not intent: a
tree you extracted or cloned yourself is yours, and `zuke` in it runs its build.
Whenever the build discovery chose is not in the current directory, a stderr
line names it (`zuke: running <root>/build.ts`), so a forwarded run is never
silent about what it ran. On Windows, which reports no file ownership to
compare, the gate is inert, so a `zuke.json` in a shared writable location is
run as found.

The words the global CLI keeps for itself are `setup`, `import`, `doc` and
`upgrade`. `setup` and `import` cannot be the build's, because they exist to
create a project: if there were a build to run them you would not need them.
`doc` is the CLI's only so that `zuke doc jsr:@zuke/deno` works outside a
project too — it resolves the same specifier the build's own `doc` would, by the
same rule, so `zuke doc core` and the build's `zuke -- doc core` name the same
package. `upgrade` updates the installed CLI itself, which only the CLI can do,
and it has to work from inside a project too. `add`, `remove`, `cache` and
`relock` manage the project's dependencies and lock, so working on a Zuke
project needs only `zuke`, never a raw `deno` command. They are the CLI's rather
than the build's because they must work whatever core the project is on —
including one too old, or too broken, to update itself.

A target named `setup`, `import`, `upgrade`, `add`, `remove`, `cache` or
`relock` is therefore shadowed from the global command, and is reached as
`zuke -- setup`. That shadowing is silent: the CLI answers before it knows what
the build declares, and finding out would mean running the build on every `zuke
setup`.

## The global `zuke` CLI (`@zuke-build/cli` / `jsr:@zuke/cli`)

| Command                                   | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `zuke setup [options]`                    | Scaffold a starter `build.ts`, the `./zuke`/`zuke.ps1` launchers, `deno.json`, and `zuke.json` into a directory. See [Getting started](./getting-started.md#scaffold-a-project-with-zuke-setup). `--runtime node` scaffolds a Node project instead (a `package.json` with `@zuke/core` and `"type": "module"`, a `zuke.json` with `"runtime": "node"`, Node launchers, no `deno.json`), and is the default for a new project; an existing project keeps its own runtime unless `--runtime` says otherwise. `--runtime node` in a Deno project converts it in place: `zuke.json` gains `"runtime": "node"`, the launchers are rewritten for Node, `package.json` declares every `@zuke/*` package `deno.json` or the build file's inline `jsr:` specifiers import, and a `zuke` server in `.mcp.json` that runs the build with `deno run` is pointed at `node`; the build file and `deno.json` are kept. Setup does not move a Node project back to Deno. `--sdk python` scaffolds a build the Python SDK describes instead: a starter `build.py`, a `zuke.json` naming its `sdk.command` and the `@zuke/engine` release to run it on, and launchers that run the `zuke` binary of one release (the running `zuke`'s own, or `--zuke <version>`), with no `deno.json` and nothing from Deno's stack. See [Getting started](./getting-started.md#scaffold-a-python-project-with-zuke-setup---sdk-python).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `zuke import [options]`                   | Generate a `build.ts` with one target per `package.json` script or Makefile target, plus the same scaffolding as `setup`, on the same runtime (`--runtime`, default: the project's own, else Node); from a `pyproject.toml` task table (poe, pdm, hatch, taskipy or rye), a `build.py` scaffolded as `setup --sdk python` would. See [Getting started](./getting-started.md#migrate-an-existing-project-with-zuke-import).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `zuke doc <spec>`                         | Print a package's API via an isolated `deno doc`. A bare name takes the `@zuke` scope (`zuke doc core`), a scoped name takes only the scheme (`zuke doc @scope/pkg`), a path is resolved against your directory, and a `jsr:`/`npm:`/`https:` spec is used as-is.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `zuke upgrade [<version>]`                | Reinstall the global CLI from JSR, at the latest release or at `<version>` (which can be older). Needed because `deno install -g` writes a lockfile next to the shim, and that lock pins the installed CLI to the version it resolved on install day. For the latest release it re-runs the documented install (`deno install -A -g -f -n zuke jsr:@zuke/cli`, with `--reload`), so the shim stays unchanged and only the lock moves. On Deno 2.6 and later it also passes `--minimum-dependency-age=0`: Deno 2.9 skips releases from the last few days when it resolves a version, which would otherwise install an older release (or fail to find a pinned one). On Deno 2.7 and later, which write that lock, it reports success only once the lock resolves `@zuke/cli` to the requested release, and fails naming what was installed otherwise. `--dry-run` prints the command and installs nothing. `--force`/`-f` reinstalls even when the target is already running. It refuses an unpublished or yanked version. It refuses a CLI that does not run from JSR: an npm install is told to run `npm install -g @zuke-build/cli@latest`, a Homebrew install is told to run `brew upgrade zuke`, a Chocolatey install `choco upgrade zuke`, any other standalone binary is pointed at the GitHub release, and a local checkout is told to update where it came from. A binary is recognised as one before its main module is read, because a binary compiled from JSR still reports `jsr:@zuke/cli`. It also refuses when there is no global install to replace (`<root>/bin/.zuke/deno.json` under `DENO_INSTALL_ROOT` or `~/.deno`), so a one-off `deno run` or an install under another `--root` never gets a second `zuke`. On Windows, pinning a non-latest version is refused with the command to run from another shell, because that would grow the `zuke.cmd` that is running. With `--engine`, it moves a Python project instead of the CLI: `zuke upgrade --engine [<version>]` moves the project at or above the current directory to the latest `zuke` release, or to `<version>`. It rewrites the `./zuke` and `zuke.ps1` launchers to pin that release, with its archives' digests, and the `engine` field of `zuke.json` to the engine inside it, keeping every other field and the launcher variant. A project still on the Deno launchers moves to the binary ones. `--dry-run` only lists what it would rewrite. It refuses a project with its own `build.ts`, whose Zuke version is the core its lock resolves. |
| `zuke add <package...>`                   | Add packages to the project's `deno.json` imports and lock, by running `deno add` in the project root. Like `remove`, `cache` and `relock`, it refuses a build another SDK hosts, such as a Python one, which has no Deno code of its own: its wrappers come with the SDK. A bare name is a Zuke package (`zuke add docker gh` adds `jsr:@zuke/docker` and `jsr:@zuke/gh`), a scoped name is a JSR package (`@std/yaml`), and a `jsr:` or `npm:` specifier passes through. Anything else is refused rather than handed to Deno. It follows the project's `minimumDependencyAge` in `deno.json`, since `deno add` takes no age flag. In a project whose build runs on Node (`"runtime": "node"`), it runs `npm install --ignore-scripts` instead and adds to `package.json`: a bare name becomes the alias `@zuke/<name>` for `npm:@zuke-build/<name>`, an `npm:` specifier is installed as npm names it, and a JSR package is refused, since npm cannot install one. `--dry-run` prints the command.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `zuke remove <package...>`                | Remove packages from the project's `deno.json` and lock, by running `deno remove` in the project root, with the same names as `add`. It fails when `deno.json` did not change, since `deno remove` exits 0 when it finds nothing to remove. In a Node project it runs `npm uninstall --ignore-scripts` and fails when `package.json` did not change. `--dry-run` prints the command.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `zuke cache [<entrypoint>...] [options]`  | Fetch everything the build (and any entrypoint named) imports and record any resolution the lock is missing (`deno install --entrypoint build.ts` in the project root), keeping what the lock already pins: a warm-up for CI or for going offline. `--min-dep-age <age>` passes Deno's `--minimum-dependency-age` (minutes, an ISO-8601 duration such as `P2D`, a date, or `0` for the newest), on Deno 2.6 and later. In a Node project it runs `npm ci --ignore-scripts`, or `npm install --ignore-scripts` when there is no `package-lock.json` yet, and takes neither entrypoints nor `--min-dep-age`. `--dry-run` prints the command.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `zuke relock [<entrypoint>...] [options]` | Regenerate the project's lock from scratch: copy it to `<lock>.relock-backup`, empty it in place (written through, so a symlinked lock stays one), and run `deno install --entrypoint build.ts [<entrypoint>...] --frozen=false` in the project root. A failed install writes the old lock back byte for byte; a run that dies part-way leaves the backup, and the next `relock` refuses to start until you move it back or delete it. Reports the `@zuke/core` version before and after, warns when it resolved older (Deno's minimum dependency age), and names the JSR packages no longer locked, since only `build.ts` and the entrypoints you name are resolved. It works whatever core the project is on, which is what moves a project off a core whose own `outdated --update` cannot. It follows the project's `lock` setting (another path, or refuses when the lock is disabled); in a workspace member, run it at the workspace root, where Deno keeps the lock. Takes `--min-dep-age <age>` as `cache` does: on Deno 2.9, `zuke relock --min-dep-age 0` resolves releases from the last day too. In a Node project it regenerates `package-lock.json` behind the same backup, with `npm install --package-lock-only --ignore-scripts`, and takes neither entrypoints nor `--min-dep-age`. In a Node project, all four use the `npm` beside the Node the build runs on, or else the one on `PATH`, installing the pinned Node first when there is none new enough. `--dry-run` prints the command.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `zuke [target\|command]`                  | Anything else — `zuke ci`, `zuke --list`, `zuke graph`, `zuke mcp`, and bare `zuke` for the default target — is forwarded to the project's build, which runs on Node or Deno (installed first when missing). Needs a `zuke.json` in the current directory or a parent. A project with no `build.ts`, such as one `zuke setup --sdk python` scaffolds, is forwarded to the `@zuke/engine` release its `zuke.json` pins, so a Python build runs the same way, with no launcher; `--help` and `--version` name it by its `zuke.json` and that engine.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `zuke --help` / `-h`                      | Usage. After a command the CLI keeps for itself (`setup`, `import`, `doc`, `upgrade`, `add`, `remove`, `cache`, `relock`), anywhere in its arguments, `--help` or `-h` prints that command's usage and options instead, exits 0, and runs nothing: `zuke import --help` writes no file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `zuke --version` / `-V`                   | Print the installed `@zuke/cli` version on the first line, then — inside a project — the Zuke version the build runs on, labelled. That version is read from the project's lockfile (the `@zuke/core` it resolves): `deno.lock`, or the file its `deno.json` `lock` setting names. So it answers for a build on any core and runs nothing. Only a project with no lock, one that disables its lock (`"lock": false`), or one whose lock names no core, has its build asked instead, and a build on core older than 1.60.0 cannot answer that. On a terminal it prints one panel: CLI, install, core (or a hosted project's engine), project, the engine a standalone binary carries (`built-in`), the Deno a JSR install runs on, and platform. A binary has no Deno row, since its runtime is compiled in. The `install` row names how this `zuke` was installed — npm, JSR, Homebrew, a standalone binary, or source — and where it lives, since one machine can hold more than one. The plain form — piped, on CI, or under `--plain` / `ZUKE_PLAIN` — keeps the first line bare, so a script can read it. Exits 0 even when the build cannot answer: the reason goes to stderr. It reports versions, not health — use a build command for that.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

`setup` and `import` share `--dir <path>`, `--name <Class>`, `--build-file
<name>`, `--force`/`-f`, `--yes`/`-y`, and `--mcp`. Both refuse, with exit 1 and
before anything is written, an option they do not take (a misspelling, or a flag
of the other command), a stray argument, and a flag missing its value: a value
cannot start with `-` unless given inline, as `--name=-x`. `zuke setup --help`
and `zuke import --help` list the options each takes. A new TypeScript project's
build file is `build.ts`: the wizard asks, `--build-file` answers up front, and
`zuke.json` records the name. A project that already has a `zuke.json` or a
`zuke.ts` keeps its build file, and `--build-file` naming another is refused: to
rename one, rename the file, set `build` in `zuke.json`, and re-run `zuke setup
--force`, which rewrites the launchers and moves the `zuke` task setup wrote in
`deno.json`. A file of the chosen name that is already there and is not a Zuke
build is never taken over: the wizard asks for another name, and `--yes` fails
saying to pass `--build-file`. `--mcp` which also writes a `.mcp.json`
registering the build's own [MCP server](./mcp.md) (`node build.ts mcp`, or
`deno run -A build.ts mcp` on Deno) so an agent client picks the build up from
the first commit; `--allow-run` registers it with execution enabled and implies
`--mcp`. An existing `.mcp.json` is merged around its other servers, and an
existing `zuke` entry is kept unless `--force` is set. Both also ask which
launchers to write — `--bootstrap` (the default, and what `--yes` takes)
scaffolds launchers that download their pinned, checksum-verified runtime when
it is missing: Deno for a `build.ts` build, the `zuke` binary for a Python one.
A checkout needs nothing installed up front. `--no-bootstrap` scaffolds
launchers that require that runtime on `PATH` and fail closed without it, for a
project that must never download a tool from its build entry point.
`--bootstrap-deno` and `--no-bootstrap-deno` are the older spellings of the same
two flags. `--sdk python` scaffolds a `build.py`, a `zuke.json` and launchers
that run the `zuke` binary. `--zuke <version>` names the release those launchers
pin (default: the running `zuke`'s own), and `zuke.json` pins the engine inside
it. `--launcher-name <name>` (for when a `zuke/` directory already occupies the
launcher's name) and `--sdk python` apply to `setup` only; `import` additionally
takes `--from <package.json|makefile|pyproject>` to pin the source instead of
auto-detecting it (in that order: `package.json`, then a `Makefile`, then
`pyproject.toml`). Both finish by scaffolding the launchers (and, for a
`build.ts` build, `package.json` on Node or `deno.json` on Deno), so the very
next command you run can be your build's own CLI: `zuke`.

A build on Deno says where it stands on every run: its launchers, and `zuke`
when it runs the build without one or through one written before they did, print
one line to stderr, that builds on Deno are supported until October 2027 and
that `zuke setup --runtime node` moves the project to Node. A build on Node, or
one another SDK hosts, prints nothing of the kind.

A `pyproject.toml` import reads the first task table the file carries —
`[tool.poe.tasks]`, `[tool.pdm.scripts]`, `[tool.hatch.envs.default.scripts]`,
`[tool.taskipy.tasks]` or `[tool.rye.scripts]` — and scaffolds a Python build
instead: the project `zuke setup --sdk python` makes (a `zuke.json` naming
`sdk.command` and the pinned `engine`, the `zuke` binary launchers, no
`deno.json`), with a `build.py` whose targets run each command through `await
ctx.sh(...)`. `--zuke <version>` pins the release, as it does for `setup --sdk
python` (default: the running `zuke`'s own). A step naming another task (a poe
`sequence`, a pdm `composite`, a rye `chain`, a hatch script list, poe `deps`)
becomes a `depends_on` when nothing runs before it; one that follows a command
stays a `# TODO` in its place, since a dependency would run it first. A Python
`call`/`script`, an `expr`, a runner placeholder such as `{args}`, and any
command too shell-specific to split is kept as a `# TODO`.

## Your build's CLI (`zuke …`)

Everything below runs _your build_ — the `build.ts` in your project — as `zuke
<command>` from anywhere inside the project, through the global CLI's
forwarding. Shell completions (see [`zuke completions`](#zuke-completions)
below) attach to whichever launcher word you install them for.

| Command                                                                                             | Behaviour                                                                                                                                         |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `zuke <target>`                                                                                     | Run the target and all its transitive dependencies, in order.                                                                                     |
| `zuke <target> --skip <dep>`                                                                        | Run the target but skip the named dependency (repeatable).                                                                                        |
| `zuke <target> --parallel`                                                                          | Run independent targets concurrently (`--parallel=N` caps it).                                                                                    |
| `zuke <target> --no-cache`                                                                          | Ignore the incremental cache; re-run every target.                                                                                                |
| `zuke <target> --no-banner`                                                                         | Do not print the opening banner (also `ZUKE_NO_BANNER`).                                                                                          |
| `zuke <target> --plain`                                                                             | Plain output: no banner or colour (also `ZUKE_PLAIN`). See [Rich and plain output](#rich-and-plain-output).                                       |
| `zuke <target> --mask-output`                                                                       | Mask secrets in what target bodies print too, not only in Zuke's own lines. See [Secrets](./secrets.md#what-redaction-does--and-does-not--cover). |
| `zuke <target> --affected[=<base>]`                                                                 | Run only targets affected by files changed since a git base.                                                                                      |
| `zuke <target> --dry-run`                                                                           | Print the plan without executing any target body.                                                                                                 |
| `zuke <target> --preflight`                                                                         | Run only the validations' preflight checks (who may start the run) and stop; no target executes.                                                  |
| `zuke <target> --state`                                                                             | Persist [durable run state](./state.md) under `.zuke/runs`.                                                                                       |
| `zuke <target> --actor-kind human\|service`                                                         | Record whether a person or a machine asked (else `ZUKE_ACTOR_KIND`; default human) on the run's initiator.                                        |
| `zuke <target> --actor <name>`                                                                      | Attribute the run to `<name>` in its state record.                                                                                                |
| `zuke --list` / `-l`                                                                                | List all targets with descriptions and dependencies.                                                                                              |
| `zuke --list --json`                                                                                | Print the whole build surface (commands, flags, targets, parameters) as JSON.                                                                     |
| `zuke graph`                                                                                        | Print the dependency graph (`target → deps`).                                                                                                     |
| `zuke graph --output=html [--no-open]`                                                              | Render an interactive HTML graph into `.zuke/` and open it (`--no-open` writes it without launching a browser).                                   |
| `zuke completions print <shell>`                                                                    | Print a shell-completion script (`bash`, `zsh`, or `fish`).                                                                                       |
| `zuke completions install <shell>`                                                                  | Write the script and wire it into the shell's startup.                                                                                            |
| `zuke generate-ci [--check]`                                                                        | Write the declared CI workflow files (`--check` verifies they are up to date instead of writing).                                                 |
| `zuke mcp [--allow-run[=<globs>]] [--http <host:port>] [--protect <globs>] [--confirm-destructive]` | Run an MCP server over the build for AI agents, on stdio or HTTP ([details](./mcp.md)).                                                           |
| `zuke mcp --registry [--max-concurrent-runs <n>]`                                                   | Serve the [build registry](./registry.md) instead of this build — every registered pipeline as a tool.                                            |
| `zuke mcp --http <host:port> --allowed-origin <origin>`                                             | Permit one extra browser `Origin` on the HTTP transport (loopback is always allowed).                                                             |
| `zuke resume <id> [--signal <n>] [--data <json>]`                                                   | Resume a suspended run, optionally delivering a signal ([details](./orchestration.md)).                                                           |
| `zuke resume --check [<id>]`                                                                        | Reap abandoned runs, finish stranded cancellations, then re-check suspended runs (predicate waits, timeouts).                                     |
| `zuke resume <id> --resume-degraded`                                                                | Continue a resume whose record is degraded (a state write was permanently lost).                                                                  |
| `zuke runs list [--status] [--target] [--since] [--initiator <n>] [--limit] [--counts] [--json]`    | List persisted run records (or `--counts` for a status tally), newest first ([details](./state.md)).                                              |
| `zuke runs show <id> [--json]`                                                                      | Show one run's full per-target status and metadata.                                                                                               |
| `zuke runs prune [--keep <age>] [--keep-last <n>] [--dry-run]`                                      | Delete old terminal run records; never touches non-terminal runs.                                                                                 |
| `zuke cancel <id> [--actor <name>]`                                                                 | Cancel a run and run its compensations ([details](./orchestration.md#cancellation--compensation--oncancel)).                                      |
| `zuke force <id> <target> --outcome skipped\|succeeded [--reason <why>]`                            | Settle one target of a live run without running it ([details](./state.md#forcing-a-target--overrides)).                                           |
| `zuke register [--actor <name>] [--json]`                                                           | Register this build in the build registry (`--json` prints the written descriptor).                                                               |
| `zuke -- doc <spec>`                                                                                | Print a package's API docs (`deno doc <spec>`) from an isolated empty directory.                                                                  |
| `zuke -- --version` / `zuke -- -V`                                                                  | Print the Zuke version this build runs on, bare, so a script can read it.                                                                         |
| `zuke outdated [--exit-code] [--min-dep-age <age>] [--entrypoint <file>]`                           | Report the packages the lock (`deno.lock`, or `package-lock.json` on Node) resolves behind their latest release (needs the network).              |
| `zuke outdated --update [<package>...]`                                                             | Move those packages' locked versions up to the latest, or only the ones named (Deno only).                                                        |
| `zuke --help` / `-h`                                                                                | Usage.                                                                                                                                            |
| `zuke` (no target)                                                                                  | Run the `default` target if defined, else print `--list`.                                                                                         |

An unrecognised `--flag` is a **hard error**: Zuke names it, suggests the
nearest known flag when one is within two edits (`--dry-rn` → `--dry-run`), and
exits `1` without running anything. A typo used to be silently ignored, which
meant `--dry-rn` ran the build for real. The same applies to an unknown target
name. `--help` still wins when it appears alongside a bad flag, a bare `--`
separator is skipped, and a built-in given an inline value it does not accept
(`--skip=lint`) is told to pass the value as the next argument instead.

## `zuke graph`

Shows the build's dependency graph. By default it prints the terminal adjacency
listing (`target → deps`). With `--output=html` it renders the graph as an
interactive [Cytoscape](https://js.cytoscape.org/) diagram inside a
self-contained HTML page, writes it to `<repo root>/.zuke/graph.html`, and opens
it in your default browser. The repo root is located via the
[`zuke.json`](./paths.md#repo-root-reporoot) config file (falling back to the
current directory). Nodes are colour-coded by dependency depth (roots through
leaves) on a dark, glow-accented canvas. The page is interactive: pan and zoom
freely, **click a target** to highlight everything it connects to — its
transitive dependencies and dependents — and click the background (or **Reset**)
to clear the selection. Cytoscape loads from a pinned CDN, so the first view
needs internet access.

Targets in a [`group()`](./authoring.md#group-and-partof) are drawn inside a
labelled box (a Cytoscape compound node); the text listing tags them `[group:
name]`.

| Option          | Behaviour                                                  |
| --------------- | ---------------------------------------------------------- |
| `--output=html` | Render the interactive HTML page instead of terminal text. |
| `--no-open`     | With `--output=html`, write the file without opening it.   |

`graph` is a reserved command name: a target called `graph` can't be run by
name.

**Output:** each target prints `▶ name` on start, then `✔ name (1.2s)` or `✘
name (0.4s)`. A failure prints the error, aborts the remaining targets, and
exits `1`. A final summary lists every target's status and duration plus the
total. Under GitHub Actions, targets become collapsible log groups, failures
emit `::error::` annotations, and the summary is written to the job summary.

## `zuke completions`

`zuke completions` takes an explicit sub-action — `print` or `install` — then a
shell (`bash`, `zsh`, or `fish`). `print` writes the completion script to
stdout; the script completes the build's target names, the reserved commands
(`graph`, `generate-ci`, `completions`, `mcp`, `resume`, `runs`, `cancel`,
`register`, `doc`), the built-in option flags, and any declared
[parameters](./parameters.md) as `--flag` candidates. Unlisted targets
(`.unlisted()`) stay hidden, just as they are in `--list`.

Source the printed script for the current shell:

```sh
# bash — current shell, or append to ~/.bashrc
source <(zuke completions print bash)

# zsh — current shell, or write to a file named _zuke on your $fpath
source <(zuke completions print zsh)

# fish — current shell, or save to ~/.config/fish/completions/zuke.fish
zuke completions print fish | source
```

The script is a static snapshot of the build it was generated from, so
regenerate and re-source it when you add, rename, or remove targets — the same
model as `deno completions`. A missing or unknown sub-action or shell prints a
usage line and exits `1`. `completions` is a reserved command name: a target
called `completions` can't be run by name. The printed script registers the
completion against the words `zuke` and `./zuke`, so both of those forms
complete. `deno task zuke <target>` does not: a shell picks the completion from
the first word of the line, which is `deno` there — invoke `zuke` when you want
completion.

### Installing

`zuke completions install <shell>` does the wiring for you: it writes the script
to a file under your config directory and makes the shell load it on the next
start — no manual `source` step.

- **bash** → writes `~/.config/zuke/completions/zuke.bash` and appends a
  `source` line to `~/.bashrc`.
- **zsh** → writes `~/.config/zuke/completions/zuke.zsh` and appends a `source`
  line to `~/.zshrc`.
- **fish** → writes `~/.config/fish/completions/zuke.fish`, which fish loads
  automatically (no rc edit).

The config directory honours `$XDG_CONFIG_HOME`. Installing is idempotent: if
the rc file already sources the script, it is left untouched. The reserved
commands and option flags offered by completion come from a single registry
shared with the parser and `--help`, so they never drift out of sync.

## `zuke mcp`

Runs a [Model Context Protocol](https://modelcontextprotocol.io) server over the
build on stdio, so an AI agent can operate the pipeline through typed tool calls
instead of guessing shell commands. It exposes read tools (`list_targets`,
`describe_build`, `graph`, plus `list_runs`/`show_run` when a state store
resolves) and — only with `--allow-run` — one `run:<target>` tool per target
(plus `signal_run`, `resume_check` and `cancel_run`). Authorization tiers layer
on: `--allow-run=<globs>` limits which targets may be **invoked**, `--protect
<globs>` requires a `ZUKE_OPERATOR_TOKEN` for any run whose **plan** touches a
matching target, and `--confirm-destructive` makes a destructive run return its
plan until called with `confirm:true`. Every mutating or denied call is written
to an audit trail, readable on the host with `zuke runs show mcp-audit` and
deliberately not served over MCP.

`--http <host:port>` serves the streamable-HTTP transport instead of stdio
(loopback by default; a non-loopback bind must authenticate its callers — a
`ZUKE_MCP_TOKEN` bearer token, or an authenticator declared with
[`mcpAuth()`](./mcp.md)), and `--allowed-origin <origin>` permits one extra
browser origin. `--registry` serves the [build registry](./registry.md) instead
of this build — every registered pipeline becomes a `run:<buildId>:<target>`
tool, spawned in its own process, with `--max-concurrent-runs <n>` capping how
many run at once (default 4). `mcp` is a reserved command name. See the full
guide: [MCP server](./mcp.md).

## `zuke doc` (the build's own)

The build's `doc <spec>` (reached as `zuke -- doc <spec>`, since the global
`zuke doc` answers the bare form) prints a package's API by running `deno doc
<spec>` (e.g. `zuke -- doc jsr:@zuke/deno`) — but from a fresh empty directory
instead of the current one. Run inside a Node repository, a bare `deno doc
jsr:@zuke/...` resolves the repo's `node_modules/@types/*` and buries the API
under dozens of `Failed resolving types …` warnings; the isolated empty working
directory has nothing to resolve, so the output is just the API. `doc` is a
reserved command name. (This complements the generated
[`llms-full.txt`](../llms-full.txt) and each package's README `## API` block.)

This is the same command as the global `zuke doc` above, and resolves its
argument by the same rule: a bare name takes the `@zuke` scope (`core` becomes
`jsr:@zuke/core`), a scoped name takes only the scheme, a path — anything with a
leading `.`, an embedded `/`, or a source extension like `mod.ts` — is resolved
against your working directory before the isolated `deno doc` runs, and a
`jsr:`/`npm:`/`https:` specifier or absolute path is passed through unchanged.
The two used to differ, and the build's `doc core` reported a missing module
while the global `zuke doc core` printed the API.

## `zuke outdated`

On Deno it reads `deno.lock` and asks JSR, as described below. On Node it reads
`package-lock.json` instead: it compares the version the lock resolves for each
dependency your `package.json` declares (transitive ones are left to whatever
declares them) with the `latest` tag on the npm registry, with the same report,
the same `--exit-code`, and the same list of packages it could not check. A
package served from another registry, such as a JSR package installed through
`npm.jsr.io`, is listed as one it could not check, and so is a scoped package
whose lock entry records no source: its scope may point at a private registry,
so its name is never sent to the public one. `--update` and `--min-dep-age` are
Deno-only and are refused on Node: `zuke relock` re-resolves `package-lock.json`
to the newest versions `package.json` allows.

`zuke outdated` compares the versions your `deno.lock` resolves for every `jsr:`
specifier against the latest each package publishes, and prints the ones that
are behind:

```text
@zuke/git     1.5.0  →  1.11.0
@zuke/gcloud  1.1.0  →  1.3.0

2 packages are behind. Delete these entries from the lock (or the lock file) and re-run …
```

It exists for the case nothing else covers. A build whose specifiers are written
inline — `jsr:@zuke/git@^1` in `build.ts` and its helper modules, rather than in
a `deno.json` imports map — gets no signal from `deno outdated`, which reads
manifests. The lock keeps resolving the versions recorded when the build was
written, and `--frozen` is content with that, because a stale-but-valid lock is
exactly what `--frozen` is for. A build can therefore sit several minor versions
behind a wrapper for months, still hand-rolling a command the package has since
typed.

The **lock** is what it reads, not the import map: the lock records what a run
actually resolves, which is the number a stale pin hides.

A package the registry cannot answer for — a private scope, a rename, an offline
runner — does not fail the whole report, but it _is_ named in it:

```text
1 package could not be checked:
  @private/thing (1.0.0) — error sending request
```

That distinction is the point. A run behind a proxy that reached nothing at all
would otherwise print "every package is at its latest release", which is the
confident wrong answer this command exists to prevent. A missing lock file is an
outright error, for the same reason.

`--exit-code` makes it exit `1` when anything is behind **or** could not be
checked — a gate asking "are we current?" has not been told yes by a run that
never got an answer. Without the flag the command is a report and always exits
`0`.

It needs the network, which is why it is a command you run rather than a line in
`--list` or the run summary: those stay offline and instant. `outdated` is a
reserved command name.

Refreshing the lock afterwards is where the obvious moves all fail. Measured on
deno 2.9.5 against a stale entry for an inline `jsr:` specifier — the case this
command exists for — neither reload flavour changes the locked version:
`--reload=jsr:` re-resolves from cached registry metadata, and a bare `--reload`
re-downloads the sources behind the resolution while leaving the resolution
itself alone. `deno outdated --update` does re-resolve, but it reads manifests,
so it cannot see a specifier written inline rather than in an imports map.

What works is removing the stale entries from `deno.lock` and resolving afresh,
and `--update` does exactly that for you:

```console
$ zuke outdated --update
@std/encoding  1.0.5  →  1.0.11

1 package updated. Review the lock diff and commit it.
```

It drops the stale entries, re-resolves, and reports what moved. Name packages
to narrow it — `zuke outdated --update @zuke/git @zuke/gh` — and everything else
is left alone. It touches the lock and nothing else.

Two things about it are worth knowing, because both were surprising enough to be
measured rather than assumed.

A bump can legitimately fail to move, and is reported rather than claimed. If
the specifier is `jsr:@std/yaml@1.0.5`, re-resolution returns the same version
however often you ask — the specifier pins it, not the lock — so the package is
reported as _held_, naming the specifier responsible. Widening that range is an
edit to your source, which `--update` does not make for you.

The re-resolution needs both an entrypoint and a registry refresh. A bare `deno
install` resolves the manifest's dependencies, so it never writes back an inline
specifier at all; `--entrypoint` is what makes it see the build's module graph.
And Deno caches the registry's version listing, so without `--reload=jsr:` a
re-resolution happily picks the newest version it already knew about — landing
one release behind, silently, which is the failure this command exists to
prevent.

"Latest" means the newest release Deno would actually install. Deno refuses
releases younger than 24 hours by default (`minimumDependencyAge`), so a version
published this morning is not reported, and is not a target for `--update`,
until it is a day old. Yanked releases never are, and prereleases only for a
package that has published nothing else.

`--min-dep-age <age>` changes that age, in the same forms Deno's own flag takes:
minutes (`120`), an ISO-8601 duration (`P2D`, `PT12H`), or a date or timestamp
(`2025-09-16`). `--min-dep-age 0` ignores release age entirely. With `--update`
the value is passed on to `deno install`, so the lock can move to the release
the report offered:

```sh
zuke outdated --update --min-dep-age 0
```

By default the lock is re-resolved only from this build's entrypoint. If the
same `deno.lock` also serves another module graph — a workspace member's own
build, say — packages only that graph reaches are never rewritten. `--update`
checks that every package which depended on a dropped one depends on it again,
and restores the lock and names the missing link if one does not, rather than
leaving a lock that build's `--frozen` run would reject.

Name the other graphs with `--entrypoint <file>`, once for each, and they are
re-resolved together with the build:

```sh
zuke outdated --update --entrypoint packages/a/build.ts --entrypoint packages/b/build.ts
```

If you would rather do it by hand, deleting the whole lock also works, with one
caveat: in a repo that also has a `package.json`, resolving afresh walks the
whole npm tree and writes an `npm` section a jsr-only lock never had.

## Help

`--help` is a map of the surface, not the manual. It lists what exists in
labelled groups with one short line each: `Commands:`, then the flags that apply
to any run sorted by what they do — `Run options:` (how the run executes:
`--skip <dep>`, `--parallel[=N]`, `--affected[=<base>]`, `--dry-run`, …), `Run
record:` (`--state`, `--actor <name>`), `Output:` (`--no-banner`, `--plain`,
`--mask-output`) and `Info:` (`--list`, `--json`, `--help`, `--version`) — then
`Targets:` and `Parameters:`. Each flag shows the value it takes. It ends by
pointing at the per-command pages. Targets are listed alphabetically (in
`--list` too), so a long build stays scannable; each target's `depends on:` list
keeps its declared order.

`zuke <command> --help` is where a command's detail lives: its usage lines, its
full explanation, and the flags that qualify only it. `zuke mcp --help` carries
the authorization tiers, `zuke resume --help` the resume semantics, `zuke
outdated --help` what `--update` will and will not touch.

The split is why the main help fits on a screen. It used to be one block with
commands and flags interleaved and every explanation inlined, which made the
list of what exists hard to find inside the prose about how each thing behaves.

Both halves render from one source — the command and flag tables that also feed
shell completion and `--list --json` — so a command cannot exist without a help
entry, and its one-liner cannot drift from its detail. `--list --json` remains
the machine-readable surface; help text is for people and its layout is not a
contract.

## Parallel execution

By default targets run one at a time in a deterministic order. `--parallel` runs
independent targets concurrently while still completing every dependency before
its dependents; `--parallel=N` caps the number in flight (the default is the
host's CPU count). A target that may run alongside another buffers its whole
block — its header, the output of the commands it runs, what it logs to the
console, and its result — and prints it as a unit when it finishes, so
concurrent targets never interleave. The trade-off is that such a target's
output appears when it ends rather than live; a second Ctrl-C prints what
in-flight targets had written before the process exits. A target that can never
overlap another streams live. A service started with `.spawn()` in such a target
writes into its block, then straight to the terminal once the block is printed.
The first failure stops new launches; targets already running finish, and the
rest are reported as skipped. The build summary stays in declaration order
regardless.

Programmatic callers get the same behaviour via `execute(build, target, {
parallel: true })` (or a number) — see the
[programmatic API](./programmatic-api.md).

For parallelism scoped to specific targets rather than the whole build, put them
in a [`group()`](./authoring.md#group-and-partof) with `.partOf(...)` — the
group's members run concurrently even without `--parallel`.

## Incremental builds

Targets that declare
[`.inputs()`](./authoring.md#incremental-caching--inputs--outputs) are cached:
Zuke skips one (showing it `cached` in the summary) when its inputs are
unchanged since the last successful run and its outputs still exist.
Fingerprints live in `.zuke/cache.json`. `--no-cache` ignores the cache and
re-runs everything.

## Remote cache

The incremental cache is local. A **remote cache** shares a target's built
[`.outputs()`](./authoring.md#incremental-caching--inputs--outputs) across
machines: on a local miss, Zuke **restores** the outputs from the store instead
of rebuilding them; after a successful run it **uploads** them for the next
machine. It applies to targets that declare both `inputs` and `outputs`, and is
keyed by the same input fingerprint the local cache uses. A store outage is
never fatal — Zuke logs a warning and falls back to a local rebuild.

Four dependency-free backends ship, behind one `RemoteCacheStore` interface:

- **`FileSystemCacheStore`** — a shared or mounted directory (an NFS mount, a CI
  volume). Archives are `<dir>/<key>.tar.gz`.
- **`HttpCacheStore`** — `GET`/`PUT <url>/<key>` with an optional bearer token
  or any extra headers, and a base URL that may carry a query string. Works with
  an Azure Blob SAS URL, a Gradle-protocol or WebDAV cache, or your own
  endpoint.
- **`S3CacheStore`** — the HTTP store with each request SigV4-signed for `s3`:
  AWS S3, Cloudflare R2, MinIO and the other S3-compatible services, from
  `ZUKE_REMOTE_CACHE_S3_URL` and the `AWS_*` variables.
- **`GitHubActionsCacheStore`** — the GitHub Actions cache service, with the
  job's own `ACTIONS_RUNTIME_TOKEN` and `ACTIONS_RESULTS_URL`. Picked up
  automatically once the `zuke-build/zuke` action's `actions-cache` input
  (`bootstrap: { actionsCache: true }` in `cicd()`) exports them to the job —
  see [On GitHub Actions](./caching.md#on-github-actions).

Declare one in code with a typed `remoteCache()` override:

```ts
import { Build, HttpCacheStore, parameter, target } from "@zuke/core";

class CI extends Build {
  cacheToken = parameter("Cache auth token").secret().env("CACHE_TOKEN");
  override remoteCache() {
    return new HttpCacheStore({
      url: "https://cache.example.com",
      token: this.cacheToken.value,
    });
  }
  build = target().inputs("src").outputs("dist").executes(/* … */);
}
```

Or configure it from the environment (no build-file change) — handy for CI:

```sh
ZUKE_REMOTE_CACHE_URL=https://cache.example.com ZUKE_REMOTE_CACHE_TOKEN=… ./zuke ci
ZUKE_REMOTE_CACHE_S3_URL=https://my-bucket.s3.eu-west-1.amazonaws.com/zuke-cache AWS_REGION=eu-west-1 ./zuke ci   # + AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY
ZUKE_REMOTE_CACHE_DIR=/mnt/zuke-cache ./zuke ci     # filesystem backend
```

Precedence is: an explicit `execute({ remoteCache })` option, then the build's
`remoteCache()` override, then the `ZUKE_REMOTE_CACHE_*` environment variables
(a plain URL, then an S3 URL, then a directory), then the Actions credentials.
`--no-remote-cache` uses the local cache only for a run; `--no-cache` disables
both.

> **Note:** archive entry names use the POSIX `ustar` format (a 100-byte path
> limit), so extremely deep output paths are rejected with a clear error.

**Security.** The store URL and token are trusted configuration — outputs are
uploaded there and archives are extracted from it — so point them only at a
cache you control (a secret parameter or env var, not a hard-coded value), and
on CI restrict egress to the cache host so an overridden URL can't exfiltrate
artifacts. Restore is hardened against a poisoned store: an archive entry with
an absolute path or one containing `..` is rejected before any file is written,
so nothing lands outside the workspace.

## Affected targets

`--affected` restricts a run to the targets that a set of file changes can reach
— the monorepo-scale complement to the incremental cache. Zuke asks git for the
files changed since a base revision and keeps only the **affected** targets; the
rest are skipped (their prior outputs are assumed current, so a skipped
dependency still unblocks its dependents).

```sh
zuke ci --affected                 # vs HEAD (uncommitted changes)
zuke ci --affected=origin/main     # vs a base branch — the usual CI form
```

A target is affected when a changed file falls inside one of its declared
[`.inputs()`](./authoring.md#incremental-caching--inputs--outputs), **or** when
any of its dependencies is affected (affectedness flows downstream along
`dependsOn` and `triggers`). A target that declares **no** inputs can't be
proven unaffected, so it is always run — declare `inputs` on the targets you
want `--affected` to be able to skip. The base defaults to `HEAD`; pass
`--affected=<ref>` for any git revision (e.g. `origin/main`, a tag, or `main...`
for a merge-base comparison). Programmatic callers pass `{ affected: { base } }`
to `execute`, optionally with a `changedFiles` seam in place of git.

## Dry runs

`--dry-run` resolves the plan and reports every target that **would** run —
honouring `--skip` and each target's `onlyWhen` condition — without executing
any body or reading/writing the cache. Each planned target prints a `(dry run —
not executed)` line, and the summary reflects what would have run. Programmatic
callers pass `{ dryRun: true }` to `execute`.

## Durable run state

`--state` persists a versioned record of the run — its status, the graph it ran,
resolved non-secret parameters, and per-target progress — under `.zuke/runs`, so
it can be reconstructed after the process exits. `--actor <name>` labels who ran
it (else `ZUKE_ACTOR`, the CI actor, or `"anonymous"`). Both are no-ops if a
store is already configured via `ZUKE_STATE_URL` / `ZUKE_STATE_DIR` or the
build's `stateStore()` override. A plain run with none of these writes nothing.
See [Durable run state](./state.md) for the record shape, `ctx.state`, the
pluggable backends, and the [HTTP API](./state-api.md) for hosting a production
store.

## Resuming suspended runs

A run parked at a [`.waitsFor()`](./orchestration.md) gate is continued with
`zuke resume`. `--signal <name>` delivers a named external signal (with an
optional `--data <json>` payload); `--check [<run-id>]` is the cron/webhook
entry point and makes three passes — it **reaps abandoned runs** (a `running`
record whose [lease](./locks.md) can be acquired belongs to a dead process, so
it is returned to `suspended` and resumed in the same sweep, or settled `failed`
with its compensations if it is past the build's [`deadline()`](./state.md)),
then finishes runs left `cancelling` by a dead settler, then re-checks predicate
waits and enforces timeouts across suspended runs. Resumption is
**exactly-once** — concurrent resumers race a compare-and-swap and all but one
get `AlreadyResumedError` — and re-runs only the targets that hadn't yet
succeeded. `--force-graph` continues even if the build graph changed since the
run was suspended. See [Orchestration](./orchestration.md).

A resume **refuses** a run whose record is
[degraded](./state.md#degraded-records) — a state write was permanently lost
while it ran, so a target that actually succeeded may still be recorded
`running` or `pending`. A resume re-runs every target the record does not show
as `succeeded`, so continuing would run that target a **second time**.
`--resume-degraded` accepts that risk and continues; use it once you know those
targets are safe to repeat. `resume --check` counts a degraded run as failed on
every sweep — it cannot make that call for you — and prints the refusal so the
cause is visible; pass `--resume-degraded` to the sweep to let it through.

**What the sweep's failure count does _not_ include.** A run another process is
already driving, one it finished between the listing and the resume, and one
belonging to [another build](./orchestration.md#whose-run-is-it) are all
**skipped**, not counted — losing a race is not a fault, and a cron watching the
exit code needs it to mean something. Each is reported through the reporter, so
a sweep that advanced nothing still says why.

## Cancelling runs

`zuke cancel <run-id>` cancels a run and runs its
[compensations](./orchestration.md#cancellation--compensation--oncancel): every
target that had **succeeded** and declared `.onCancel(...)` is unwound in
reverse order, then the record settles `cancelled`. On a
[degraded record](./state.md#degraded-records) it also unwinds every target
whose success the record cannot rule out — anything not recorded `failed` or
`skipped` — and says so per compensation, because a lost write can hide a deploy
that really happened. `--actor <name>` attributes the cancellation in the audit
trail. Cancelling a run another process is executing stops it (a live run
re-reads its record on a timer, the
[status poll](./run-context.md#cancellation), and aborts within one interval of
it, or sooner on its next state write). `zuke cancel` says when it has left that
to the owning process: the cleanup in the run's bodies runs there, and the run's
locks come back once they have stopped. Cancelling an already-finished run is a
friendly no-op. `Ctrl-C` (or `SIGTERM`) cancels the run in the current process
the same way — a second `Ctrl-C` forces an immediate exit.

## Inspecting runs

`zuke runs` reads persisted [run records](./state.md) back from the store, so a
run's full status survives the process that produced it.

- `zuke runs list` prints one row per run — id, status, root target, actor, and
  creation time — newest first. Narrow it with `--status <s>` (one of `running`,
  `suspended`, `cancelling`, `succeeded`, `failed`, `cancelled`), `--target <t>`
  (only runs whose graph contains that target), `--since <iso>` (only runs
  created at or after an ISO-8601 timestamp), and `--limit <n>` (at most the
  newest N). The filters compose. Add `--counts` to print aggregate counts (a
  total and one line per status) instead of rows — with `--json` it emits `{
  total, byStatus }` (status keys sorted for stable output), honouring the same
  filters.
- `zuke runs show <run-id>` reconstructs one run in full: the header, resolved
  (non-secret) parameters, each target's status with its duration, error, or
  pending wait, and any external signals received.
- `zuke runs prune` deletes old records. `--keep <age>` (e.g. `90d`) keeps runs
  newer than that; `--keep-last <n>` always keeps the newest N; a run is deleted
  only when it is **terminal** and matches neither. **Non-terminal** runs
  (`suspended`, `running`, `cancelling`) are never pruned. At least one rule is
  required, and `--dry-run` reports what would go without deleting. See
  [retention](./state.md#retention) for who owns it on each backend.

Both accept `--json` — `list` emits the summary array, `show` emits the whole
record — for tools and agents. The store is resolved exactly as a run resolves
it (`ZUKE_STATE_URL` / `ZUKE_STATE_DIR`, the build's `stateStore()` override, or
the default `.zuke/runs`); with no store configured, both report a friendly
error. The MCP server's `list_runs`/`show_run` tools (see
[`zuke mcp`](#zuke-mcp) above) read the same store.

## Rich and plain output

The global `zuke` follows the same rules for its own commands: on a terminal
`--version` is a panel, `--help` opens with the logo and is painted (the build's
own half is painted by the project's core, from 1.67.0), and `setup`, `import`
and `upgrade` mark their outcome with ✔ or ✖; `--plain` or `ZUKE_PLAIN=1` gives
the plain text, and `ZUKE_PLAIN` or `ZUKE_NO_BANNER` drops the logo `--help`,
`setup` and `import` open with. `--plain` given to a command `zuke` forwards
stays in the build's arguments, for the build's own CLI to read. Every Deno
`zuke` spawns runs with `DENO_NO_UPDATE_CHECK=1`, so Deno's upgrade notice
cannot land in the middle of its output, and `@zuke/console` reads colour from
the same resolver, so a build logging through `ConsoleTasks` turns colour off
under `ZUKE_PLAIN` too.

On an interactive terminal the build's informational commands print a rich form:
`--version` is a small panel naming the core version, the runtime (Node or
Deno), TypeScript where known and the platform, and `--help`, `zuke <command>
--help`, `--list` and `graph` get coloured headings, names and dimmed detail.
The words and their order are the same as in the plain form; the rich form only
adds colour and a `◆` before each section heading.

Output is plain — exactly what these commands print into a pipe, so `zuke
--version` is a bare number — whenever any of these holds:

- stdout is not a terminal (piped or redirected);
- the run is on CI;
- `--plain` is passed, or `ZUKE_PLAIN=1` is set.

The three switches nest. `ZUKE_NO_BANNER=1` (`--no-banner`) removes only a run's
opening banner. `ZUKE_PLAIN=1` (`--plain`) is one level above it: it implies no
banner, turns colour off, and drops the informational commands' decoration; a
run keeps its target rules and closing summary table, which are its output
rather than decoration. The automatic fallback on CI and through a pipe drops
the decoration but keeps the banner, because a runner log is where a run's
version, platform and id are worth having. `NO_COLOR` keeps its usual meaning:
no colour, decoration intact. `ZUKE_PLAIN=0` (or `false`, `no`, empty) means not
plain, and an explicit `--plain` wins over the variable.
