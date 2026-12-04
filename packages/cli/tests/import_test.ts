// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { VERSION } from "../src/version.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "../../../tests/_assert.ts";
import {
  FakeHost,
  FakePrompter,
  noProjectProbe,
  pinRegistry,
  testPin,
} from "../../../tests/support/cli/_fakes.ts";
import { main, parseImportFlags } from "../mod.ts";
import {
  generateBuild,
  parseMakefile,
  parsePackageJson,
  runImport,
  toIdentifier,
  translateCommand,
} from "../src/import.ts";

/** A pin resolver for imports that must never reach the network. */
const noPin = () =>
  Promise.reject(new Error("the pin must not be resolved for this source"));

// --- parsePackageJson ---

test("parsePackageJson reads scripts in order and detects delegations", () => {
  const pkg = JSON.stringify({
    scripts: {
      build: "tsc -p .",
      test: "jest",
      ci: "npm run build && pnpm test",
      bad: 42, // non-string is skipped
    },
  });
  const tasks = parsePackageJson(pkg);
  assertEquals(tasks.map((t) => t.name), ["build", "test", "ci"]);
  const ci = tasks.find((t) => t.name === "ci");
  assertEquals(ci?.deps, ["build", "test"]); // both runners → dependencies
  assertEquals(ci?.command, ""); // pure delegation leaves no inline command
});

test("parsePackageJson returns nothing without a scripts object", () => {
  assertEquals(parsePackageJson("{}"), []);
  assertEquals(parsePackageJson(JSON.stringify({ scripts: "nope" })), []);
});

test("parsePackageJson keeps a runner command that is not a script delegation", () => {
  const pkg = JSON.stringify({
    scripts: {
      // `npm ci` (no such script) and `npm run test extra` are real commands,
      // not delegations, so they stay inline rather than becoming a dependency.
      setup: "npm ci",
      run2: "npm run test extra",
    },
  });
  const tasks = parsePackageJson(pkg);
  assertEquals(tasks.find((t) => t.name === "setup")?.deps, []);
  assertEquals(tasks.find((t) => t.name === "setup")?.command, "npm ci");
  assertEquals(tasks.find((t) => t.name === "run2")?.deps, []);
});

test("parsePackageJson keeps an && chain of delegations in order", () => {
  // marked's `test` script: the build must run before the tests, in order.
  const tasks = parsePackageJson(JSON.stringify({
    scripts: {
      "build:reset": "a",
      "build:docs": "b",
      "test:specs": "c",
      "test:lint": "d",
      test:
        "npm run build:reset && npm run build:docs && npm run test:specs && npm run test:lint",
    },
  }));
  const test = tasks.find((t) => t.name === "test");
  assertEquals(test?.deps, [
    "build:reset",
    "build:docs",
    "test:specs",
    "test:lint",
  ]);
  assertEquals(test?.sequential, true);
  assertEquals(test?.command, "");
});

test("parsePackageJson keeps a delegation after a command at its place", () => {
  // As a dependency, `npm run a` would run before `node pre.js`, not after.
  const tasks = parsePackageJson(JSON.stringify({
    scripts: {
      a: "x",
      late: "node pre.js && npm run a && node post.js",
      twice: "npm run a && npm run a",
      mixed: "npm run a && node post.js && npm run a",
    },
  }));
  const of = (name: string) => tasks.find((t) => t.name === name);
  assertEquals(of("late")?.deps, []);
  assertEquals(of("late")?.command, "node pre.js && npm run a && node post.js");
  // A script run twice runs twice: once as the dependency, once in the body.
  assertEquals(of("twice")?.deps, ["a"]);
  assertEquals(of("twice")?.command, "npm run a");
  assertEquals(of("mixed")?.deps, ["a"]);
  assertEquals(of("mixed")?.command, "node post.js && npm run a");
});

test("parsePackageJson recognises only the forms that run a script", () => {
  const tasks = parsePackageJson(JSON.stringify({
    scripts: {
      test: "x",
      lint: "y",
      start: "z",
      npmRun: "npm run lint",
      npmRunScript: "npm run-script lint",
      npmTest: "npm test",
      npmStart: "npm start",
      pnpmBare: "pnpm lint",
      yarnBare: "yarn lint",
      bunRun: "bun run lint",
      // Not delegations: npm has no `lint` command of its own to run a script,
      // `bun test` is bun's test runner and `deno lint` is deno's linter.
      // `deno task lint` runs deno.json's `lint` task first, which may not be
      // the package.json script of that name.
      denoTask: "deno task lint",
      npmLint: "npm lint",
      bunTest: "bun test",
      denoLint: "deno lint",
      denoRun: "deno run lint",
    },
  }));
  const deps = (name: string) => tasks.find((t) => t.name === name)?.deps;
  assertEquals(deps("npmRun"), ["lint"]);
  assertEquals(deps("npmRunScript"), ["lint"]);
  assertEquals(deps("npmTest"), ["test"]);
  assertEquals(deps("npmStart"), ["start"]);
  assertEquals(deps("pnpmBare"), ["lint"]);
  assertEquals(deps("yarnBare"), ["lint"]);
  assertEquals(deps("bunRun"), ["lint"]);
  assertEquals(deps("npmLint"), []);
  assertEquals(deps("bunTest"), []);
  assertEquals(deps("denoLint"), []);
  assertEquals(deps("denoRun"), []);
  assertEquals(deps("denoTask"), []);
  assertEquals(
    tasks.find((t) => t.name === "denoTask")?.command,
    "deno task lint",
  );
  // A name that is no runner at all, even one an object inherits, is a command.
  assertEquals(
    parsePackageJson(JSON.stringify({
      scripts: { a: "x", b: "toString a", c: "constructor run a" },
    })).map((t) => t.deps),
    [[], [], []],
  );
});

// --- parseMakefile ---

test("parseMakefile reads rules, prerequisites, and recipes", () => {
  const mk = [
    "CC = gcc", // variable assignment, skipped
    "all: build test",
    "\t@echo done", // '@' prefix stripped
    "build:",
    "\t-go build ./...", // '-' prefix stripped",
    "test: build out.o", // out.o is a file, not a target → dropped",
    "\tgo test ./...",
    ".PHONY: all", // special target, skipped
  ].join("\n");
  const tasks = parseMakefile(mk);
  assertEquals(tasks.map((t) => t.name), ["all", "build", "test"]);
  assertEquals(tasks.find((t) => t.name === "all")?.deps, ["build", "test"]);
  assertEquals(tasks.find((t) => t.name === "all")?.command, "echo done");
  assertEquals(
    tasks.find((t) => t.name === "build")?.command,
    "go build ./...",
  );
  // A prerequisite that is not itself a target (a file) is not a dependency.
  assertEquals(tasks.find((t) => t.name === "test")?.deps, ["build"]);
  // `make -j` runs prerequisites at once, so their order is not kept.
  assertEquals(tasks.every((t) => !t.sequential), true);
});

// --- translateCommand ---

test("translateCommand maps clean commands and chains", () => {
  const call = `CmdTasks.exec("rollup", (s) => s.args("-c", "."))`;
  assertEquals(translateCommand("rollup -c .", "path"), [{
    code: call,
    runnable: true,
    uses: [{ specifier: "@zuke/cmd", name: "CmdTasks" }],
  }]);
  assertEquals(translateCommand("jest", "path").length, 1);
  const chain = translateCommand("eslint . && prettier -w .", "path");
  assertEquals(chain.length, 2);
  assertEquals(chain.every((i) => i.runnable), true);
});

test("translateCommand escapes line separators in generated literals", () => {
  // U+2028 is legal inside a JSON string but is a line terminator to a
  // JavaScript parser — embedded raw by JSON.stringify, it would split the
  // generated string literal across lines. The quotes keep the tokenizer from
  // treating it as argument-separating whitespace, so it reaches the literal.
  const [item] = translateCommand('echo "a b"', "path");
  assertEquals(item.runnable, true);
  assertEquals(item.code.includes(" "), false);
  assertEquals(item.code, 'CmdTasks.exec("echo", (s) => s.args("a\\u2028b"))');
});

test("translateCommand flags shell-specific commands as TODO", () => {
  for (
    const shellCmd of [
      "cat x | grep y", // pipe
      "esbuild < in.js", // input redirect
      "esbuild in 2> err.log", // descriptor redirect
      "esbuild in > out.js 2>&1", // two redirects
      "echo `date`", // backtick substitution
      "run $HOME/x", // env expansion
      "NODE_ENV=prod webpack", // env assignment
      "server &", // background
    ]
  ) {
    const items = translateCommand(shellCmd, "path");
    assertEquals(items.length, 1);
    assertEquals(items[0].runnable, false);
    assertStringIncludes(items[0].code, "// TODO");
  }
});

test("translateCommand writes a redirected command's stdout to the file", () => {
  assertEquals(
    translateCommand(
      "marked-man man/marked.1.md > man/marked.1",
      "node_modules",
    ),
    [{
      code: `CmdTasks.exec("marked-man", (s) => s.fromNodeModules()` +
        `.args("man/marked.1.md").stdoutToFile("man/marked.1"))`,
      runnable: true,
      uses: [{ specifier: "@zuke/cmd", name: "CmdTasks" }],
    }],
  );
  // `>>` appends; a typed wrapper takes the redirect as CmdTasks does.
  assertEquals(
    translateCommand("tsc --listFiles >> files.txt", "node_modules")[0].code,
    `TscTasks.tsc((s) => s.args("--listFiles")` +
      `.stdoutToFile("files.txt", (w) => w.append()))`,
  );
  // A quoted target is one word; no space after the operator is still one.
  assertEquals(
    translateCommand(`gen >'out dir/a.txt'`, "path")[0].code,
    `CmdTasks.exec("gen", (s) => s.stdoutToFile("out dir/a.txt"))`,
  );
  // A redirect inside a chain stays in its place.
  const chain = translateCommand("rollup -c && gen > a.txt && mocha", "path");
  assertEquals(chain.map((i) => i.runnable), [true, true, true]);
  assertStringIncludes(chain[1].code, `stdoutToFile("a.txt")`);
});

test("translateCommand leaves every other redirect for a human", () => {
  for (
    const command of [
      "gen 2> err.log", // stderr
      "gen &> all.log", // both streams
      "gen > out.log 2>&1", // more than one redirect
      "gen >&2", // to a descriptor
      "gen > &2",
      "gen >| out.log", // clobber
      "gen>out.log", // no space before the operator, as in `2>`
      "gen > $OUT", // expanded target
      "gen > ~/out.log",
      "gen > out-*.log", // glob target
      "gen > {a,b}.log",
      "gen > a.log b", // a word after the target
      "gen >", // no target
      "> out.log", // no command
      "gen > a.log > b.log",
      "gen >> > a.log",
      "VAR=1 gen > a.log", // a command that needs the shell itself
      "gen > a.log # note",
      "gen < in > out", // input redirect too
      `gen "unterminated > a.log`,
      `gen > "unterminated`,
      "( gen ) > out.log", // a subshell
      "gen > (x)", // a syntax error to sh
    ]
  ) {
    const items = translateCommand(command, "path");
    assertEquals(items.length, 1, command);
    assertEquals(items[0].runnable, false, command);
    assertStringIncludes(items[0].code, "// TODO", command);
  }
});

test("translateCommand leaves a shell comment for a human", () => {
  // The shell ignores everything after a `#` that opens a word; read as
  // arguments, `# > f` would become a file write the script never made.
  for (const command of ["echo a # > f", "eslint . # lint", "#x"]) {
    const items = translateCommand(command, "node_modules");
    assertEquals(items.length, 1, command);
    assertEquals(items[0].runnable, false, command);
  }
  // Inside a word, or quoted, `#` is an ordinary character.
  assertEquals(
    translateCommand(`echo a#b "#c" '#d'`, "path")[0].code,
    `CmdTasks.exec("echo", (s) => s.args("a#b", "#c", "#d"))`,
  );
});

test("translateCommand keeps a newline from breaking out of the TODO comment", () => {
  // A command whose text spans lines must stay on one `//` comment line.
  const items = translateCommand("cat x | grep y\nmalicious()", "path");
  assertEquals(items.length, 1);
  assertEquals(items[0].runnable, false);
  assertEquals(items[0].code.includes("\n"), false);
  assertStringIncludes(items[0].code, "cat x | grep y malicious()");
});

test("translateCommand resolves a package.json tool as npm run does", () => {
  // npm run puts node_modules/.bin first; CmdTasks defaults to PATH.
  assertEquals(
    translateCommand("prettier --check .", "node_modules")[0].code,
    `CmdTasks.exec("prettier", (s) => s.fromNodeModules().args("--check", "."))`,
  );
  assertEquals(
    translateCommand("make", "node_modules")[0].code,
    `CmdTasks.exec("make", (s) => s.fromNodeModules())`,
  );
  // A Makefile's tools come from PATH, CmdTasks' own default.
  assertEquals(
    translateCommand("make", "path")[0].code,
    `CmdTasks.exec("make")`,
  );
});

test("translateCommand runs a wrapped tool through its typed task", () => {
  const [lint] = translateCommand("eslint . --max-warnings 0", "node_modules");
  // eslint's wrapper already resolves through node_modules: nothing to add.
  assertEquals(
    lint.code,
    `EslintTasks.lint((s) => s.args(".", "--max-warnings", "0"))`,
  );
  assertEquals(lint.uses, [{ specifier: "@zuke/eslint", name: "EslintTasks" }]);
  assertEquals(
    translateCommand("tsc", "node_modules")[0].code,
    "TscTasks.tsc()",
  );
  assertEquals(
    translateCommand("vitest run --coverage", "node_modules")[0].code,
    `VitestTasks.run((s) => s.args("--coverage"))`,
  );
  // git's wrapper resolves on PATH, so an npm script's git is told otherwise…
  assertEquals(
    translateCommand("git push --tags", "node_modules")[0].code,
    `GitTasks.push((s) => s.fromNodeModules().args("--tags"))`,
  );
  // …and a Makefile's eslint is told to use PATH, as make does.
  assertEquals(
    translateCommand("eslint .", "path")[0].code,
    `EslintTasks.lint((s) => s.fromPath().args("."))`,
  );
});

test("generateBuild escapes an unusual task name in the description", () => {
  // A name with a quote/newline is emitted through a string literal, so it
  // cannot break out of the generated source.
  const { source: out } = generateBuild("B", [
    { name: 'weird"\nname', command: "echo hi", deps: [], sequential: false },
  ], "path");
  assertStringIncludes(out, String.raw`imported: weird\"\nname`);
});

test("translateCommand keeps quoted arguments together", () => {
  const items = translateCommand(`prettier --write "src/**/*.ts"`, "path");
  assertEquals(
    items[0].code,
    `CmdTasks.exec("prettier", (s) => s.args("--write", "src/**/*.ts"))`,
  );
});

test("translateCommand keeps a backslash inside a double-quoted argument", () => {
  // The old hand-rolled splitter had no backslash handling, so `"\d+"` imported
  // as `d+` — a test-selection pattern that silently matches other tests.
  const items = translateCommand(String.raw`mocha -g "\d+"`, "path");
  assertEquals(
    items[0].code,
    String.raw`CmdTasks.exec("mocha", (s) => s.args("-g", "\\d+"))`,
  );
});

test("translateCommand preserves a segment with an unquoted backslash", () => {
  // A Windows-authored script (npm runs scripts through cmd.exe there) uses the
  // backslash as a path separator, while POSIX argv splitting reads it as an
  // escape and drops it, gluing the two path segments together into a silently
  // broken path. Ambiguous, so the segment is preserved for a human instead.
  const items = translateCommand(String.raw`node scripts\build.js`, "path");
  assertEquals(items.length, 1);
  assertEquals(items[0].runnable, false);
  assertStringIncludes(items[0].code, String.raw`node scripts\build.js`);
});

test("translateCommand still translates a backslash that is quoted", () => {
  // Quoting removes the ambiguity, so these must NOT be pushed into a TODO —
  // and the unquoted check must not be fooled by an escaped closing quote.
  const items = translateCommand(String.raw`grep "a\"b" '\d+'`, "path");
  assertEquals(items.length, 1);
  assertEquals(items[0].runnable, true);
  assertEquals(
    items[0].code,
    String.raw`CmdTasks.exec("grep", (s) => s.args("a\"b", "\\d+"))`,
  );
});

test("translateCommand preserves a segment whose quoting is unbalanced", () => {
  const items = translateCommand('echo "oops', "path");
  assertEquals(items.length, 1);
  assertEquals(items[0].runnable, false);
  assertStringIncludes(items[0].code, `echo "oops`);
});

test("parsePackageJson keeps an unbalanced delegation as a command", () => {
  // `delegatedScript` cannot tokenise it, so it is not mistaken for a `npm run`
  // delegation and stays a (TODO-preserved) command.
  const tasks = parsePackageJson(
    JSON.stringify({ scripts: { lint: "eslint .", all: `npm run 'lint` } }),
  );
  assertEquals(tasks[1].deps, []);
  assertEquals(tasks[1].command, `npm run 'lint`);
});

// --- toIdentifier ---

test("toIdentifier produces valid camelCase field names", () => {
  assertEquals(toIdentifier("build"), "build");
  assertEquals(toIdentifier("build:prod"), "buildProd");
  assertEquals(toIdentifier("test-watch"), "testWatch");
  assertEquals(toIdentifier("lint.fix"), "lintFix");
  assertEquals(toIdentifier("2fast"), "task_2fast");
  assertEquals(toIdentifier("---"), "task");
});

// --- generateBuild ---

test("generateBuild emits a runnable class with ordered deps", () => {
  const { source: out } = generateBuild("MyBuild", [
    { name: "test", command: "mocha", deps: ["build"], sequential: false },
    { name: "build", command: "rollup", deps: [], sequential: false },
  ], "path");
  // Bare specifiers, like the `setup` scaffold — an inline `jsr:` one trips
  // Deno's default no-import-prefix lint rule on the generated file.
  assertStringIncludes(out, `import { Build, run, target } from "@zuke/core";`);
  assertStringIncludes(out, `import { CmdTasks } from "@zuke/cmd";`);
  assertEquals(/from "(jsr|npm|https):/.test(out), false);
  assertStringIncludes(out, "class MyBuild extends Build");
  assertStringIncludes(out, "await run(MyBuild);");
  // A dependency must be declared before its dependent (topological order).
  assertEquals(
    out.indexOf("build = target()") < out.indexOf("test = target()"),
    true,
  );
  assertStringIncludes(out, ".dependsOn(this.build)");
});

test("generateBuild omits the cmd import when nothing runs", () => {
  const { source: out, imports } = generateBuild("B", [{
    name: "aggregate",
    command: "",
    deps: [],
    sequential: false,
  }], "path");
  assertEquals(out.includes("@zuke/cmd"), false);
  assertEquals("@zuke/cmd" in imports, false);
  assertStringIncludes(out, ".executes(() => {})");
});

test("generateBuild reports the imports its bare specifiers need", () => {
  // The caret major is pinned here, in the map the scaffolder merges into
  // deno.json, rather than inline in the source — an imported build must not
  // silently resolve a future @zuke major either way.
  const plain = generateBuild("B", [{
    name: "a",
    command: "",
    deps: [],
    sequential: false,
  }], "path");
  assertEquals(plain.imports, { "@zuke/core": "jsr:@zuke/core@^1" });

  const running = generateBuild("B", [{
    name: "a",
    command: "rollup",
    deps: [],
    sequential: false,
  }], "path");
  assertEquals(running.imports, {
    "@zuke/core": "jsr:@zuke/core@^1",
    "@zuke/cmd": "jsr:@zuke/cmd@^1",
  });
});

test("generateBuild breaks a dependency cycle with a note", () => {
  const { source: out } = generateBuild("B", [
    { name: "a", command: "", deps: ["b"], sequential: false },
    { name: "b", command: "", deps: ["a"], sequential: false },
  ], "path");
  assertStringIncludes(out, "dependency cycle");
  // The dropped edge is only in the note: `b` is declared first, so a live
  // `.dependsOn(this.a)` on it would be a forward reference to `undefined`.
  const b = out.slice(out.indexOf("b = target()"), out.indexOf("a = target()"));
  assertEquals(b.includes("    .dependsOn(this.a)"), false);
  assertStringIncludes(out, "    .dependsOn(this.b)");
});

test("translateCommand keeps a multi-line script for a human", () => {
  // A newline separates two commands; read as whitespace it would have
  // become one command with the second's words as its arguments.
  const [item] = translateCommand("echo one\necho two", "path");
  assertEquals(item.runnable, false);
  assertStringIncludes(item.code, "echo one echo two");
});

test("generateBuild de-duplicates colliding identifiers", () => {
  const { source: out } = generateBuild("B", [
    { name: "build:prod", command: "a", deps: [], sequential: false },
    { name: "build-prod", command: "b", deps: [], sequential: false },
  ], "path");
  assertStringIncludes(out, "buildProd = target()");
  assertStringIncludes(out, "buildProd_ = target()");
});

test("generateBuild renders a shell-only task as a TODO body without async", () => {
  const { source: out } = generateBuild("B", [
    { name: "bundle", command: "esbuild < in.js", deps: [], sequential: false },
  ], "path");
  assertEquals(out.includes("@zuke/cmd"), false); // nothing runnable
  assertStringIncludes(out, ".executes(() => {");
  assertStringIncludes(
    out,
    "// TODO: translate this shell command: esbuild < in.js",
  );
  assertEquals(out.includes("async"), false);
});

test("generateBuild imports each typed wrapper and declares its package", () => {
  const { source, imports } = generateBuild("B", [
    { name: "lint", command: "eslint .", deps: [], sequential: true },
    { name: "fmt", command: "prettier --check .", deps: [], sequential: true },
  ], "node_modules");
  assertStringIncludes(
    source,
    `import { Build, run, target } from "@zuke/core";\n` +
      `import { CmdTasks } from "@zuke/cmd";\n` +
      `import { EslintTasks } from "@zuke/eslint";\n`,
  );
  assertEquals(imports, {
    "@zuke/core": "jsr:@zuke/core@^1",
    "@zuke/eslint": "jsr:@zuke/eslint@^1",
    "@zuke/cmd": "jsr:@zuke/cmd@^1",
  });
  assertStringIncludes(source, "lint = target()");
  assertStringIncludes(
    source,
    `.executes(() => EslintTasks.lint((s) => s.args(".")));`,
  );
});

test("generateBuild never names a field after a member of Build", () => {
  // A field `extraEdges` would collide with the generated override, and one
  // named `constructor` is not a field at all.
  const { source } = generateBuild("B", [
    { name: "extra-edges", command: "x", deps: [], sequential: true },
    { name: "constructor", command: "y", deps: [], sequential: true },
    { name: "onStart", command: "z", deps: [], sequential: true },
    { name: "b", command: "", deps: [], sequential: true },
    { name: "c", command: "", deps: [], sequential: true },
    { name: "all", command: "", deps: ["b", "c"], sequential: true },
  ], "node_modules");
  assertStringIncludes(source, "  extraEdges_ = target()");
  assertStringIncludes(source, "  constructor_ = target()");
  assertStringIncludes(source, "  onStart_ = target()");
  assertStringIncludes(source, "  override extraEdges(): OrderingEdge[] {");
});

test("generateBuild keeps an && chain's order through extraEdges", () => {
  const { source } = generateBuild(
    "B",
    parsePackageJson(JSON.stringify({
      scripts: {
        "build:reset": "a",
        "build:docs": "b",
        "test:lint": "c",
        test: "npm run build:reset && npm run build:docs && npm run test:lint",
      },
    })),
    "node_modules",
  );
  assertStringIncludes(
    source,
    `import { Build, type OrderingEdge, run, target } from "@zuke/core";`,
  );
  assertStringIncludes(
    source,
    "    .dependsOn(this.buildReset, this.buildDocs, this.testLint)\n",
  );
  assertStringIncludes(
    source,
    "  override extraEdges(): OrderingEdge[] {\n" +
      "    return [\n" +
      "      [this.buildReset, this.buildDocs],\n" +
      "      [this.buildDocs, this.testLint],\n" +
      "    ];\n" +
      "  }\n",
  );
});

test("generateBuild leaves out extraEdges when no chain needs ordering", () => {
  const { source } = generateBuild("B", [
    { name: "a", command: "x", deps: [], sequential: true },
    { name: "all", command: "", deps: ["a"], sequential: true },
  ], "node_modules");
  assertEquals(source.includes("extraEdges"), false);
  assertEquals(source.includes("OrderingEdge"), false);
});

test("generateBuild notes an order two scripts contradict", () => {
  const { source } = generateBuild("B", [
    { name: "a", command: "", deps: [], sequential: true },
    { name: "b", command: "", deps: [], sequential: true },
    { name: "x", command: "", deps: ["a", "b"], sequential: true },
    { name: "y", command: "", deps: ["b", "a"], sequential: true },
  ], "node_modules");
  assertStringIncludes(source, "      [this.a, this.b],\n");
  assertEquals(source.includes("[this.b, this.a]"), false);
  const y = source.slice(source.indexOf("  y = target()"));
  assertStringIncludes(
    y,
    "    // TODO: ordering cycle — another script runs a before b, so b is " +
      "not kept before a here\n",
  );
});

test("generateBuild handles an empty task list", () => {
  const { source: out } = generateBuild("Empty", [], "path");
  assertStringIncludes(out, "No tasks were found to import");
});

// --- runImport (orchestration) ---

test("runImport auto-detects package.json and scaffolds", async () => {
  const host = new FakeHost({
    "package.json": JSON.stringify({ scripts: { build: "tsc" } }),
  });
  const result = await runImport(
    { dir: ".", force: true, name: "MyBuild", pin: noPin },
    host,
  );
  assertEquals(result.source, "package.json");
  assertEquals(result.taskCount, 1);
  assertStringIncludes(host.files.get("build.ts") ?? "", "build = target()");
  assertEquals(host.files.has("zuke"), true); // launcher scaffolded too
});

test("runImport keeps a Windows-style script path intact in the scaffold", async () => {
  const host = new FakeHost({
    "package.json": JSON.stringify({
      scripts: { build: String.raw`node scripts\build.js` },
    }),
  });
  const result = await runImport({
    dir: ".",
    force: true,
    name: "B",
    pin: noPin,
  }, host);
  assertEquals(result.taskCount, 1);
  const zuke = host.files.get("build.ts") ?? "";
  // The path separator survives into the generated file, flagged for a human,
  // instead of being silently swallowed by POSIX escape handling.
  assertStringIncludes(zuke, String.raw`node scripts\build.js`);
  assertStringIncludes(zuke, "// TODO"); // flagged, not silently mistranslated
  assertEquals(zuke.includes("CmdTasks.exec"), false);
});

test("runImport notes the project's formatter for the file it wrote", async () => {
  const host = new FakeHost({
    "package.json": JSON.stringify({
      scripts: { "check:format": "prettier --check ." },
      devDependencies: { prettier: "^3" },
    }),
  });
  const result = await runImport(
    { dir: ".", force: true, name: "B", pin: noPin },
    host,
  );
  const note = result.notes.find((n) => n.includes("npx prettier --write"));
  assertStringIncludes(note ?? "", "build.ts is generated in Zuke's layout");
});

test("runImport adds no formatter note when it kept the existing build file", async () => {
  const host = new FakeHost({
    "package.json": JSON.stringify({
      scripts: { lint: "eslint ." },
      devDependencies: { eslint: "^9" },
    }),
    "build.ts": "// mine",
    "zuke.json": JSON.stringify({ build: "build.ts", runtime: "node" }),
  });
  const result = await runImport(
    { dir: ".", force: false, name: "B", runtime: "node", pin: noPin },
    host,
  );
  assertEquals(host.files.get("build.ts"), "// mine");
  assertEquals(result.notes.some((n) => n.includes("npx eslint")), false);
});

test("runImport falls back to a Makefile", async () => {
  const host = new FakeHost({ "Makefile": "build:\n\tgo build\n" });
  const result = await runImport({
    dir: ".",
    force: true,
    name: "B",
    pin: noPin,
  }, host);
  assertEquals(result.source, "Makefile");
  assertEquals(result.taskCount, 1);
});

test("runImport honours an explicit --from source", async () => {
  const host = new FakeHost({
    "package.json": JSON.stringify({ scripts: { a: "x" } }),
    "Makefile": "b:\n\ty\n",
  });
  const result = await runImport(
    { dir: ".", force: true, name: "B", from: "Makefile", pin: noPin },
    host,
  );
  assertEquals(result.source, "Makefile");
  assertStringIncludes(host.files.get("build.ts") ?? "", "b = target()");
});

test("runImport reports when there is nothing to import", async () => {
  const host = new FakeHost({});
  const result = await runImport({
    dir: ".",
    force: true,
    name: "B",
    pin: noPin,
  }, host);
  assertEquals(result.source, null);
  assertEquals(result.taskCount, 0);
  assertEquals(host.files.has("zuke.ts"), false); // wrote nothing
});

// --- CLI wiring ---

test("parseImportFlags reads --from, --dir, --name, --force", () => {
  const flags = parseImportFlags([
    "--from",
    "makefile",
    "--dir=app",
    "--name",
    "CI",
    "-f",
  ]);
  assertEquals(flags.from, "Makefile");
  assertEquals(flags.dir, "app");
  assertEquals(flags.name, "CI");
  assertEquals(flags.force, true);
  // An unrecognised source is refused, never read as "auto-detect".
  assertThrows(
    () => parseImportFlags(["--from=nonsense"]),
    Error,
    'unknown --from "nonsense"',
  );
});

test("main dispatches the import command", async () => {
  const host = new FakeHost({
    "package.json": JSON.stringify({ scripts: { lint: "eslint ." } }),
  });
  const code = await main(
    ["import", "--yes", "--force"],
    host,
    new FakePrompter(false),
  );
  assertEquals(code, 0);
  assertStringIncludes(host.files.get("build.ts") ?? "", "lint = target()");
  assertStringIncludes(
    host.logs.join("\n"),
    "imported 1 task(s) from package.json",
  );
});

test("main import prompts for the name at an interactive terminal", async () => {
  const host = new FakeHost({
    "package.json": JSON.stringify({ scripts: { build: "tsc" } }),
  });
  // Interactive: the prompter supplies the class name and confirms overwrite.
  const code = await main(
    ["import"],
    host,
    new FakePrompter(true, "Pipeline", true),
  );
  assertEquals(code, 0);
  assertStringIncludes(
    host.files.get("build.ts") ?? "",
    "class Pipeline extends Build",
  );
});

test("main import returns 1 when nothing is found (with --from)", async () => {
  const host = new FakeHost({});
  const code = await main(
    ["import", "--yes", "--from", "makefile"],
    host,
    new FakePrompter(false),
  );
  assertEquals(code, 1);
  assertStringIncludes(host.logs.join("\n"), "for --from Makefile");
});

test("help lists the import command", async () => {
  const host = new FakeHost({});
  // No project probe: this test reads help text, and the real probe would
  // find the repository's own build and spawn it.
  await main(
    ["--help"],
    host,
    new FakePrompter(false),
    undefined,
    undefined,
    undefined,
    noProjectProbe,
  );
  // Listed as a row under the CLI's own commands, which is the section that
  // says these work anywhere, project or not.
  assertStringIncludes(host.logs.join("\n"), "import [options]");
});

test("import refuses a symlinked source file rather than reading through it", async () => {
  // `Makefile` / `package.json` are names import chooses, so a repository that
  // ships a link at one decides what gets read — and what is read is parsed
  // into the build file import then writes back into that repository.
  for (const file of ["package.json", "Makefile", "pyproject.toml"]) {
    const host = new FakeHost();
    host.symlinks.add(file);
    await assertRejects(
      () =>
        runImport(
          { dir: ".", force: false, name: "Acme", pin: noPin },
          host,
        ),
      Error,
      "symbolic link",
    );
    assertEquals(host.files.size, 0);
  }
});

// --- pyproject.toml ---

/** A poe-flavoured pyproject.toml with one plain and one sequence task. */
const PYPROJECT = `[project]
name = "app"

[tool.poe.tasks]
lint = "ruff check ."
ci.sequence = ["lint", "pytest -q"]
`;

test("runImport scaffolds a Python build from pyproject.toml, last in precedence", async () => {
  const host = new FakeHost({ "pyproject.toml": PYPROJECT });
  let asked = 0;
  const result = await runImport({
    dir: ".",
    force: true,
    name: "App",
    pin: () => {
      asked++;
      return Promise.resolve(testPin("2.4.0", "1.4.0"));
    },
  }, host);
  assertEquals(result.source, "pyproject.toml");
  assertEquals(result.taskCount, 2);
  assertEquals(asked, 1);
  const build = host.files.get("build.py") ?? "";
  assertStringIncludes(build, "class App(Build):");
  assertStringIncludes(build, 'await ctx.sh("ruff", "check", ".")');
  assertStringIncludes(build, ".depends_on(lint)");
  // The project `setup --sdk python` makes: no zuke.ts, no deno.json.
  assertEquals(host.files.has("zuke.ts"), false);
  assertEquals(host.files.has("deno.json"), false);
  assertEquals(JSON.parse(host.files.get("zuke.json") ?? "{}"), {
    name: "App",
    sdk: { command: ["uv", "run", "build.py"] },
    engine: "1.4.0",
  });
  // Its launchers run that zuke release, with no Deno anywhere.
  assertStringIncludes(host.files.get("zuke") ?? "", 'ZUKE_VERSION="2.4.0"');
  assertEquals(/deno/i.test(host.files.get("zuke.ps1") ?? ""), false);

  // package.json keeps precedence, and never asks for a pin.
  const both = new FakeHost({
    "pyproject.toml": PYPROJECT,
    "package.json": JSON.stringify({ scripts: { a: "x" } }),
  });
  const first = await runImport(
    { dir: ".", force: true, name: "B", pin: noPin },
    both,
  );
  assertEquals(first.source, "package.json");
  assertEquals(both.files.has("build.py"), false);
});

test("runImport writes nothing when the pin cannot be resolved", async () => {
  const host = new FakeHost({ "pyproject.toml": PYPROJECT });
  await assertRejects(
    () => runImport({ dir: ".", force: true, name: "B", pin: noPin }, host),
    Error,
    "must not be resolved",
  );
  assertEquals([...host.files.keys()], ["pyproject.toml"]);
});

test("runImport names the line of a pyproject.toml it cannot read", async () => {
  const host = new FakeHost({ "pyproject.toml": "[tool]\nx = 1979-05-27\n" });
  await assertRejects(
    () => runImport({ dir: ".", force: true, name: "B", pin: noPin }, host),
    Error,
    "cannot read pyproject.toml — line 2:",
  );
});

test("parseImportFlags reads --from pyproject", () => {
  assertEquals(
    parseImportFlags(["--from", "pyproject"]).from,
    "pyproject.toml",
  );
  assertEquals(
    parseImportFlags(["--from=pyproject.toml"]).from,
    "pyproject.toml",
  );
});

test("main import pins --zuke for a pyproject.toml, or this zuke's own release", async () => {
  // 0.9.9 is a release this CLI can never be, whatever a bump makes it.
  const releases = [testPin(VERSION, "1.5.0"), testPin("0.9.9", "1.2.0")];
  const host = new FakeHost({ "pyproject.toml": PYPROJECT });
  const code = await main(
    ["import", "--yes", "--from", "pyproject", "--zuke", "0.9.9"],
    host,
    new FakePrompter(false),
    undefined,
    undefined,
    undefined,
    undefined,
    pinRegistry(releases),
  );
  assertEquals(code, 0, host.logs.join("\n"));
  assertStringIncludes(host.files.get("zuke.json") ?? "", '"engine": "1.2.0"');
  assertStringIncludes(
    host.logs.join("\n"),
    "imported 2 task(s) from pyproject.toml",
  );
  const own = new FakeHost({ "pyproject.toml": PYPROJECT });
  assertEquals(
    await main(
      ["import", "--yes"],
      own,
      new FakePrompter(false),
      undefined,
      undefined,
      undefined,
      undefined,
      pinRegistry(releases),
    ),
    0,
  );
  assertStringIncludes(own.files.get("zuke.json") ?? "", '"engine": "1.5.0"');
});

test("main import rejects a loose --zuke, and writes nothing", async () => {
  const loose = new FakeHost({ "pyproject.toml": PYPROJECT });
  assertEquals(
    await main(
      ["import", "--yes", "--zuke", "^2"],
      loose,
      new FakePrompter(false),
      undefined,
      undefined,
      undefined,
      undefined,
      pinRegistry(new Error("offline")),
    ),
    1,
  );
  assertStringIncludes(
    loose.logs.join("\n"),
    'zuke import: --zuke "^2" is not an exact version',
  );
  assertEquals(loose.files.has("build.py"), false);
});
