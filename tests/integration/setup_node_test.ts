// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration coverage for `zuke setup --runtime node`: the real `@zuke/cli`
 * `main()` against a real temporary directory. What it proves is the
 * acceptance criterion: the scaffold is a complete Node project (its
 * `zuke.json` selects the Node runtime, `package.json` carries the npm alias
 * of `@zuke/core`) and nothing it writes names Deno.
 *
 * @module
 */

import { FileTasks, RuntimeTasks } from "@zuke/core";
import { test } from "../_testing.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import { defaultPrompter, main } from "../../packages/cli/mod.ts";
import { defaultHost, type SetupHost } from "../../packages/cli/src/setup.ts";
import { runtimeNamed } from "../../packages/cli/src/runtime_field.ts";
import { buildFileNamed } from "../../packages/cli/src/build_file.ts";

/** The production host with its log captured. */
function quietHost(lines: string[]): SetupHost {
  return { ...defaultHost, log: (message: string) => void lines.push(message) };
}

test("zuke setup --runtime node scaffolds a Node project that names no Deno", async () => {
  const dir = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-it-node-")
  );
  try {
    await FileTasks.writeText(`${dir}/package.json`, '{"name":"mine"}');
    const lines: string[] = [];
    const code = await main(
      ["setup", "--yes", "--runtime", "node", "--mcp", "--dir", dir],
      quietHost(lines),
      defaultPrompter,
    );
    assertEquals(code, 0, lines.join("\n"));
    const names: string[] = [];
    for (const entry of await FileTasks.readDirectory(dir)) {
      names.push(entry.name);
    }
    assertEquals(
      names.sort(),
      [
        ".gitignore",
        ".mcp.json",
        "build.ts",
        "package.json",
        "zuke",
        "zuke.json",
        "zuke.ps1",
      ],
    );
    const config = await FileTasks.readText(`${dir}/zuke.json`);
    assertEquals(runtimeNamed(config), "node");
    assertEquals(buildFileNamed(config), "build.ts");
    assertEquals(JSON.parse(await FileTasks.readText(`${dir}/package.json`)), {
      name: "mine",
      type: "module",
      dependencies: { "@zuke/core": "npm:@zuke-build/core@^1" },
    });
    assertStringIncludes(
      await FileTasks.readText(`${dir}/build.ts`),
      'from "@zuke/core"',
    );
    assertEquals(
      (await FileTasks.readText(`${dir}/.gitignore`)).split("\n").includes(
        "node_modules/",
      ),
      true,
    );
    for (const name of names) {
      assertEquals(
        /deno/i.test(await FileTasks.readText(`${dir}/${name}`)),
        false,
        name,
      );
    }
  } finally {
    await FileTasks.remove(dir, { recursive: true });
  }
});

test("zuke setup creates the --dir it is given when it is not there yet", async () => {
  const root = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-it-node-")
  );
  try {
    const dir = `${root}/new/project`;
    const lines: string[] = [];
    const code = await main(
      ["setup", "--yes", "--runtime", "node", "--dir", dir],
      quietHost(lines),
      defaultPrompter,
    );
    assertEquals(code, 0, lines.join("\n"));
    assertEquals(
      runtimeNamed(await FileTasks.readText(`${dir}/zuke.json`)),
      "node",
    );
    assertEquals((await FileTasks.stat(`${dir}/zuke`)).isFile, true);
  } finally {
    await FileTasks.remove(root, { recursive: true });
  }
});

test("zuke setup defaults a new project to Node, and converts a Deno one in place", async () => {
  const root = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-it-node-")
  );
  try {
    const lines: string[] = [];
    const run = (args: string[]) =>
      main(["setup", "--yes", ...args], quietHost(lines), defaultPrompter);
    // No --runtime in an empty directory: a Node project.
    const fresh = `${root}/fresh`;
    assertEquals(await run(["--dir", fresh]), 0, lines.join("\n"));
    assertEquals(
      runtimeNamed(await FileTasks.readText(`${fresh}/zuke.json`)),
      "node",
    );
    assertEquals(await FileTasks.exists(`${fresh}/deno.json`), false);

    // A Deno project stays on Deno when re-run without --runtime ...
    const deno = `${root}/deno`;
    assertEquals(await run(["--runtime", "deno", "--mcp", "--dir", deno]), 0);
    assertEquals(await run(["--dir", deno]), 0, lines.join("\n"));
    assertEquals(
      runtimeNamed(await FileTasks.readText(`${deno}/zuke.json`)),
      "deno",
    );
    assertEquals(await FileTasks.exists(`${deno}/package.json`), false);

    // ... and moves to Node in place when asked, its build file kept.
    const build = await FileTasks.readText(`${deno}/build.ts`);
    assertEquals(await run(["--runtime", "node", "--dir", deno]), 0);
    assertEquals(
      runtimeNamed(await FileTasks.readText(`${deno}/zuke.json`)),
      "node",
    );
    assertEquals(await FileTasks.readText(`${deno}/build.ts`), build);
    assertEquals(
      /deno/i.test(await FileTasks.readText(`${deno}/zuke`)),
      false,
    );
    assertEquals(
      JSON.parse(await FileTasks.readText(`${deno}/package.json`)).dependencies,
      { "@zuke/core": "npm:@zuke-build/core@^1" },
    );
    // Its MCP server now starts with node.
    assertEquals(
      JSON.parse(await FileTasks.readText(`${deno}/.mcp.json`)).mcpServers.zuke,
      { command: "node", args: ["build.ts", "mcp"] },
    );
  } finally {
    await FileTasks.remove(root, { recursive: true });
  }
});

test("zuke import scaffolds a Node project by default", async () => {
  const dir = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-it-node-")
  );
  try {
    await FileTasks.writeText(
      `${dir}/package.json`,
      JSON.stringify({ name: "app", scripts: { build: "tsc" } }),
    );
    const lines: string[] = [];
    const code = await main(
      ["import", "--yes", "--dir", dir],
      quietHost(lines),
      defaultPrompter,
    );
    assertEquals(code, 0, lines.join("\n"));
    assertEquals(
      runtimeNamed(await FileTasks.readText(`${dir}/zuke.json`)),
      "node",
    );
    assertEquals(await FileTasks.exists(`${dir}/deno.json`), false);
    const manifest = JSON.parse(
      await FileTasks.readText(`${dir}/package.json`),
    );
    assertEquals(manifest.scripts, { build: "tsc" });
    // `tsc` runs through its typed wrapper, so the build needs @zuke/tsc.
    assertEquals(manifest.dependencies, {
      "@zuke/core": "npm:@zuke-build/core@^1",
      "@zuke/tsc": "npm:@zuke-build/tsc@^1",
    });
  } finally {
    await FileTasks.remove(dir, { recursive: true });
  }
});

test("zuke setup asks its questions through core's prompt, on Node as on Deno", async () => {
  // Interactive setup called the global `prompt`, which Node does not have:
  // on Node it died with "prompt is not defined" before writing anything.
  // A terminal is stood in for; the questions and answers go through core.
  const dir = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-it-node-")
  );
  const real = {
    isTerminal: RuntimeTasks.isTerminal,
    prompt: RuntimeTasks.prompt,
    confirm: RuntimeTasks.confirm,
  };
  const asked: string[] = [];
  try {
    RuntimeTasks.isTerminal = (stream) =>
      stream === "stdin" || real.isTerminal(stream);
    RuntimeTasks.prompt = (message) => {
      asked.push(message);
      if (message.startsWith("Build class name")) return "AcmeBuild";
      if (message.startsWith("Runtime")) return "node";
      return "";
    };
    RuntimeTasks.confirm = (question) => {
      asked.push(question);
      return false;
    };
    const lines: string[] = [];
    const code = await main(
      ["setup", "--dir", dir],
      quietHost(lines),
      defaultPrompter,
    );
    assertEquals(code, 0, lines.join("\n"));
  } finally {
    Object.assign(RuntimeTasks, real);
  }
  try {
    assertEquals(
      asked.some((question) => question.startsWith("Build class name")),
      true,
      asked.join("\n"),
    );
    assertStringIncludes(
      await FileTasks.readText(`${dir}/build.ts`),
      "class AcmeBuild",
    );
    assertEquals(
      runtimeNamed(await FileTasks.readText(`${dir}/zuke.json`)),
      "node",
    );
  } finally {
    await FileTasks.remove(dir, { recursive: true });
  }
});
