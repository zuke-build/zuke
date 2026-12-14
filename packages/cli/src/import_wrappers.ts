// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The typed wrappers `zuke import` emits in place of `CmdTasks.exec`: which
 * `@zuke/<tool>` task runs a command, so an imported `eslint src` becomes
 * `EslintTasks.lint((s) => s.args("src"))` instead of a generic exec that
 * discards the wrapper's typed flags and tool resolution.
 *
 * A row maps a binary and the subcommand words after it to the task whose
 * settings, left unconfigured, build exactly that argv: `[bin, ...sub]`. The
 * rest of the command rides `.args(...)`, which a wrapper appends after its own
 * arguments, so the translated task spawns the very argv the script did.
 * `tests/import_wrappers_test.ts` checks every row against the real package,
 * argv and resolution mode alike, so a row cannot drift from its wrapper.
 *
 * @module
 */

/** Where a wrapper finds its binary when a call does not say. */
export type Resolution = "node_modules" | "path";

/** One typed task that runs a command, and how its wrapper resolves the tool. */
export interface WrapperRow {
  /** The binary, as a script names it (`eslint`, `git`). */
  readonly bin: string;
  /** The subcommand words the task itself supplies (`["run"]` for `vitest run`). */
  readonly sub: readonly string[];
  /** The package's name after `@zuke/` (`eslint`). */
  readonly pkg: string;
  /** The exported `*Tasks` object (`EslintTasks`). */
  readonly object: string;
  /** The task method on it (`lint`). */
  readonly method: string;
  /** The wrapper's own default resolution mode. */
  readonly resolution: Resolution;
}

/** A row for each listed subcommand of one wrapper (`""` for the bare binary). */
function rows(
  bin: string,
  pkg: string,
  object: string,
  resolution: Resolution,
  methods: Readonly<Record<string, string>>,
): WrapperRow[] {
  return Object.entries(methods).map(([sub, method]) => ({
    bin,
    sub: sub === "" ? [] : sub.split(" "),
    pkg,
    object,
    method,
    resolution,
  }));
}

/** The subcommands Terraform and OpenTofu share, and their task names. */
const IAC_METHODS: Readonly<Record<string, string>> = {
  init: "init",
  validate: "validate",
  plan: "plan",
  apply: "apply",
  destroy: "destroy",
  fmt: "fmt",
  output: "output",
};

/** Every command a typed wrapper runs as-is; see the module docs. */
export const WRAPPERS: readonly WrapperRow[] = [
  // Tools whose wrapper resolves through node_modules/.bin.
  ...rows("eslint", "eslint", "EslintTasks", "node_modules", { "": "lint" }),
  ...rows("biome", "biome", "BiomeTasks", "node_modules", {
    check: "check",
    format: "format",
    lint: "lint",
    ci: "ci",
  }),
  ...rows("cspell", "cspell", "CspellTasks", "node_modules", { lint: "lint" }),
  ...rows("dprint", "dprint", "DprintTasks", "node_modules", {
    fmt: "fmt",
    check: "check",
  }),
  ...rows("oxlint", "oxlint", "OxlintTasks", "node_modules", { "": "lint" }),
  ...rows("knip", "knip", "KnipTasks", "node_modules", { "": "run" }),
  ...rows("dpdm", "dpdm", "DpdmTasks", "node_modules", { "": "analyze" }),
  ...rows("lint-staged", "lint-staged", "LintStagedTasks", "node_modules", {
    "": "run",
  }),
  ...rows("tsc", "tsc", "TscTasks", "node_modules", {
    "": "tsc",
    "--build": "build",
  }),
  ...rows("tsc-alias", "tsc-alias", "TscAliasTasks", "node_modules", {
    "": "run",
  }),
  ...rows("tsup", "tsup", "TsupTasks", "node_modules", { "": "build" }),
  ...rows("tsdown", "tsdown", "TsdownTasks", "node_modules", {
    "": "build",
    migrate: "migrate",
  }),
  ...rows("vite", "vite", "ViteTasks", "node_modules", {
    dev: "dev",
    build: "build",
    preview: "preview",
  }),
  ...rows("storybook", "storybook", "StorybookTasks", "node_modules", {
    dev: "dev",
    build: "build",
  }),
  ...rows("astro", "astro", "AstroTasks", "node_modules", {
    dev: "dev",
    build: "build",
    preview: "preview",
    check: "check",
    sync: "sync",
    info: "info",
    // `astro preview stop` stays on the `preview` row with `.args("stop")`,
    // which runs the same argv: a row cannot express `.server("preview")`.
    "dev stop": "stop",
    "dev status": "status",
    "dev logs": "logs",
  }),
  ...rows("nest", "nest", "NestTasks", "node_modules", {
    build: "build",
    start: "start",
    info: "info",
  }),
  ...rows("jest", "jest", "JestTasks", "node_modules", { "": "run" }),
  ...rows("vitest", "vitest", "VitestTasks", "node_modules", { run: "run" }),
  ...rows("playwright", "playwright", "PlaywrightTasks", "node_modules", {
    test: "test",
    install: "install",
    "show-report": "showReport",
    codegen: "codegen",
  }),
  ...rows("cypress", "cypress", "CypressTasks", "node_modules", {
    run: "run",
    open: "open",
    install: "install",
    verify: "verify",
    info: "info",
  }),
  ...rows("husky", "husky", "HuskyTasks", "node_modules", {
    "": "install",
    init: "init",
  }),
  ...rows("openapi-ts", "openapi-ts", "OpenapiTsTasks", "node_modules", {
    "": "generate",
  }),
  ...rows("orval", "orval", "OrvalTasks", "node_modules", { "": "generate" }),
  ...rows("redocly", "redocly", "RedoclyTasks", "node_modules", {
    lint: "lint",
    bundle: "bundle",
  }),
  ...rows(
    "release-please",
    "release-please",
    "ReleasePleaseTasks",
    "node_modules",
    { "release-pr": "releasePr", "github-release": "githubRelease" },
  ),
  // Tools whose wrapper resolves on PATH: the native ones.
  ...rows("git", "git", "GitTasks", "path", {
    "": "run",
    init: "init",
    add: "add",
    commit: "commit",
    status: "status",
    branch: "branch",
    tag: "tag",
    push: "push",
    pull: "pull",
    fetch: "fetch",
    remote: "remote",
    "ls-remote": "lsRemote",
    log: "log",
    show: "show",
    diff: "diff",
    "ls-files": "lsFiles",
    "rev-parse": "revParse",
    describe: "describe",
    reset: "reset",
    apply: "apply",
    "for-each-ref": "forEachRef",
    "show-ref": "showRef",
    shortlog: "shortlog",
  }),
  ...rows("terraform", "terraform", "TerraformTasks", "path", IAC_METHODS),
  ...rows("tofu", "tofu", "TofuTasks", "path", IAC_METHODS),
];

/** A command matched to a typed task: the row, and the argv left for `.args(...)`. */
export interface WrapperMatch {
  /** The task that runs the command. */
  readonly row: WrapperRow;
  /** The arguments after the binary and its subcommand words. */
  readonly rest: readonly string[];
}

/**
 * The typed task that runs `argv`, or `undefined` when no wrapper does. The row
 * with the longest matching subcommand wins, so `tsc --build x` is
 * `TscTasks.build` while `tsc -p x` is `TscTasks.tsc`.
 */
export function wrapperFor(argv: readonly string[]): WrapperMatch | undefined {
  const [bin, ...args] = argv;
  let best: WrapperRow | undefined;
  for (const row of WRAPPERS) {
    if (row.bin !== bin) continue;
    if (!row.sub.every((word, i) => args[i] === word)) continue;
    if (best === undefined || row.sub.length > best.sub.length) best = row;
  }
  return best === undefined
    ? undefined
    : { row: best, rest: args.slice(best.sub.length) };
}
