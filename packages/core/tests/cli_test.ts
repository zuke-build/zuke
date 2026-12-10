// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import process from "node:process";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "../../../tests/_assert.ts";
import {
  absolutePath,
  Build,
  cicd,
  EnvTasks,
  FileTasks,
  group,
  type Plugin,
  RuntimeTasks,
  target,
} from "../mod.ts";
import {
  formatCommandHelp,
  formatGraph,
  formatHelp,
  formatList,
  main,
  parseArgs,
  run,
} from "../src/cli.ts";
import { discoverGroups, discoverTargets } from "../src/build.ts";
import { FakeGraphHost } from "../../../tests/_fakes.ts";
import { CONFIG_FILE } from "../src/config.ts";
import { discoverParameters, parameter } from "../src/params.ts";
import {
  BUILTIN_FLAG_NAMES,
  BUILTIN_FLAGS,
  FLAG_SECTIONS,
  MASK_OUTPUT_FLAG,
  RESERVED_COMMANDS,
} from "../src/cli_spec.ts";
import { FileSystemStateStore } from "../src/state/fs_store.ts";
import { defaultStateHost } from "../src/state/store.ts";
import type { RunRecord } from "../src/state/types.ts";
import { withTemp } from "../../../tests/_temp.ts";
import { capture } from "../../../tests/_console.ts";
import { withEnv } from "../../../tests/_env.ts";
import { VERSION } from "../src/version.ts";
import { cliPaint } from "../src/cli_paint.ts";
import { stripAnsi } from "../src/render.ts";

/** A minimal valid run record for the `runs` command tests. */
function sampleRunRecord(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: overrides.id ?? "run-z",
    build: overrides.build ?? "Demo",
    rootTarget: overrides.rootTarget ?? "build",
    status: overrides.status ?? "succeeded",
    actor: overrides.actor ?? "alice",
    createdAt: overrides.createdAt ?? "2026-07-17T10:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-07-17T10:00:00.000Z",
    graph: overrides.graph ?? [{ name: "build", dependsOn: [] }],
    params: overrides.params ?? {},
    targets: overrides.targets ?? { build: { status: "succeeded", meta: {} } },
    signals: overrides.signals ?? {},
    events: overrides.events ?? [],
    degraded: overrides.degraded,
  };
}

/** A build with declared parameters, for the parameter-aware CLI tests. */
class Parameterised extends Build {
  environment = parameter("Target environment").options("dev", "prod")
    .required();
  verbose = parameter("Verbose logging").boolean();
  greet = target().executes(() => {
    console.log(`env=${this.environment.value} verbose=${this.verbose.value}`);
  });
}

const greetFlags = [
  { name: "environment", flag: "environment", boolean: false, array: false },
  { name: "verbose", flag: "verbose", boolean: true, array: false },
];

/** Run `fn` with `console.log`/`console.error` captured instead of printed. */
class Demo extends Build {
  clean = target().description("Clean").executes(() => {});
  build = target().description("Build").dependsOn(this.clean).executes(
    () => {},
  );
}

test("parseArgs reads a positional target", () => {
  assertEquals(parseArgs(["build"]).target, "build");
});

test("parseArgs recognises flags and aliases", () => {
  assertEquals(parseArgs(["--list"]).list, true);
  assertEquals(parseArgs(["-l"]).list, true);
  assertEquals(parseArgs(["--help"]).help, true);
  assertEquals(parseArgs(["-h"]).help, true);
  assertEquals(parseArgs(["--version"]).version, true);
  assertEquals(parseArgs(["-V"]).version, true);
  assertEquals(parseArgs(["build"]).version, false);
});

test("--version is a reserved flag, so a parameter may not render as one", () => {
  // Reserving it is what makes `./zuke --version` answerable at all, and the
  // cost is real: a build declaring a `version` parameter used to get the
  // value from this flag. The collision is refused at discovery — loudly, by
  // name — rather than letting the flag quietly mean something else.
  assertEquals(BUILTIN_FLAG_NAMES.includes("version"), true);
});

test("parseArgs recognises the graph command and its output formats", () => {
  const text = parseArgs(["graph"]);
  assertEquals(
    [text.graph, text.output, text.target],
    [true, "text", undefined],
  );

  const eq = parseArgs(["graph", "--output=html", "--no-open"]);
  assertEquals([eq.graph, eq.output, eq.open], [true, "html", false]);

  const spaced = parseArgs(["graph", "--output", "html"]);
  assertEquals(spaced.output, "html");

  // An unknown format falls back to text.
  assertEquals(parseArgs(["graph", "--output=svg"]).output, "text");
});

test("parseArgs defaults graph to false, output to text, open to true", () => {
  const parsed = parseArgs(["build"]);
  assertEquals(
    [parsed.graph, parsed.output, parsed.open],
    [false, "text", true],
  );
});

test("parseArgs reads the --json flag, defaulting to false", () => {
  assertEquals(parseArgs(["build"]).json, false);
  assertEquals(parseArgs(["--list", "--json"]).json, true);
  assertEquals(parseArgs(["--json"]).json, true);
});

test("main --json prints the build surface as JSON", async () => {
  const { code, out } = await capture(() => main(Demo, ["--list", "--json"]));
  assertEquals(code, 0);
  const surface = JSON.parse(out.join("\n"));
  assertEquals(surface.targets.map((t: { name: string }) => t.name), [
    "clean",
    "build",
  ]);
  assertEquals(surface.commands.length > 0, true);
  assertEquals(surface.flags.length > 0, true);
});

test("parseArgs reads the completions sub-action and shell", () => {
  const print = parseArgs(["completions", "print", "zsh"]);
  assertEquals(
    [print.completions, print.completionsAction, print.shell, print.target],
    [true, "print", "zsh", undefined],
  );

  const install = parseArgs(["completions", "install", "fish"]);
  assertEquals([install.completionsAction, install.shell], ["install", "fish"]);

  // The first positional is always the sub-action, so a bare shell lands there
  // (an invalid action) and main() reports the misuse.
  const bareShell = parseArgs(["completions", "bash"]);
  assertEquals(
    [bareShell.completionsAction, bareShell.shell],
    ["bash", undefined],
  );

  // No sub-action at all.
  const bare = parseArgs(["completions"]);
  assertEquals([bare.completions, bare.completionsAction], [true, undefined]);

  // Defaults when the command is absent.
  assertEquals(parseArgs(["build"]).completions, false);
});

test("every reserved command is honoured by the parser and help", () => {
  const targets = discoverTargets(new Demo());
  const help = formatHelp(targets);
  for (const command of RESERVED_COMMANDS) {
    // The registry and the parser agree: a reserved command is never a target.
    assertEquals(parseArgs([command.name]).target, undefined);
    // …and it is documented, so a new command can't be added without help.
    assertStringIncludes(help, command.name);
  }
  // Every flag is documented somewhere reachable: the general ones in the
  // main help, and the rest in the help of the command they qualify. The
  // assertion is "no flag is undocumented", which is what it always meant —
  // it is only the place that changed when the detail moved behind
  // `<command> --help`.
  for (const flag of BUILTIN_FLAGS) {
    const where = flag.command === undefined
      ? help
      : formatCommandHelp(flag.command);
    assertEquals(
      where !== undefined && where.includes(flag.name),
      true,
      `${flag.name} appears in no help page (command: ${flag.command})`,
    );
  }
});

test("the main help groups commands and options separately", () => {
  // The defect this replaced: commands and flags were interleaved in one
  // Options block, so `graph` and `mcp` read as though they were flags.
  const help = formatHelp(discoverTargets(new Demo()));
  const commands = help.indexOf("\nCommands:\n");
  // The general flags follow, grouped under their own section headings.
  const options = help.indexOf(`\n${FLAG_SECTIONS[0][1]}\n`);
  assertEquals(commands > 0, true, "no Commands section");
  assertEquals(options > commands, true, "no flag section after Commands");
  // Compare row labels, not any occurrence: a command's one-line description
  // may legitimately name a flag, as resume's mentions --check.
  const labels = help.slice(commands, options)
    .split("\n")
    .map((line) => line.trim().split(/\s{2,}/)[0])
    .filter((label) => label !== "");
  for (const flag of BUILTIN_FLAGS) {
    assertEquals(
      labels.includes(flag.name),
      false,
      `${flag.name} is listed as a command`,
    );
  }
  // And the converse: every command is a row here, so the section is the
  // whole map of the surface rather than a selection.
  for (const command of RESERVED_COMMANDS) {
    assertEquals(
      labels.includes(command.name),
      true,
      `${command.name} is missing from the Commands section`,
    );
  }
});

test("every command's help carries its own usage and flags", () => {
  for (const command of RESERVED_COMMANDS) {
    const page = formatCommandHelp(command.name);
    assertEquals(page !== undefined, true, `no help for ${command.name}`);
    if (page === undefined) continue;
    assertStringIncludes(page, command.name);
    assertStringIncludes(page, "Usage:");
    for (const flag of BUILTIN_FLAGS) {
      if (flag.command !== command.name) continue;
      assertStringIncludes(page, flag.name);
    }
  }
});

test("formatCommandHelp declines a name that is not a command", () => {
  // The caller falls back to the main help on undefined, so a target that
  // happens to be passed here must not render an empty page.
  assertEquals(formatCommandHelp("build"), undefined);
  assertEquals(formatCommandHelp("--list"), undefined);
});

test("parseArgs accumulates --allowed-origin (repeatable and comma-list)", () => {
  const p = parseArgs([
    "mcp",
    "--allowed-origin",
    "https://a.example",
    "--allowed-origin=https://b.example,https://c.example",
  ]);
  assertEquals(p.allowedOrigins, [
    "https://a.example",
    "https://b.example",
    "https://c.example",
  ]);
  // Absent by default.
  assertEquals(parseArgs(["mcp"]).allowedOrigins, undefined);
  // The inline form also works as the first (only) occurrence.
  assertEquals(
    parseArgs(["mcp", "--allowed-origin=https://solo.example"]).allowedOrigins,
    ["https://solo.example"],
  );
});

test("parseArgs recognises the doc command and its spec", () => {
  const p = parseArgs(["doc", "jsr:@zuke/deno"]);
  assertEquals(p.doc, true);
  assertEquals(p.docSpec, "jsr:@zuke/deno");
  assertEquals(p.target, undefined); // a command, not a target
});

test("main doc runs the doc runner with the spec and passes its exit code", async () => {
  const seen: string[] = [];
  const runner = (spec: string) => {
    seen.push(spec);
    return Promise.resolve(0);
  };
  const { code } = await capture(() =>
    main(Demo, ["doc", "jsr:@zuke/deno"], { docRunner: runner })
  );
  assertEquals(code, 0);
  assertEquals(seen, ["jsr:@zuke/deno"]);
});

test("main doc resolves a relative spec to an absolute path before running", async () => {
  const seen: string[] = [];
  const runner = (spec: string) => {
    seen.push(spec);
    return Promise.resolve(0);
  };
  // Both a dot-prefixed and a bare relative file path resolve against cwd…
  await capture(() => main(Demo, ["doc", "./mod.ts"], { docRunner: runner }));
  await capture(() => main(Demo, ["doc", "src/lib.ts"], { docRunner: runner }));
  // …while a URL and an absolute path pass through unchanged.
  await capture(() => main(Demo, ["doc", "npm:cowsay"], { docRunner: runner }));
  await capture(() =>
    main(Demo, ["doc", "/abs/mod.ts"], { docRunner: runner })
  );
  // A Windows drive-absolute path is absolute, not a URL scheme to resolve.
  await capture(() =>
    main(Demo, ["doc", "C:/mods/mod.ts"], { docRunner: runner })
  );
  assertEquals(seen, [
    // Normalised, not concatenated: the `./` is resolved rather than carried
    // into the specifier, where it would show up in any error echoing it.
    // Expressed through the same helper the resolver uses, because on Windows
    // the cwd has backslashes and the normalised result does not.
    absolutePath(RuntimeTasks.cwd(), "mod.ts").path,
    absolutePath(RuntimeTasks.cwd(), "src/lib.ts").path,
    "npm:cowsay",
    "/abs/mod.ts",
    "C:/mods/mod.ts",
  ]);
});

test("main doc reports a non-Error rejection from the runner", async () => {
  const { code, err } = await capture(() =>
    main(Demo, ["doc", "jsr:@zuke/x"], {
      // A non-Error rejection still surfaces as a friendly message.
      docRunner: () => Promise.reject("doc blew up"),
    })
  );
  assertEquals(code, 1);
  assertStringIncludes(err.join("\n"), "doc blew up");
});

test("main doc returns a friendly non-zero exit when the runner throws", async () => {
  const { code, err } = await capture(() =>
    main(Demo, ["doc", "jsr:@zuke/deno"], {
      docRunner: () => Promise.reject(new Error("deno doc exploded")),
    })
  );
  assertEquals(code, 1);
  assertStringIncludes(err.join("\n"), "deno doc exploded"); // not a raw stack
});

test("main doc propagates the runner's non-zero exit code", async () => {
  const { code } = await capture(() =>
    main(Demo, ["doc", "jsr:@zuke/x"], { docRunner: () => Promise.resolve(3) })
  );
  assertEquals(code, 3);
});

test("main doc without a spec prints usage and fails", async () => {
  const { code, err } = await capture(() => main(Demo, ["doc"]));
  assertEquals(code, 1);
  assertStringIncludes(err.join("\n"), "Usage: zuke doc");
});

test("parseArgs collects declared parameter flags", () => {
  const valued = parseArgs(
    ["greet", "--environment", "prod", "--verbose"],
    greetFlags,
  );
  assertEquals(valued.target, "greet");
  assertEquals(valued.values, { environment: "prod", verbose: "true" });

  const inline = parseArgs(["--environment=dev"], greetFlags);
  assertEquals(inline.values, { environment: "dev" });

  // An unrecognized flag is rejected, not silently treated as absent.
  assertThrows(() => parseArgs(["--nope", "x"], greetFlags), Error, "--nope");
});

test("parseArgs rejects an unknown flag with a did-you-mean suggestion", () => {
  const error = assertThrows(
    () => parseArgs(["build", "--dry-rn"]),
    Error,
    '"--dry-rn"',
  );
  assertStringIncludes(error.message, 'Did you mean "--dry-run"?');
});

test("parseArgs rejects an unknown flag with no near match, no suggestion offered", () => {
  const error = assertThrows(
    () => parseArgs(["build", "--no-such-flag"]),
    Error,
    '"--no-such-flag"',
  );
  assertEquals(error.message.includes("Did you mean"), false);
});

test("parseArgs accepts every flag it advertises in help", () => {
  // Now that an unknown flag is fatal, a flag listed in cli_spec.ts without a
  // parser branch would be advertised in help and completions and then hard
  // rejected. Every entry must parse.
  const rejected = BUILTIN_FLAGS.filter((flag) => {
    try {
      parseArgs([flag.name]);
      return false;
    } catch {
      return true;
    }
  }).map((flag) => flag.name);
  assertEquals(rejected, []);
});

test("parseArgs rejects --builtin=value naming the real fix, not itself", () => {
  // Fifteen built-ins take no inline value, so `--skip=lint` never parsed. It
  // must not suggest "--skip" as the fix for "--skip".
  for (const arg of ["--skip=lint", "--dry-run=true", "--json=1"]) {
    const flag = arg.slice(0, arg.indexOf("="));
    const error = assertThrows(() => parseArgs(["build", arg]), Error, arg);
    assertStringIncludes(error.message, `"${flag}" is a flag`);
    assertStringIncludes(error.message, 'does not take an inline "=value"');
    assertEquals(error.message.includes("Did you mean"), false);
  }
  // The built-ins that *do* accept `=value` keep working.
  assertEquals(parseArgs(["graph", "--output=html"]).output, "html");
  assertEquals(parseArgs(["build", "--actor=bo"]).actor, "bo");
  assertEquals(parseArgs(["build", "--affected=main"]).affectedBase, "main");
  assertEquals(parseArgs(["build", "--parallel=2"]).parallel, 2);
});

test("parseArgs lets --help win over an unknown flag", () => {
  // Help is exactly what someone who mistyped a flag is asking for, so it must
  // not be pre-empted by the rejection.
  assertEquals(parseArgs(["--help", "--bogus"]).help, true);
  assertEquals(parseArgs(["--bogus", "--help"]).help, true);
  assertEquals(parseArgs(["build", "-h", "--dry-rn"]).help, true);
});

test("parseArgs skips a bare -- argument separator", () => {
  // Wrappers insert one on their own; it is not an unknown flag.
  assertEquals(parseArgs(["--", "build"]).target, "build");
  assertEquals(parseArgs(["build", "--"]).target, "build");
  assertEquals(parseArgs(["--"]).target, undefined);
});

test("parseArgs still accepts a declared parameter flag", () => {
  assertEquals(
    parseArgs(["greet", "--environment", "prod"], greetFlags).values,
    { environment: "prod" },
  );
});

test("parseArgs reads the --parallel flag and count", () => {
  assertEquals(parseArgs(["build", "--parallel"]).parallel, true);
  assertEquals(parseArgs(["build", "--parallel=4"]).parallel, 4);
  assertEquals(parseArgs(["build", "--parallel=bad"]).parallel, true);
  assertEquals(parseArgs(["build"]).parallel, undefined);
});

test("parseArgs reads --dry-run, defaulting to false", () => {
  assertEquals(parseArgs(["build"]).dryRun, false);
  assertEquals(parseArgs(["build", "--dry-run"]).dryRun, true);
});

test("parseArgs reads --state and --actor", () => {
  assertEquals(parseArgs(["build"]).state, false);
  assertEquals(parseArgs(["build"]).actor, undefined);
  assertEquals(parseArgs(["build", "--state"]).state, true);
  assertEquals(parseArgs(["build", "--actor", "alice"]).actor, "alice");
  assertEquals(parseArgs(["build", "--actor=bob"]).actor, "bob");
  // An empty space-form value (an unset shell variable) is dropped as absent —
  // unlike --keep/--limit, which capture it so their validator can reject it.
  assertEquals(parseArgs(["build", "--actor", ""]).actor, undefined);
  // The inline form has no such guard: `--actor=` is an explicit empty value.
  assertEquals(parseArgs(["build", "--actor="]).actor, "");
});

test("parseArgs reads resume with its run id, signal, data, and flags", () => {
  const p = parseArgs([
    "resume",
    "run-9",
    "--signal",
    "approved",
    "--data",
    '{"by":"qa"}',
    "--force-graph",
    // A registered builtin: the parser must accept it, not reject it as unknown.
    "--resume-degraded",
  ]);
  assertEquals(p.resume, true);
  assertEquals(p.resumeRunId, "run-9");
  assertEquals(p.signal, "approved");
  assertEquals(p.data, '{"by":"qa"}');
  assertEquals(p.forceGraph, true);
  assertEquals(p.resumeDegraded, true);
  assertEquals(parseArgs(["resume", "run-9"]).resumeDegraded, false);

  const check = parseArgs(["resume", "--check"]);
  assertEquals(check.resume, true);
  assertEquals(check.check, true);
  assertEquals(check.resumeRunId, undefined);
});

test("parseArgs reads the runs command, sub-action, id, and filters", () => {
  assertEquals(parseArgs(["runs"]).runs, true);
  assertEquals(parseArgs(["build"]).runs, false);

  const list = parseArgs([
    "runs",
    "list",
    "--status",
    "failed",
    "--target",
    "deploy",
    "--since",
    "2026-01-01",
    "--limit",
    "5",
  ]);
  assertEquals(
    [
      list.runs,
      list.runsAction,
      list.runStatus,
      list.runTarget,
      list.since,
      list.runLimit,
    ],
    [true, "list", "failed", "deploy", "2026-01-01", "5"],
  );

  const show = parseArgs(["runs", "show", "run-9"]);
  assertEquals([show.runsAction, show.runsRunId], ["show", "run-9"]);

  // prune flags, space form.
  const prune = parseArgs([
    "runs",
    "prune",
    "--keep",
    "90d",
    "--keep-last",
    "50",
  ]);
  assertEquals(
    [prune.runsAction, prune.keep, prune.keepLast],
    ["prune", "90d", "50"],
  );

  // Inline `=` forms of the filters and prune flags.
  const eq = parseArgs([
    "runs",
    "list",
    "--status=succeeded",
    "--target=t",
    "--since=x",
    "--limit=3",
  ]);
  assertEquals(
    [eq.runStatus, eq.runTarget, eq.since, eq.runLimit],
    ["succeeded", "t", "x", "3"],
  );
  const eqPrune = parseArgs(["runs", "prune", "--keep=30d", "--keep-last=10"]);
  assertEquals([eqPrune.keep, eqPrune.keepLast], ["30d", "10"]);

  // An explicit empty value (e.g. `--keep "$UNSET"`) is captured, not dropped,
  // so it is validated and rejected rather than silently weakening prune.
  const empty = parseArgs(["runs", "prune", "--keep", "", "--keep-last", "5"]);
  assertEquals([empty.keep, empty.keepLast], ["", "5"]);
});

test("main: runs list reads persisted runs; --json emits run data", async () => {
  await withTemp(async (dir) => {
    const store = new FileSystemStateStore(dir, defaultStateHost);
    await store.putRun(sampleRunRecord({ id: "run-z" }), null);
    class Stateful extends Build {
      override stateStore() {
        return store;
      }
      build = target().executes(() => {});
    }

    const list = await capture(() => main(Stateful, ["runs", "list"]));
    assertEquals(list.code, 0);
    assertStringIncludes(list.out.join("\n"), "run-z");

    // --json must emit the run summaries, not the build surface.
    const json = await capture(() =>
      main(Stateful, ["runs", "list", "--json"])
    );
    assertEquals(json.code, 0);
    const summaries = JSON.parse(json.out.join("\n"));
    assertEquals(Array.isArray(summaries), true);
    assertEquals(summaries[0].id, "run-z");

    const show = await capture(() => main(Stateful, ["runs", "show", "run-z"]));
    assertEquals(show.code, 0);
    assertStringIncludes(show.out.join("\n"), "Run run-z");
  });
});

test("main: runs list rejects an unknown --status", async () => {
  const { code, err } = await capture(() =>
    main(Demo, ["runs", "list", "--status", "bogus"])
  );
  assertEquals(code, 1);
  assertStringIncludes(err.join("\n"), 'unknown --status "bogus"');
});

test("main: runs prune validates --limit, --keep, and --keep-last", async () => {
  const badLimit = await capture(() =>
    main(Demo, ["runs", "list", "--limit", "nope"])
  );
  assertEquals(badLimit.code, 1);
  assertStringIncludes(badLimit.err.join("\n"), "--limit must be a positive");

  const badKeep = await capture(() =>
    main(Demo, ["runs", "prune", "--keep", "banana"])
  );
  assertEquals(badKeep.code, 1);
  assertStringIncludes(badKeep.err.join("\n"), "--keep");

  const badKeepLast = await capture(() =>
    main(Demo, ["runs", "prune", "--keep-last", "-1"])
  );
  assertEquals(badKeepLast.code, 1);
  assertStringIncludes(badKeepLast.err.join("\n"), "--keep-last must be");

  // An empty --keep (an unset CI variable) errors rather than silently pruning
  // with only the other rule — it must not be treated as "no age window".
  const emptyKeep = await capture(() =>
    main(Demo, ["runs", "prune", "--keep", "", "--keep-last", "5"])
  );
  assertEquals(emptyKeep.code, 1);
  assertStringIncludes(emptyKeep.err.join("\n"), "--keep");
});

test("main: runs prune deletes eligible runs through the CLI", async () => {
  await withTemp(async (dir) => {
    const store = new FileSystemStateStore(dir, defaultStateHost);
    await store.putRun(
      sampleRunRecord({
        id: "old",
        status: "succeeded",
        createdAt: "2020-01-01T00:00:00.000Z",
      }),
      null,
    );
    class Stateful extends Build {
      override stateStore() {
        return store;
      }
      build = target().executes(() => {});
    }
    const ok = await capture(() =>
      main(Stateful, ["runs", "prune", "--keep", "1d"])
    );
    assertEquals(ok.code, 0);
    assertStringIncludes(ok.out.join("\n"), "Pruned 1 run");
    assertEquals(await store.getRun("old"), null);
  });
});

test("parseArgs reads the mcp --http address", () => {
  assertEquals(parseArgs(["mcp", "--http", "7777"]).httpAddr, "7777");
  assertEquals(
    parseArgs(["mcp", "--http=127.0.0.1:8080"]).httpAddr,
    "127.0.0.1:8080",
  );
  assertEquals(parseArgs(["mcp"]).httpAddr, undefined);
});

test("parseArgs reads --max-concurrent-runs as a positive integer", () => {
  assertEquals(
    parseArgs(["mcp", "--registry", "--max-concurrent-runs", "8"])
      .maxConcurrentRuns,
    8,
  );
  assertEquals(
    parseArgs(["mcp", "--max-concurrent-runs=2"]).maxConcurrentRuns,
    2,
  );
  // Absent, or an invalid value, leaves it unset (the server default applies).
  assertEquals(parseArgs(["mcp"]).maxConcurrentRuns, undefined);
  assertEquals(
    parseArgs(["mcp", "--max-concurrent-runs=0"]).maxConcurrentRuns,
    undefined,
  );
  assertEquals(
    parseArgs(["mcp", "--max-concurrent-runs=x"]).maxConcurrentRuns,
    undefined,
  );
});

test("main: mcp --http rejects an invalid address", async () => {
  const { code, err } = await capture(() =>
    main(Demo, ["mcp", "--http", "nope"])
  );
  assertEquals(code, 1);
  assertStringIncludes(err.join("\n"), "invalid --http");
});

test("parseArgs reads --affected with an optional base", () => {
  assertEquals(parseArgs(["build"]).affected, false);
  assertEquals(parseArgs(["build", "--affected"]).affected, true);
  assertEquals(parseArgs(["build", "--affected"]).affectedBase, undefined);
  const based = parseArgs(["build", "--affected=origin/main"]);
  assertEquals(based.affected, true);
  assertEquals(based.affectedBase, "origin/main");
});

test("parseArgs reads --no-remote-cache, defaulting to undefined", () => {
  assertEquals(parseArgs(["build"]).remoteCache, undefined);
  assertEquals(parseArgs(["build", "--no-remote-cache"]).remoteCache, false);
});

test("parseArgs accumulates repeated list flags comma-joined", () => {
  const flags = [
    { name: "tags", flag: "tags", boolean: false, array: true },
  ];
  // Repeated flags join; scalar form and inline `=` both contribute.
  const repeated = parseArgs(["--tags", "a", "--tags", "b", "--tags=c"], flags);
  assertEquals(repeated.values, { tags: "a,b,c" });
  // A single occurrence is unchanged.
  assertEquals(parseArgs(["--tags", "solo"], flags).values, { tags: "solo" });
});

test("parseArgs collects repeatable --skip and keeps first positional", () => {
  const parsed = parseArgs([
    "build",
    "--skip",
    "clean",
    "--skip",
    "restore",
    "extra",
  ]);
  assertEquals(parsed.target, "build");
  assertEquals(parsed.skip, ["clean", "restore"]);
});

test("formatList shows targets, descriptions and dependencies", () => {
  const list = formatList(discoverTargets(new Demo()));
  assertEquals(list.includes("clean"), true);
  assertEquals(list.includes("Build"), true);
  assertEquals(list.includes("(depends on: clean)"), true);
});

test("formatGraph renders adjacency, formatHelp includes usage", () => {
  const targets = discoverTargets(new Demo());
  assertEquals(formatGraph(targets).includes("build → clean"), true);
  assertEquals(formatHelp(targets).includes("Usage:"), true);
});

test("formatGraph annotates group membership", () => {
  class B extends Build {
    checks = group();
    lint = target().partOf(this.checks).executes(() => {});
  }
  const b = new B();
  const targets = discoverTargets(b);
  discoverGroups(b);
  assertEquals(formatGraph(targets).includes("lint  [group: checks]"), true);
});

test("formatList and formatHelp sort targets by name", () => {
  class B extends Build {
    zeta = target().executes(() => {});
    Beta = target().executes(() => {});
    alpha = target().dependsOn(this.zeta, this.Beta).executes(() => {});
  }
  const targets = discoverTargets(new B());
  const rows = (text: string) =>
    text.slice(text.indexOf("Targets:")).split("\n").slice(1, 4)
      .map((line) => line.trim().split(/\s+/)[0]);
  assertEquals(rows(formatList(targets)), ["alpha", "Beta", "zeta"]);
  assertEquals(rows(formatHelp(targets)), ["alpha", "Beta", "zeta"]);
  // Dependencies keep their declared order.
  assertStringIncludes(formatList(targets), "(depends on: zeta, Beta)");
});

test("formatList hides unlisted targets but keeps the rest", () => {
  class B extends Build {
    visible = target().description("Shown").executes(() => {});
    helper = target().unlisted().executes(() => {});
  }
  const list = formatList(discoverTargets(new B()));
  assertEquals(list.includes("visible"), true);
  assertEquals(list.includes("helper"), false);
});

test("formatList/formatGraph handle an empty build", () => {
  class Empty extends Build {}
  const targets = discoverTargets(new Empty());
  assertEquals(formatList(targets), "No targets defined.");
  assertEquals(formatGraph(targets), "No targets defined.");
});

test("main --help prints usage and returns 0", async () => {
  const { code, out } = await capture(() => main(Demo, ["--help"]));
  assertEquals(code, 0);
  assertEquals(out.join("\n").includes("Usage:"), true);
});

test("main --list and graph (text) return 0", async () => {
  const list = await capture(() => main(Demo, ["--list"]));
  assertEquals(list.code, 0);
  assertEquals(list.out.join("\n").includes("Targets:"), true);

  const graph = await capture(() => main(Demo, ["graph"]));
  assertEquals(graph.code, 0);
  assertEquals(graph.out.join("\n").includes("Dependency graph:"), true);
});

test("main completions print writes a script for a valid shell", async () => {
  const { code, out } = await capture(() =>
    main(Demo, ["completions", "print", "bash"])
  );
  assertEquals(code, 0);
  assertStringIncludes(out.join("\n"), "complete -F _zuke_complete zuke");
});

test("main completions errors without a valid sub-action or shell", async () => {
  // No sub-action.
  const missing = await capture(() => main(Demo, ["completions"]));
  assertEquals(missing.code, 1);
  assertStringIncludes(missing.err.join("\n"), "Usage: zuke completions");

  // A bare shell with no sub-action is rejected (no implicit "print").
  const noAction = await capture(() => main(Demo, ["completions", "bash"]));
  assertEquals(noAction.code, 1);
  assertStringIncludes(noAction.err.join("\n"), "<install|print>");

  // Valid sub-action, unknown shell.
  const bad = await capture(() =>
    main(Demo, ["completions", "print", "powershell"])
  );
  assertEquals(bad.code, 1);
  assertStringIncludes(bad.err.join("\n"), "Usage: zuke completions");
});

test("main completions install wires up each shell and is idempotent", async () => {
  await withTemp(async (home) => {
    const install = (shell: string) =>
      capture(() =>
        main(Demo, ["completions", "install", shell], {
          // Ignore the runner's real XDG_CONFIG_HOME so paths are deterministic.
          installOptions: { home, env: () => undefined },
        })
      );

    const first = await install("bash");
    assertEquals(first.code, 0);
    assertStringIncludes(first.out.join("\n"), "Added a source line");

    // Re-running is a no-op on the rc file.
    const again = await install("bash");
    assertStringIncludes(again.out.join("\n"), "already sources it");

    // fish auto-loads from its completions dir, so no rc line is added.
    const fish = await install("fish");
    assertStringIncludes(fish.out.join("\n"), "Open a new shell");

    const script = await FileTasks.readText(
      `${home}/.config/zuke/completions/zuke.bash`,
    );
    assertStringIncludes(script, "_zuke_complete");
  });
});

test("main completions install reports a failure as exit 1", async () => {
  // A regular file standing in for the home dir makes directory creation fail.
  const file = await FileTasks.makeTempFile();
  try {
    const { code, err } = await capture(() =>
      main(Demo, ["completions", "install", "zsh"], {
        installOptions: { home: file, env: () => undefined },
      })
    );
    assertEquals(code, 1);
    assertEquals(err.length > 0, true);
  } finally {
    await FileTasks.remove(file);
  }
});

test("main graph --output=html renders HTML via the injected host", async () => {
  const host = new FakeGraphHost("/repo", [`/repo/${CONFIG_FILE}`]);
  const { code } = await capture(() =>
    main(Demo, ["graph", "--output=html", "--no-open"], { graphHost: host })
  );
  assertEquals(code, 0);
  assertEquals(host.files.has("/repo/.zuke/graph.html"), true);
  assertEquals(host.opened, []);
});

test("main lists declared parameters under --help and --list", async () => {
  const help = await capture(() => main(Parameterised, ["--help"]));
  const text = help.out.join("\n");
  assertEquals(text.includes("Parameters:"), true);
  assertEquals(text.includes("--environment"), true);
  assertEquals(text.includes("required"), true);
  assertEquals(text.includes("one of: dev, prod"), true);
});

test("main resolves a parameter flag and runs the target", async () => {
  const { code, out } = await capture(() =>
    main(Parameterised, ["greet", "--environment", "dev", "--verbose"])
  );
  assertEquals(code, 0);
  assertEquals(out.join("\n").includes("env=dev verbose=true"), true);
});

test("main fails with exit 1 when a required parameter is missing", async () => {
  // Ensure the value can't leak in from the ambient environment.
  const saved = EnvTasks.get("ENVIRONMENT");
  EnvTasks.delete("ENVIRONMENT");
  try {
    const { code, err } = await capture(() => main(Parameterised, ["greet"]));
    assertEquals(code, 1);
    assertEquals(err.join("\n").includes("--environment is required"), true);
  } finally {
    if (saved !== undefined) EnvTasks.set("ENVIRONMENT", saved);
  }
});

test("main runs a target and its dependencies, returning 0", async () => {
  const log: string[] = [];
  class Tracked extends Build {
    a = target().executes(() => void log.push("a"));
    b = target().dependsOn(this.a).executes(() => void log.push("b"));
  }
  const { code } = await capture(() => main(Tracked, ["b"]));
  assertEquals(code, 0);
  assertEquals(log, ["a", "b"]);
});

test("main runs targets in parallel and returns 0", async () => {
  const log: string[] = [];
  class Par extends Build {
    a = target().executes(() => void log.push("a"));
    b = target().executes(() => void log.push("b"));
    all = target().dependsOn(this.a, this.b).executes(() =>
      void log.push("all")
    );
  }
  const { code } = await capture(() => main(Par, ["all", "--parallel=2"]));
  assertEquals(code, 0);
  assertEquals(log[log.length - 1], "all"); // dependents still run last
  assertEquals(log.includes("a") && log.includes("b"), true);
});

test("main runs the default target when none is named", async () => {
  const log: string[] = [];
  class WithDefault extends Build {
    work = target().executes(() => void log.push("work"));
    default = target().dependsOn(this.work).executes(() => {});
  }
  const { code } = await capture(() => main(WithDefault, []));
  assertEquals(code, 0);
  assertEquals(log, ["work"]);
});

test("main with no target and no default lists targets, returns 0", async () => {
  const { code, out } = await capture(() => main(Demo, []));
  assertEquals(code, 0);
  assertEquals(out.join("\n").includes("Targets:"), true);
});

test("main reports an unknown target and returns 1", async () => {
  const { code, err } = await capture(() => main(Demo, ["nope"]));
  assertEquals(code, 1);
  assertEquals(err.join("\n").includes("Unknown target: nope"), true);
  assertEquals(err.join("\n").includes("Did you mean"), false);
});

test("main suggests the nearest target for a typo", async () => {
  // cspell:ignore biuld
  // Same courtesy an unknown flag gets.
  const { code, err } = await capture(() => main(Demo, ["biuld"]));
  assertEquals(code, 1);
  assertStringIncludes(err.join("\n"), "Unknown target: biuld.");
  assertStringIncludes(err.join("\n"), 'Did you mean "build"?');
});

test("main prints help when an unknown flag is on the line too", async () => {
  const { code, out } = await capture(() => main(Demo, ["--help", "--bogus"]));
  assertEquals(code, 0);
  assertStringIncludes(out.join("\n"), "Usage:");
});

test("main reports a dependency cycle and returns 1", async () => {
  class Cyclic extends Build {
    a = target().executes(() => {});
    b = target().executes(() => {});
    constructor() {
      super();
      this.a.dependsOn(this.b);
      this.b.dependsOn(this.a);
    }
  }
  const { code, err } = await capture(() => main(Cyclic, ["a"]));
  assertEquals(code, 1);
  assertEquals(err.join("\n").includes("cycle detected"), true);
});

test("main returns 1 when an executed target fails", async () => {
  class Failing extends Build {
    boom = target().executes(() => {
      throw new Error("explode");
    });
  }
  const { code, err } = await capture(() => main(Failing, ["boom"]));
  assertEquals(code, 1);
  assertEquals(err.join("\n").includes("explode"), true);
});

/** Sentinel thrown by the stubbed `process.exit` so control returns to the test. */
class ExitSignal extends Error {}

test({
  name: "run() drives main and sets the process exit code",
  denoOnly:
    "runs only as Deno's main module, and under Vitest the entry is Vitest's",
  fn: async () => {
    const origExit = process.exit;
    let captured: number | undefined;
    process.exit = (code?: number): never => {
      captured = code ?? 0;
      throw new ExitSignal();
    };
    const origLog = console.log;
    console.log = () => {};
    try {
      await run(Demo, { args: ["--list"] });
    } catch (e) {
      if (!(e instanceof ExitSignal)) throw e;
    } finally {
      process.exit = origExit;
      console.log = origLog;
    }
    assertEquals(captured, 0);
  },
});

test({
  name: "run() is a no-op when its module isn't the program entry",
  denoOnly: "stubs Deno.mainModule",
  fn: async () => {
    // Simulate the build file being imported (e.g. under test) rather than run
    // directly: point Deno.mainModule at a different module than this caller.
    const origExit = process.exit;
    const mainDesc = Object.getOwnPropertyDescriptor(Deno, "mainModule");
    let exited = false;
    let ran = false;
    process.exit = (_code?: number): never => {
      exited = true;
      throw new ExitSignal();
    };
    Object.defineProperty(Deno, "mainModule", {
      value: "file:///somewhere/else.ts",
      configurable: true,
    });
    class Demo2 extends Build {
      go = target().executes(() => void (ran = true));
    }
    try {
      await run(Demo2, { args: ["go"] });
    } finally {
      process.exit = origExit;
      if (mainDesc !== undefined) {
        Object.defineProperty(Deno, "mainModule", mainDesc);
      }
    }
    assertEquals(exited, false);
    assertEquals(ran, false);
  },
});

test("main honours --skip", async () => {
  const log: string[] = [];
  class Tracked extends Build {
    setup = target().executes(() => void log.push("setup"));
    go = target().dependsOn(this.setup).executes(() => void log.push("go"));
  }
  const { code } = await capture(() =>
    main(Tracked, ["go", "--skip", "setup"])
  );
  assertEquals(code, 0);
  assertEquals(log, ["go"]);
});

// --- CI config generation (generate-ci command + on-run regeneration) ---

/** A build that declares a GitHub Actions workflow file. */
class CiBuild extends Build {
  ci = cicd({
    provider: "github",
    path: ".github/workflows/zuke.yml",
    pipeline: {
      name: "CI",
      triggers: { push: ["main"] },
      jobs: [{ id: "test", steps: [{ run: "deno task ci" }] }],
    },
  });
  build = target().executes(() => {});
}

/** Run `fn` with the process cwd set to a fresh temp dir, then clean up. */
async function inTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await FileTasks.makeTempDirectory();
  const prev = RuntimeTasks.cwd();
  RuntimeTasks.chdir(dir);
  try {
    await fn(dir);
  } finally {
    RuntimeTasks.chdir(prev);
    await FileTasks.remove(dir, { recursive: true });
  }
}

test("parseArgs recognises the generate-ci command and --check", () => {
  const a = parseArgs(["generate-ci", "--check"]);
  assertEquals(a.generateCi, true);
  assertEquals(a.check, true);
  assertEquals(a.target, undefined);
});

test("main: generate-ci writes the declared CI file", async () => {
  await inTempDir(async (dir) => {
    const { code, out } = await capture(() => main(CiBuild, ["generate-ci"]));
    assertEquals(code, 0);
    const content = await FileTasks.readText(
      `${dir}/.github/workflows/zuke.yml`,
    );
    assertStringIncludes(content, "name: CI");
    assertEquals(out.some((l) => l.includes("Generated")), true);
  });
});

test("main: generate-ci --check fails when the file is missing or stale", async () => {
  await inTempDir(async () => {
    const { code, err } = await capture(() =>
      main(CiBuild, ["generate-ci", "--check"])
    );
    assertEquals(code, 1);
    assertEquals(err.some((l) => l.includes("out of date")), true);
  });
});

test("main: generate-ci reports when no CI config is declared", async () => {
  const { code, out } = await capture(() => main(Demo, ["generate-ci"]));
  assertEquals(code, 0);
  assertEquals(out.some((l) => l.includes("No CI configuration")), true);
});

test("main: running a target keeps a current CI file in sync", async () => {
  await inTempDir(async (dir) => {
    // Pre-write the expected content so the on-run sync is a no-op regardless
    // of whether the tests themselves run on CI (check) or locally (write).
    const expected = new CiBuild().ci.render();
    await FileTasks.createDirectory(`${dir}/.github/workflows`);
    await FileTasks.writeText(`${dir}/.github/workflows/zuke.yml`, expected);
    const { code } = await capture(() => main(CiBuild, ["build"]));
    assertEquals(code, 0);
    assertEquals(
      await FileTasks.readText(`${dir}/.github/workflows/zuke.yml`),
      expected,
    );
  });
});

test("main: running a target fails on CI when the CI file has drifted", async () => {
  await inTempDir(async () => {
    const prev = EnvTasks.get("GITHUB_ACTIONS");
    EnvTasks.set("GITHUB_ACTIONS", "true"); // force isCI() → check mode
    try {
      const { code, err } = await capture(() => main(CiBuild, ["build"]));
      assertEquals(code, 1); // file is missing → stale → build fails
      assertEquals(err.some((l) => l.includes("out of date")), true);
    } finally {
      if (prev === undefined) EnvTasks.delete("GITHUB_ACTIONS");
      else EnvTasks.set("GITHUB_ACTIONS", prev);
    }
  });
});

test("main: --dry-run does not regenerate CI files", async () => {
  await inTempDir(async (dir) => {
    const { code } = await capture(() => main(CiBuild, ["build", "--dry-run"]));
    assertEquals(code, 0);
    // Nothing was written: the workflow file does not exist.
    await assertRejectsNotFound(`${dir}/.github/workflows/zuke.yml`);
  });
});

/** Assert that reading `path` rejects because the file is absent. */
async function assertRejectsNotFound(path: string): Promise<void> {
  let missing = false;
  try {
    await FileTasks.readText(path);
  } catch (error) {
    missing = FileTasks.isNotFound(error);
  }
  assertEquals(missing, true);
}

// --- Plugins via the CLI entry points ---

test("main forwards plugins to the build lifecycle", async () => {
  const seen: string[] = [];
  const plugin: Plugin = {
    onTargetEnd: (name, status) => void seen.push(`${name}:${status}`),
  };
  // Demo: `build` depends on `clean`, so both targets are observed.
  const { code } = await capture(() =>
    main(Demo, ["build"], { plugins: [plugin] })
  );
  assertEquals(code, 0);
  assertEquals(seen.includes("clean:passed"), true);
  assertEquals(seen.includes("build:passed"), true);
});

test({
  name: "run forwards args and plugins to main",
  denoOnly:
    "runs only as Deno's main module, and under Vitest the entry is Vitest's",
  fn: async () => {
    const seen: string[] = [];
    const plugin: Plugin = { onFinish: () => void seen.push("finished") };
    const origExit = process.exit;
    const origLog = console.log;
    let code: number | undefined;
    process.exit = (c?: number): never => {
      code = c;
      throw new ExitSignal();
    };
    console.log = () => {};
    try {
      await run(Demo, { args: ["build"], plugins: [plugin] });
    } catch (e) {
      if (!(e instanceof ExitSignal)) throw e;
    } finally {
      process.exit = origExit;
      console.log = origLog;
    }
    assertEquals(code, 0);
    assertEquals(seen, ["finished"]);
  },
});

test("parseArgs reads the inline = forms of --signal and --data", () => {
  const p = parseArgs([
    "resume",
    "run-9",
    "--signal=approved",
    '--data={"by":"qa"}',
  ]);
  assertEquals(p.signal, "approved");
  assertEquals(p.data, '{"by":"qa"}');
});

test("parseArgs reads --allow-run globs and --protect lists", () => {
  // The comma list is trimmed and empties are dropped.
  const globbed = parseArgs(["mcp", "--allow-run=deploy-*, ,test"]);
  assertEquals(globbed.allowRun, true);
  assertEquals(globbed.allowRunPatterns, ["deploy-*", "test"]);
  // Bare --allow-run enables runs with no pattern restriction.
  const bare = parseArgs(["mcp", "--allow-run"]);
  assertEquals([bare.allowRun, bare.allowRunPatterns], [true, undefined]);

  const spaced = parseArgs(["mcp", "--protect", "prod-*"]);
  assertEquals(spaced.protectPatterns, ["prod-*"]);
  const inline = parseArgs(["mcp", "--protect=a,b"]);
  assertEquals(inline.protectPatterns, ["a", "b"]);
});

test("parseArgs treats an empty --parallel= value as plain --parallel", () => {
  assertEquals(parseArgs(["build", "--parallel="]).parallel, true);
});

test("main: resume without a run id prints usage and fails", async () => {
  const { code, err } = await capture(() => main(Demo, ["resume"]));
  assertEquals(code, 1);
  assertStringIncludes(err.join("\n"), "Usage: zuke resume <run-id>");
});

test("main: resume rejects invalid --data JSON without echoing it", async () => {
  const { code, err } = await capture(() =>
    main(Demo, ["resume", "run-x", "--data", "{oops"])
  );
  assertEquals(code, 1);
  const text = err.join("\n");
  assertStringIncludes(text, "--data is not valid JSON");
  // The payload could be large or sensitive; it must not be quoted back.
  assertEquals(text.includes("{oops"), false);
});

test("main: mcp --http refuses a non-loopback bind without a token", async () => {
  // The refusal happens before any socket is bound, so the test stays hermetic.
  const saved = EnvTasks.get("ZUKE_MCP_TOKEN");
  EnvTasks.delete("ZUKE_MCP_TOKEN");
  try {
    const { code, err } = await capture(() =>
      main(Demo, ["mcp", "--http", "0.0.0.0:8123"])
    );
    assertEquals(code, 1);
    assertStringIncludes(err.join("\n"), "refusing to bind");
  } finally {
    if (saved !== undefined) EnvTasks.set("ZUKE_MCP_TOKEN", saved);
  }
});

test("main: cancel reports a missing run as a friendly error", async () => {
  await withTemp(async (dir) => {
    const store = new FileSystemStateStore(dir, defaultStateHost);
    class Stateful extends Build {
      override stateStore() {
        return store;
      }
      build = target().executes(() => {});
    }
    const { code, err } = await capture(() =>
      main(Stateful, ["cancel", "ghost"])
    );
    assertEquals(code, 1);
    assertStringIncludes(err.join("\n"), 'no run "ghost"');
  });
});

test("main: cancelling an already-finished run is a no-op exit 0", async () => {
  await withTemp(async (dir) => {
    const store = new FileSystemStateStore(dir, defaultStateHost);
    // A terminal (succeeded) run: cancel is documented as idempotent.
    await store.putRun(sampleRunRecord({ id: "done" }), null);
    class Stateful extends Build {
      override stateStore() {
        return store;
      }
      build = target().executes(() => {});
    }
    const { code } = await capture(() => main(Stateful, ["cancel", "done"]));
    assertEquals(code, 0);
    // The record stays succeeded — cancel did not rewrite history.
    const record = await store.getRun("done");
    assertEquals(record?.record.status, "succeeded");
  });
});

test("main: cancel exits 1 when a compensation fails", async () => {
  await withTemp(async (dir) => {
    const store = new FileSystemStateStore(dir, defaultStateHost);
    class Failing extends Build {
      override stateStore() {
        return store;
      }
      build = target().executes(() => {}).onCancel(() => this.rollback);
      rollback = target().executes(() => {
        throw new Error("rollback exploded");
      });
    }
    // A suspended run whose `build` target succeeded, so cancel compensates it.
    await store.putRun(
      sampleRunRecord({ id: "stuck", status: "suspended" }),
      null,
    );
    const { code } = await capture(() => main(Failing, ["cancel", "stuck"]));
    // The failed compensation surfaces non-zero so the operator notices…
    assertEquals(code, 1);
    // …but the run is still settled cancelled (cleanup is maximal).
    const record = await store.getRun("stuck");
    assertEquals(record?.record.status, "cancelled");
  });
});

test({
  name:
    "run() defaults to the process's arguments when no args option is given",
  denoOnly:
    "runs only as Deno's main module, and under Vitest the entry is Vitest's",
  fn: async () => {
    const origArgv = process.argv;
    const origExit = process.exit;
    const origLog = console.log;
    let captured: number | undefined;
    process.argv = [...origArgv.slice(0, 2), "--list"];
    process.exit = (code?: number): never => {
      captured = code ?? 0;
      throw new ExitSignal();
    };
    console.log = () => {};
    try {
      await run(Demo); // no options at all: the arguments come from the process
    } catch (e) {
      if (!(e instanceof ExitSignal)) throw e;
    } finally {
      process.exit = origExit;
      process.argv = origArgv;
      console.log = origLog;
    }
    assertEquals(captured, 0);
  },
});

test("main: --no-remote-cache flows through and the run still passes", async () => {
  const log: string[] = [];
  class T extends Build {
    go = target().executes(() => void log.push("go"));
  }
  const { code } = await capture(() => main(T, ["go", "--no-remote-cache"]));
  assertEquals(code, 0);
  assertEquals(log, ["go"]);
});

test("formatGraph and formatList name an undiscovered dependency ?", () => {
  const anon = target().executes(() => {});
  class B extends Build {
    build = target().dependsOn(anon).executes(() => {});
  }
  const targets = discoverTargets(new B());
  assertStringIncludes(formatGraph(targets), "build → ?");
});

test("formatList renders a parameter declared without a description", () => {
  class B extends Build {
    quiet = parameter().boolean();
    go = target().executes(() => {});
  }
  const b = new B();
  const text = formatList(discoverTargets(b), discoverParameters(b));
  assertStringIncludes(text, "--quiet");
});

test("main: runs list applies --status, --target, and --since filters", async () => {
  await withTemp(async (dir) => {
    const store = new FileSystemStateStore(dir, defaultStateHost);
    await store.putRun(sampleRunRecord({ id: "ok-run" }), null);
    await store.putRun(
      sampleRunRecord({
        id: "old-fail",
        status: "failed",
        createdAt: "2020-01-01T00:00:00.000Z",
        updatedAt: "2020-01-01T00:00:00.000Z",
        rootTarget: "deploy",
        graph: [{ name: "deploy", dependsOn: [] }],
        targets: { deploy: { status: "failed", meta: {} } },
      }),
      null,
    );
    class Stateful extends Build {
      override stateStore() {
        return store;
      }
      build = target().executes(() => {});
    }
    const ids = async (...filters: string[]) => {
      const { code, out } = await capture(() =>
        main(Stateful, ["runs", "list", ...filters, "--json"])
      );
      assertEquals(code, 0);
      const rows: Array<{ id: string }> = JSON.parse(out.join("\n"));
      return rows.map((r) => r.id);
    };
    assertEquals(await ids("--status", "succeeded"), ["ok-run"]);
    assertEquals(await ids("--target", "deploy"), ["old-fail"]);
    assertEquals(await ids("--since", "2026-01-01T00:00:00.000Z"), ["ok-run"]);
    // --limit keeps the newest run only.
    assertEquals(await ids("--limit", "1"), ["ok-run"]);
  });
});

test("main: --affected rejects a git base that reads as a git option", async () => {
  // A base beginning with "-" would be read by git as an option (e.g.
  // `--output=…` writes to a file), so it is rejected before any git process
  // is spawned. The failure is not a configuration error main knows how to
  // present, so it propagates rather than being flattened into exit 1.
  const error = await assertRejects(() =>
    capture(() => main(Demo, ["build", "--affected=-o"]))
  );
  assertStringIncludes(error.message, "invalid git base revision");
});

test("main watchSignals: a signal cancels the run, a second force-exits", async () => {
  const before = process.listeners("SIGINT");
  const added = () =>
    process.listeners("SIGINT").filter((known) => !before.includes(known));
  let interrupt = (): void => {};
  const ran: string[] = [];
  class Interrupted extends Build {
    first = target().executes(() => {
      ran.push("first");
      const [handler] = added();
      interrupt = () => handler("SIGINT");
      interrupt(); // Ctrl-C arrives mid-build
    });
    second = target().dependsOn(this.first).executes(
      () => void ran.push("second"),
    );
  }
  const origExit = process.exit;
  try {
    const { code } = await capture(() =>
      main(Interrupted, ["second"], { watchSignals: true })
    );
    assertEquals(code, 1); // the run was cancelled, not completed
    assertEquals(ran, ["first"]); // `second` never started
    // The handler was removed on the way out.
    assertEquals(added().length, 0);

    // A second signal while cancellation is in flight force-exits 130.
    let exitCode: number | string | null | undefined;
    process.exit = (code): never => {
      exitCode = code;
      throw new ExitSignal();
    };
    try {
      interrupt();
    } catch (e) {
      if (!(e instanceof ExitSignal)) throw e;
    }
    assertEquals(exitCode, 130);
  } finally {
    process.exit = origExit;
  }
});

test("main: resume rejects an oversized --data payload", async () => {
  const huge = JSON.stringify({ blob: "x".repeat(70_000) });
  const { code, err } = await capture(() =>
    main(Demo, ["resume", "run-x", "--data", huge])
  );
  assertEquals(code, 1);
  assertEquals(err.join("\n").includes("too large"), true);
});

test("main: resume rejects a multibyte --data payload over the byte budget", async () => {
  // 22k euro signs: ~22k UTF-16 code units (under the 64 KiB char length) but
  // ~66 KB of UTF-8 (over it). Measuring `.length` would wrongly let it through.
  const multibyte = JSON.stringify({ blob: "€".repeat(22_000) });
  assertEquals(multibyte.length < 64 * 1024, true); // under the cap by char count
  const { code, err } = await capture(() =>
    main(Demo, ["resume", "run-x", "--data", multibyte])
  );
  assertEquals(code, 1); // but over it in real bytes → rejected
  assertEquals(err.join("\n").includes("too large"), true);
});

/** A build exercising every painted element: deps, a group, a fan-out, params. */
class Painted extends Build {
  environment = parameter("Target environment").options("dev", "prod")
    .required();
  checks = group();
  clean = target().description("Remove output").executes(() => {});
  lint = target().partOf(this.checks).executes(() => {});
  build = target().description("Compile").dependsOn(this.clean)
    .executes(() => {});
  fan = target().forEach(() => ["a"], () => ({ one: target() }));
}

/** The rich text with its colour and heading glyphs taken away. */
function stripPaint(text: string): string {
  return stripAnsi(text).replaceAll("◆ ", "");
}

test("rich help, list, graph and command help are the plain text plus paint", () => {
  const b = new Painted();
  const targets = discoverTargets(b);
  discoverGroups(b);
  const params = discoverParameters(b);
  const rich = cliPaint({ rich: true, color: true });
  const pairs: Array<[string, string]> = [
    [formatHelp(targets, params, rich), formatHelp(targets, params)],
    [formatList(targets, params, rich), formatList(targets, params)],
    [formatGraph(targets, rich), formatGraph(targets)],
    [formatCommandHelp("mcp", rich) ?? "", formatCommandHelp("mcp") ?? ""],
  ];
  for (const [painted, plain] of pairs) {
    assertEquals(painted === plain, false);
    assertEquals(stripPaint(painted), plain);
    // Plain stays free of any escape code or glyph.
    assertEquals(plain.includes("\x1b["), false);
    assertEquals(plain.includes("◆"), false);
  }
});

test("parseArgs reads --plain, and leaves it unset otherwise", () => {
  assertEquals(parseArgs(["--plain"]).plain, true);
  assertEquals(parseArgs(["build"]).plain, undefined);
});

test("parseArgs reads --mask-output, and leaves it unset otherwise", () => {
  assertEquals(parseArgs(["build", "--mask-output"]).maskOutput, true);
  assertEquals(parseArgs(["build"]).maskOutput, undefined);
  // Reserved, so a build cannot declare a parameter that shadows it.
  assertEquals(BUILTIN_FLAG_NAMES.includes("mask-output"), true);
});

test("the flag the registry passes is the one the parser reads and the spec lists", () => {
  // zuke mcp --registry spawns with MASK_OUTPUT_FLAG and refuses a build whose
  // listed flags lack it: the parser and the spec entry must use the same name.
  assertEquals(MASK_OUTPUT_FLAG, "--mask-output");
  assertEquals(parseArgs(["build", MASK_OUTPUT_FLAG]).maskOutput, true);
  assertEquals(
    BUILTIN_FLAGS.some((flag) => flag.name === MASK_OUTPUT_FLAG),
    true,
  );
});

test("--plain is a reserved flag, so a `plain` parameter is refused by name", () => {
  // The same trade `--version` made: a build that declared a `plain`
  // parameter now has it refused at discovery, loudly, rather than having
  // `--plain` quietly mean the built-in instead of its value.
  assertEquals(BUILTIN_FLAG_NAMES.includes("plain"), true);
  class B extends Build {
    plain = parameter("Plain");
  }
  assertThrows(
    () => discoverParameters(new B()),
    Error,
    'renders as "--plain", which is a built-in Zuke CLI flag',
  );
});

test("--version is the rich panel on a terminal, and bare otherwise", async () => {
  class B extends Build {
    work = target().executes(() => {});
  }
  let rich: { code: number; out: string[]; err: string[] } = {
    code: 1,
    out: [],
    err: [],
  };
  await withEnv(
    { ZUKE_PLAIN: undefined, CI: undefined, GITHUB_ACTIONS: undefined },
    async () => {
      rich = await capture(() =>
        main(B, ["--version"], { isTerminal: () => true })
      );
    },
  );
  assertEquals(rich.code, 0);
  const panel = stripAnsi(rich.out.join("\n"));
  assertStringIncludes(panel, " zuke ");
  // The padding follows the longest label, which is typescript on Deno.
  assertEquals(new RegExp(`core +${VERSION}`).test(panel), true, panel);

  for (
    const [args, terminal] of [
      [["--version"], false],
      [["--version", "--plain"], true],
    ] as const
  ) {
    const bare = await capture(() =>
      main(B, [...args], { isTerminal: () => terminal })
    );
    assertEquals(bare.out, [VERSION], `${args} on terminal=${terminal}`);
  }
});

test("--list and --help are painted on a terminal, plain under --plain", async () => {
  class B extends Build {
    work = target().description("Do work").executes(() => {});
  }
  await withEnv(
    { ZUKE_PLAIN: undefined, CI: undefined, GITHUB_ACTIONS: undefined },
    async () => {
      for (const flag of ["--list", "--help", "graph"]) {
        const rich = await capture(() =>
          main(B, [flag], { isTerminal: () => true })
        );
        assertEquals(rich.out.join("\n").includes("◆"), true, flag);
        const plain = await capture(() =>
          main(B, [flag, "--plain"], { isTerminal: () => true })
        );
        assertEquals(plain.out.join("\n").includes("◆"), false, flag);
        assertEquals(
          stripPaint(rich.out.join("\n")),
          plain.out.join("\n"),
          flag,
        );
      }
    },
  );
});

test("every general flag belongs to a help section, and every section has flags", () => {
  const general = BUILTIN_FLAGS.filter((f) => f.command === undefined);
  for (const flag of general) {
    assertEquals(flag.section !== undefined, true, flag.name);
  }
  // A command's own flags are its help's business, not a main-help section.
  for (const flag of BUILTIN_FLAGS.filter((f) => f.command !== undefined)) {
    assertEquals(flag.section, undefined, flag.name);
  }
  for (const [section] of FLAG_SECTIONS) {
    assertEquals(general.some((f) => f.section === section), true, section);
  }
});

test("the main help groups the general flags under their sections, with values", () => {
  const help = formatHelp(new Map());
  const headings = FLAG_SECTIONS.map(([, heading]) => help.indexOf(heading));
  // Each heading appears, in order, after the commands.
  assertEquals(headings.every((at) => at > help.indexOf("Commands:")), true);
  assertEquals([...headings].sort((a, b) => a - b), headings);
  // A flag lands under its own section, before the next one begins.
  const between = (from: string, to: string) =>
    help.slice(help.indexOf(from), help.indexOf(to));
  assertStringIncludes(between("Run options:", "Run record:"), "--skip <dep>");
  assertStringIncludes(between("Run options:", "Run record:"), "<target>");
  assertStringIncludes(between("Run record:", "Output:"), "--actor <name>");
  assertStringIncludes(between("Output:", "Info:"), "--plain");
  assertStringIncludes(help.slice(help.indexOf("Info:")), "--version");
  assertEquals(help.includes("\nOptions:"), false);
  // A command's own flags stay out of the main help.
  assertEquals(help.includes("--allow-run"), false);
});

test("a command's help shows each flag with the value it takes", () => {
  const mcp = formatCommandHelp("mcp") ?? "";
  assertStringIncludes(mcp, "--allow-run[=<globs>]");
  assertStringIncludes(mcp, "--http <host:port>");
  assertStringIncludes(mcp, "--registry ");
});
