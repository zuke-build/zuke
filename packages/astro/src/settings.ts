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
 * `--root`, `--config`, `--verbose` and `--silent` flags every subcommand
 * takes.
 */
export abstract class AstroSettings extends ToolSettings {
  #root?: string;
  #config?: string;
  #verbose = false;
  #silent = false;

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

  /** The subcommand and its positional arguments (`["add", "react"]`). */
  protected abstract subcommand(): string[];

  /** The option arguments; a subclass appends its own after `super`'s. */
  protected optionArgs(): string[] {
    const argv: string[] = [];
    if (this.#root !== undefined) argv.push("--root", this.#root);
    if (this.#config !== undefined) argv.push("--config", this.#config);
    if (this.#verbose) argv.push("--verbose");
    if (this.#silent) argv.push("--silent");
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
 * `--host`, `--port`, `--open`, `--allowed-hosts` and `--background`.
 */
export abstract class AstroServerSettings extends AstroProjectSettings {
  #host?: readonly string[];
  #port?: number;
  #open?: readonly string[];
  #allowedHosts?: string;
  #background = false;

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
   */
  background(): this {
    this.#background = true;
    return this;
  }

  /** The common flags, then the serving ones. */
  protected override optionArgs(): string[] {
    const argv = super.optionArgs();
    if (this.#host !== undefined) argv.push(...this.#host);
    if (this.#port !== undefined) argv.push("--port", String(this.#port));
    if (this.#open !== undefined) argv.push(...this.#open);
    if (this.#allowedHosts !== undefined) {
      argv.push("--allowed-hosts", this.#allowedHosts);
    }
    if (this.#background) argv.push("--background");
    return argv;
  }
}
