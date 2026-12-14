# @zuke/astro

Typed [Astro](https://astro.build) CLI task wrappers for
[Zuke](https://github.com/zuke-build/zuke#readme) builds — `dev`, `build`,
`preview`, `check`, `sync`, `add` and `info`.

```ts
import { AstroTasks } from "@zuke/astro";

await AstroTasks.check((s) => s.minimumFailingSeverity("warning"));
await AstroTasks.build((s) => s.site("https://example.com").outDir("dist"));
await AstroTasks.add((s) => s.integrations("react", "mdx").yes());
```

A server a later step depends on starts with `.background()`, so the task
returns once it is up instead of running until it is stopped. `status`, `logs`
and `stop` then manage it, acting on the dev server unless `.server("preview")`
says otherwise:

```ts
await AstroTasks.preview((s) => s.port(4321).background());
// ... run the e2e suite against http://localhost:4321 ...
await AstroTasks.logs((s) => s.server("preview"));
await AstroTasks.stop((s) => s.server("preview"));
```

<!-- ZUKE:API:START -->

## API

<details>
<summary>Full typed API — generated from <code>deno doc</code></summary>

````text
`@zuke/astro` — typed `AstroTasks` wrappers for the Astro CLI
(astro.build (https://astro.build)), for use in Zuke builds.

```ts
import { AstroTasks } from "@zuke/astro";

await AstroTasks.check((s) => s.minimumFailingSeverity("warning"));
await AstroTasks.build((s) => s.site("https://example.com").outDir("dist"));
```
@module

const AstroTasks: AstroTasksApi
  Typed task functions for the `astro` CLI.

class AstroAddSettings extends AstroSettings
  Settings for `astro add` (install and configure integrations).

  integrations(name: string, ...more: string[]): this
    The integrations to add, e.g. `react` or `@astrojs/tailwind` (positional).
    Calls accumulate; at least one is required.
  yes(): this
    Accept every prompt (`--yes`) — a build has no one to answer them, so
    without it the command waits on stdin.
  override protected subcommand(): string[]
    The subcommand and the integrations: `add <integrations...>`.
  override protected optionArgs(): string[]
    The shared flags, then `--yes`.

class AstroBuildSettings extends AstroProjectSettings
  Settings for `astro build` (build the site for deployment).

  devOutput(): this
    Build with development-mode output, for debugging (`--devOutput`).
  timings(): this
    Print a summary of where the build spent its time (`--timings`).
  override protected subcommand(): string[]
    The subcommand: `build`.
  override protected optionArgs(): string[]
    The common flags, then the build ones.

class AstroCheckSettings extends AstroSettings
  Settings for `astro check` (diagnostics, type checking included).

  watch(): this
    Keep checking as files change (`--watch`).
  tsconfig(path: PathLike): this
    Use this `tsconfig.json` (`--tsconfig`).
  minimumFailingSeverity(severity: AstroSeverity): this
    The lowest severity that fails the check (`--minimumFailingSeverity`;
    Astro's default is `error`).
  minimumSeverity(severity: AstroSeverity): this
    The lowest severity reported (`--minimumSeverity`; Astro's default is
    `hint`).
  preserveWatchOutput(): this
    Do not clear the output between checks in watch mode (`--preserveWatchOutput`).
  noSync(): this
    Skip the `astro sync` that runs before the check (`--noSync`).
  override protected subcommand(): string[]
    The subcommand: `check`.
  override protected optionArgs(): string[]
    The shared flags, then the check ones.

class AstroDevSettings extends AstroServerSettings
  Settings for `astro dev` (the development server).

  override protected subcommand(): string[]
    The subcommand: `dev`.

class AstroInfoSettings extends AstroSettings
  Settings for `astro info` (report the project's environment, for bug reports).

  copy(): this
    Copy the report to the clipboard without asking (`--copy`).
  override protected subcommand(): string[]
    The subcommand: `info`.
  override protected optionArgs(): string[]
    The shared flags, then `--copy`.

class AstroLogsSettings extends AstroServerControlSettings
  Settings for `astro <server> logs` (print the background server's output).

  follow(): this
    Keep streaming new output, like `tail -f` (`--follow`). The task then runs
    until the server stops or the process is killed.
  override protected verb(): AstroServerVerb
    The verb: `logs`.
  override protected optionArgs(): string[]
    The shared flags, then `--follow`.

class AstroPreviewSettings extends AstroServerSettings
  Settings for `astro preview` (serve the built site locally).

  override protected subcommand(): string[]
    The subcommand: `preview`.

abstract class AstroProjectSettings extends AstroSettings
  The common flags of the commands that load and render a project (`dev`,
  `build`, `preview`, `sync`): `--site`, `--base`, `--mode`, `--outDir` and
  `--force`.

  site(url: string): this
    The deployed site's URL, overriding `site` in the config (`--site`).
  base(pathname: string): this
    The base path the site is served under (`--base`).
  mode(name: string): this
    The mode, e.g. `production` or `staging` (`--mode`).
  outDir(path: PathLike): this
    The output directory, overriding `outDir` in the config (`--outDir`).
  force(): this
    Clear the content layer cache first (`--force`).
  protected forcing(): boolean
    Whether {@link force} was called.
  override protected optionArgs(): string[]
    The shared flags, then these common ones.

abstract class AstroServerControlSettings extends AstroSettings
  Base for the background-server subcommands: which server they act on, `dev`
  unless `server()` names `preview`.

  server(name: AstroServer): this
    Act on this server, `dev` (the default) or `preview` (the first word).
  abstract protected verb(): AstroServerVerb
    The verb after the server: `stop`, `status` or `logs`.
  override protected subcommand(): string[]
    The server, then the verb: `dev stop`.

abstract class AstroServerSettings extends AstroProjectSettings
  The flags of the two commands that serve a project (`dev` and `preview`):
  `--host`, `--port`, `--open`, `--allowed-hosts`, `--background` and
  `--ignore-lock`.

  host(address?: string): this
    Listen beyond localhost (`--host`): on every address when called bare, or
    on one `address` (`--host <address>`).
  port(value: number): this
    Serve on a specific port (`--port`).
  open(target?: string): this
    Open the site in the browser on start (`--open`): its root when called
    bare, or a URL or pathname (`--open /about`).
  allowedHosts(host: string, ...more: string[]): this
    The hostnames the server answers to beyond localhost (`--allowed-hosts`,
    comma-separated).
  allowAnyHost(): this
    Answer to any hostname (`--allowed-hosts true`).
  background(): this
    Start a detached background server and return once it is up
    (`--background`), which also switches logging to JSON.

    Without it the task runs until the server is stopped, so a target that
    starts a server for a later step (an e2e run, a health check) needs this.
    `AstroTasks.status`, `logs` and `stop` then manage the running server.
  ignoreLock(): this
    Start even when another server of the project is running, neither checking
    nor writing its lock file (`--ignore-lock`). The new server is then not
    one `stop`, `status` or `logs` can reach.

    Astro refuses it with {@link background} or {@link force}, which both rely
    on the lock file, so the argv is refused here first.
  override protected optionArgs(): string[]
    The common flags, then the serving ones.

abstract class AstroSettings extends ToolSettings
  Base for all `astro` subcommand settings: the binary is `astro`, with the
  `--root`, `--config`, `--verbose`, `--silent` and `--json` flags every
  subcommand takes.

  override protected defaultTool(): string
    The default binary this wrapper invokes: `astro`.
  override protected defaultResolution(): ToolResolution
    Resolve the binary from `node_modules/.bin` by default — astro is an npm-distributed tool.
  root(path: PathLike): this
    The project root, when it is not the working directory (`--root`).
  config(path: PathLike): this
    Use an explicit config file instead of `astro.config.*` (`--config`).
  verbose(): this
    Log verbosely, for debugging (`--verbose`).
  silent(): this
    Log nothing (`--silent`).
  json(): this
    Log as JSON, for a machine to read (`--json`).
  abstract protected subcommand(): string[]
    The subcommand and its positional arguments (`["add", "react"]`).
  protected optionArgs(): string[]
    The option arguments; a subclass appends its own after `super`'s.
  override protected buildArgs(): string[]
    Assemble the `astro` argv: the subcommand, then its options.

class AstroStatusSettings extends AstroServerControlSettings
  Settings for `astro <server> status` (report whether the project's
  background server is running, and where).

  override protected verb(): AstroServerVerb
    The verb: `status`.

class AstroStopSettings extends AstroServerControlSettings
  Settings for `astro <server> stop` (stop the project's background server).

  override protected verb(): AstroServerVerb
    The verb: `stop`.

class AstroSyncSettings extends AstroProjectSettings
  Settings for `astro sync` (generate the TypeScript types for every Astro
  module, without building).

  override protected subcommand(): string[]
    The subcommand: `sync`.

interface AstroTasksApi
  The shape of {@link AstroTasks}.

  dev(configure?: Configure<AstroDevSettings>): Promise<CommandOutput>
    Start the development server: `astro dev`.
  build(configure?: Configure<AstroBuildSettings>): Promise<CommandOutput>
    Build the site for deployment: `astro build`.
  preview(configure?: Configure<AstroPreviewSettings>): Promise<CommandOutput>
    Serve the built site locally: `astro preview`.
  check(configure?: Configure<AstroCheckSettings>): Promise<CommandOutput>
    Run diagnostics, type checking included: `astro check`.
  sync(configure?: Configure<AstroSyncSettings>): Promise<CommandOutput>
    Generate the types for every Astro module: `astro sync`.
  add(configure: Configure<AstroAddSettings>): Promise<CommandOutput>
    Install and configure integrations: `astro add <integrations...>`.
  info(configure?: Configure<AstroInfoSettings>): Promise<CommandOutput>
    Report the project's environment: `astro info`.
  stop(configure?: Configure<AstroStopSettings>): Promise<CommandOutput>
    Stop a background server: `astro dev stop` (or `preview stop`).
  status(configure?: Configure<AstroStatusSettings>): Promise<CommandOutput>
    Report a background server's state: `astro dev status` (or `preview status`).
  logs(configure?: Configure<AstroLogsSettings>): Promise<CommandOutput>
    Print a background server's output: `astro dev logs` (or `preview logs`).

type AstroServer = "dev" | "preview"
  The server a background-server subcommand acts on.

type AstroServerVerb = "stop" | "status" | "logs"
  A background-server subcommand: what is done to the server.

type AstroSeverity = "error" | "warning" | "hint"
  A diagnostic severity `astro check` reports or fails on.
````

</details>

<!-- ZUKE:API:END -->
