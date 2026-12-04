// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The engine behind `zuke import`: read an existing project's task definitions —
 * `package.json` scripts, a `Makefile`, or a Python project's `pyproject.toml`
 * task table — and scaffold an equivalent build, so migrating to Zuke starts
 * from a working translation instead of a blank page.
 *
 * Each discovered task becomes a `target()`. A command whose tool has a typed
 * wrapper becomes that wrapper's task (`eslint src` is `EslintTasks.lint`, see
 * `./import_wrappers.ts`), and any other command maps to
 * {@link https://jsr.io/@zuke/cmd CmdTasks.exec} (typed, injection-safe). A
 * `package.json` script's tools resolve as `npm run` resolves them,
 * `node_modules/.bin` first and then `PATH`. An `&&` chain becomes sequential
 * steps; a script's leading `npm run x` delegations become a `dependsOn` that
 * keeps their order (through `extraEdges()`, see `./sequence.ts`); and a
 * command too shell-specific to translate faithfully (pipes, redirects,
 * substitutions, env assignments, comments) is preserved verbatim behind a
 * `// TODO` so the file still compiles and the few tricky scripts are flagged.
 *
 * A `pyproject.toml` (the first of `[tool.poe.tasks]`, `[tool.pdm.scripts]`,
 * `[tool.hatch.envs.default.scripts]`, `[tool.taskipy.tasks]` and
 * `[tool.rye.scripts]` it carries) scaffolds a **Python** build instead — the
 * project `zuke setup --sdk python` makes, with a generated `build.py` whose
 * targets run each command through `ctx.sh(...)` (see `./python_build.ts`).
 *
 * The parsing and generation are pure functions; {@link runImport} adds the
 * file I/O (reusing `zuke setup`'s scaffolder via its `buildContent` hook).
 *
 * @module
 */

import type { ProjectRuntime } from "./runtime_field.ts";
import type { BinaryPin } from "./binary_pin.ts";
import { parsePyproject } from "./pyproject.ts";
import { generatePythonBuild } from "./python_build.ts";
import {
  isRecord,
  joinPath,
  type McpSetupOptions,
  runSetup,
  type ScaffoldImports,
  type SetupHost,
  type SetupResult,
} from "./setup.ts";
import { Build } from "@zuke/core";
import { STARTER_IMPORTS, zukeDependency } from "./starter.ts";
import {
  literal,
  normalize,
  oneLine,
  order,
  segments,
  splitChain,
  tokenize,
} from "./translate.ts";
import { type Resolution, wrapperFor } from "./import_wrappers.ts";
import { sequenceEdges } from "./sequence.ts";
import { formatterNote } from "./import_style.ts";

/** A task discovered in an existing project, before identifier normalisation. */
export interface RawTask {
  /** The task's original name (a `package.json` script key, a Makefile target). */
  readonly name: string;
  /** The shell command to run (may be empty for an aggregate/phony target). */
  readonly command: string;
  /** Names of other tasks this one depends on / delegates to. */
  readonly deps: readonly string[];
  /**
   * Whether {@link RawTask.deps} must run one after another in the order
   * listed, as the `npm run a && npm run b` chain they came from did. A
   * Makefile's prerequisites carry no such promise (`make -j` runs them at
   * once), so theirs is `false`.
   */
  readonly sequential: boolean;
}

// --- package.json ---------------------------------------------------------

/**
 * How each package manager runs a script: the subcommands that take a script
 * name, and whether the bare `<runner> <script>` form does too. npm runs a
 * script only through `run` (or `run-script`) and its four lifecycle
 * shorthands, so `npm lint` is not a delegation. pnpm and yarn run a script
 * named bare. bun's bare form runs a file or its own commands (`bun test` is
 * bun's test runner), so only `bun run` delegates. Deno is not a runner here:
 * `deno task x` runs `deno.json`'s task `x` before any `package.json` script of
 * that name, so the command stays as written.
 */
const RUNNERS: Readonly<
  Record<string, { readonly run: readonly string[]; readonly bare: boolean }>
> = {
  npm: { run: ["run", "run-script"], bare: false },
  pnpm: { run: ["run"], bare: true },
  yarn: { run: ["run"], bare: true },
  bun: { run: ["run"], bare: false },
};

/** The scripts npm runs by name without `run`. */
const NPM_SHORTHANDS = ["test", "start", "stop", "restart"];

/**
 * Parse the `scripts` block of a `package.json` document into tasks, in
 * declaration order. The delegations a script opens with (`npm run lint &&
 * pnpm test && …`) become its dependencies, which run before the rest and in
 * the order listed ({@link RawTask.sequential}). Once the chain has run a
 * command of its own, a later delegation stays a command — a dependency would
 * run it before that command, not after it — as does one naming the script
 * itself or one it already delegated to.
 */
export function parsePackageJson(text: string): RawTask[] {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || !isRecord(parsed.scripts)) return [];
  const names = new Set(Object.keys(parsed.scripts));
  const tasks: RawTask[] = [];
  for (const [name, value] of Object.entries(parsed.scripts)) {
    if (typeof value !== "string") continue;
    const deps: string[] = [];
    const kept: string[] = [];
    for (const segment of splitChain(value)) {
      const target = delegatedScript(segment, names);
      const leading = kept.length === 0 && target !== undefined &&
        target !== name && !deps.includes(target);
      if (leading) deps.push(target);
      else kept.push(segment.trim());
    }
    tasks.push({ name, command: kept.join(" && "), deps, sequential: true });
  }
  return tasks;
}

/** If `segment` is a `<runner> [run] <script>` delegation, the script name. */
function delegatedScript(
  segment: string,
  scripts: Set<string>,
): string | undefined {
  const tokens = tokenize(segment.trim());
  if (tokens === undefined || tokens.length === 0) return undefined;
  const [bin, ...args] = tokens;
  const runner = Object.hasOwn(RUNNERS, bin) ? RUNNERS[bin] : undefined;
  if (runner === undefined) return undefined;
  const named = runner.run.includes(args[0]) ? args.slice(1) : undefined;
  const bare =
    runner.bare || (bin === "npm" && NPM_SHORTHANDS.includes(args[0]))
      ? args
      : undefined;
  const rest = named ?? bare;
  // A pure delegation is exactly the runner and one known script name.
  if (rest?.length === 1 && scripts.has(rest[0])) return rest[0];
  return undefined;
}

// --- Makefile -------------------------------------------------------------

/**
 * Parse a `Makefile` into tasks: each rule (`target: prerequisites`) becomes a
 * task whose recipe lines are its command and whose prerequisites become
 * dependencies. Pattern rules, variable assignments, and directives are
 * skipped.
 */
export function parseMakefile(text: string): RawTask[] {
  const lines = text.split(/\r?\n/);
  const tasks: RawTask[] = [];
  let current: { name: string; deps: string[]; recipe: string[] } | undefined;
  const flush = () => {
    if (current !== undefined) {
      tasks.push({
        name: current.name,
        command: current.recipe.join(" && "),
        deps: current.deps,
        sequential: false,
      });
    }
    current = undefined;
  };
  for (const line of lines) {
    // Recipe lines are tab-indented and belong to the open rule.
    if (current !== undefined && line.startsWith("\t")) {
      const recipe = stripRecipePrefix(line.slice(1).trim());
      if (recipe !== "") current.recipe.push(recipe);
      continue;
    }
    const rule = line.match(/^([A-Za-z0-9_.-]+)\s*:(?!=)\s*(.*)$/);
    // Skip non-rules and special targets (`.PHONY`, `.DEFAULT`, …).
    if (rule === null || rule[1].startsWith(".")) {
      flush();
      continue;
    }
    flush();
    const deps = rule[2].trim().split(/\s+/).filter((d) => d !== "");
    current = { name: rule[1], deps, recipe: [] };
  }
  flush();
  // Prerequisites that are not themselves targets (files) are not dependencies.
  const targetNames = new Set(tasks.map((t) => t.name));
  return tasks.map((t) => ({
    ...t,
    deps: t.deps.filter((d) => targetNames.has(d)),
  }));
}

/** Drop a leading recipe modifier (`@` silent, `-` ignore-errors) from a line. */
function stripRecipePrefix(recipe: string): string {
  return recipe.replace(/^[@-]+/, "");
}

// --- command translation --------------------------------------------------

/** A name a generated build imports, and the package it comes from. */
export interface ImportedName {
  /** The bare specifier (`@zuke/eslint`). */
  readonly specifier: string;
  /** The exported name (`EslintTasks`). */
  readonly name: string;
}

/** One statement in a generated target body. */
export interface BodyItem {
  /** The code — a task call, or a `// TODO` comment. */
  readonly code: string;
  /** Whether this is a runnable call (vs. a comment placeholder). */
  readonly runnable: boolean;
  /** The names its code imports. */
  readonly uses: readonly ImportedName[];
}

/**
 * The call that runs `argv` with its tool found as `resolution` says: a typed
 * wrapper's task when one runs the command, else `CmdTasks.exec`. A setting
 * appears only where it changes something: the wrapper's own resolution is not
 * repeated, and a command with no arguments takes no `.args()`.
 */
function runCall(
  argv: readonly string[],
  resolution: Resolution,
  stdout?: { readonly path: string; readonly append: boolean },
): BodyItem {
  const match = wrapperFor(argv);
  const [bin, ...args] = argv;
  const [callee, own, rest, head] = match === undefined
    ? ["CmdTasks.exec", "path", args, [literal(bin)]]
    : [
      `${match.row.object}.${match.row.method}`,
      match.row.resolution,
      match.rest,
      [],
    ];
  const settings: string[] = [];
  if (own !== resolution) {
    settings.push(
      resolution === "node_modules" ? "fromNodeModules()" : "fromPath()",
    );
  }
  if (rest.length > 0) settings.push(`args(${rest.map(literal).join(", ")})`);
  if (stdout !== undefined) {
    const append = stdout.append ? ", (w) => w.append()" : "";
    settings.push(`stdoutToFile(${literal(stdout.path)}${append})`);
  }
  const params = settings.length === 0
    ? head
    : [...head, `(s) => s.${settings.join(".")}`];
  const uses = match === undefined
    ? { specifier: "@zuke/cmd", name: "CmdTasks" }
    : { specifier: `@zuke/${match.row.pkg}`, name: match.row.object };
  return {
    code: `${callee}(${params.join(", ")})`,
    runnable: true,
    uses: [uses],
  };
}

/**
 * Translate a shell command into target-body statements: each `&&`-separated
 * segment becomes a typed wrapper's task or a `CmdTasks.exec(...)` call whose
 * tool resolves as `resolution` says (`"node_modules"` for a `package.json`
 * script, as `npm run` finds it; `"path"` for a Makefile), or a `// TODO`
 * comment preserving the raw text when it is too shell-specific to translate.
 */
export function translateCommand(
  command: string,
  resolution: Resolution,
): BodyItem[] {
  return segments(command).map((segment) => {
    if ("argv" in segment) return runCall(segment.argv, resolution);
    if ("redirect" in segment) {
      const { argv, path, append } = segment.redirect;
      return runCall(argv, resolution, { path, append });
    }
    return {
      code: `// TODO: translate this shell command: ${oneLine(segment.raw)}`,
      runnable: false,
      uses: [],
    };
  });
}

// --- identifiers ----------------------------------------------------------

/**
 * Turn a task name into a valid, camelCase JavaScript identifier for a target
 * field — `build:prod` → `buildProd`, `test-watch` → `testWatch`. Falls back to
 * `task` for an empty result and prefixes a leading digit.
 */
export function toIdentifier(name: string): string {
  const parts = name.split(/[^A-Za-z0-9]+/).filter((p) => p !== "");
  if (parts.length === 0) return "task";
  const head = parts[0];
  const camel = head.charAt(0).toLowerCase() + head.slice(1) +
    parts.slice(1)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join("");
  return /^[0-9]/.test(camel) ? `task_${camel}` : camel;
}

// --- generation -----------------------------------------------------------

/** Render a target body from its statements (single-expression when it can). */
function renderBody(items: readonly BodyItem[]): string {
  if (items.length === 0) return "() => {}";
  if (items.length === 1 && items[0].runnable) return `() => ${items[0].code}`;
  const runnable = items.some((i) => i.runnable);
  const lines = items
    .map((i) => `      ${i.runnable ? `await ${i.code};` : i.code}`)
    .join("\n");
  return `${runnable ? "async " : ""}() => {\n${lines}\n    }`;
}

/**
 * The names a target field cannot take: every member a build inherits from
 * {@link Build} (`extraEdges`, `onStart`, …, and `constructor`), since a field
 * of that name would shadow it — or, for `extraEdges`, collide with the
 * override the generator writes.
 */
const RESERVED: ReadonlySet<string> = new Set(
  Object.getOwnPropertyNames(Build.prototype),
);

/** The import statements for `uses`: `@zuke/core` first, then by specifier. */
function importStatements(
  uses: readonly ImportedName[],
  typeOnly: readonly ImportedName[],
): string[] {
  const names = new Map<string, Set<string>>([
    ["@zuke/core", new Set(["Build", "run", "target"])],
  ]);
  for (const use of uses) {
    const set = names.get(use.specifier) ?? new Set<string>();
    set.add(use.name);
    names.set(use.specifier, set);
  }
  for (const use of typeOnly) names.get(use.specifier)?.add(`type ${use.name}`);
  const bare = (name: string) => name.replace(/^type /, "");
  const specifiers = [...names.keys()].filter((s) => s !== "@zuke/core").sort();
  return ["@zuke/core", ...specifiers].map((specifier) => {
    const list = [...(names.get(specifier) ?? [])]
      .sort((a, b) => bare(a) < bare(b) ? -1 : bare(a) > bare(b) ? 1 : 0);
    return `import { ${list.join(", ")} } from "${specifier}";`;
  });
}

/** A generated `zuke.ts`, with the import map its bare specifiers need. */
export interface GeneratedBuild {
  /** The `zuke.ts` source text. */
  readonly source: string;
  /**
   * The `deno.json` `imports` entries {@link GeneratedBuild.source} resolves
   * through — always `@zuke/core`, plus `@zuke/cmd` and each typed wrapper's
   * package that a translated command runs through. {@link runImport} hands these to the scaffolder, which merges them
   * into `deno.json`.
   */
  readonly imports: ScaffoldImports;
}

/**
 * Generate a `zuke.ts` build class named `className` from imported tasks, each
 * command's tool resolved as `resolution` says (see {@link translateCommand}).
 * Exposed for tools and tests; {@link runImport} writes the result to disk.
 */
export function generateBuild(
  className: string,
  raw: readonly RawTask[],
  resolution: Resolution,
): GeneratedBuild {
  const { ordered, dropped } = order(normalize(raw, toIdentifier, RESERVED));
  const sequence = sequenceEdges(ordered);
  const bodies = new Map(
    ordered.map((t) => [t.id, translateCommand(t.task.command, resolution)]),
  );
  const uses = [...bodies.values()].flatMap((b) => b.flatMap((i) => i.uses));
  const ref = (id: string) => `this.${id}`;

  const fields = ordered.map((task) => {
    const body = bodies.get(task.id) ?? [];
    const chain = [`  ${task.id} = target()`];
    chain.push(`    .description(${literal(`imported: ${task.task.name}`)})`);
    if (task.deps.length > 0) {
      chain.push(`    .dependsOn(${task.deps.map(ref).join(", ")})`);
    }
    const skipped = dropped.get(task.id);
    if (skipped !== undefined && skipped.length > 0) {
      chain.push(
        `    // TODO: dependency cycle — dropped .dependsOn(${
          skipped.map(ref).join(", ")
        })`,
      );
    }
    for (const { edge: [before, after] } of sequence.dropped.filter((d) =>
      d.task === task.id
    )) {
      chain.push(
        `    // TODO: ordering cycle — another script runs ${after} before ` +
          `${before}, so ${before} is not kept before ${after} here`,
      );
    }
    chain.push(`    .executes(${renderBody(body)});`);
    return chain.join("\n");
  });

  if (sequence.kept.length > 0) {
    const pairs = sequence.kept
      .map(([before, after]) => `      [${ref(before)}, ${ref(after)}],`)
      .join("\n");
    fields.push(
      `  /** Run each imported \`&&\` chain's scripts in the order it lists them. */
  override extraEdges(): OrderingEdge[] {
    return [
${pairs}
    ];
  }`,
    );
  }

  // Import by bare specifier and declare the `jsr:` dependency in `deno.json`,
  // exactly as `zuke setup` scaffolds it — an inline `jsr:` specifier trips
  // Deno's default `no-import-prefix` lint rule on the generated file. The
  // caret-major pin lives in the map, via the one definition of it.
  const imports: Record<string, string> = { ...STARTER_IMPORTS };
  for (const { specifier } of uses) {
    imports[specifier] = zukeDependency(specifier.replace(/^@zuke\//, ""));
  }
  const lines = importStatements(
    uses,
    sequence.kept.length > 0
      ? [{ specifier: "@zuke/core", name: "OrderingEdge" }]
      : [],
  );

  const body = fields.length > 0
    ? fields.join("\n\n")
    : "  // No tasks were found to import — add targets here.";

  const source = `${lines.join("\n")}

/** Imported build — refine these targets into typed Zuke tasks. */
class ${className} extends Build {
${body}
}

await run(${className});
`;
  return { source, imports };
}

// --- orchestration --------------------------------------------------------

/** The kinds of project `zuke import` can read. */
export type ImportSource = "package.json" | "Makefile" | "pyproject.toml";

/** Options controlling {@link runImport}. */
export interface ImportOptions {
  /** Directory to import from and scaffold into. */
  dir: string;
  /** Overwrite existing scaffolded files instead of skipping them. */
  force: boolean;
  /** Build class name for the generated build file. */
  name: string;
  /** The TypeScript build file's name (`--build-file`); see `runSetup`. */
  buildFile?: string;
  /**
   * Force a specific source; auto-detected (package.json, then Makefile, then
   * pyproject.toml) when unset.
   */
  from?: ImportSource;
  /** Also register the build's MCP server in `.mcp.json` (see {@link "./setup.ts".SetupOptions.mcp}). */
  mcp?: McpSetupOptions;
  /** Which launchers to scaffold (see {@link "./setup.ts".SetupOptions.bootstrapDeno}). */
  bootstrapDeno?: boolean;
  /**
   * The runtime a generated `zuke.ts` runs on (see
   * {@link "./setup.ts".SetupOptions.runtime}); a `build.py` ignores it.
   */
  runtime?: ProjectRuntime;
  /**
   * Resolve the pin of the `zuke` release a Python build's launchers run,
   * whose engine its `zuke.json` pins. Called only when a `pyproject.toml` is
   * imported, so importing a `package.json` or a `Makefile` never needs the
   * network.
   */
  pin: () => Promise<BinaryPin>;
}

/** The outcome of {@link runImport}. */
export interface ImportResult extends SetupResult {
  /** The source that was imported, or `null` when none was found. */
  source: ImportSource | null;
  /** The number of tasks discovered. */
  taskCount: number;
}

/** What one source file translates to: the build file and how to scaffold it. */
interface Translation {
  /** The number of tasks discovered. */
  readonly taskCount: number;
  /** The generated build file's text. */
  readonly buildContent: string;
  /** The `deno.json` imports a `zuke.ts` needs; `undefined` for a `build.py`. */
  readonly imports?: ScaffoldImports;
  /** Whether the build is a Python one, scaffolded as `setup --sdk python` would. */
  readonly python: boolean;
}

/** Translate tasks into a `zuke.ts`, their tools resolved as `resolution` says. */
function typescript(
  tasks: readonly RawTask[],
  name: string,
  resolution: Resolution,
): Translation {
  const generated = generateBuild(name, tasks, resolution);
  return {
    taskCount: tasks.length,
    buildContent: generated.source,
    imports: generated.imports,
    python: false,
  };
}

/** The source files probed during auto-detection, in priority order. */
const SOURCE_FILES: ReadonlyArray<{
  source: ImportSource;
  file: string;
  translate: (text: string, name: string) => Translation;
}> = [
  {
    source: "package.json",
    file: "package.json",
    // `npm run` puts node_modules/.bin ahead of PATH; make does not.
    translate: (text, name) =>
      typescript(parsePackageJson(text), name, "node_modules"),
  },
  {
    source: "Makefile",
    file: "Makefile",
    translate: (text, name) => typescript(parseMakefile(text), name, "path"),
  },
  {
    source: "pyproject.toml",
    file: "pyproject.toml",
    translate: (text, name) => {
      const tasks = parsePyproject(text);
      return {
        taskCount: tasks.length,
        buildContent: generatePythonBuild(name, tasks),
        python: true,
      };
    },
  },
];

/**
 * Import an existing project's tasks into a generated build, then scaffold
 * the launchers and the rest around it (via `zuke setup`): a `zuke.ts` and
 * `deno.json` for `package.json` scripts or a `Makefile`, a `build.py` and a
 * `zuke.json` and launchers pinning a `zuke` release ({@link ImportOptions.pin}) for a
 * `pyproject.toml`. Detects the source automatically — `package.json`, then a
 * `Makefile`, then `pyproject.toml` — unless {@link ImportOptions.from} pins
 * one. Returns `source: null` when nothing was found (and writes nothing).
 */
export async function runImport(
  options: ImportOptions,
  host: SetupHost,
): Promise<ImportResult> {
  const candidates = options.from === undefined
    ? SOURCE_FILES
    : SOURCE_FILES.filter((c) => c.source === options.from);

  for (const candidate of candidates) {
    const path = joinPath(options.dir, candidate.file);
    if (!(await host.exists(path))) continue;
    // The source file's name is chosen here, not by the caller, so a repository
    // that ships a link at it decides what gets read — and whatever is read is
    // parsed into the generated build file, which import then writes back into
    // the repository. Refuse rather than follow, exactly as scaffolding does.
    if (await host.isSymlink(path)) {
      throw new Error(
        `zuke import: refusing to read "${candidate.file}" — ${path} is a ` +
          `symbolic link, so its contents would come from the file it points ` +
          `at and end up in the generated build. Replace the link with a ` +
          `regular file (or remove it), then re-run import.`,
      );
    }
    const translation = candidate.translate(
      await host.readText(path),
      options.name,
    );
    host.log(
      `Importing ${translation.taskCount} task(s) from ${candidate.file} ` +
        `into ${options.dir === "." ? "the current directory" : options.dir}:`,
    );
    const setup = await runSetup({
      dir: options.dir,
      force: options.force,
      name: options.name,
      buildFile: options.buildFile,
      buildContent: translation.buildContent,
      imports: translation.imports,
      mcp: options.mcp,
      bootstrapDeno: options.bootstrapDeno,
      runtime: translation.python ? undefined : options.runtime,
      sdk: translation.python ? { pin: await options.pin() } : undefined,
    }, host);
    // The build file is scaffolded first; only a file import wrote is news.
    const [written] = setup.files;
    const note = translation.python || written.status === "skipped"
      ? undefined
      : await formatterNote(options.dir, written.path, host);
    return {
      ...setup,
      notes: note === undefined ? setup.notes : [...setup.notes, note],
      source: candidate.source,
      taskCount: translation.taskCount,
    };
  }

  return {
    files: [],
    manualSteps: [],
    notes: [],
    source: null,
    taskCount: 0,
  };
}
