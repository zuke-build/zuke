# @zuke/claude

Typed [Claude Code](https://docs.claude.com/en/docs/claude-code) CLI (`claude`)
task wrapper for [Zuke](https://github.com/zuke-build/zuke#readme) builds, in a
fluent settings-lambda API. The flagship task is `run` — a non-interactive
(`--print`) invocation for builds and CI — alongside `mcp`/`config` command
builders and `update`. Arguments stay a discrete argv array, so command
construction is injection-free.

```ts
import { ClaudeTasks } from "@zuke/claude";

// Headless prompt: capture a structured response.
const out = await ClaudeTasks.run((s) =>
  s.prompt("Summarise the staged diff in one line")
    .model("sonnet")
    .outputFormat("json")
    .allowedTools("Read", "Grep")
);
console.log(out.stdout);

// Manage MCP servers and config with flexible command builders.
await ClaudeTasks.mcp((s) => s.command("add", "fs").flag("transport", "stdio"));
await ClaudeTasks.config((s) => s.command("set", "-g", "theme", "dark"));

// Keep the CLI current in CI provisioning.
await ClaudeTasks.update();
```

Pass the API key (or any secret) through the shared `.env(...)` chainer, backed
by a `parameter().secret()` build input so Zuke masks it in CI output:

```ts
await ClaudeTasks.run((s) =>
  s.prompt("Review the diff").env({ ANTHROPIC_API_KEY: this.apiKey.value })
);
```

<!-- ZUKE:API:START -->

## API

<details>
<summary>Full typed API — generated from <code>deno doc</code></summary>

````text
`@zuke/claude` — a typed Claude Code (https://docs.claude.com/en/docs/claude-code)
CLI (`claude`) task wrapper for Zuke builds.

Drive a prompt non-interactively with `run`, manage MCP servers and config
with the `mcp`/`config` builders, and self-update with `update` — all in the
settings-lambda style shared by every Zuke tool wrapper.

```ts
import { ClaudeTasks } from "@zuke/claude";

await ClaudeTasks.run((s) =>
  s.prompt("Draft a release note for the staged diff").model("sonnet")
);
```
@module

const CLAUDE_RELEASES_URL: "https://downloads.claude.ai/claude-code-releases"
  Where Claude Code's native releases are published.

const ClaudeTasks: ClaudeTasksApi
  Typed task functions for the Claude Code CLI.

abstract class ClaudeCommandSettings extends SubcommandSettings
  Shared builder for `claude <group> …` subcommand groups (`mcp`, `config`):
  name the verb and operands with `.command(...)` and pass anything else with
  `.flag(...)`.

  override protected defaultTool(): string
    The underlying executable: `claude`.
  abstract protected group(): string
    The leading subcommand group token, e.g. `"mcp"`.
  override protected leadingTokens(): string[]
    Lead the `claude <group> …` argv with the subcommand group token.

class ClaudeConfigSettings extends ClaudeCommandSettings
  Settings for a `claude config …` invocation (manage configuration).

  override protected group(): string
    The leading subcommand group token: `"config"`.

class ClaudeInstallSettings
  Fluent settings for {@link ClaudeTasks.install}: the release to install and
  where to put it. {@link version} is required.

  version_?: string
    The exact release to install. Set by {@link version}.
  destDir_?: PathLike
    The install directory. Set by {@link destDir}.
  checksums_?: Readonly<Record<string, string>>
    Pinned SHA-256s, by platform name. Set by {@link checksums}.
  platform_?: InstallPlatform
    The platform to install for. Set by {@link platform}.
  download_?: DownloadFn
    The downloader. Set by {@link download}.
  fetchManifest_?: ManifestFetcher
    The manifest fetcher. Set by {@link fetchManifest}.
  version(version: string): this
    The exact release, such as `"2.1.337"`. A channel such as `latest` is
    refused: a build installs the same CLI every time it runs.
  destDir(dir: PathLike): this
    The directory to install `claude` into. Defaults to a per-version
    directory under `.zuke/tools`, so two versions never share a path.
  checksums(byPlatform: Readonly<Record<string, string>>): this
    Pin the binary's SHA-256 for each platform, keyed by the release's
    platform name (`linux-x64`, `darwin-arm64`, `win32-x64`, …). With a pin
    the release manifest is not fetched, so the integrity check does not
    rest on the download host. Without one, the checksum the release's
    `manifest.json` records is used; a platform missing from the pins is
    refused, never installed unchecked.
  platform(platform: InstallPlatform): this
    Install for this platform rather than the host's.
  download(fn: DownloadFn): this
    Override the downloader (an HTTPS download by default; a test seam).
  fetchManifest(fn: ManifestFetcher): this
    Override how the release manifest is fetched (a test seam).

class ClaudeMcpSettings extends ClaudeCommandSettings
  Settings for a `claude mcp …` invocation (manage MCP servers).

  override protected group(): string
    The leading subcommand group token: `"mcp"`.

class ClaudeRunSettings extends ToolSettings
  Settings for a non-interactive `claude --print` run — the build-friendly
  way to send a single prompt and capture the response.

  override protected defaultTool(): string
    The underlying executable: `claude`.
  prompt(text: string): this
    The prompt to run non-interactively, as the `--print` argument. One of
    this or {@link stdinPrompt} is required.
  model(id: string): this
    Pin the model by name or alias, e.g. `model("sonnet")` (`--model`).
  fallbackModel(id: string): this
    Model to fall back to when the primary is overloaded (`--fallback-model`).
  outputFormat(format: ClaudeOutputFormat): this
    Shape of the printed response (`--output-format`).
  inputFormat(format: ClaudeInputFormat): this
    Shape of the supplied input (`--input-format`).
  allowedTools(...tools: string[]): this
    Allow only these tools, comma-joined into `--allowedTools`. Repeatable.
  disallowedTools(...tools: string[]): this
    Deny these tools, comma-joined into `--disallowedTools`. Repeatable.
  addDir(...dirs: string[]): this
    Grant the session access to extra directories (`--add-dir`). Repeatable.
  permissionMode(mode: ClaudePermissionMode): this
    How tool permissions are handled for the run (`--permission-mode`).
  dangerouslySkipPermissions(): this
    Bypass all permission prompts (`--dangerously-skip-permissions`).
  appendSystemPrompt(text: string): this
    Append text to the system prompt (`--append-system-prompt`).
  maxTurns(turns: number): this
    Cap the number of agentic turns (`--max-turns`).
  mcpConfig(pathOrJson: string): this
    MCP server configuration, as a file path or inline JSON (`--mcp-config`).
  settings(pathOrJson: string): this
    Settings, as a file path or inline JSON (`--settings`).
  sessionId(id: string): this
    Run under a specific session id (`--session-id`).
  continueSession(): this
    Continue the most recent conversation (`--continue`).
  resume(sessionId?: string): this
    Resume a conversation, optionally by session id (`--resume`).
  verbose(): this
    Emit verbose logging (`--verbose`).
  stdinPrompt(text: string): this
    Send the prompt on standard input instead of as an argument — `claude --print` with no prompt operand reads it from stdin. For a prompt too
    large for a command line, or one that should not appear in the process
    table. With a {@link prompt} too, both are sent, as `cat file | claude -p "question"` sends both: the prompt operand, and stdin as its input.
  systemPrompt(text: string): this
    Replace the default system prompt entirely (`--system-prompt`).
  jsonSchema(schema: string): this
    Validate the final answer against a JSON Schema, given as JSON text
    (`--json-schema`). With `outputFormat("json")` the validated value is the
    result's `structured_output` field.
  tools(...names: string[]): this
    The built-in tools to make available (`--tools`). Called with no names it
    renders `--tools ""`, which makes none available.
  effort(level: ClaudeEffort): this
    The effort level for the session (`--effort`).
  safeMode(): this
    Start with every customization — CLAUDE.md, skills, plugins, hooks, MCP
    servers, custom agents — disabled (`--safe-mode`). Unlike `--bare`,
    subscription (OAuth) authentication keeps working.
  noSessionPersistence(): this
    Don't save the session to disk (`--no-session-persistence`).
  strictMcpConfig(): this
    Only use MCP servers from `--mcp-config` (`--strict-mcp-config`).
  settingSources(...sources: ClaudeSettingSource[]): this
    The setting sources to load (`--setting-sources`). Called with none it
    renders `--setting-sources ""`, which loads no user, project or local
    settings file.
  override protected stdinInput(): string | undefined
    The prompt set with {@link stdinPrompt}, written to the CLI's stdin.
  override protected buildArgs(): string[]
    Assemble the `claude --print` argv.

class ClaudeUpdateSettings extends ToolSettings
  Settings for `claude update` (self-update the CLI).

  override protected defaultTool(): string
    The underlying executable: `claude`.
  override protected buildArgs(): string[]
    Assemble the `claude update` argv.

interface ClaudeTasksApi
  The shape of {@link ClaudeTasks}.

  run(configure?: Configure<ClaudeRunSettings>): Promise<CommandOutput>
    Run a prompt non-interactively (`claude --print`).
  mcp(configure?: Configure<ClaudeMcpSettings>): Promise<CommandOutput>
    Manage MCP servers (`claude mcp …`).
  config(configure?: Configure<ClaudeConfigSettings>): Promise<CommandOutput>
    Manage configuration (`claude config …`).
  update(configure?: Configure<ClaudeUpdateSettings>): Promise<CommandOutput>
    Self-update the CLI (`claude update`).
  install(configure: Configure<ClaudeInstallSettings>): Promise<AbsolutePath>
    Install the CLI from Claude Code's native release, the binary its own
    installer downloads, and resolve to the installed `claude`. The download
    is checked against a SHA-256 before it is installed: the one
    {@link ClaudeInstallSettings.checksums} pins, or else the one the
    release's manifest records. Nothing runs at install time. Point a task at
    the result with `.toolPath(...)`.

    ```ts
    const claude = await ClaudeTasks.install((s) => s.version("2.1.337"));
    await ClaudeTasks.run((s) => s.toolPath(String(claude)).prompt("hi"));
    ```

type ClaudeEffort = "low" | "medium" | "high" | "xhigh" | "max"
  Effort level for a run (`--effort`).

type ClaudeInputFormat = "text" | "stream-json"
  Input format for a headless `claude --print` run (`--input-format`).

type ClaudeOutputFormat = "text" | "json" | "stream-json"
  Output format for a headless `claude --print` run (`--output-format`).

type ClaudePermissionMode = "default" | "acceptEdits" | "bypassPermissions" | "plan"
  Permission mode for a run (`--permission-mode`).

type ClaudeSettingSource = "user" | "project" | "local"
  A settings file the CLI can load (`--setting-sources`).

type ManifestFetcher = (url: string) => Promise<unknown>
  Fetches a release's `manifest.json` and returns it parsed: an HTTPS fetch
  in production, a fake in tests.
````

</details>

<!-- ZUKE:API:END -->
