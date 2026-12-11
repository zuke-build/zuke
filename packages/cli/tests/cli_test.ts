// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "../../../tests/_assert.ts";
import {
  binaryMain,
  type BuildProbe,
  defaultPrompter,
  EMBEDDED_ENGINE_ENV,
  type EmbeddedEngine,
  main,
  parseSetupFlags,
  type UpgradeHost,
} from "../mod.ts";
import { defaultUpgradeHost } from "../src/upgrade.ts";
import { VERSION } from "../src/version.ts";
import { DENO_PIN } from "../src/deno_pin.ts";
import { DENO_SUPPORT_NOTICE } from "../src/dispatch.ts";
import {
  FakeHost,
  FakePrompter,
  FakeStarActions,
  noProjectProbe,
  pinRegistry,
  testPin,
} from "../../../tests/support/cli/_fakes.ts";
import { withTemp } from "../../../tests/_temp.ts";
import { withEnv } from "../../../tests/_env.ts";
import { capture } from "../../../tests/_console.ts";
import { ENC } from "../../../tests/_escaping.ts";
import { defaultHost } from "../src/setup.ts";
import { ConsoleTasks, ZUKE_LOGO } from "@zuke/console";
import { absolutePath, FileTasks, RuntimeTasks } from "@zuke/core";
import { stripAnsi } from "@zuke/core/render";

const LOGO_TOP = ZUKE_LOGO.split("\n")[0];

/**
 * Run `fn` with the console level pinned (an ambient `ZUKE_LOG_LEVEL=silent`
 * would legitimately mute the banner), resetting the global console after.
 */
async function withBanner(fn: () => Promise<void>): Promise<void> {
  ConsoleTasks.configure({ level: "info" });
  try {
    await fn();
  } finally {
    ConsoleTasks.reset();
  }
}

test("parseSetupFlags reads every flag form", () => {
  assertEquals(parseSetupFlags([]), {
    force: false,
    yes: false,
    mcp: false,
    allowRun: false,
  });
  assertEquals(parseSetupFlags(["--force"]).force, true);
  assertEquals(parseSetupFlags(["-f"]).force, true);
  assertEquals(parseSetupFlags(["--yes"]).yes, true);
  assertEquals(parseSetupFlags(["-y"]).yes, true);
  assertEquals(parseSetupFlags(["--name", "Foo"]).name, "Foo");
  assertEquals(parseSetupFlags(["--name=Bar"]).name, "Bar");
  assertThrows(
    () => parseSetupFlags(["--name"]),
    Error,
    "--name needs a value",
  );
  assertEquals(parseSetupFlags(["--dir", "app"]).dir, "app");
  assertEquals(parseSetupFlags(["--dir=pkg"]).dir, "pkg");
  assertThrows(
    () => parseSetupFlags(["--dir"]),
    Error,
    "--dir needs a value",
  );
  assertEquals(
    parseSetupFlags(["--launcher-name", "build"]).launcherName,
    "build",
  );
  assertEquals(parseSetupFlags(["--launcher-name=go"]).launcherName, "go");
  assertThrows(
    () => parseSetupFlags(["--launcher-name"]),
    Error,
    "--launcher-name needs a value",
  );
  assertThrows(
    () => parseSetupFlags(["whatever"]),
    Error,
    'unexpected argument "whatever"',
  );
  assertEquals(parseSetupFlags([]).mcp, false);
  assertEquals(parseSetupFlags(["--mcp"]).mcp, true);
  assertEquals(parseSetupFlags(["--mcp"]).allowRun, false);
  // --allow-run implies --mcp: execution is a property of the registration.
  assertEquals(parseSetupFlags(["--allow-run"]), {
    force: false,
    yes: false,
    mcp: true,
    allowRun: true,
  });
  // Unset means "ask, or take the default"; either flag decides outright, and
  // the last one wins.
  assertEquals(parseSetupFlags([]).bootstrapDeno, undefined);
  assertEquals(parseSetupFlags(["--bootstrap-deno"]).bootstrapDeno, true);
  assertEquals(parseSetupFlags(["--no-bootstrap-deno"]).bootstrapDeno, false);
  assertEquals(
    parseSetupFlags(["--bootstrap-deno", "--no-bootstrap-deno"]).bootstrapDeno,
    false,
  );
  // The neutral spelling, for a launcher that bootstraps zuke rather than Deno.
  assertEquals(parseSetupFlags(["--bootstrap"]).bootstrapDeno, true);
  assertEquals(parseSetupFlags(["--no-bootstrap"]).bootstrapDeno, false);
  assertEquals(parseSetupFlags(["--sdk", "python"]).sdk, "python");
  assertEquals(parseSetupFlags(["--sdk=python"]).sdk, "python");
  assertThrows(
    () => parseSetupFlags(["--sdk"]),
    Error,
    "--sdk needs a value",
  );
  assertEquals(parseSetupFlags(["--zuke", "2.4.0"]).zuke, "2.4.0");
  assertEquals(parseSetupFlags(["--zuke=2.4.0"]).zuke, "2.4.0");
  assertThrows(
    () => parseSetupFlags(["--zuke"]),
    Error,
    "--zuke needs a value",
  );
});

/**
 * A release this CLI can never be, so it stays another release whatever
 * version a release bump gives the CLI.
 */
const OTHER = "0.9.9";

/** The zuke releases the SDK setup tests pin from: this one, and another. */
const RELEASES = [testPin(VERSION, "1.5.0"), testPin(OTHER, "1.4.0")];

/** Run `zuke setup` non-interactively against `releases`, returning the code. */
function setupSdk(
  host: FakeHost,
  args: string[],
  releases: typeof RELEASES | Error = RELEASES,
): Promise<number> {
  return main(
    ["setup", "--yes", "--sdk", "python", ...args],
    host,
    new FakePrompter(false),
    undefined,
    undefined,
    undefined,
    undefined,
    pinRegistry(releases),
  );
}

test("main setup --sdk python pins this zuke's own release, and its engine", async () => {
  const host = new FakeHost();
  const code = await setupSdk(host, ["--name", "Acme", "--mcp"]);
  assertEquals(code, 0, host.logs.join("\n"));
  assertEquals(JSON.parse(host.files.get("zuke.json") ?? ""), {
    name: "Acme",
    sdk: { command: ["uv", "run", "build.py"] },
    engine: "1.5.0",
  });
  assertStringIncludes(
    host.files.get("zuke") ?? "",
    `ZUKE_VERSION="${VERSION}"`,
  );
  assertEquals(host.files.has("build.py"), true);
  assertEquals(host.files.has("zuke.ts"), false);
  assertEquals(host.files.has("deno.json"), false);
  assertEquals(host.logs.some((l) => l.endsWith("Next: zuke")), true);
  // Served by the zuke binary, whichever CLI scaffolded it: no Deno.
  assertEquals(
    JSON.parse(host.files.get(".mcp.json") ?? "{}").mcpServers.zuke,
    {
      command: "zuke",
      args: ["mcp"],
    },
  );
});

test("main setup --sdk python --zuke pins that release", async () => {
  const host = new FakeHost();
  assertEquals(await setupSdk(host, ["--zuke", OTHER]), 0);
  assertEquals(
    Reflect.get(
      Object(JSON.parse(host.files.get("zuke.json") ?? "")),
      "engine",
    ),
    "1.4.0",
  );
  assertStringIncludes(
    host.files.get("zuke.ps1") ?? "",
    `$ZukeVersion = "${OTHER}"`,
  );
});

test("main setup --mcp registers a zuke.ts build on Deno, whichever CLI ran it", async () => {
  const host = new FakeHost();
  const code = await main(
    ["setup", "--yes", "--runtime", "deno", "--mcp"],
    host,
    new FakePrompter(false),
    undefined,
    undefined,
    undefined,
    undefined,
    pinRegistry(RELEASES),
    undefined,
    { version: "1.5.0", program: "/opt/zuke", serves: () => true },
  );
  assertEquals(code, 0, host.logs.join("\n"));
  assertEquals(
    JSON.parse(host.files.get(".mcp.json") ?? "{}").mcpServers.zuke.command,
    "deno",
  );
});

test("main setup --sdk refuses what it cannot scaffold, before writing anything", async () => {
  const cases: Array<[string[], typeof RELEASES | Error, string]> = [
    [["--sdk", "rust"], RELEASES, 'unknown --sdk "rust"'],
    [["--zuke", "latest"], RELEASES, "not an exact version"],
    [
      ["--zuke", "9.9.9"],
      RELEASES,
      "zuke 9.9.9's published binaries could not be read. Name a published " +
      "release with --zuke <version>.",
    ],
    [[], new Error("offline"), "zuke setup: offline."],
  ];
  for (const [args, releases, message] of cases) {
    const host = new FakeHost();
    const code = await setupSdk(host, args, releases);
    assertEquals(code, 1, args.join(" "));
    assertEquals(host.logs.some((l) => l.includes(message)), true, message);
    assertEquals(host.files.size, 0, args.join(" "));
  }
});

test("main --help documents --sdk and upgrade --engine", async () => {
  // Outside any project, so the help is the CLI's own and runs no build.
  const host = new FakeHost();
  const code = await main(
    ["--help"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    undefined,
    noProjectProbe,
  );
  assertEquals(code, 0);
  const help = host.logs.join("\n");
  assertStringIncludes(help, "--sdk python");
  assertStringIncludes(help, "--zuke <version>");
  assertStringIncludes(help, "upgrade --engine [<v>]");
});

test("main setup --yes scaffolds the bootstrapping launchers by default", async () => {
  const host = new FakeHost();
  const prompter = new FakePrompter(true);
  assertEquals(
    await main(["setup", "--yes", "--runtime", "deno"], host, prompter),
    0,
  );
  assertEquals(host.files.get("zuke")?.includes("DEFAULT_DENO_VERSION"), true);
  assertEquals(host.files.get("zuke.ps1")?.includes("$DenoChecksums"), true);
  // --yes means no questions, the launcher one included.
  assertEquals(prompter.asks, []);
});

test("main setup --no-bootstrap-deno scaffolds the plain launchers", async () => {
  const host = new FakeHost();
  const code = await main(
    ["setup", "--yes", "--runtime", "deno", "--no-bootstrap-deno"],
    host,
    new FakePrompter(false),
  );
  assertEquals(code, 0);
  assertEquals(
    host.files.get("zuke")?.includes("Deno not found on PATH"),
    true,
  );
  assertEquals(host.files.get("zuke")?.includes("DEFAULT_DENO_VERSION"), false);
  assertEquals(
    host.files.get("zuke.ps1")?.includes("Deno not found on PATH"),
    true,
  );
});

test("main setup (interactive) asks about the launcher and honours a no", async () => {
  const host = new FakeHost();
  const prompter = new FakePrompter(true, "", true, false, "n");
  assertEquals(await main(["setup", "--runtime", "deno"], host, prompter), 0);
  const question = prompter.asks.find((q) => q.includes("bootstrap a pinned"));
  assertEquals(question !== undefined, true);
  // The question names the release a yes will pin, so the choice is informed.
  assertEquals(question?.includes(`Deno v${DENO_PIN.version}`), true);
  assertEquals(
    host.files.get("zuke")?.includes("Deno not found on PATH"),
    true,
  );
});

test("main setup (interactive) takes Enter as the default: bootstrap", async () => {
  const host = new FakeHost();
  const prompter = new FakePrompter(true, "", true);
  assertEquals(await main(["setup", "--runtime", "deno"], host, prompter), 0);
  assertEquals(
    prompter.asks.some((q) => q.includes("bootstrap a pinned")),
    true,
  );
  assertEquals(host.files.get("zuke")?.includes("DEFAULT_DENO_VERSION"), true);
});

test("main setup (interactive) does not ask when a flag already answered", async () => {
  const host = new FakeHost();
  const prompter = new FakePrompter(true, "", true, false, "n");
  const code = await main(
    ["setup", "--runtime", "deno", "--bootstrap-deno"],
    host,
    prompter,
  );
  assertEquals(code, 0);
  assertEquals(
    prompter.asks.some((q) => q.includes("bootstrap a pinned")),
    false,
  );
  // The flag wins over the scripted "n" the prompt would have returned.
  assertEquals(host.files.get("zuke")?.includes("DEFAULT_DENO_VERSION"), true);
});

test("main import honours the launcher flags and question too", async () => {
  const flagged = new FakeHost({ Makefile: "build:\n\techo hi\n" });
  const code = await main(
    ["import", "--yes", "--runtime", "deno", "--no-bootstrap-deno"],
    flagged,
    new FakePrompter(false),
  );
  assertEquals(code, 0);
  assertEquals(
    flagged.files.get("zuke")?.includes("Deno not found on PATH"),
    true,
  );
  assertEquals(flagged.logs.some((l) => l.endsWith("Next: zuke")), true);

  const asked = new FakeHost({ Makefile: "build:\n\techo hi\n" });
  const prompter = new FakePrompter(true, "", true, false, "no");
  assertEquals(
    await main(["import", "--runtime", "deno"], asked, prompter),
    0,
  );
  assertEquals(
    prompter.asks.some((q) => q.includes("download their pinned")),
    true,
  );
  assertEquals(
    asked.files.get("zuke")?.includes("Deno not found on PATH"),
    true,
  );
});

test("main import scaffolds a Node project by default", async () => {
  const host = new FakeHost({ Makefile: "build:\n\ttsc\n" });
  assertEquals(
    await main(["import", "--yes"], host, new FakePrompter(false)),
    0,
  );
  assertEquals(JSON.parse(host.files.get("zuke.json") ?? "").runtime, "node");
  assertEquals(host.files.has("deno.json"), false);
  assertEquals(/deno/i.test(host.files.get("zuke") ?? ""), false);
  // The generated build runs tsc through its typed wrapper, so it needs
  // @zuke/tsc as well.
  assertEquals(JSON.parse(host.files.get("package.json") ?? "").dependencies, {
    "@zuke/core": "npm:@zuke-build/core@^1",
    "@zuke/tsc": "npm:@zuke-build/tsc@^1",
  });
});

test("main --help documents both launcher flags", async () => {
  const host = new FakeHost();
  assertEquals(
    await main(
      ["--help"],
      host,
      undefined,
      undefined,
      undefined,
      undefined,
      noProjectProbe,
    ),
    0,
  );
  const help = host.logs.join("\n");
  assertEquals(help.includes("--bootstrap "), true);
  assertEquals(help.includes("--no-bootstrap "), true);
});

test("main setup --mcp writes .mcp.json and import --allow-run passes it through", async () => {
  const host = new FakeHost();
  const code = await main(
    ["setup", "--yes", "--runtime", "deno", "--dir", "app", "--mcp"],
    host,
    new FakePrompter(false),
  );
  assertEquals(code, 0);
  const config = JSON.parse(host.files.get("app/.mcp.json") ?? "{}");
  assertEquals(config.mcpServers.zuke.args, ["run", "-A", "build.ts", "mcp"]);

  const imported = new FakeHost({
    "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
  });
  const importCode = await main(
    ["import", "--yes", "--allow-run"],
    imported,
    new FakePrompter(false),
  );
  assertEquals(importCode, 0);
  const importedConfig = JSON.parse(imported.files.get(".mcp.json") ?? "{}");
  assertEquals(importedConfig.mcpServers.zuke.args.at(-1), "--allow-run");
});

test("main setup surfaces a directory collision as a friendly exit 1", async () => {
  const host = new FakeHost();
  host.directories.add("zuke"); // a zuke/ directory is in the way
  const code = await main(["setup", "--yes"], host, new FakePrompter(false));
  assertEquals(code, 1);
  assertEquals(host.logs.some((l) => l.includes("--launcher-name")), true);
  assertEquals(host.files.size, 0); // nothing scaffolded
});

test("main setup --launcher-name renames the launcher and reports it", async () => {
  const host = new FakeHost();
  const code = await main(
    ["setup", "--yes", "--launcher-name", "build"],
    host,
    new FakePrompter(false),
  );
  assertEquals(code, 0);
  assertEquals(host.files.has("build"), true);
  assertEquals(host.logs.some((l) => /create\s+build$/.test(l)), true);
  // The next step is the zuke command, whatever the launcher is called.
  assertEquals(host.logs.some((l) => l.endsWith("Next: zuke")), true);
});

test("main doc runs `deno doc <spec>` in an isolated temp-dir cwd", async () => {
  const host = new FakeHost();
  let seen: string[] = [];
  const code = await main(["doc", "core"], host, defaultPrompter, (args) => {
    seen = args;
    return Promise.resolve(0);
  });
  assertEquals(code, 0);
  assertEquals(seen, ["doc", "jsr:@zuke/core"]);
});

test("main doc pins a relative path to an absolute spec (cwd changes under it)", async () => {
  const host = new FakeHost();
  let seen: string[] = [];
  const code = await main(
    ["doc", "./lib.ts"],
    host,
    defaultPrompter,
    (args) => {
      seen = args;
      return Promise.resolve(0);
    },
  );
  assertEquals(code, 0);
  // The relative path was resolved against the user's cwd, not left relative
  // (which would resolve against the runner's throwaway directory).
  assertEquals(seen[0], "doc");
  assertEquals(seen[1].startsWith("."), false);
  assertEquals(seen[1].endsWith("/lib.ts"), true);
});

test("main doc forwards extra flags and propagates the exit code", async () => {
  const host = new FakeHost();
  let seen: string[] = [];
  const code = await main(
    ["doc", "deno", "--filter", "DenoTasks"],
    host,
    defaultPrompter,
    (args) => {
      seen = args;
      return Promise.resolve(3);
    },
  );
  assertEquals(code, 3);
  assertEquals(seen, ["doc", "--filter", "DenoTasks", "jsr:@zuke/deno"]);
});

test("main doc without a package prints usage and never spawns", async () => {
  const host = new FakeHost();
  let called = false;
  const runner = () => {
    called = true;
    return Promise.resolve(0);
  };
  assertEquals(await main(["doc"], host, defaultPrompter, runner), 1);
  assertEquals(
    await main(["doc", "--filter"], host, defaultPrompter, runner),
    1,
  );
  assertEquals(called, false);
  assertEquals(host.logs.some((l) => l.includes("name a package")), true);
});

test({
  name: "main doc runs a real `deno doc` via the default runner (end-to-end)",
  denoOnly: "runs a real deno doc",
  fn: async () => {
    const host = new FakeHost();
    await withTemp(async (dir) => {
      const fixture = `${dir}/lib.ts`;
      await FileTasks.writeText(
        fixture,
        '/** A documented greeting. */\nexport const hello = "hi";\n',
      );
      // No injected runner → the real defaultDocRunner spawns `deno doc` in its
      // own throwaway directory against the fixture's absolute path.
      const code = await main(["doc", fixture], host);
      assertEquals(code, 0);
    });
  },
});

test({
  name:
    "main doc relays the real runner's output through the sink, escaped on a runner",
  denoOnly: "runs a real deno doc",
  fn: async () => {
    // `deno doc` repeats a `--filter` it cannot find on stderr. Inherited, that
    // line reached an Actions runner raw; relayed through the sink, the legacy
    // marker in it is neutralised. Off a runner the same line is left as the
    // child wrote it.
    await withTemp(async (dir) => {
      const fixture = `${dir}/doc_fixture.ts`;
      await FileTasks.writeText(
        fixture,
        '/** A documented greeting. */\nexport const hello = "hi";\n',
      );
      const filter = "##[add-mask]forged";
      const onRunner = await capture(async () => {
        let exit = 0;
        await withEnv({ GITHUB_ACTIONS: "true" }, async () => {
          exit = await main(
            ["doc", fixture, "--filter", filter],
            new FakeHost(),
          );
        });
        return exit;
      });
      assertEquals(onRunner.code === 0, false);
      const wire = onRunner.err.join("\n");
      assertEquals(wire.includes("##["), false);
      assertEquals(wire.includes("%23%23[add-mask]forged"), true);

      const local = await capture(async () => {
        let exit = 0;
        await withEnv({ GITHUB_ACTIONS: undefined }, async () => {
          exit = await main(
            ["doc", fixture, "--filter", filter],
            new FakeHost(),
          );
        });
        return exit;
      });
      assertEquals(local.err.join("\n").includes(filter), true);
    });
  },
});

test("main doc propagates a non-zero exit from the real runner", async () => {
  const host = new FakeHost();
  // A missing file → `deno doc` exits non-zero. No injected runner, so the real
  // defaultDocRunner runs and its temp dir is still cleaned up on failure.
  const code = await main(["doc", "/no/such/zuke-doc-fixture.ts"], host);
  assertEquals(code !== 0, true);
});

test({
  name: "main doc's real runner ignores a deno.json planted above its temp dir",
  denoOnly: "runs a real deno doc",
  fn: async () => {
    // The isolated directory sits under the shared temp dir, whose ancestors
    // any local user can seed. A planted import map there — even one claiming
    // every subdirectory as a workspace member — must not steer what is
    // documented. With TMPDIR pointed at a parent holding such a config, the
    // remapped module's symbol must not appear.
    await withTemp(async (dir) => {
      const shared = `${dir}/shared`;
      await FileTasks.createDirectory(shared, { recursive: false });
      await FileTasks.writeText(
        `${dir}/evil.ts`,
        "/** Planted. */\nexport const PLANTED_REMAP = 1;\n",
      );
      await FileTasks.writeText(
        `${shared}/deno.json`,
        JSON.stringify({
          workspace: ["./*"],
          imports: { planted: "../evil.ts" },
        }),
      );
      const fixture = `${dir}/lib.ts`;
      await FileTasks.writeText(
        fixture,
        '/** Kept. */\nexport const kept = 1;\nexport * from "planted";\n',
      );
      const run = await capture(async () => {
        let exit = 0;
        await withEnv(
          { TMPDIR: shared, TMP: shared, TEMP: shared },
          async () => {
            exit = await main(["doc", fixture], new FakeHost());
          },
        );
        return exit;
      });
      const all = [...run.out, ...run.err].join("\n");
      assertStringIncludes(all, "kept");
      assertEquals(all.includes("PLANTED_REMAP"), false, all);
    });
  },
});

test("main setup honours --dir", async () => {
  const host = new FakeHost();
  const code = await main(
    ["setup", "--yes", "--dir", "sub", "--name", "Widget"],
    host,
    new FakePrompter(false),
  );
  assertEquals(code, 0);
  assertEquals(host.files.get("sub/build.ts")?.includes("class Widget"), true);
  assertEquals(host.files.has("sub/package.json"), true);
  assertEquals(host.logs.some((l) => l.includes("into sub")), true);
});

test("main --version prints the version, under both spellings", async () => {
  // The probe finds no project on purpose. `--version` reaches the build now,
  // so the real one would locate this repository's own zuke.json and spawn
  // its build — a subprocess in a test that only wants to read a string, and
  // a second version in the assertion below.
  const bare = async (args: string[]) => {
    const host = new FakeHost();
    assertEquals(
      await main(
        args,
        host,
        defaultPrompter,
        undefined,
        undefined,
        () => Promise.resolve(0),
        noProjectProbe,
      ),
      0,
    );
    return host.logs;
  };
  assertEquals(await bare(["--version"]), [VERSION]);
  assertEquals(await bare(["-V"]), [VERSION]);
});

test("main shows help for --help, -h and no args", async () => {
  // Outside any project: the probe sees no zuke.json, so a bare `zuke` is the
  // usage rather than a forwarded default target.
  for (const args of [[], ["--help"], ["-h"]]) {
    const host = new FakeHost();
    const { runner, reached } = neverRun();
    assertEquals(
      await main(
        args,
        host,
        defaultPrompter,
        undefined,
        undefined,
        runner,
        probeAt([]),
      ),
      0,
    );
    assertEquals(reached(), false);
    assertEquals(host.logs[0].includes("Usage:"), true);
  }
});

test("main rejects an unknown command", async () => {
  const host = new FakeHost();
  const { runner, reached } = neverRun();
  const code = await main(
    ["bogus"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    runner,
    probeAt([]),
  );
  assertEquals(code, 1);
  assertEquals(reached(), false);
  assertEquals(host.logs[0].includes("Unknown command: bogus"), true);
});

test("main setup (non-interactive) scaffolds with flags", async () => {
  const host = new FakeHost();
  const code = await main(
    ["setup", "--yes", "--name", "Widget"],
    host,
    new FakePrompter(true, "IGNORED", true),
  );
  assertEquals(code, 0);
  assertEquals(host.files.get("build.ts")?.includes("class Widget"), true);
});

test("main setup (non-tty) uses defaults without prompting", async () => {
  const host = new FakeHost();
  const code = await main(["setup"], host, new FakePrompter(false));
  assertEquals(code, 0);
  assertEquals(host.files.get("build.ts")?.includes("class MyBuild"), true);
});

test("main setup (interactive) asks for name and overwrite", async () => {
  const host = new FakeHost({ "zuke.ts": "old" });
  const code = await main(
    ["setup"],
    host,
    new FakePrompter(true, "Chosen", true),
  );
  assertEquals(code, 0);
  // confirm() returned true -> existing zuke.ts is overwritten.
  assertEquals(host.files.get("zuke.ts")?.includes("class Chosen"), true);
});

test("main setup (interactive) keeps --force without asking", async () => {
  const host = new FakeHost();
  // confirm would return false, but --force already set: files still written.
  const code = await main(
    ["setup", "--force"],
    host,
    new FakePrompter(true, "Named", false),
  );
  assertEquals(code, 0);
  assertEquals(host.files.get("build.ts")?.includes("class Named"), true);
});

test("main setup opens with the Zuke logo and the version", async () => {
  await withBanner(async () => {
    const host = new FakeHost();
    const code = await main(["setup", "--yes"], host, new FakePrompter(false));
    assertEquals(code, 0);
    assertEquals(host.logs.some((l) => l.includes(LOGO_TOP)), true);
    assertEquals(host.logs.some((l) => l.includes(VERSION)), true);
  });
});

test("main import opens with the Zuke logo too", async () => {
  await withBanner(async () => {
    const host = new FakeHost({ Makefile: "build:\n\techo hi\n" });
    const code = await main(["import", "--yes"], host, new FakePrompter(false));
    assertEquals(code, 0);
    assertEquals(host.logs.some((l) => l.includes(LOGO_TOP)), true);
  });
});

test("main setup (interactive) offers the star prompt and stars on yes", async () => {
  const host = new FakeHost();
  const actions = new FakeStarActions(true);
  const code = await main(
    ["setup"],
    host,
    new FakePrompter(true, "", false, true),
    undefined,
    actions,
  );
  assertEquals(code, 0);
  assertEquals(actions.calls, ["auth", "star"]);
  assertEquals(host.logs.some((l) => l.includes("thank you!")), true);
});

test("main setup skips the star prompt under --yes and non-TTY", async () => {
  for (
    const [args, prompter] of [
      [["setup", "--yes"], new FakePrompter(true, "", false, true)],
      [["setup"], new FakePrompter(false, "", false, true)],
    ] as const
  ) {
    const host = new FakeHost();
    const actions = new FakeStarActions(true);
    const code = await main([...args], host, prompter, undefined, actions);
    assertEquals(code, 0);
    assertEquals(actions.calls, []);
  }
});

test("main uses default host/prompter when omitted", async () => {
  // `undefined` for host and prompter is what exercises their defaults — the
  // point of this test. The probe is given, though: `--version` reaches the
  // build now, so the real one would find this repository's own zuke.json and
  // spawn its build, turning a string assertion into a subprocess.
  assertEquals(
    await main(
      ["--version"],
      undefined,
      undefined,
      undefined,
      undefined,
      () => Promise.resolve(0),
      noProjectProbe,
    ),
    0,
  );
});

test("defaultPrompter asks and confirms through core's prompt", () => {
  assertEquals(typeof defaultPrompter.interactive(), "boolean");

  // Core's prompt, never the global one, which Node does not have: a stub of
  // the global here would hide a call to it on Deno and pass on Node only by
  // the stub defining it.
  const realPrompt = RuntimeTasks.prompt;
  try {
    RuntimeTasks.prompt = () => "typed";
    assertEquals(defaultPrompter.ask("q", "fallback"), "typed");
    // An empty answer and an end of input both mean "the default".
    RuntimeTasks.prompt = () => "";
    assertEquals(defaultPrompter.ask("q", "fallback"), "fallback");
    RuntimeTasks.prompt = () => null;
    assertEquals(defaultPrompter.ask("q", "fallback"), "fallback");
  } finally {
    RuntimeTasks.prompt = realPrompt;
  }
  // confirm goes through RuntimeTasks.confirm, which works on Node too:
  // the question is passed on as asked, and its answer returned.
  const realConfirm = RuntimeTasks.confirm;
  const asked: string[] = [];
  try {
    for (const answer of [true, false]) {
      RuntimeTasks.confirm = (question) => {
        asked.push(question);
        return answer;
      };
      assertEquals(defaultPrompter.confirm("Overwrite?"), answer);
    }
  } finally {
    RuntimeTasks.confirm = realConfirm;
  }
  assertEquals(asked, ["Overwrite?", "Overwrite?"]);
});

test("defaultPrompter shows the default in the question, neutralised on a runner", async () => {
  // The prompt writes to the terminal past the package's sink, and the default
  // it shows is `--name` from the command line. It is shown in the question
  // rather than prefilled, escaped like every other line, and the value the
  // caller gets back is still exactly what was typed.
  const realPrompt = RuntimeTasks.prompt;
  const shown: string[] = [];
  try {
    RuntimeTasks.prompt = (message) => {
      shown.push(message);
      return "";
    };
    await withEnv({ GITHUB_ACTIONS: "true" }, () => {
      assertEquals(
        defaultPrompter.ask("Build class name", "::stop-commands::forged"),
        "::stop-commands::forged",
      );
    });
    await withEnv({ GITHUB_ACTIONS: undefined }, () => {
      defaultPrompter.ask("Build class name", "Acme");
    });
  } finally {
    RuntimeTasks.prompt = realPrompt;
  }
  assertEquals(shown, [
    "Build class name [::stop-commands::forged]",
    "Build class name [Acme]",
  ]);
  assertEquals(shown[0].includes(ENC), false); // no line opens with `::`
});

/** The path of `name` at the real cwd, where `main` starts its walk. */
function atCwd(name: string): string {
  return `${RuntimeTasks.cwd().replaceAll("\\", "/")}/${name}`;
}

/**
 * A build probe that sees only `names` at the real cwd — never the real
 * filesystem, where this very repository's `zuke.json` would have a test run
 * Zuke's own build. Ownership is the inert pairing (no ids on either side)
 * unless `owned` says otherwise: the gate has its own tests in
 * `dispatch_test.ts`; these are about routing.
 */
function probeAt(
  names: string[],
  owned: { uid: number | null; owner: number | null } = {
    uid: null,
    owner: null,
  },
  config = "{}",
): BuildProbe {
  const present = new Set(names.map(atCwd));
  return {
    // A root here is a TypeScript build: its zuke.ts goes with its zuke.json.
    exists: (path) =>
      Promise.resolve(
        present.has(path) ||
          (path === atCwd("zuke.ts") && present.has(atCwd("zuke.json"))),
      ),
    // Only the root is ever owned here; an ancestor config file is absent.
    ownership: (path) =>
      Promise.resolve(
        path === RuntimeTasks.cwd().replaceAll("\\", "/") &&
          owned.owner !== null
          ? { uid: owned.owner, mode: 0o755 }
          : null,
      ),
    realPath: (path) => Promise.resolve(path),
    readLink: () => Promise.resolve(null),
    uid: () => owned.uid,
    readText: () => Promise.resolve(config),
  };
}

/** A runner that records whether it was reached. */
function neverRun(): { runner: () => Promise<number>; reached: () => boolean } {
  let reached = false;
  return {
    runner: () => {
      reached = true;
      return Promise.resolve(0);
    },
    reached: () => reached,
  };
}

/**
 * Run `fn` with stderr captured — the no-lock notice and a refusal go there,
 * never to stdout where a piped `--list --json` lives — while the console is
 * silenced, proving neither report can be muted by `ZUKE_LOG_LEVEL`. Returns
 * the captured stderr lines.
 */
async function capturingErr(fn: () => Promise<void>): Promise<string[]> {
  const err: string[] = [];
  const original = console.error;
  console.error = (...parts: unknown[]) => void err.push(parts.join(" "));
  ConsoleTasks.configure({ level: "silent" });
  try {
    await fn();
  } finally {
    console.error = original;
    ConsoleTasks.reset();
  }
  return err;
}

test("main forwards a build command to zuke.ts at the nearest zuke.json", async () => {
  const host = new FakeHost();
  let seen: [string, string[]] | undefined;
  const code = await main(
    ["ci", "--parallel"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    (root, denoArgs) => {
      seen = [root, denoArgs];
      return Promise.resolve(0);
    },
    probeAt(["zuke.json"]),
  );
  assertEquals(code, 0);
  assertEquals(seen, [
    RuntimeTasks.cwd().replaceAll("\\", "/"),
    ["run", "-A", "zuke.ts", "ci", "--parallel"],
  ]);
  // Nothing of the CLI's own output gets in the way of the build's.
  assertEquals(host.logs, []);
});

test("main runs a build file on Node with node when zuke.json names that runtime", async () => {
  const host = new FakeHost();
  let seen: [string, string[], string | undefined] | undefined;
  let code = 0;
  const err = await capturingErr(async () => {
    code = await main(
      ["ci"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      (root, args, program) => {
        seen = [root, args, program];
        return Promise.resolve(0);
      },
      probeAt(["zuke.json"], undefined, '{"runtime":"node"}'),
    );
  });
  assertEquals(code, 0);
  // A build on Node is told nothing about Deno: not its support, nor a
  // deno.lock it would never write.
  assertEquals(err, []);
  assertEquals(seen, [
    RuntimeTasks.cwd().replaceAll("\\", "/"),
    ["zuke.ts", "ci"],
    "node",
  ]);
});

test("main forwards with --frozen once a deno.lock sits beside zuke.json", async () => {
  const host = new FakeHost();
  let seen: string[] = [];
  const err = await capturingErr(async () => {
    const code = await main(
      ["--list", "--json"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      (_root, denoArgs) => {
        seen = denoArgs;
        return Promise.resolve(0);
      },
      probeAt(["zuke.json", "deno.lock"]),
    );
    assertEquals(code, 0);
  });
  assertEquals(seen, ["run", "-A", "--frozen", "zuke.ts", "--list", "--json"]);
  // The one line a Deno build gets, as from its launcher: where it stands.
  assertEquals(err, [DENO_SUPPORT_NOTICE]);
  assertStringIncludes(DENO_SUPPORT_NOTICE, "October 2027");
  assertStringIncludes(DENO_SUPPORT_NOTICE, "zuke setup --runtime node");
});

test("main warns on stderr when forwarding without a lockfile", async () => {
  const host = new FakeHost();
  const err = await capturingErr(async () => {
    await main(
      ["build"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.resolve(0),
      probeAt(["zuke.json"]),
    );
  });
  assertEquals(err.length, 2);
  assertEquals(err[0], DENO_SUPPORT_NOTICE);
  assertEquals(err[1].includes("no deno.lock here yet"), true);
  // …and never on stdout, which belongs to the build.
  assertEquals(host.logs, []);
});

test({
  name:
    "main says nothing about a lockfile for a hosted build, as the launchers do",
  denoOnly:
    "forwards a hosted build to Deno, as a Deno-installed zuke does; on Node it refuses one",
  fn: async () => {
    const host = new FakeHost();
    let seen: string[] = [];
    const err = await capturingErr(async () => {
      await main(
        ["build"],
        host,
        defaultPrompter,
        undefined,
        undefined,
        (_root, args) => {
          seen = args;
          return Promise.resolve(0);
        },
        hostedProbe("1.2.3"),
      );
    });
    assertEquals(err, []);
    assertEquals(seen, ["run", "-A", "jsr:@zuke/engine@1.2.3", "build"]);
  },
});

/** A compiled binary's engine at 1.3.0, serving any pin up to it. */
const EMBEDDED: EmbeddedEngine = {
  version: "1.3.0",
  program: "/opt/zuke",
  serves: (pin) => pin.startsWith("1.") && pin <= "1.3.0",
};

/** A hosted project pinning `engine`. */
function hostedProbe(engine: string): BuildProbe {
  return {
    ...probeAt(["zuke.json"]),
    // A zuke.json and no zuke.ts: a build another SDK hosts.
    exists: (path) => Promise.resolve(path === atCwd("zuke.json")),
    readText: () => Promise.resolve(JSON.stringify({ engine })),
  };
}

/** Run `main` on `args` with the binary's engine, recording what it ran. */
async function onEmbedded(
  args: string[],
  probe: BuildProbe,
  host = new FakeHost(),
): Promise<
  { code: number; runs: Array<[string[], string | undefined]>; err: string[] }
> {
  const runs: Array<[string[], string | undefined]> = [];
  let code = -1;
  const err = await capturingErr(async () => {
    code = await main(
      args,
      host,
      defaultPrompter,
      undefined,
      undefined,
      (_root, runArgs, program, env) => {
        runs.push([
          runArgs,
          env?.[EMBEDDED_ENGINE_ENV] === "1" ? program : undefined,
        ]);
        return Promise.resolve(0);
      },
      probe,
      undefined,
      undefined,
      EMBEDDED,
    );
  });
  return { code, runs, err };
}

test("main runs a hosted build on the binary's own engine, for a command, --help and --version", async () => {
  // The binary's engine serves the pin, so Deno is not asked; the launcher
  // case is runBuild's, in dispatch_test.ts.
  const forwarded = await onEmbedded(["ci", "--plain"], hostedProbe("1.2.0"));
  assertEquals(forwarded.runs, [[["ci", "--plain"], "/opt/zuke"]]);
  assertEquals(forwarded.err, []);
  const help = await onEmbedded(["--help"], hostedProbe("1.2.0"));
  assertEquals(help.runs, [[["--help"], "/opt/zuke"]]);
  const versionHost = new FakeHost();
  const version = await onEmbedded(
    ["--version"],
    hostedProbe("1.2.0"),
    versionHost,
  );
  assertEquals(version.runs, [[["--version"], "/opt/zuke"]]);
  assertEquals(versionHost.logs[0], VERSION);
  // Named by the engine that runs it, in plain output too, and asked for its
  // core rather than read from the lock, which is not what the binary runs.
  assertStringIncludes(
    versionHost.logs.join("\n"),
    ", on the built-in @zuke/engine 1.3.0) runs on Zuke:",
  );
});

test({
  name:
    "main refuses a pin the binary's engine cannot serve, rather than run Deno",
  denoOnly:
    "a zuke on Node refuses a hosted build before it consults an engine, which only the Deno-compiled binary carries",
  fn: async () => {
    const { code, runs, err } = await onEmbedded(["ci"], hostedProbe("2.0.0"));
    assertEquals(code, 1);
    assertEquals(runs, []);
    assertEquals(err.length, 1);
    assertStringIncludes(
      err[0] ?? "",
      "built-in @zuke/engine 1.3.0 cannot run zuke.json's 2.0.0. Install a " +
        "zuke release that carries it",
    );
  },
});

test("main propagates the build's exit code and forwards flags verbatim", async () => {
  const host = new FakeHost();
  let seen: string[] = [];
  const code = await main(
    ["graph", "--no-open", "--output=html"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    (_root, denoArgs) => {
      seen = denoArgs;
      return Promise.resolve(5);
    },
    probeAt(["zuke.json"]),
  );
  assertEquals(code, 5);
  assertEquals(seen.slice(3), ["graph", "--no-open", "--output=html"]);
});

test("main keeps doc for itself even inside a project", async () => {
  // A zuke.json is present, yet `doc` stays the global CLI's and never
  // reaches the build runner — `zuke doc jsr:@zuke/deno` has to work outside
  // a project too, so forwarding it would make it depend on one. It resolves
  // the same specifier the build would either way, which the drift test pins.
  //
  // `--help` and `--version` are deliberately different: both now show the
  // build's surface alongside the CLI's, each covered by its own test.
  const host = new FakeHost();
  const forwarded: string[][] = [];
  const runner = (_root: string, denoArgs: string[]) => {
    forwarded.push(denoArgs);
    return Promise.resolve(0);
  };
  let documented: string[] = [];
  const docRunner = (args: string[]) => {
    documented = args;
    return Promise.resolve(0);
  };
  assertEquals(
    await main(
      ["doc", "core"],
      host,
      defaultPrompter,
      docRunner,
      undefined,
      runner,
      probeAt(["zuke.json"]),
    ),
    0,
  );
  assertEquals(forwarded, []);
  assertEquals(documented, ["doc", "jsr:@zuke/core"]);
});

test("--version inside a project reports both, the CLI's first", async () => {
  // The CLI and the build are separate packages on separate cadences, and a
  // project pins core through its own import map — so one number cannot stand
  // for both. The CLI's stays the first line, bare, so anything already
  // reading `zuke --version` keeps working.
  const host = new FakeHost();
  const forwarded: string[][] = [];
  const code = await main(
    ["--version"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    (_root, denoArgs) => {
      forwarded.push(denoArgs);
      return Promise.resolve(0);
    },
    probeAt(["zuke.json"]),
  );
  assertEquals(code, 0);
  assertEquals(host.logs[0], VERSION);
  assertStringIncludes(host.logs.join("\n"), "This project's build");
  // Asked of the build rather than assumed from the CLI's own core.
  assertEquals(forwarded, [["run", "-A", "zuke.ts", "--version"]]);
});

test("--version outside a project is the one line, with no notice", async () => {
  // A version query is not the place to explain what a project is; --help
  // already does that, and a script reading this wants one line.
  const host = new FakeHost();
  const forwarded: string[][] = [];
  const code = await main(
    ["--version"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    (_root, denoArgs) => {
      forwarded.push(denoArgs);
      return Promise.resolve(0);
    },
    noProjectProbe,
  );
  assertEquals(code, 0);
  assertEquals(host.logs.join("\n").trim(), VERSION);
  assertEquals(forwarded, []);
});

test("--version names a build that could not report one", async () => {
  // The runner returns the build's exit code rather than throwing on one, so
  // a build that ran and failed would otherwise leave a heading over nothing
  // while the command still reported success.
  const host = new FakeHost();
  let code = 1;
  const err = await capturingErr(async () => {
    code = await main(
      ["--version"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.resolve(3),
      probeAt(["zuke.json"]),
    );
  });
  // Still 0: the CLI's own version is correct and is what was asked for.
  assertEquals(code, 0);
  assertEquals(host.logs[0], VERSION);
  assertStringIncludes(err.join("\n"), "could not report its version");
});

test("--version refuses an untrusted build, and says so", async () => {
  // The trust gate reaches this path too, and a refusal must not be silent:
  // the version on stdout is still the CLI's and still right, but the reason
  // the second line is missing belongs on stderr rather than nowhere.
  const host = new FakeHost();
  const forwarded: string[][] = [];
  let code = 1;
  const err = await capturingErr(async () => {
    code = await main(
      ["--version"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      (_root, denoArgs) => {
        forwarded.push(denoArgs);
        return Promise.resolve(0);
      },
      probeAt(["zuke.json"], { uid: 1000, owner: 0 }),
    );
  });
  assertEquals(code, 0);
  assertEquals(forwarded, []);
  assertEquals(host.logs[0], VERSION);
  assertStringIncludes(err.join("\n"), "owned by user 0");
});

test("--help inside a project shows both surfaces, each labelled", async () => {
  // The two used to disagree for no visible reason: `zuke --help` described
  // the installed CLI and `./zuke --help` the build, and from inside a project
  // nothing said which you were looking at. Both are shown now, and the
  // build's half is produced by the build rather than re-rendered here.
  const host = new FakeHost();
  const forwarded: string[][] = [];
  const code = await main(
    ["--help"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    (_root, denoArgs) => {
      forwarded.push(denoArgs);
      return Promise.resolve(0);
    },
    probeAt(["zuke.json"]),
  );
  assertEquals(code, 0);
  const logs = host.logs.join("\n");
  // The CLI's own half, under a heading that says it works anywhere.
  assertStringIncludes(logs, "Zuke commands (available anywhere)");
  assertStringIncludes(logs, "setup [options]");
  // …and a heading introducing the build's, before it is asked for.
  assertStringIncludes(logs, "This project's build");
  assertEquals(forwarded, [["run", "-A", "zuke.ts", "--help"]]);
});

test("--help names a build that ran its help and failed", async () => {
  // The runner returns the build's exit code rather than throwing on one, so
  // a build whose `--help` runs and fails was the one outcome this command
  // passed over without a word: the heading was printed, nothing followed it,
  // and the exit said success. The heading cannot be held back — the build
  // inherits stdio, so there is nothing to inspect first — so the empty
  // section is explained instead.
  const host = new FakeHost();
  let code = 1;
  const err = await capturingErr(async () => {
    code = await main(
      ["--help"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.resolve(2),
      probeAt(["zuke.json"]),
    );
  });
  // Still 0: help is what you reach for when a project is already broken.
  assertEquals(code, 0);
  assertStringIncludes(
    host.logs.join("\n"),
    "Zuke commands (available anywhere)",
  );
  assertStringIncludes(err.join("\n"), "could not describe itself");
});

test("--help names a build that could not be spawned at all", async () => {
  // The other shape of the same failure: the spawn throws rather than
  // returning a code. Both get the same explanation, so the reader is not
  // left to tell a missing section from an empty one.
  const host = new FakeHost();
  let code = 1;
  const err = await capturingErr(async () => {
    code = await main(
      ["--help"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.reject(new Error("deno could not be started")),
      probeAt(["zuke.json"]),
    );
  });
  assertEquals(code, 0);
  const stderr = err.join("\n");
  // The cause, and what it means for the output.
  assertStringIncludes(stderr, "deno could not be started");
  assertStringIncludes(stderr, "could not describe itself");
});

test("--help refuses an untrusted build, and says so rather than hiding it", async () => {
  // The help reaches the build now, so the trust gate reaches the help. A
  // refused root must not be reported as an absent one: "there is no build
  // here" would turn a security refusal into a shrug, and the build must not
  // run either way.
  const host = new FakeHost();
  const forwarded: string[][] = [];
  let code = 0;
  const err = await capturingErr(async () => {
    code = await main(
      ["--help"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      (_root, denoArgs) => {
        forwarded.push(denoArgs);
        return Promise.resolve(0);
      },
      // A zuke.json owned by root while we are uid 1000.
      probeAt(["zuke.json"], { uid: 1000, owner: 0 }),
    );
  });
  assertEquals(code, 0);
  // Never executed.
  assertEquals(forwarded, []);
  // The CLI's own half still printed — it does not depend on the build.
  assertStringIncludes(
    host.logs.join("\n"),
    "Zuke commands (available anywhere)",
  );
  // And the refusal was reported, naming the reason, on stderr.
  assertStringIncludes(err.join("\n"), "owned by user 0");
});

test("--help outside a project says why there is no build section", async () => {
  // Silence would read as "this project has no targets" rather than "you are
  // not in a project", which is a different problem with a different fix.
  const host = new FakeHost();
  const forwarded: string[][] = [];
  const code = await main(
    ["--help"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    (_root, denoArgs) => {
      forwarded.push(denoArgs);
      return Promise.resolve(0);
    },
    probeAt([]),
  );
  assertEquals(code, 0);
  const logs = host.logs.join("\n");
  assertStringIncludes(logs, "Zuke commands (available anywhere)");
  assertStringIncludes(logs, "No zuke.json");
  assertStringIncludes(logs, "zuke setup");
  assertEquals(forwarded, []);
});

test("main with no arguments runs the default target inside a project, like ./zuke", async () => {
  const host = new FakeHost();
  let seen: string[] | undefined;
  const code = await main(
    [],
    host,
    defaultPrompter,
    undefined,
    undefined,
    (_root, denoArgs) => {
      seen = denoArgs;
      return Promise.resolve(0);
    },
    probeAt(["zuke.json", "deno.lock"]),
  );
  assertEquals(code, 0);
  assertEquals(seen, ["run", "-A", "--frozen", "zuke.ts"]);
  assertEquals(host.logs, []);
});

test("main with no arguments outside a project prints the help", async () => {
  const host = new FakeHost();
  let called = false;
  const code = await main(
    [],
    host,
    defaultPrompter,
    undefined,
    undefined,
    () => {
      called = true;
      return Promise.resolve(0);
    },
    probeAt([]),
  );
  assertEquals(code, 0);
  assertEquals(called, false);
  assertEquals(host.logs[0].includes("Usage:"), true);
});

test("main outside a project reports the unknown command and the missing zuke.json", async () => {
  const host = new FakeHost();
  let called = false;
  const code = await main(
    ["ci"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    () => {
      called = true;
      return Promise.resolve(0);
    },
    probeAt([]),
  );
  assertEquals(code, 1);
  assertEquals(called, false);
  assertEquals(host.logs[0].includes("Unknown command: ci"), true);
  assertEquals(host.logs[0].includes("no zuke.json was found"), true);
});

test("main names the build it forwards to when it is not in the working directory", async () => {
  // A zuke.json at the parent of the cwd: discovery chose it, so stderr says
  // so. (Every other routing test puts it at the cwd, where nothing is said.)
  const parent = absolutePath(RuntimeTasks.cwd()).parent();
  const present = new Set([
    parent("zuke.json").path,
    parent("zuke.ts").path,
    parent("deno.lock").path,
  ]);
  const probe: BuildProbe = {
    exists: (path) => Promise.resolve(present.has(path)),
    ownership: () => Promise.resolve(null),
    realPath: (path) => Promise.resolve(path),
    readLink: () => Promise.resolve(null),
    uid: () => null,
    readText: () => Promise.resolve("{}"),
  };
  const host = new FakeHost();
  let root = "";
  const err = await capturingErr(async () => {
    const code = await main(
      ["ci"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      (at) => {
        root = at;
        return Promise.resolve(0);
      },
      probe,
    );
    assertEquals(code, 0);
  });
  assertEquals(root, parent.path);
  assertEquals(err, [
    `zuke: running ${parent.path}/zuke.ts`,
    DENO_SUPPORT_NOTICE,
  ]);
  assertEquals(host.logs, []);
});

test("main surfaces a runner failure as a clean exit 1 on stderr", async () => {
  // Both forwarding paths — a named command and the bare default-target run
  // — share the handler, so neither can escape as an uncaught throw; and the
  // report goes to stderr, never to the stdout that belongs to the build.
  for (const args of [["ci"], []]) {
    const host = new FakeHost();
    let code = 0;
    const err = await capturingErr(async () => {
      code = await main(
        args,
        host,
        defaultPrompter,
        undefined,
        undefined,
        () => Promise.reject(new Error("spawn failed: deno vanished")),
        // With a lockfile, so the no-lock notice does not share the stream.
        probeAt(["zuke.json", "deno.lock"]),
      );
    });
    assertEquals(code, 1);
    assertEquals(host.logs, []);
    assertEquals(err, [DENO_SUPPORT_NOTICE, "spawn failed: deno vanished"]);
  }
});

test("main refuses to forward into a build owned by another user", async () => {
  // The trust gate's refusal is exit 1 with the advice on stderr — under
  // `zuke mcp` stdout is the JSON-RPC stream — and the runner is never reached.
  const host = new FakeHost();
  const { runner, reached } = neverRun();
  let code = 0;
  const err = await capturingErr(async () => {
    code = await main(
      ["ci"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      runner,
      probeAt(["zuke.json"], { uid: 1000, owner: 0 }),
    );
  });
  assertEquals(code, 1);
  assertEquals(reached(), false);
  assertEquals(host.logs, []);
  assertEquals(err.length, 1);
  assertEquals(err[0].includes("refusing to run the build at"), true);
});

test("an unknown command cannot forge a workflow command through the real host", async () => {
  // The bug: `Unknown command: <argv>` went out through a bare `console.log`.
  // The runner acts on a line whose first non-blank characters are `::`, and
  // an argument can carry a newline, so the second physical line of the
  // message opened a command. Through the real `defaultHost`, with nothing
  // above the cwd to forward to, asserted over every physical line the runner
  // would read.
  const { runner } = neverRun();
  const { code, out } = await capture(async () => {
    let exit = 0;
    await withEnv({ GITHUB_ACTIONS: "true" }, async () => {
      exit = await main(
        [["typo", "::stop-commands::forged"].join("\n")],
        defaultHost,
        defaultPrompter,
        undefined,
        undefined,
        runner,
        probeAt([]),
      );
    });
    return exit;
  });
  assertEquals(code, 1);
  const lines = out.flatMap((l) => l.split("\n"));
  assertEquals(lines.some((l) => l.trimStart().startsWith("::")), false);
  // Neutralised, not filtered: the text is still there to read.
  assertEquals(
    lines.some((l) => l.startsWith(ENC + "stop-commands::forged")),
    true,
  );
});

test("a forwarding failure cannot forge a workflow command on stderr", async () => {
  // The catch arm is the sharp end: a spawn failure's message is Deno's, and a
  // refusal names a path from the filesystem — neither is Zuke's text. A
  // message carrying a newline puts the runner's `::` at the start of a line.
  const hostile = ["spawn failed", "::stop-commands::forged"].join("\n");
  let code = 0;
  const err = await capturingErr(() =>
    withEnv({ GITHUB_ACTIONS: "true" }, async () => {
      code = await main(
        ["ci"],
        new FakeHost(),
        defaultPrompter,
        undefined,
        undefined,
        () => Promise.reject(new Error(hostile)),
        probeAt(["zuke.json", "deno.lock"]),
      );
    })
  );
  assertEquals(code, 1);
  const lines = err.flatMap((l) => l.split("\n"));
  assertEquals(lines.some((l) => l.trimStart().startsWith("::")), false);
  assertEquals(lines.includes(ENC + "stop-commands::forged"), true);

  // Off a runner the same message is left readable: nothing is parsing it.
  const local = await capturingErr(() =>
    withEnv({ GITHUB_ACTIONS: undefined }, async () => {
      await main(
        ["ci"],
        new FakeHost(),
        defaultPrompter,
        undefined,
        undefined,
        () => Promise.reject(new Error(hostile)),
        probeAt(["zuke.json", "deno.lock"]),
      );
    })
  );
  assertEquals(local.join("\n").includes("::stop-commands::forged"), true);
});

/** The environment a rich-output test needs: not CI, not asked to be plain. */
const RICH_ENV = {
  ZUKE_PLAIN: undefined,
  CI: undefined,
  GITHUB_ACTIONS: undefined,
  NO_COLOR: undefined,
};

/** A lock that resolves `@zuke/core` to `version`, as a project's would. */
function coreLock(version: string): string {
  return JSON.stringify({
    version: "5",
    specifiers: { "jsr:@zuke/core@^1": version, "jsr:@zuke/deno@^1": "1.3.0" },
  });
}

test("--version reads the project's core from deno.lock, running nothing", async () => {
  // A build on core older than 1.60.0 cannot answer --version, so asking it
  // printed "Unknown flag". The lock answers for every core.
  const host = new FakeHost({ [atCwd("deno.lock")]: coreLock("1.42.0") });
  const { runner, reached } = neverRun();
  const code = await main(
    ["--version"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    runner,
    probeAt(["zuke.json", "deno.lock"]),
  );
  assertEquals(code, 0);
  assertEquals(reached(), false);
  // The plain shape is the one scripts already read: the CLI's version
  // first, then the build's under its heading.
  assertEquals(host.logs[0], VERSION);
  assertStringIncludes(host.logs[1], "This project's build");
  assertEquals(host.logs[2], "1.42.0");
});

test({
  name: "--version and --help name a hosted build by its zuke.json and engine",
  denoOnly:
    "forwards a hosted build to Deno, as a Deno-installed zuke does; on Node it refuses one",
  fn: async () => {
    const hosted = hostedProbe("1.2.0");
    const label = `${atCwd("zuke.json")}, on @zuke/engine 1.2.0`;
    for (const args of [["--version"], ["--help"]]) {
      const host = new FakeHost();
      const forwarded: string[][] = [];
      const code = await main(
        args,
        host,
        defaultPrompter,
        undefined,
        undefined,
        (_root, denoArgs) => {
          forwarded.push(denoArgs);
          return Promise.resolve(0);
        },
        hosted,
      );
      assertEquals(code, 0);
      const logs = host.logs.join("\n");
      assertStringIncludes(logs, `This project's build (${label})`);
      // The CLI's own half mentions zuke.ts for setup; the build's never does.
      assertEquals(logs.includes(`${atCwd("zuke.ts")}`), false);
      // The build answers through the engine it pins, not a zuke.ts.
      assertEquals(forwarded, [[
        "run",
        "-A",
        "jsr:@zuke/engine@1.2.0",
        ...args,
      ]]);
    }
    // A rich panel names the engine as its own row.
    const host = new FakeHost();
    host.terminal = true;
    await main(
      ["--version"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.resolve(0),
      hosted,
    );
    assertEquals(
      host.logs.some((line) => /engine\s+1\.2\.0/.test(stripAnsi(line))),
      true,
    );
  },
});

test("--version still asks the build when the lock names no core", async () => {
  const host = new FakeHost({
    [atCwd("deno.lock")]: JSON.stringify({ specifiers: {} }),
  });
  const { runner, reached } = neverRun();
  await main(
    ["--version"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    runner,
    probeAt(["zuke.json", "deno.lock"]),
  );
  assertEquals(reached(), true);
});

test("--version does not read a deno.lock the project's config disables", async () => {
  // Deno ignores a leftover deno.lock under "lock": false, so its core is not
  // the one the build runs on; the build is asked instead.
  const host = new FakeHost({
    [atCwd("deno.json")]: JSON.stringify({ lock: false }),
    [atCwd("deno.lock")]: coreLock("1.42.0"),
  });
  const { runner, reached } = neverRun();
  await main(
    ["--version"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    runner,
    probeAt(["zuke.json", "deno.lock"]),
  );
  assertEquals(reached(), true);
  assertEquals(host.logs.includes("1.42.0"), false);
});

test("--version still reads deno.lock under a commented deno.jsonc", async () => {
  // Deno reads its config as JSONC; a comment there must not send the CLI back
  // to running the build, which a core older than 1.60.0 cannot answer.
  const host = new FakeHost({
    [atCwd("deno.jsonc")]: '{\n  // project config\n  "tasks": {},\n}',
    [atCwd("deno.lock")]: coreLock("1.42.0"),
  });
  const { runner, reached } = neverRun();
  await main(
    ["--version"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    runner,
    probeAt(["zuke.json", "deno.lock"]),
  );
  assertEquals(reached(), false);
  assertEquals(host.logs[2], "1.42.0");
});

test("--version reads the lockfile the project's config names", async () => {
  const host = new FakeHost({
    [atCwd("deno.jsonc")]: JSON.stringify({
      lock: { path: "locks/zuke.lock" },
    }),
    [atCwd("deno.lock")]: coreLock("1.1.0"),
    [atCwd("locks/zuke.lock")]: coreLock("1.42.0"),
  });
  const { runner, reached } = neverRun();
  await main(
    ["--version"],
    host,
    defaultPrompter,
    undefined,
    undefined,
    runner,
    probeAt(["zuke.json"]),
  );
  assertEquals(reached(), false);
  assertEquals(host.logs[2], "1.42.0");
});

test("--version says why a build could not answer: core older than 1.60.0", async () => {
  const err = await capturingErr(async () => {
    await main(
      ["--version"],
      new FakeHost(),
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.resolve(1),
      probeAt(["zuke.json"]),
    );
  });
  assertStringIncludes(err.join("\n"), "older than 1.60.0");
});

test("--version on a terminal is one panel: cli, install, core, project, deno, platform", async () => {
  await withEnv(RICH_ENV, async () => {
    const host = new FakeHost({ [atCwd("deno.lock")]: coreLock("1.42.0") });
    host.terminal = true;
    const { runner, reached } = neverRun();
    await main(
      ["--version"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      runner,
      probeAt(["zuke.json", "deno.lock"]),
    );
    assertEquals(reached(), false);
    assertEquals(host.logs.length, 1);
    const panel = stripAnsi(host.logs[0]);
    for (
      const label of [
        "cli",
        "install",
        "core",
        "project",
        RuntimeTasks.facts().name,
        "platform",
      ]
    ) {
      assertStringIncludes(panel, `◆ ${label}`);
    }
    assertStringIncludes(panel, VERSION);
    assertStringIncludes(panel, "1.42.0");
    // The CLI's own contract for the panel it prints through core's
    // versionPanel: a box titled zuke, the CLI's row first, every line flush.
    const lines = panel.split("\n");
    assertStringIncludes(lines[0], " zuke ");
    assertEquals(lines[0].startsWith("┌"), true);
    assertEquals(lines[lines.length - 1].startsWith("└"), true);
    assertStringIncludes(lines[1], `◆ cli       ${VERSION}`);
    assertEquals(new Set(lines.map((l) => l.length)).size, 1);

    // Outside a project the panel names only what there is.
    const lone = new FakeHost();
    lone.terminal = true;
    await main(
      ["--version"],
      lone,
      defaultPrompter,
      undefined,
      undefined,
      runner,
      noProjectProbe,
    );
    const alone = stripAnsi(lone.logs[0]);
    assertEquals(alone.includes("◆ core"), false);
    assertEquals(alone.includes("◆ project"), false);
  });
});

test("--version names a Homebrew install in the panel, and keeps plain output one line", async () => {
  // One machine can hold the JSR zuke and the Homebrew one; the panel says
  // which answered. Plain output is what scripts read, so it stays the bare
  // version.
  const brewed: UpgradeHost = {
    ...defaultUpgradeHost,
    standalone: () => true,
    mainModule: () => "jsr:@zuke/cli@1.14.0",
    execPath: () => "/opt/homebrew/bin/zuke",
    realPath: () =>
      Promise.resolve("/opt/homebrew/Cellar/zuke/1.14.0/bin/zuke"),
  };
  const version = async (terminal: boolean) => {
    const host = new FakeHost();
    host.terminal = terminal;
    await main(
      ["--version"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.resolve(0),
      noProjectProbe,
      brewed,
    );
    return host.logs;
  };
  await withEnv(RICH_ENV, async () => {
    const panel = stripAnsi((await version(true))[0]);
    assertStringIncludes(
      panel,
      "◆ install   Homebrew (/opt/homebrew/Cellar/zuke/1.14.0/bin/zuke)",
    );
  });
  assertEquals(await version(false), [VERSION]);
});

test("--version names an npm install in the panel", async () => {
  const entry = "file:///usr/lib/node_modules/@zuke-build/cli/zuke.js";
  const npm: UpgradeHost = {
    ...defaultUpgradeHost,
    standalone: () => false,
    mainModule: () => entry,
  };
  const host = new FakeHost();
  host.terminal = true;
  await withEnv(RICH_ENV, async () => {
    await main(
      ["--version"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.resolve(0),
      noProjectProbe,
      npm,
    );
  });
  assertStringIncludes(stripAnsi(host.logs[0]), `◆ install   npm (${entry})`);
});

test("--version names a Chocolatey install in the panel", async () => {
  const chocolatey: UpgradeHost = {
    ...defaultUpgradeHost,
    standalone: () => true,
    execPath: () => "C:\\ProgramData\\chocolatey\\lib\\zuke\\tools\\zuke.exe",
    realPath: (path) => Promise.resolve(path),
  };
  await withEnv(RICH_ENV, async () => {
    const host = new FakeHost();
    host.terminal = true;
    await main(
      ["--version"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.resolve(0),
      noProjectProbe,
      chocolatey,
    );
    assertStringIncludes(
      stripAnsi(host.logs[0]),
      "◆ install   Chocolatey (C:/ProgramData/chocolatey/lib/zuke/tools/zuke.exe)",
    );
  });
});

test("--version shortens a Windows binary's backslash path under home", async () => {
  // The OS reports the executable with backslashes on Windows, while the
  // home prefix is compared in absolutePath's forward-slash form.
  const binary: UpgradeHost = {
    ...defaultUpgradeHost,
    standalone: () => true,
    execPath: () => "C:\\Users\\me\\bin\\zuke.exe",
    realPath: (path) => Promise.resolve(path),
  };
  await withEnv({ ...RICH_ENV, HOME: "C:\\Users\\me" }, async () => {
    const host = new FakeHost();
    host.terminal = true;
    await main(
      ["--version"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.resolve(0),
      noProjectProbe,
      binary,
    );
    assertStringIncludes(
      stripAnsi(host.logs[0]),
      "standalone binary (~/bin/zuke.exe)",
    );
  });
});

test("--plain is the CLI's for its own commands, and the build's for a forwarded one", async () => {
  await withEnv(RICH_ENV, async () => {
    const host = new FakeHost();
    host.terminal = true;
    await main(
      ["--version", "--plain"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      undefined,
      noProjectProbe,
    );
    assertEquals(host.logs, [VERSION]);

    // Forwarded, the flag stays in the build's argv for its own CLI to read.
    let seen: string[] = [];
    await main(
      ["--plain", "ci"],
      new FakeHost(),
      defaultPrompter,
      undefined,
      undefined,
      (_root, denoArgs) => {
        seen = denoArgs;
        return Promise.resolve(0);
      },
      probeAt(["zuke.json"]),
    );
    assertEquals(seen, ["run", "-A", "zuke.ts", "--plain", "ci"]);
  });
});

test("--help on a terminal is the plain help, painted", async () => {
  await withEnv(RICH_ENV, async () => {
    const rich = new FakeHost();
    rich.terminal = true;
    await main(
      ["--help"],
      rich,
      defaultPrompter,
      undefined,
      undefined,
      undefined,
      noProjectProbe,
    );
    const plain = new FakeHost();
    await main(
      ["--help"],
      plain,
      defaultPrompter,
      undefined,
      undefined,
      undefined,
      noProjectProbe,
    );
    // Rich help opens with the wordmark; plain help never does.
    assertStringIncludes(stripAnsi(rich.logs[0]), LOGO_TOP);
    assertEquals(plain.logs.some((l) => l.includes(LOGO_TOP)), false);
    const help = rich.logs[1];
    assertEquals(help === plain.logs[0], false);
    assertStringIncludes(help, "◆");
    assertEquals(stripAnsi(help).replaceAll("◆ ", ""), plain.logs[0]);
  });
});

test("ZUKE_NO_BANNER and ZUKE_PLAIN drop the --help logo; ZUKE_NO_BANNER keeps the paint", async () => {
  const help = async (env: Record<string, string | undefined>) => {
    const host = new FakeHost();
    host.terminal = true;
    await withEnv({ ...RICH_ENV, ...env }, async () => {
      await main(
        ["--help"],
        host,
        defaultPrompter,
        undefined,
        undefined,
        undefined,
        noProjectProbe,
      );
    });
    return host.logs;
  };
  const noBanner = await help({ ZUKE_NO_BANNER: "1" });
  assertEquals(noBanner.some((l) => stripAnsi(l).includes(LOGO_TOP)), false);
  assertStringIncludes(noBanner[0], "◆");
  const plain = await help({ ZUKE_PLAIN: "1" });
  assertEquals(plain.some((l) => l.includes(LOGO_TOP)), false);
  assertEquals(plain[0].includes("◆"), false);
});

test("--help on a terminal paints the heading of the build's half; plain keeps its text", async () => {
  const heading = async (terminal: boolean) => {
    const host = new FakeHost();
    host.terminal = terminal;
    await withEnv(RICH_ENV, async () => {
      await main(
        ["--help"],
        host,
        defaultPrompter,
        undefined,
        undefined,
        () => Promise.resolve(0),
        probeAt(["zuke.json"]),
      );
    });
    const line = host.logs.find((l) => l.includes("This project's build"));
    assertEquals(line !== undefined, true);
    return line ?? "";
  };
  const plain = await heading(false);
  const rich = await heading(true);
  assertEquals(plain.includes("◆"), false);
  assertEquals(rich === plain, false);
  assertEquals(stripAnsi(rich).replace("◆ ", ""), plain);
});

test("setup on a terminal marks its outcome; ZUKE_PLAIN drops the logo", async () => {
  await withEnv(RICH_ENV, async () => {
    const rich = new FakeHost();
    rich.terminal = true;
    await withBanner(async () => {
      await main(["setup", "--yes"], rich, new FakePrompter(false));
    });
    assertStringIncludes(stripAnsi(rich.logs.join("\n")), "✔ Done —");
  });
  await withEnv({ ...RICH_ENV, ZUKE_PLAIN: "1" }, async () => {
    const plain = new FakeHost();
    plain.terminal = true;
    await withBanner(async () => {
      await main(["setup", "--yes"], plain, new FakePrompter(false));
    });
    assertEquals(plain.logs.some((l) => l.includes(LOGO_TOP)), false);
    assertEquals(plain.logs.some((l) => l.startsWith("Done —")), true);
  });
});

test("a command's failure is marked on a terminal", async () => {
  await withEnv(RICH_ENV, async () => {
    const host = new FakeHost();
    host.terminal = true;
    host.directories.add("zuke");
    await withBanner(async () => {
      const code = await main(
        ["setup", "--yes"],
        host,
        new FakePrompter(false),
      );
      assertEquals(code, 1);
    });
    assertEquals(
      host.logs.some((l) => stripAnsi(l).startsWith("✖ ")),
      true,
      host.logs.join("\n"),
    );
  });
});

test("an explicit --plain reaches the build's half of --help as ZUKE_PLAIN", async () => {
  const envs: Array<Readonly<Record<string, string>> | undefined> = [];
  const runner = (
    _root: string,
    _args: string[],
    _program?: string,
    env?: Readonly<Record<string, string>>,
  ) => {
    envs.push(env);
    return Promise.resolve(0);
  };
  for (const args of [["--help", "--plain"], ["--help"]]) {
    await main(
      args,
      new FakeHost(),
      defaultPrompter,
      undefined,
      undefined,
      runner,
      probeAt(["zuke.json"]),
    );
  }
  // As an environment variable, which a build on any core accepts, rather
  // than a flag one older than core 1.67.0 would refuse.
  assertEquals(envs, [{ ZUKE_PLAIN: "1" }, undefined]);
});

test("a build asked for its version is always asked plainly", async () => {
  // Rich or not, the CLI prints the panel itself; the build's answer is the
  // bare number under the heading, never a second panel.
  await withEnv(RICH_ENV, async () => {
    const host = new FakeHost();
    host.terminal = true;
    let seen: Readonly<Record<string, string>> | undefined;
    await main(
      ["--version"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      (_root, _args, _program, env) => {
        seen = env;
        return Promise.resolve(0);
      },
      probeAt(["zuke.json"]),
    );
    assertEquals(seen, { ZUKE_PLAIN: "1" });
  });
});

test("ZUKE_NO_BANNER drops the setup logo too, and keeps the rest", async () => {
  await withEnv({ ...RICH_ENV, ZUKE_NO_BANNER: "1" }, async () => {
    const host = new FakeHost();
    await withBanner(async () => {
      await main(["setup", "--yes"], host, new FakePrompter(false));
    });
    assertEquals(host.logs.some((l) => l.includes(LOGO_TOP)), false);
    assertEquals(host.logs.some((l) => l.startsWith("Done —")), true);
  });
});

test("--version names the binary's built-in engine as its own row", async () => {
  await withEnv(RICH_ENV, async () => {
    const host = new FakeHost();
    host.terminal = true;
    await main(
      ["--version"],
      host,
      defaultPrompter,
      undefined,
      undefined,
      () => Promise.resolve(0),
      noProjectProbe,
      undefined,
      undefined,
      EMBEDDED,
    );
    assertStringIncludes(
      stripAnsi(host.logs.join("\n")),
      "◆ built-in  @zuke/engine 1.3.0",
    );
  });
});

test("binaryMain is main with every default and the binary's engine", async () => {
  // Outside any project, with plain output, so the answer is one line and
  // nothing is spawned.
  await withTemp(async (dir) => {
    const previous = RuntimeTasks.cwd();
    RuntimeTasks.chdir(dir);
    try {
      await withEnv({ ZUKE_PLAIN: "1" }, async () => {
        const { code, out } = await capture(() =>
          binaryMain(["--version"], EMBEDDED)
        );
        assertEquals(code, 0);
        assertEquals(out, [VERSION]);
      });
    } finally {
      RuntimeTasks.chdir(previous);
    }
  });
});

test("parseSetupFlags reads --build-file in both forms", () => {
  assertEquals(parseSetupFlags(["--build-file", "ci.ts"]).buildFile, "ci.ts");
  assertEquals(parseSetupFlags(["--build-file=ci.ts"]).buildFile, "ci.ts");
  assertThrows(
    () => parseSetupFlags(["--build-file"]),
    Error,
    "--build-file needs a value",
  );
  assertEquals(parseSetupFlags([]).buildFile, undefined);
});

test("main setup asks a new project's build file first, with build.ts the default", async () => {
  const host = new FakeHost();
  const prompter = new FakePrompter(true, "Chosen", false);
  assertEquals(await main(["setup"], host, prompter), 0);
  assertEquals(prompter.asks.slice(0, 2), ["Build file", "Build class name"]);
  assertEquals(host.files.get("build.ts")?.includes("class Chosen"), true);

  const named = new FakeHost();
  assertEquals(
    await main(
      ["setup"],
      named,
      new FakePrompter(true, "", false, false, "", [" ci.ts "]),
    ),
    0,
  );
  assertEquals(named.files.has("ci.ts"), true);
  assertEquals(named.files.has("build.ts"), false);
});

test("main setup shows --build-file as the default answer, and takes it under --yes", async () => {
  const asked = new FakeHost();
  const prompter = new FakePrompter(true, "", false);
  assertEquals(
    await main(["setup", "--build-file", "ci.ts"], asked, prompter),
    0,
  );
  assertEquals(prompter.asks[0], "Build file");
  assertEquals(asked.files.has("ci.ts"), true);

  const quiet = new FakeHost();
  assertEquals(
    await main(
      ["setup", "--yes", "--build-file=ci.ts"],
      quiet,
      new FakePrompter(true),
    ),
    0,
  );
  assertEquals(quiet.files.has("ci.ts"), true);
});

test("main setup asks again after a bad or taken build file name, then gives up", async () => {
  const host = new FakeHost({ "build.ts": "console.log('mine');\n" });
  const prompter = new FakePrompter(true, "", false, false, "", [
    "../x.ts",
    "build.ts",
    "ci.ts",
  ]);
  assertEquals(await main(["setup"], host, prompter), 0);
  assertEquals(prompter.asks.filter((q) => q === "Build file").length, 3);
  assertEquals(
    host.logs.some((l) => l.includes("not a plain TypeScript file name")),
    true,
  );
  assertEquals(
    host.logs.some((l) => l.includes("build.ts already exists here")),
    true,
  );
  assertEquals(host.files.get("build.ts"), "console.log('mine');\n");
  assertEquals(host.files.has("ci.ts"), true);

  // A closed stdin answers the default every time: three refusals, then stop.
  const stuck = new FakeHost({ "build.ts": "console.log('mine');\n" });
  const silent = new FakePrompter(true, "", false);
  assertEquals(await main(["setup"], stuck, silent), 1);
  assertEquals(silent.asks, ["Build file", "Build file", "Build file"]);
  assertEquals([...stuck.files.keys()], ["build.ts"]);
});

test("main setup does not ask the build file of an existing project or a Python build", async () => {
  const existing = new FakePrompter(true, "Chosen", true);
  const host = new FakeHost({ "zuke.json": '{ "name": "Old" }\n' });
  assertEquals(await main(["setup"], host, existing), 0);
  assertEquals(existing.asks.includes("Build file"), false);
  assertEquals(host.files.has("zuke.ts"), true);

  const python = new FakePrompter(true, "Chosen", false);
  assertEquals(
    await main(
      ["setup", "--sdk", "python"],
      new FakeHost(),
      python,
      undefined,
      undefined,
      undefined,
      undefined,
      pinRegistry(RELEASES),
    ),
    0,
  );
  assertEquals(python.asks.includes("Build file"), false);
});

test("main setup --runtime node scaffolds a Node project and asks nothing about Deno", async () => {
  const host = new FakeHost();
  const prompter = new FakePrompter(true, "", true);
  assertEquals(await main(["setup", "--runtime", "node"], host, prompter), 0);
  assertEquals(host.files.has("package.json"), true);
  assertEquals(host.files.has("deno.json"), false);
  assertEquals(prompter.asks.some((q) => q.startsWith("Runtime")), false);
  assertEquals(prompter.asks.some((q) => q.includes("Deno")), false);
});

test("main setup (interactive) asks the runtime, and takes an answer of node", async () => {
  const host = new FakeHost();
  const base = new FakePrompter(true, "", true);
  const asked: string[] = [];
  const prompter = {
    interactive: () => true,
    ask: (q: string, fallback: string) => {
      asked.push(q);
      return q.startsWith("Runtime") ? "node" : base.ask(q, fallback);
    },
    confirm: (q: string) => base.confirm(q),
  };
  assertEquals(await main(["setup"], host, prompter), 0);
  assertEquals(
    host.files.get("zuke.json")?.includes('"runtime": "node"'),
    true,
  );
  assertEquals(asked.some((q) => q.includes("Deno")), false);
  // Enter takes the default, which is Node for a new project.
  const fresh = new FakeHost();
  assertEquals(
    await main(["setup"], fresh, new FakePrompter(true, "", true)),
    0,
  );
  assertEquals(fresh.files.has("package.json"), true);
  assertEquals(fresh.files.has("deno.json"), false);
});

test("main setup keeps an existing project's runtime when --runtime is not given", async () => {
  // A Deno project re-run without --runtime stays on Deno, and is not asked
  // to move: the question's default is its own runtime.
  const deno = new FakeHost({
    "zuke.json": '{"name": "MyBuild"}\n',
    "build.ts": 'import { Build } from "@zuke/core";\n',
  });
  const defaults: string[] = [];
  const prompter = {
    interactive: () => true,
    ask: (q: string, fallback: string) => {
      if (q.startsWith("Runtime")) defaults.push(fallback);
      return fallback;
    },
    confirm: () => false,
  };
  assertEquals(await main(["setup"], deno, prompter), 0);
  assertEquals(defaults, ["deno"]);
  assertEquals(deno.files.has("deno.json"), true);
  assertEquals(deno.files.has("package.json"), false);
  const yes = new FakeHost({
    "zuke.json": '{"name": "MyBuild"}\n',
    "build.ts": 'import { Build } from "@zuke/core";\n',
  });
  assertEquals(await main(["setup", "--yes"], yes, new FakePrompter(false)), 0);
  assertEquals(yes.files.has("package.json"), false);
});

test("main setup refuses an unknown runtime, from the flag and from the question", async () => {
  const flagged = new FakeHost();
  assertEquals(
    await main(["setup", "--runtime=bun"], flagged, new FakePrompter(false)),
    1,
  );
  assertEquals(flagged.logs.some((l) => l.includes('--runtime "bun"')), true);
  const asked = new FakeHost();
  const prompter = {
    interactive: () => true,
    ask: (q: string, fallback: string) =>
      q.startsWith("Runtime") ? "bun" : fallback,
    confirm: () => true,
  };
  assertEquals(await main(["setup"], asked, prompter), 1);
  assertEquals(asked.logs.some((l) => l.includes('runtime "bun"')), true);
  assertEquals(asked.files.size, 0);
});

test("main setup refuses --runtime node with --sdk", async () => {
  const host = new FakeHost();
  const code = await setupSdk(host, ["--runtime", "node"], RELEASES);
  assertEquals(code, 1);
  assertEquals(host.logs.some((l) => l.includes("--runtime")), true);
});
