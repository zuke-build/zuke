// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * `ClaudeTasks` — a typed wrapper for the
 * [Claude Code](https://docs.claude.com/en/docs/claude-code) CLI (`claude`),
 * in the same settings-lambda style as the other Zuke tool wrappers.
 *
 * The flagship task is {@link ClaudeTasksApi.run}: a non-interactive
 * (`--print`) invocation suitable for builds and CI — drive a prompt, pick a
 * model, constrain the tool set, and capture the response. The `mcp` and
 * `config` tasks are flexible command builders for the matching subcommand
 * groups, and `update` self-updates the CLI.
 *
 * ```ts
 * import { ClaudeTasks } from "@zuke/claude";
 *
 * const out = await ClaudeTasks.run((s) =>
 *   s.prompt("Summarise the staged diff in one line")
 *     .model("sonnet")
 *     .outputFormat("json")
 *     .allowedTools("Read", "Grep")
 * );
 * console.log(out.stdout);
 * ```
 *
 * Arguments stay a discrete argv array end-to-end — never a concatenated shell
 * string — so command construction is injection-free. Provide the API key (or
 * any other secret) through the shared `.env(...)` chainer, backed by a
 * `parameter().secret()` build input so Zuke masks it in CI output.
 *
 * @module
 */

import {
  type Configure,
  runSettings,
  SubcommandSettings,
  ToolSettings,
} from "@zuke/core/tooling";
import type { AbsolutePath } from "@zuke/core";
import { type ClaudeInstallSettings, installClaude } from "./install.ts";
import type { CommandOutput } from "@zuke/core/shell";

/** Output format for a headless `claude --print` run (`--output-format`). */
export type ClaudeOutputFormat = "text" | "json" | "stream-json";

/** Input format for a headless `claude --print` run (`--input-format`). */
export type ClaudeInputFormat = "text" | "stream-json";

/** Effort level for a run (`--effort`). */
export type ClaudeEffort = "low" | "medium" | "high" | "xhigh" | "max";

/** A settings file the CLI can load (`--setting-sources`). */
export type ClaudeSettingSource = "user" | "project" | "local";

/** Permission mode for a run (`--permission-mode`). */
export type ClaudePermissionMode =
  | "default"
  | "acceptEdits"
  | "bypassPermissions"
  | "plan";

/**
 * Settings for a non-interactive `claude --print` run — the build-friendly
 * way to send a single prompt and capture the response.
 */
export class ClaudeRunSettings extends ToolSettings {
  #prompt?: string;
  #model?: string;
  #fallbackModel?: string;
  #outputFormat?: ClaudeOutputFormat;
  #inputFormat?: ClaudeInputFormat;
  #allowedTools: string[] = [];
  #disallowedTools: string[] = [];
  #addDirs: string[] = [];
  #permissionMode?: ClaudePermissionMode;
  #dangerouslySkipPermissions = false;
  #appendSystemPrompt?: string;
  #maxTurns?: number;
  #mcpConfig?: string;
  #settings?: string;
  #sessionId?: string;
  #continue = false;
  #resume = false;
  #resumeId?: string;
  #verbose = false;
  #stdinPrompt?: string;
  #systemPrompt?: string;
  #jsonSchema?: string;
  #tools?: string[];
  #effort?: ClaudeEffort;
  #safeMode = false;
  #noSessionPersistence = false;
  #strictMcpConfig = false;
  #settingSources?: ClaudeSettingSource[];

  /** The underlying executable: `claude`. */
  protected override defaultTool(): string {
    return "claude";
  }

  /**
   * The prompt to run non-interactively, as the `--print` argument. One of
   * this or {@link stdinPrompt} is required.
   */
  prompt(text: string): this {
    this.#prompt = text;
    return this;
  }

  /** Pin the model by name or alias, e.g. `model("sonnet")` (`--model`). */
  model(id: string): this {
    this.#model = id;
    return this;
  }

  /** Model to fall back to when the primary is overloaded (`--fallback-model`). */
  fallbackModel(id: string): this {
    this.#fallbackModel = id;
    return this;
  }

  /** Shape of the printed response (`--output-format`). */
  outputFormat(format: ClaudeOutputFormat): this {
    this.#outputFormat = format;
    return this;
  }

  /** Shape of the supplied input (`--input-format`). */
  inputFormat(format: ClaudeInputFormat): this {
    this.#inputFormat = format;
    return this;
  }

  /** Allow only these tools, comma-joined into `--allowedTools`. Repeatable. */
  allowedTools(...tools: string[]): this {
    this.#allowedTools.push(...tools);
    return this;
  }

  /** Deny these tools, comma-joined into `--disallowedTools`. Repeatable. */
  disallowedTools(...tools: string[]): this {
    this.#disallowedTools.push(...tools);
    return this;
  }

  /** Grant the session access to extra directories (`--add-dir`). Repeatable. */
  addDir(...dirs: string[]): this {
    this.#addDirs.push(...dirs);
    return this;
  }

  /** How tool permissions are handled for the run (`--permission-mode`). */
  permissionMode(mode: ClaudePermissionMode): this {
    this.#permissionMode = mode;
    return this;
  }

  /** Bypass all permission prompts (`--dangerously-skip-permissions`). */
  dangerouslySkipPermissions(): this {
    this.#dangerouslySkipPermissions = true;
    return this;
  }

  /** Append text to the system prompt (`--append-system-prompt`). */
  appendSystemPrompt(text: string): this {
    this.#appendSystemPrompt = text;
    return this;
  }

  /** Cap the number of agentic turns (`--max-turns`). */
  maxTurns(turns: number): this {
    this.#maxTurns = turns;
    return this;
  }

  /** MCP server configuration, as a file path or inline JSON (`--mcp-config`). */
  mcpConfig(pathOrJson: string): this {
    this.#mcpConfig = pathOrJson;
    return this;
  }

  /** Settings, as a file path or inline JSON (`--settings`). */
  settings(pathOrJson: string): this {
    this.#settings = pathOrJson;
    return this;
  }

  /** Run under a specific session id (`--session-id`). */
  sessionId(id: string): this {
    this.#sessionId = id;
    return this;
  }

  /** Continue the most recent conversation (`--continue`). */
  continueSession(): this {
    this.#continue = true;
    return this;
  }

  /** Resume a conversation, optionally by session id (`--resume`). */
  resume(sessionId?: string): this {
    this.#resume = true;
    this.#resumeId = sessionId;
    return this;
  }

  /** Emit verbose logging (`--verbose`). */
  verbose(): this {
    this.#verbose = true;
    return this;
  }

  /**
   * Send the prompt on standard input instead of as an argument — `claude
   * --print` with no prompt operand reads it from stdin. For a prompt too
   * large for a command line, or one that should not appear in the process
   * table. With a {@link prompt} too, both are sent, as `cat file | claude -p
   * "question"` sends both: the prompt operand, and stdin as its input.
   */
  stdinPrompt(text: string): this {
    this.#stdinPrompt = text;
    return this;
  }

  /** Replace the default system prompt entirely (`--system-prompt`). */
  systemPrompt(text: string): this {
    this.#systemPrompt = text;
    return this;
  }

  /**
   * Validate the final answer against a JSON Schema, given as JSON text
   * (`--json-schema`). With `outputFormat("json")` the validated value is the
   * result's `structured_output` field.
   */
  jsonSchema(schema: string): this {
    this.#jsonSchema = schema;
    return this;
  }

  /**
   * The built-in tools to make available (`--tools`). Called with no names it
   * renders `--tools ""`, which makes none available.
   */
  tools(...names: string[]): this {
    this.#tools = names;
    return this;
  }

  /** The effort level for the session (`--effort`). */
  effort(level: ClaudeEffort): this {
    this.#effort = level;
    return this;
  }

  /**
   * Start with every customization — CLAUDE.md, skills, plugins, hooks, MCP
   * servers, custom agents — disabled (`--safe-mode`). Unlike `--bare`,
   * subscription (OAuth) authentication keeps working.
   */
  safeMode(): this {
    this.#safeMode = true;
    return this;
  }

  /** Don't save the session to disk (`--no-session-persistence`). */
  noSessionPersistence(): this {
    this.#noSessionPersistence = true;
    return this;
  }

  /** Only use MCP servers from `--mcp-config` (`--strict-mcp-config`). */
  strictMcpConfig(): this {
    this.#strictMcpConfig = true;
    return this;
  }

  /**
   * The setting sources to load (`--setting-sources`). Called with none it
   * renders `--setting-sources ""`, which loads no user, project or local
   * settings file.
   */
  settingSources(...sources: ClaudeSettingSource[]): this {
    this.#settingSources = sources;
    return this;
  }

  /** The prompt set with {@link stdinPrompt}, written to the CLI's stdin. */
  protected override stdinInput(): string | undefined {
    return this.#stdinPrompt;
  }

  /** Assemble the `claude --print` argv. */
  protected override buildArgs(): string[] {
    const argv = ["--print"];
    if (this.#prompt === undefined && this.#stdinPrompt === undefined) {
      throw new Error(
        "ClaudeTasks.run: .prompt() or .stdinPrompt() is required.",
      );
    }
    if (this.#prompt !== undefined) argv.push(this.#prompt);
    if (this.#model !== undefined) argv.push("--model", this.#model);
    if (this.#fallbackModel !== undefined) {
      argv.push("--fallback-model", this.#fallbackModel);
    }
    if (this.#outputFormat !== undefined) {
      argv.push("--output-format", this.#outputFormat);
    }
    if (this.#inputFormat !== undefined) {
      argv.push("--input-format", this.#inputFormat);
    }
    if (this.#allowedTools.length > 0) {
      argv.push("--allowedTools", this.#allowedTools.join(","));
    }
    if (this.#disallowedTools.length > 0) {
      argv.push("--disallowedTools", this.#disallowedTools.join(","));
    }
    if (this.#addDirs.length > 0) argv.push("--add-dir", ...this.#addDirs);
    if (this.#permissionMode !== undefined) {
      argv.push("--permission-mode", this.#permissionMode);
    }
    if (this.#dangerouslySkipPermissions) {
      argv.push("--dangerously-skip-permissions");
    }
    if (this.#appendSystemPrompt !== undefined) {
      argv.push("--append-system-prompt", this.#appendSystemPrompt);
    }
    if (this.#maxTurns !== undefined) {
      argv.push("--max-turns", String(this.#maxTurns));
    }
    if (this.#mcpConfig !== undefined) {
      argv.push("--mcp-config", this.#mcpConfig);
    }
    if (this.#settings !== undefined) argv.push("--settings", this.#settings);
    if (this.#sessionId !== undefined) {
      argv.push("--session-id", this.#sessionId);
    }
    if (this.#continue) argv.push("--continue");
    if (this.#resume) {
      argv.push("--resume");
      if (this.#resumeId !== undefined) argv.push(this.#resumeId);
    }
    if (this.#verbose) argv.push("--verbose");
    if (this.#systemPrompt !== undefined) {
      argv.push("--system-prompt", this.#systemPrompt);
    }
    if (this.#jsonSchema !== undefined) {
      argv.push("--json-schema", this.#jsonSchema);
    }
    if (this.#tools !== undefined) argv.push("--tools", this.#tools.join(","));
    if (this.#effort !== undefined) argv.push("--effort", this.#effort);
    if (this.#safeMode) argv.push("--safe-mode");
    if (this.#noSessionPersistence) argv.push("--no-session-persistence");
    if (this.#strictMcpConfig) argv.push("--strict-mcp-config");
    if (this.#settingSources !== undefined) {
      argv.push("--setting-sources", this.#settingSources.join(","));
    }
    return argv;
  }
}

/**
 * Shared builder for `claude <group> …` subcommand groups (`mcp`, `config`):
 * name the verb and operands with `.command(...)` and pass anything else with
 * `.flag(...)`.
 */
export abstract class ClaudeCommandSettings extends SubcommandSettings {
  /** The underlying executable: `claude`. */
  protected override defaultTool(): string {
    return "claude";
  }

  /** The leading subcommand group token, e.g. `"mcp"`. */
  protected abstract group(): string;

  /** Lead the `claude <group> …` argv with the subcommand group token. */
  protected override leadingTokens(): string[] {
    return [this.group()];
  }
}

/** Settings for a `claude mcp …` invocation (manage MCP servers). */
export class ClaudeMcpSettings extends ClaudeCommandSettings {
  /** The leading subcommand group token: `"mcp"`. */
  protected override group(): string {
    return "mcp";
  }
}

/** Settings for a `claude config …` invocation (manage configuration). */
export class ClaudeConfigSettings extends ClaudeCommandSettings {
  /** The leading subcommand group token: `"config"`. */
  protected override group(): string {
    return "config";
  }
}

/** Settings for `claude update` (self-update the CLI). */
export class ClaudeUpdateSettings extends ToolSettings {
  /** The underlying executable: `claude`. */
  protected override defaultTool(): string {
    return "claude";
  }

  /** Assemble the `claude update` argv. */
  protected override buildArgs(): string[] {
    return ["update"];
  }
}

/** The shape of {@link ClaudeTasks}. */
export interface ClaudeTasksApi {
  /** Run a prompt non-interactively (`claude --print`). */
  run(configure?: Configure<ClaudeRunSettings>): Promise<CommandOutput>;
  /** Manage MCP servers (`claude mcp …`). */
  mcp(configure?: Configure<ClaudeMcpSettings>): Promise<CommandOutput>;
  /** Manage configuration (`claude config …`). */
  config(configure?: Configure<ClaudeConfigSettings>): Promise<CommandOutput>;
  /** Self-update the CLI (`claude update`). */
  update(configure?: Configure<ClaudeUpdateSettings>): Promise<CommandOutput>;
  /**
   * Install the CLI from Claude Code's native release, the binary its own
   * installer downloads, and resolve to the installed `claude`. The download
   * is checked against a SHA-256 before it is installed: the one
   * {@link ClaudeInstallSettings.checksums} pins, or else the one the
   * release's manifest records. Nothing runs at install time. Point a task at
   * the result with `.toolPath(...)`.
   *
   * ```ts
   * const claude = await ClaudeTasks.install((s) => s.version("2.1.337"));
   * await ClaudeTasks.run((s) => s.toolPath(String(claude)).prompt("hi"));
   * ```
   */
  install(configure: Configure<ClaudeInstallSettings>): Promise<AbsolutePath>;
}

/** Typed task functions for the Claude Code CLI. */
export const ClaudeTasks: ClaudeTasksApi = {
  run(configure?: Configure<ClaudeRunSettings>): Promise<CommandOutput> {
    return runSettings(new ClaudeRunSettings(), configure);
  },
  mcp(configure?: Configure<ClaudeMcpSettings>): Promise<CommandOutput> {
    return runSettings(new ClaudeMcpSettings(), configure);
  },
  config(configure?: Configure<ClaudeConfigSettings>): Promise<CommandOutput> {
    return runSettings(new ClaudeConfigSettings(), configure);
  },
  update(configure?: Configure<ClaudeUpdateSettings>): Promise<CommandOutput> {
    return runSettings(new ClaudeUpdateSettings(), configure);
  },
  install(configure: Configure<ClaudeInstallSettings>): Promise<AbsolutePath> {
    return installClaude(configure);
  },
};
