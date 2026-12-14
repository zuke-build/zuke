// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The settings every `astro` subcommand shares, in three layers: the flags the
 * whole CLI takes ({@link AstroSettings}), the common flags of the commands
 * that load and render a project ({@link AstroProjectSettings}), and the flags
 * of the two commands that serve it ({@link AstroServerSettings}).
 *
 * Each layer adds its flags in {@link AstroSettings.optionArgs} after its
 * parent's, so a flag is assembled in exactly one place.
 *
 * @module
 */

import {
  type PathLike,
  type ToolResolution,
  ToolSettings,
} from "@zuke/core/tooling";

/**
 * Base for all `astro` subcommand settings: the binary is `astro`, with the
 * `--root`, `--config`, `--verbose`, `--silent` and `--json` flags every
 * subcommand takes.
 */
export abstract class AstroSettings extends ToolSettings {
  #root?: string;
  #config?: string;
  #verbose = false;
  #silent = false;
  #json = false;

  /** The default binary this wrapper invokes: `astro`. */
  protected override defaultTool(): string {
    return "astro";
  }

  /** Resolve the binary from `node_modules/.bin` by default — astro is an npm-distributed tool. */
  protected override defaultResolution(): ToolResolution {
    return "node_modules";
  }

  /** The project root, when it is not the working directory (`--root`). */
  root(path: PathLike): this {
    this.#root = String(path);
    return this;
  }

  /** Use an explicit config file instead of `astro.config.*` (`--config`). */
  config(path: PathLike): this {
    this.#config = String(path);
    return this;
  }

  /** Log verbosely, for debugging (`--verbose`). */
  verbose(): this {
    this.#verbose = true;
    return this;
  }

  /** Log nothing (`--silent`). */
  silent(): this {
    this.#silent = true;
    return this;
  }

  /** Log as JSON, for a machine to read (`--json`). */
  json(): this {
    this.#json = true;
    return this;
  }

  /** The subcommand and its positional arguments (`["add", "react"]`). */
  protected abstract subcommand(): string[];

  /** The option arguments; a subclass appends its own after `super`'s. */
  protected optionArgs(): string[] {
    const argv: string[] = [];
    if (this.#root !== undefined) argv.push("--root", this.#root);
    if (this.#config !== undefined) argv.push("--config", this.#config);
    if (this.#verbose) argv.push("--verbose");
    if (this.#silent) argv.push("--silent");
    if (this.#json) argv.push("--json");
    return argv;
  }

  /** Assemble the `astro` argv: the subcommand, then its options. */
  protected override buildArgs(): string[] {
    return [...this.subcommand(), ...this.optionArgs()];
  }
}

/**
 * The common flags of the commands that load and render a project (`dev`,
 * `build`, `preview`, `sync`): `--site`, `--base`, `--mode`, `--outDir` and
 * `--force`.
 */
export abstract class AstroProjectSettings extends AstroSettings {
  #site?: string;
  #base?: string;
  #mode?: string;
  #outDir?: string;
  #force = false;

  /** The deployed site's URL, overriding `site` in the config (`--site`). */
  site(url: string): this {
    this.#site = url;
    return this;
  }

  /** The base path the site is served under (`--base`). */
  base(pathname: string): this {
    this.#base = pathname;
    return this;
  }

  /** The mode, e.g. `production` or `staging` (`--mode`). */
  mode(name: string): this {
    this.#mode = name;
    return this;
  }

  /** The output directory, overriding `outDir` in the config (`--outDir`). */
  outDir(path: PathLike): this {
    this.#outDir = String(path);
    return this;
  }

  /** Clear the content layer cache first (`--force`). */
  force(): this {
    this.#force = true;
    return this;
  }

  /** Whether {@link force} was called. */
  protected forcing(): boolean {
    return this.#force;
  }

  /** The shared flags, then these common ones. */
  protected override optionArgs(): string[] {
    const argv = super.optionArgs();
    if (this.#site !== undefined) argv.push("--site", this.#site);
    if (this.#base !== undefined) argv.push("--base", this.#base);
    if (this.#mode !== undefined) argv.push("--mode", this.#mode);
    if (this.#outDir !== undefined) argv.push("--outDir", this.#outDir);
    if (this.#force) argv.push("--force");
    return argv;
  }
}

/**
 * The flags of the two commands that serve a project (`dev` and `preview`):
 * `--host`, `--port`, `--open`, `--allowed-hosts`, `--background` and
 * `--ignore-lock`.
 */
export abstract class AstroServerSettings extends AstroProjectSettings {
  #host?: readonly string[];
  #port?: number;
  #open?: readonly string[];
  #allowedHosts?: string;
  #background = false;
  #ignoreLock = false;

  /**
   * Listen beyond localhost (`--host`): on every address when called bare, or
   * on one `address` (`--host <address>`).
   */
  host(address?: string): this {
    this.#host = address === undefined ? ["--host"] : ["--host", address];
    return this;
  }

  /** Serve on a specific port (`--port`). */
  port(value: number): this {
    this.#port = value;
    return this;
  }

  /**
   * Open the site in the browser on start (`--open`): its root when called
   * bare, or a URL or pathname (`--open /about`).
   */
  open(target?: string): this {
    this.#open = target === undefined ? ["--open"] : ["--open", target];
    return this;
  }

  /**
   * The hostnames the server answers to beyond localhost (`--allowed-hosts`,
   * comma-separated).
   */
  allowedHosts(host: string, ...more: string[]): this {
    this.#allowedHosts = [host, ...more].join(",");
    return this;
  }

  /** Answer to any hostname (`--allowed-hosts true`). */
  allowAnyHost(): this {
    this.#allowedHosts = "true";
    return this;
  }

  /**
   * Start a detached background server and return once it is up
   * (`--background`), which also switches logging to JSON.
   *
   * Without it the task runs until the server is stopped, so a target that
   * starts a server for a later step (an e2e run, a health check) needs this.
   * `AstroTasks.status`, `logs` and `stop` then manage the running server.
   */
  background(): this {
    this.#background = true;
    return this;
  }

  /**
   * Start even when another server of the project is running, neither checking
   * nor writing its lock file (`--ignore-lock`). The new server is then not
   * one `stop`, `status` or `logs` can reach.
   *
   * Astro refuses it with {@link background} or {@link force}, which both rely
   * on the lock file, so the argv is refused here first.
   */
  ignoreLock(): this {
    this.#ignoreLock = true;
    return this;
  }

  /** The common flags, then the serving ones. */
  protected override optionArgs(): string[] {
    if (this.#ignoreLock && (this.#background || this.forcing())) {
      throw new Error(
        "AstroTasks: .ignoreLock() cannot be combined with .background() or " +
          ".force(), which both rely on the lock file; drop one of them.",
      );
    }
    const argv = super.optionArgs();
    if (this.#host !== undefined) argv.push(...this.#host);
    if (this.#port !== undefined) argv.push("--port", String(this.#port));
    if (this.#open !== undefined) argv.push(...this.#open);
    if (this.#allowedHosts !== undefined) {
      argv.push("--allowed-hosts", this.#allowedHosts);
    }
    if (this.#background) argv.push("--background");
    if (this.#ignoreLock) argv.push("--ignore-lock");
    return argv;
  }
}
