// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration coverage for `zuke import` reading a `package.json`: the real
 * `@zuke/cli` `main()` writes the build into a temporary project, and the
 * build it wrote is then loaded and run through the real CLI. What it proves
 * is that the imported build behaves like the scripts it came from:
 *
 * - a script's tool is found in `node_modules/.bin`, as `npm run` finds it —
 *   the recorder this test plants there is on no `PATH`, so nothing else could
 *   run it;
 * - an `&&` chain of `npm run x` delegations runs in the order written, even
 *   though the scripts are declared in the opposite order — and so do the
 *   dependencies of a later script in the chain, which run after the earlier
 *   one, as they do under npm;
 * - a script that redirects its stdout (`>`, `>>`) writes the file the shell
 *   would: replaced first, then added to.
 *
 * @module
 */

import { Build, FileTasks, RuntimeTasks } from "@zuke/core";
import { test } from "../_testing.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import { RUN_SCRIPT } from "../_eval.ts";
import { withTempCwd } from "../_temp.ts";
import { defaultPrompter, main } from "../../packages/cli/mod.ts";
import {
  defaultHost,
  isRecord,
  type SetupHost,
} from "../../packages/cli/src/setup.ts";
import { runCli } from "./_harness.ts";

/** The production host with its log captured. */
function quietHost(lines: string[]): SetupHost {
  return { ...defaultHost, log: (message: string) => void lines.push(message) };
}

/**
 * Appends its word to the log it is given, and prints it. A script this test
 * runs, not code of its own.
 */
const RECORDER = [
  `import { appendFileSync } from "node:fs";`,
  `import process from "node:process";`,
  "const [log, word] = process.argv.slice(2);",
  `appendFileSync(log, word + "\\n");`,
  `process.stdout.write("out:" + word + "\\n");`,
  "",
].join("\n");

/** A project whose scripts all run the recorder, declared out of chain order. */
const PACKAGE_JSON = JSON.stringify({
  name: "app",
  private: true,
  scripts: {
    third: "zuke-it-rec third",
    second: "zuke-it-rec second",
    first: "zuke-it-rec first",
    all: "npm run first && npm run second && npm run third",
    gen: "zuke-it-rec gen",
    compile: "npm run gen && zuke-it-rec compile",
    build: "npm run first && npm run compile",
    man: "zuke-it-rec man > man.txt && zuke-it-rec more >> man.txt",
  },
});

/** Plant the recorder as `node_modules/.bin/zuke-it-rec`, as npm would. */
async function plantRecorder(dir: string): Promise<void> {
  await FileTasks.writeText(`${dir}/record.mjs`, RECORDER);
  await FileTasks.createDirectory(`${dir}/node_modules/.bin`);
  const run = `"${RuntimeTasks.execPath()}" ${RUN_SCRIPT.join(" ")}`;
  const bin = `${dir}/node_modules/.bin/zuke-it-rec`;
  if (RuntimeTasks.os() === "windows") {
    await FileTasks.writeText(
      `${bin}.cmd`,
      `@${run} "${dir}\\record.mjs" "${dir}\\log.txt" %*\r\n`,
    );
  } else {
    await FileTasks.writeText(
      bin,
      `#!/bin/sh\nexec ${run} "${dir}/record.mjs" "${dir}/log.txt" "$@"\n`,
    );
    await FileTasks.chmod(bin, 0o755);
  }
}

/** Whether `value` is a build class the CLI can run. */
function isBuildClass(value: unknown): value is new () => Build {
  return typeof value === "function" && value.prototype instanceof Build;
}

/**
 * Load the build `zuke import` wrote, as a module this test can run: its bare
 * `@zuke/*` specifiers point at this workspace's packages (the temp project has
 * none installed), and the class is exported instead of run.
 */
async function loadImported(
  dir: string,
  name: string,
): Promise<new () => Build> {
  const source = (await FileTasks.readText(`${dir}/build.ts`))
    .replace(
      /from "@zuke\/([a-z-]+)"/g,
      (_, pkg: string) =>
        `from "${
          new URL(`../../packages/${pkg}/mod.ts`, import.meta.url).href
        }"`,
    )
    .replace(`await run(${name});`, `export { ${name} };`);
  const file = `${dir}/imported_build.ts`;
  await FileTasks.writeText(file, source);
  // A Windows path (`C:\…`) needs forward slashes and a leading `/` in a URL.
  const forward = file.replaceAll("\\", "/");
  const url = `file://${forward.startsWith("/") ? forward : `/${forward}`}`;
  const module: unknown = await import(url);
  const found = isRecord(module) ? module[name] : undefined;
  if (!isBuildClass(found)) throw new Error(`no ${name} in ${file}`);
  return found;
}

test("an imported package.json build runs its scripts as npm run would", async () => {
  await withTempCwd(async (dir) => {
    await FileTasks.writeText(`${dir}/package.json`, PACKAGE_JSON);
    await plantRecorder(dir);

    const lines: string[] = [];
    const code = await main(
      ["import", "--yes", "--name", "App"],
      quietHost(lines),
      defaultPrompter,
    );
    assertEquals(code, 0, lines.join("\n"));
    const build = await FileTasks.readText(`${dir}/build.ts`);
    assertStringIncludes(build, `s.fromNodeModules().args("first")`);
    assertStringIncludes(build, "override extraEdges(): OrderingEdge[]");

    const App = await loadImported(dir, "App");
    const all = await runCli(App, ["all"]);
    assertEquals(all.code, 0, all.err);
    assertEquals(
      await FileTasks.readText(`${dir}/log.txt`),
      "first\nsecond\nthird\n",
    );

    await FileTasks.remove(`${dir}/log.txt`);
    const built = await runCli(App, ["build"]);
    assertEquals(built.code, 0, built.err);
    assertEquals(
      await FileTasks.readText(`${dir}/log.txt`),
      "first\ngen\ncompile\n",
    );

    assertStringIncludes(build, `.stdoutToFile("man.txt", (w) => w.append())`);
    await FileTasks.writeText(`${dir}/man.txt`, "stale contents\n");
    const man = await runCli(App, ["man"]);
    assertEquals(man.code, 0, man.err);
    assertEquals(
      await FileTasks.readText(`${dir}/man.txt`),
      "out:man\nout:more\n",
    );
  }, { prefix: "zuke-it-import-npm-" });
});
