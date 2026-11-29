// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: the global `zuke` command forwarding a build command to the
 * project's own `zuke.ts`. Drives `@zuke/cli`'s real `main()` with its real
 * subprocess runner against a scratch project — a `zuke.json` marking the root
 * and a `zuke.ts` that imports `@zuke/core` from this checkout by file URL, so
 * nothing touches the network — and proves the whole path: the walk up from a
 * subdirectory, the spawn from the root, the target executing, and the exit
 * code coming back.
 */

import { EnvTasks, FileTasks, NetTasks, RuntimeTasks } from "@zuke/core";
import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import { CONFIG_FILE } from "../../packages/core/src/config.ts";
import {
  type BuildProbe,
  main,
  type UpgradeHost,
} from "../../packages/cli/mod.ts";
import {
  type BuildRunner,
  defaultBuildProbe,
  DENO_SUPPORT_NOTICE,
} from "../../packages/cli/src/dispatch.ts";
import { launcherBash } from "../../packages/cli/src/launcher.ts";
import { NODE_INSTALL_DOCS } from "../../packages/cli/src/node_path.ts";
import {
  denoCandidates,
  type DenoHost,
  spawnDeno,
} from "../../packages/cli/src/deno_path.ts";
import { defaultHost, type SetupHost } from "../../packages/cli/src/setup.ts";
import {
  defaultProjectHost,
  type ProjectHost,
} from "../../packages/cli/src/project.ts";
import { withTemp } from "../_temp.ts";
import { withEnv } from "../_env.ts";
import { capture } from "../_console.ts";
import { ENC } from "../_escaping.ts";
import { stripAnsi } from "../../packages/core/src/render.ts";
import { ZUKE_LOGO } from "../../packages/core/src/logo.ts";

/**
 * The real, filesystem-probing host — the walk up to `zuke.json` must see the
 * scratch project — with its progress lines captured instead of printed.
 * `defaultHost` is a plain object literal, so spreading it keeps every method.
 */
function recordingHost(): SetupHost & { logs: string[] } {
  const logs: string[] = [];
  return { ...defaultHost, logs, log: (line) => void logs.push(line) };
}

/** This checkout's `@zuke/core` entry point, as an import the scratch build can use. */
const CORE = new URL("../../packages/core/mod.ts", import.meta.url).href;

/** A build with one target that records its run and one that fails. */
function scratchBuild(): string {
  return `import { Build, run, target } from "${CORE}";

class Scratch extends Build {
  hello = target()
    .description("Write a marker so the test can see the target ran")
    .executes(async () => {
      await Deno.writeTextFile("ran.txt", Deno.cwd());
    });
  broken = target()
    .description("Fail on purpose")
    .executes(() => {
      throw new Error("broken on purpose");
    });
  report = target()
    .description("Report the executable and PATH the build was spawned with")
    .executes(async () => {
      await Deno.writeTextFile(
        "spawned.json",
        JSON.stringify({
          execPath: Deno.execPath(),
          standalone: Deno.build.standalone,
        }),
      );
    });
}

await run(Scratch);
`;
}

/** Run `fn` with the process cwd set to `dir`, restoring it afterwards. */
async function inDir(dir: string, fn: () => Promise<void>): Promise<void> {
  const prev = RuntimeTasks.cwd();
  RuntimeTasks.chdir(dir);
  try {
    await fn();
  } finally {
    RuntimeTasks.chdir(prev);
  }
}

test({
  name: "zuke <target> from a subdirectory runs the build at the project root",
  denoOnly:
    "runs the build with a real deno, as the zuke command does for a zuke.ts build",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.writeText(
        `${dir}/${CONFIG_FILE}`,
        '{ "name": "Scratch" }\n',
      );
      await FileTasks.writeText(`${dir}/zuke.ts`, scratchBuild());
      await FileTasks.createDirectory(`${dir}/src/deep`);
      // The CLI's own stdout is captured so it can be asserted empty; the build
      // itself runs through the real runner with inherited stdio.
      const host = recordingHost();
      await inDir(`${dir}/src/deep`, async () => {
        const code = await main(["hello"], host);
        assertEquals(code, 0);
      });
      // The target executed, from the root (not the subdirectory it was invoked
      // in), so its relative write landed beside zuke.ts.
      const cwd = await FileTasks.readText(`${dir}/ran.txt`);
      assertEquals(
        await FileTasks.realPath(cwd),
        await FileTasks.realPath(dir),
      );
      assertEquals(host.logs, []);
    }, { prefix: "zuke-global-cli-" });
  },
});

test({
  name: "zuke <target> runs the project's own ./zuke launcher when it has one",
  denoOnly:
    "runs the build with a real deno, as the zuke command does for a zuke.ts build",
  // POSIX launchers only: Windows reports no file mode, so it keeps `deno run`.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.writeText(
        `${dir}/${CONFIG_FILE}`,
        '{ "name": "Scratch" }\n',
      );
      await FileTasks.writeText(`${dir}/zuke.ts`, scratchBuild());
      // A launcher that does something `deno run` alone would not — record
      // its argv — then runs the build as a real one does.
      await FileTasks.writeText(
        `${dir}/zuke`,
        `#!/bin/sh\nprintf '%s\\n' "$@" > launched.txt\n` +
          `exec "${RuntimeTasks.execPath()}" run -A zuke.ts "$@"\n`,
        (s) => s.mode(0o755),
      );
      await FileTasks.createDirectory(`${dir}/src`, { recursive: false });
      const host = recordingHost();
      await inDir(`${dir}/src`, async () => {
        assertEquals(await main(["hello"], host), 0);
      });
      assertEquals(await FileTasks.readText(`${dir}/launched.txt`), "hello\n");
      const cwd = await FileTasks.readText(`${dir}/ran.txt`);
      assertEquals(
        await FileTasks.realPath(cwd),
        await FileTasks.realPath(dir),
      );
      assertEquals(host.logs, []);
    }, { prefix: "zuke-global-cli-" });
  },
});

test({
  name:
    "zuke <target> builds this repo when ./zuke is a symlink to a shared launcher",
  denoOnly:
    "runs the build with a real deno, as the zuke command does for a zuke.ts build",
  // POSIX launchers only: Windows reports no file mode, so it keeps `deno run`.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      // Two repos: the consumer, whose `zuke` links to the shared one's. Each
      // has its own build; the shared launcher, like the real ones, finds the
      // project from the path it was called by.
      for (const repo of ["app", "infra"]) {
        await FileTasks.createDirectory(`${dir}/${repo}`, { recursive: false });
        await FileTasks.writeText(
          `${dir}/${repo}/${CONFIG_FILE}`,
          '{ "name": "Scratch" }\n',
        );
        await FileTasks.writeText(`${dir}/${repo}/zuke.ts`, scratchBuild());
      }
      await FileTasks.writeText(
        `${dir}/infra/zuke`,
        `#!/bin/sh\ncd "$(dirname "$0")" || exit 1\n` +
          `exec "${RuntimeTasks.execPath()}" run -A zuke.ts "$@"\n`,
        (s) => s.mode(0o755),
      );
      await FileTasks.symlink("../infra/zuke", `${dir}/app/zuke`);
      await inDir(`${dir}/app`, async () => {
        assertEquals(await main(["hello"], recordingHost()), 0);
      });
      // The consumer's build ran; the shared repo's did not.
      const cwd = await FileTasks.readText(`${dir}/app/ran.txt`);
      assertEquals(
        await FileTasks.realPath(cwd),
        await FileTasks.realPath(`${dir}/app`),
      );
      assertEquals(await exists(`${dir}/infra/ran.txt`), false);
    }, { prefix: "zuke-global-cli-" });
  },
});

test({
  name: "zuke <target> propagates a failing target's exit code",
  denoOnly:
    "runs the build with a real deno, as the zuke command does for a zuke.ts build",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.writeText(
        `${dir}/${CONFIG_FILE}`,
        '{ "name": "Scratch" }\n',
      );
      await FileTasks.writeText(`${dir}/zuke.ts`, scratchBuild());
      await inDir(dir, async () => {
        assertEquals(await main(["broken"], recordingHost()), 1);
        // The build's own CLI answers for a typo — the global CLI never treats
        // it as one of its unknown commands once a zuke.json is in reach.
        // cspell:ignore helo
        const host = recordingHost();
        assertEquals(await main(["helo"], host), 1);
        assertEquals(host.logs, []);
      });
    }, { prefix: "zuke-global-cli-" });
  },
});

/**
 * The real probe, confined to `dir`: everything above it reads as absent, so
 * the walk cannot find — and the test cannot run, with `-A` — a `zuke.json`
 * that happens to sit above the temp directory on this machine.
 */
function confinedTo(dir: string): BuildProbe {
  const inside = (path: string) => path.startsWith(`${dir}/`);
  return {
    exists: (path) =>
      inside(path) ? defaultBuildProbe.exists(path) : Promise.resolve(false),
    ownership: (path) =>
      inside(path) ? defaultBuildProbe.ownership(path) : Promise.resolve(null),
    realPath: (path) => defaultBuildProbe.realPath(path),
    readLink: (path) => defaultBuildProbe.readLink(path),
    uid: () => defaultBuildProbe.uid(),
    readText: (path) => defaultBuildProbe.readText(path),
  };
}

test("zuke <target> outside any project is an unknown command, not a spawn", async () => {
  await withTemp(async (dir) => {
    // No zuke.json in the temp dir, and none reachable above it.
    await inDir(dir, async () => {
      const host = recordingHost();
      const code = await main(
        ["hello"],
        host,
        undefined,
        undefined,
        undefined,
        () => Promise.reject(new Error("must not spawn")),
        confinedTo(dir),
      );
      assertEquals(code, 1);
      assertEquals(host.logs[0].includes("no zuke.json was found"), true);
    });
  }, { prefix: "zuke-global-cli-" });
});

test("zuke <argv> cannot forge a workflow command on an Actions runner", async () => {
  // The whole path, as the binary runs it: the real host writing through the
  // package's sink, the real probe (confined to the temp dir, so there is no
  // build to forward to), and the runner's environment. The unknown-command
  // message echoed argv raw, and an argument carrying a newline put `::` at
  // the start of a physical line, which the runner executes; every physical
  // line is asserted, since the runner reads lines, not messages.
  await withTemp(async (dir) => {
    await inDir(dir, async () => {
      const { code, out } = await capture(async () => {
        let exit = 0;
        await withEnv({ GITHUB_ACTIONS: "true" }, async () => {
          exit = await main(
            [["typo", "::stop-commands::forged"].join("\n")],
            defaultHost,
            undefined,
            undefined,
            undefined,
            () => Promise.reject(new Error("must not spawn")),
            confinedTo(dir),
          );
        });
        return exit;
      });
      assertEquals(code, 1);
      const lines = out.flatMap((l) => l.split("\n"));
      assertEquals(lines.some((l) => l.trimStart().startsWith("::")), false);
      assertEquals(
        lines.some((l) => l.startsWith(ENC + "stop-commands::forged")),
        true,
      );
    });
  }, { prefix: "zuke-global-cli-" });
});

test({
  name:
    "a forwarded build resolves a real Deno when the CLI is a compiled binary",
  denoOnly:
    "runs the build with a real deno, as the zuke command does for a zuke.ts build",
  fn: async () => {
    // The compiled case, which nothing in-process can otherwise reach: under
    // `deno test` the running executable *is* Deno, so `Deno.execPath()` happens
    // to be the right answer and the bug is invisible. A host that says it is
    // standalone puts the real question to the resolution — the running
    // executable is then not an answer at all, and the build runs only if a real
    // Deno was found instead. The rest of the path is real: the walk up to
    // zuke.json, the spawn from the root, the target executing, the exit code
    // coming back.
    await withTemp(async (dir) => {
      await FileTasks.writeText(
        `${dir}/${CONFIG_FILE}`,
        '{ "name": "Scratch" }\n',
      );
      await FileTasks.writeText(`${dir}/zuke.ts`, scratchBuild());
      const compiled: DenoHost = {
        standalone: () => true,
        env: (name) => EnvTasks.get(name),
        windows: () => RuntimeTasks.os() === "windows",
      };
      const runner: BuildRunner = async (root, denoArgs) => {
        const child = await spawnDeno(
          denoArgs,
          { cwd: root, stdin: "null", stdout: "null", stderr: "inherit" },
          denoCandidates(compiled),
        );
        return (await child.status).code;
      };
      await inDir(dir, async () => {
        const code = await main(
          ["report"],
          recordingHost(),
          undefined,
          undefined,
          undefined,
          runner,
        );
        assertEquals(code, 0);
      });
      const spawned: { execPath: string; standalone: boolean } = JSON.parse(
        await FileTasks.readText(`${dir}/spawned.json`),
      );
      // A real Deno ran the build, not the binary the host named — which is the
      // whole of #586: spawning that name re-enters the CLI instead. The PATH
      // the child gets is not asserted here: the candidate that answers is the
      // bare name, which carries no directory to prepend, so the child inherits
      // this process's PATH and the assertion would be about the machine rather
      // than the code. The overlay has its own coverage — `pathWithDeno`'s unit
      // tests, and `defaultBuildRunner puts the running Deno first on the
      // child's PATH` in the package's dispatch tests.
      assertEquals(spawned.standalone, false);
      assertEquals(spawned.execPath.startsWith(dir), false);
    }, { prefix: "zuke-global-cli-" });
  },
});

test({
  name:
    "zuke upgrade is the CLI's own; a build target named upgrade stays reachable past --",
  denoOnly:
    "runs the build with a real deno, as the zuke command does for a zuke.ts build",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.writeText(
        `${dir}/${CONFIG_FILE}`,
        '{ "name": "Shadowed" }\n',
      );
      await FileTasks.writeText(
        `${dir}/zuke.ts`,
        `import { Build, run, target } from "${CORE}";

class Shadowed extends Build {
  upgrade = target()
    .description("A project target that happens to share the CLI's word")
    .executes(async () => {
      await Deno.writeTextFile("upgraded.txt", "build");
    });
}

await run(Shadowed);
`,
      );
      const installs: string[][] = [];
      const upgradeHost: UpgradeHost = {
        standalone: () => false,
        mainModule: () => "jsr:@zuke/cli",
        execPath: () => RuntimeTasks.execPath(),
        realPath: (path) => FileTasks.realPath(path),
        binDir: () => `${dir}/bin`,
        exists: () => Promise.resolve(true),
        windows: () => false,
        meta: () => Promise.resolve({ latest: "999.0.0", versions: {} }),
        binaryPin: () => Promise.reject(new Error("not reached")),
        install: async (denoArgs) => {
          installs.push(denoArgs);
          // Stand in for Deno: the install writes the lock beside the shim.
          await writeInstallLock(`${dir}/bin`, "999.0.0");
          return 0;
        },
        denoVersion: () => "2.9.3",
        readText: (path) => FileTasks.readText(path),
      };
      await inDir(dir, async () => {
        // The CLI answers `upgrade` itself, inside a project, without running
        // the build: the real runner and probe are in place, and the target's
        // marker file is never written. The real probe rather than
        // `confinedTo`: the walk starts from the resolved cwd, which on macOS
        // is `/private/var/…` under a `/var/…` temp dir.
        const host = recordingHost();
        const code = await main(
          ["upgrade"],
          host,
          undefined,
          undefined,
          undefined,
          undefined,
          defaultBuildProbe,
          upgradeHost,
        );
        assertEquals(code, 0);
        assertEquals(installs.length, 1);
        assertEquals(installs[0].at(-1), "jsr:@zuke/cli");
        assertEquals(await exists(`${dir}/upgraded.txt`), false);

        // `--` hands the word to the build, through the real runner.
        const forwarded = await main(
          ["--", "upgrade"],
          recordingHost(),
          undefined,
          undefined,
          undefined,
          undefined,
          defaultBuildProbe,
          upgradeHost,
        );
        assertEquals(forwarded, 0);
        assertEquals(await FileTasks.readText(`${dir}/upgraded.txt`), "build");
        assertEquals(installs.length, 1);
      });
    }, { prefix: "zuke-global-cli-" });
  },
});

test({
  name: "a Homebrew zuke names itself in --version and sends upgrade to brew",
  // Homebrew's link on PATH is a symbolic link, which Windows only lets an
  // elevated or developer-mode process create; Homebrew does not run there.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      // The layout Homebrew installs: the binary in the Cellar, linked into
      // the prefix's bin, which is what PATH (and so the OS) reports.
      const cellar = `${dir}/Cellar/zuke/1.14.0/bin`;
      await FileTasks.createDirectory(cellar);
      await FileTasks.createDirectory(`${dir}/bin`, { recursive: false });
      await FileTasks.writeText(`${cellar}/zuke`, "");
      await FileTasks.symlink(`${cellar}/zuke`, `${dir}/bin/zuke`);
      const resolved = await FileTasks.realPath(`${cellar}/zuke`);
      const installs: string[][] = [];
      const brewed: UpgradeHost = {
        // A binary compiled from JSR still reports the JSR specifier.
        standalone: () => true,
        mainModule: () => "jsr:@zuke/cli@1.14.0",
        execPath: () => `${dir}/bin/zuke`,
        realPath: (path) => FileTasks.realPath(path),
        binDir: () => `${dir}/deno-bin`,
        exists: () => Promise.resolve(true),
        windows: () => false,
        meta: () => Promise.resolve({ latest: "999.0.0", versions: {} }),
        binaryPin: () => Promise.reject(new Error("not reached")),
        install: (denoArgs) => {
          installs.push(denoArgs);
          return Promise.resolve(0);
        },
        denoVersion: () => "2.9.3",
        readText: (path) => FileTasks.readText(path),
      };
      await inDir(dir, async () => {
        const upgrade = recordingHost();
        const refused = await capture(() =>
          main(
            ["upgrade"],
            upgrade,
            undefined,
            undefined,
            undefined,
            undefined,
            confinedTo(dir),
            brewed,
          )
        );
        assertEquals(refused.code, 1);
        const said = [...upgrade.logs, ...refused.err].join("\n");
        assertEquals(said.includes("brew upgrade zuke"), true, said);
        assertEquals(said.includes(resolved), true, said);
        assertEquals(installs, []);

        const rich = {
          NO_COLOR: undefined,
          ZUKE_PLAIN: undefined,
          CI: undefined,
          GITHUB_ACTIONS: undefined,
        };
        await withEnv(rich, async () => {
          const version = { ...recordingHost(), isTerminal: () => true };
          await main(
            ["--version"],
            version,
            undefined,
            undefined,
            undefined,
            undefined,
            confinedTo(dir),
            brewed,
          );
          const panel = stripAnsi(version.logs.join("\n"));
          assertEquals(panel.includes("Homebrew ("), true, panel);
          assertEquals(
            panel.includes("Cellar/zuke/1.14.0/bin/zuke"),
            true,
            panel,
          );
        });
      });
    }, { prefix: "zuke-global-cli-" });
  },
});

/** Write the lock `deno install -g` leaves beside the shim, resolving `version`. */
async function writeInstallLock(bin: string, version: string): Promise<void> {
  await FileTasks.createDirectory(`${bin}/.zuke`);
  await FileTasks.writeText(
    `${bin}/.zuke/deno.lock`,
    JSON.stringify({
      version: "5",
      specifiers: { "jsr:@zuke/cli@*": version },
    }),
  );
}

/** Whether `path` exists. */
async function exists(path: string): Promise<boolean> {
  try {
    await FileTasks.stat(path);
    return true;
  } catch {
    return false;
  }
}

test("zuke --version in a real project reads its core from deno.lock and runs nothing", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/${CONFIG_FILE}`, '{ "name": "Old" }\n');
    // A build that marks any run of it: --version must not reach it.
    await FileTasks.writeText(
      `${dir}/zuke.ts`,
      'await Deno.writeTextFile("ran.txt", "ran");\n',
    );
    await FileTasks.writeText(
      `${dir}/deno.lock`,
      JSON.stringify({
        version: "5",
        specifiers: { "jsr:@zuke/core@^1.42.0": "1.42.0" },
      }),
    );
    const host = recordingHost();
    await inDir(dir, async () => {
      assertEquals(await main(["--version"], host), 0);
    });
    assertEquals(host.logs.includes("1.42.0"), true, host.logs.join("\n"));
    assertEquals(await exists(`${dir}/ran.txt`), false);
  }, { prefix: "zuke-global-cli-" });
});

test({
  name: "a forwarded launcher runs with Deno's update check off",
  // POSIX launchers only: Windows reports no file mode, so it keeps `deno run`.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.writeText(`${dir}/${CONFIG_FILE}`, '{ "name": "S" }\n');
      await FileTasks.writeText(`${dir}/zuke.ts`, scratchBuild());
      await FileTasks.writeText(
        `${dir}/zuke`,
        '#!/bin/sh\nprintf "%s" "$DENO_NO_UPDATE_CHECK" > env.txt\n',
        (s) => s.mode(0o755),
      );
      await inDir(dir, async () => {
        assertEquals(await main(["hello"], recordingHost()), 0);
      });
      assertEquals(await FileTasks.readText(`${dir}/env.txt`), "1");
    }, { prefix: "zuke-global-cli-" });
  },
});

test("zuke --version reads the lockfile a real project's deno.json names", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/${CONFIG_FILE}`, '{ "name": "Moved" }\n');
    await FileTasks.writeText(
      `${dir}/zuke.ts`,
      'await Deno.writeTextFile("ran.txt", "ran");\n',
    );
    await FileTasks.writeText(
      `${dir}/deno.json`,
      JSON.stringify({ lock: "locks/zuke.lock" }),
    );
    const lock = (version: string) =>
      JSON.stringify({
        version: "5",
        specifiers: { "jsr:@zuke/core@^1": version },
      });
    // A leftover default lock the build no longer resolves through.
    await FileTasks.writeText(`${dir}/deno.lock`, lock("1.1.0"));
    await FileTasks.createDirectory(`${dir}/locks`, { recursive: false });
    await FileTasks.writeText(`${dir}/locks/zuke.lock`, lock("1.42.0"));
    const host = recordingHost();
    await inDir(dir, async () => {
      assertEquals(await main(["--version"], host), 0);
    });
    assertEquals(host.logs.includes("1.42.0"), true, host.logs.join("\n"));
    assertEquals(host.logs.includes("1.1.0"), false);
    assertEquals(await exists(`${dir}/ran.txt`), false);
  }, { prefix: "zuke-global-cli-" });
});

test("zuke --help on a terminal opens with the logo and paints the build's heading", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(
      `${dir}/${CONFIG_FILE}`,
      '{ "name": "Scratch" }\n',
    );
    await FileTasks.writeText(`${dir}/zuke.ts`, scratchBuild());
    const host = { ...recordingHost(), isTerminal: () => true };
    await withEnv(
      {
        ZUKE_PLAIN: undefined,
        ZUKE_NO_BANNER: undefined,
        CI: undefined,
        GITHUB_ACTIONS: undefined,
        NO_COLOR: undefined,
      },
      async () => {
        await inDir(dir, async () => {
          // The build's half goes to the inherited stdout; the CLI's own
          // lines are the ones recorded here.
          assertEquals(await main(["--help"], host), 0);
        });
      },
    );
    const logs = host.logs.map(stripAnsi);
    assertEquals(logs[0].startsWith(ZUKE_LOGO.split("\n")[0]), true);
    const heading = logs.find((l) => l.includes("This project's build"));
    assertEquals(heading?.includes("◆ This project's build"), true);
  }, { prefix: "zuke-global-cli-" });
});

test("zuke upgrade reports an install that resolved another release as a failure", async () => {
  // Deno 2.9's dependency-age window resolved an unversioned install of the
  // latest release to an older one; the lock the install wrote says so.
  await withTemp(async (dir) => {
    const installs: string[][] = [];
    const upgradeHost: UpgradeHost = {
      standalone: () => false,
      mainModule: () => "jsr:@zuke/cli",
      execPath: () => RuntimeTasks.execPath(),
      realPath: (path) => FileTasks.realPath(path),
      binDir: () => `${dir}/bin`,
      exists: () => Promise.resolve(true),
      windows: () => false,
      meta: () => Promise.resolve({ latest: "999.0.0", versions: {} }),
      binaryPin: () => Promise.reject(new Error("not reached")),
      install: async (denoArgs) => {
        installs.push(denoArgs);
        await writeInstallLock(`${dir}/bin`, "1.8.0");
        return 0;
      },
      denoVersion: () => "2.9.3",
      readText: (path) => FileTasks.readText(path),
    };
    const host = recordingHost();
    await inDir(dir, async () => {
      const code = await main(
        ["upgrade"],
        host,
        undefined,
        undefined,
        undefined,
        undefined,
        defaultBuildProbe,
        upgradeHost,
      );
      assertEquals(code, 1);
    });
    assertEquals(installs[0].includes("--minimum-dependency-age=0"), true);
    // The install runs under the shared temp dir: no config found above it
    // may steer what becomes the global zuke.
    assertEquals(installs[0].includes("--no-config"), true);
    const logs = host.logs.join("\n");
    assertEquals(
      logs.includes("resolves @zuke/cli to 1.8.0, not 999.0.0"),
      true,
      logs,
    );
    assertEquals(logs.includes("Done"), false);
  }, { prefix: "zuke-global-cli-" });
});

/**
 * Run `fn` with a localhost module server, so a real `deno install` has a
 * remote import to lock without leaving the machine.
 */
async function withModuleServer(
  fn: (url: string) => Promise<void>,
): Promise<void> {
  const server = await NetTasks.serve(() =>
    new Response("export const answer = 42;\n", {
      headers: { "content-type": "application/typescript" },
    })
  );
  try {
    await fn(`http://127.0.0.1:${server.port}/mod.ts`);
  } finally {
    await server.close();
  }
}

test({
  name: "zuke <target> runs the build file zuke.json names",
  denoOnly:
    "runs the build with a real deno, as the zuke command does for a zuke.ts build",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.writeText(
        `${dir}/${CONFIG_FILE}`,
        '{ "name": "Scratch", "build": "build.ts" }\n',
      );
      await FileTasks.writeText(`${dir}/build.ts`, scratchBuild());
      // A zuke.ts beside it is not the build, and must not run.
      await FileTasks.writeText(`${dir}/zuke.ts`, "Deno.exit(7);\n");
      await FileTasks.createDirectory(`${dir}/src`, { recursive: false });
      const host = recordingHost();
      await inDir(`${dir}/src`, async () => {
        assertEquals(await main(["hello"], host), 0);
        // cache resolves the named file's graph, not zuke.ts's.
        assertEquals(await main(["cache", "--dry-run"], host), 0);
      });
      const cwd = await FileTasks.readText(`${dir}/ran.txt`);
      assertEquals(
        await FileTasks.realPath(cwd),
        await FileTasks.realPath(dir),
      );
      assertEquals(host.logs, [
        "Would cache the build's dependencies: deno install --entrypoint build.ts",
      ]);
    }, { prefix: "zuke-global-cli-" });
  },
});

test({
  name: "zuke relock and cache drive a real deno install in the project root",
  denoOnly: "runs deno install, the program zuke relock drives",
  fn: async () => {
    await withModuleServer(async (url) => {
      await withTemp(async (dir) => {
        await FileTasks.writeText(
          `${dir}/${CONFIG_FILE}`,
          '{ "name": "Lock" }\n',
        );
        // Deno writes a lock only for a project with a config, as every Zuke
        // project has.
        await FileTasks.writeText(`${dir}/deno.json`, "{}\n");
        await FileTasks.writeText(
          `${dir}/zuke.ts`,
          `import { answer } from "${url}";\nconsole.log(answer);\n`,
        );
        // A stale lock from an old core, as a project stuck on it has.
        await FileTasks.writeText(
          `${dir}/deno.lock`,
          JSON.stringify({
            version: "5",
            specifiers: { "jsr:@zuke/core@^1": "1.66.0" },
          }),
        );
        // The real host, with an import grant for this test's own server:
        // Deno allows remote imports only from its default hosts (jsr.io and
        // the like), which a project's real dependencies come from.
        const projectHost: ProjectHost = {
          ...defaultProjectHost,
          deno: (args, cwd) =>
            defaultProjectHost.deno(
              [...args, `--allow-import=${new URL(url).host}`],
              cwd,
            ),
        };
        await withEnv({ DENO_DIR: `${dir}/.deno-dir` }, async () => {
          const host = recordingHost();
          await inDir(dir, async () => {
            const code = await main(
              ["relock"],
              host,
              undefined,
              undefined,
              undefined,
              undefined,
              defaultBuildProbe,
              undefined,
              projectHost,
            );
            assertEquals(code, 0, host.logs.join("\n"));
          });
          const lock = await FileTasks.readText(`${dir}/deno.lock`);
          assertEquals(lock.includes("@zuke/core"), false, lock);
          assertEquals(lock.includes(url), true, lock);
          assertEquals(
            host.logs.some((l) => l.includes("@zuke/core 1.66.0 → none")),
            true,
            host.logs.join("\n"),
          );

          // cache keeps the lock it finds.
          const cached = recordingHost();
          await inDir(dir, async () => {
            assertEquals(
              await main(
                ["cache"],
                cached,
                undefined,
                undefined,
                undefined,
                undefined,
                defaultBuildProbe,
                undefined,
                projectHost,
              ),
              0,
            );
          });
          assertEquals(await FileTasks.readText(`${dir}/deno.lock`), lock);
        });
      }, { prefix: "zuke-global-cli-" });
    });
  },
});

test("zuke add maps short names and runs deno add in the project root", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/${CONFIG_FILE}`, '{ "name": "Deps" }\n');
    await FileTasks.writeText(`${dir}/zuke.ts`, "\n");
    const runs: { args: string[]; cwd: string }[] = [];
    const projectHost = {
      entry: (path: string) => defaultProjectHost.entry(path),
      readText: (path: string) => FileTasks.readText(path),
      writeText: (path: string, text: string) =>
        FileTasks.writeText(path, text),
      remove: async (path: string) => {
        await FileTasks.remove(path);
      },
      deno: (args: string[], cwd: string) => {
        runs.push({ args, cwd });
        return Promise.resolve(0);
      },
      npm: () => Promise.reject(new Error("a Deno project runs no npm")),
      denoVersion: () => "2.9.3",
    };
    await FileTasks.createDirectory(`${dir}/sub`, { recursive: false });
    await inDir(`${dir}/sub`, async () => {
      const code = await main(
        ["add", "docker", "@std/yaml"],
        recordingHost(),
        undefined,
        undefined,
        undefined,
        undefined,
        defaultBuildProbe,
        undefined,
        projectHost,
      );
      assertEquals(code, 0);
    });
    assertEquals(runs.length, 1);
    assertEquals(runs[0].args, ["add", "jsr:@zuke/docker", "jsr:@std/yaml"]);
    assertEquals(
      await FileTasks.realPath(runs[0].cwd),
      await FileTasks.realPath(dir),
    );
  }, { prefix: "zuke-global-cli-" });
});

test("zuke add in a Node project runs npm install in its root, never deno", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(
      `${dir}/${CONFIG_FILE}`,
      '{ "name": "Deps", "build": "build.ts", "runtime": "node" }\n',
    );
    await FileTasks.writeText(`${dir}/build.ts`, "\n");
    await FileTasks.writeText(`${dir}/package.json`, "{}\n");
    const runs: { tool: string; args: string[]; cwd: string }[] = [];
    const projectHost = {
      entry: (path: string) => defaultProjectHost.entry(path),
      readText: (path: string) => FileTasks.readText(path),
      writeText: (path: string, text: string) =>
        FileTasks.writeText(path, text),
      remove: async (path: string) => {
        await FileTasks.remove(path);
      },
      deno: (args: string[], cwd: string) => {
        runs.push({ tool: "deno", args, cwd });
        return Promise.resolve(0);
      },
      npm: (args: string[], cwd: string) => {
        runs.push({ tool: "npm", args, cwd });
        return Promise.resolve(0);
      },
      denoVersion: () => "2.9.3",
    };
    await FileTasks.createDirectory(`${dir}/sub`, { recursive: false });
    await inDir(`${dir}/sub`, async () => {
      const code = await main(
        ["add", "docker"],
        recordingHost(),
        undefined,
        undefined,
        undefined,
        undefined,
        defaultBuildProbe,
        undefined,
        projectHost,
      );
      assertEquals(code, 0);
    });
    assertEquals(runs.map((r) => [r.tool, ...r.args]), [[
      "npm",
      "install",
      "--ignore-scripts",
      "@zuke/docker@npm:@zuke-build/docker@^1",
    ]]);
    assertEquals(
      await FileTasks.realPath(runs[0].cwd),
      await FileTasks.realPath(dir),
    );
  }, { prefix: "zuke-global-cli-" });
});

test({
  name: "zuke relock keeps a Node project's symlinked package-lock.json a link",
  // Creating a symlink needs privileges Windows runners do not grant.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.writeText(
        `${dir}/${CONFIG_FILE}`,
        '{ "name": "L", "build": "build.ts", "runtime": "node" }\n',
      );
      await FileTasks.writeText(`${dir}/build.ts`, "\n");
      await FileTasks.writeText(`${dir}/package.json`, "{}\n");
      await FileTasks.writeText(
        `${dir}/shared.lock`,
        '{ "lockfileVersion": 3 }\n',
      );
      await FileTasks.symlink("shared.lock", `${dir}/package-lock.json`);
      let exit = 0;
      const projectHost = {
        ...defaultProjectHost,
        // npm writes its lock through the path, as the real one does.
        npm: async (_args: string[], cwd: string) => {
          if (exit === 0) {
            await FileTasks.writeText(`${cwd}/package-lock.json`, "fresh\n");
          }
          return exit;
        },
      };
      const relock = async () => {
        let code = -1;
        await inDir(dir, async () => {
          code = await main(
            ["relock"],
            recordingHost(),
            undefined,
            undefined,
            undefined,
            undefined,
            defaultBuildProbe,
            undefined,
            projectHost,
          );
        });
        return code;
      };
      assertEquals(await relock(), 0);
      const link = await FileTasks.lstat(`${dir}/package-lock.json`);
      assertEquals(link.isSymlink, true);
      assertEquals(await FileTasks.readText(`${dir}/shared.lock`), "fresh\n");
      // A failed npm puts the old text back through the same link.
      exit = 1;
      assertEquals(await relock(), 1);
      assertEquals(
        (await FileTasks.lstat(`${dir}/package-lock.json`)).isSymlink,
        true,
      );
      assertEquals(await FileTasks.readText(`${dir}/shared.lock`), "fresh\n");
    }, { prefix: "zuke-global-cli-" });
  },
});

test({
  name: "zuke relock writes through a symlinked lock, keeping the link",
  denoOnly: "runs deno install, the program zuke relock drives",
  // Creating a symlink needs privileges Windows runners do not grant.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withModuleServer(async (url) => {
      await withTemp(async (dir) => {
        await FileTasks.writeText(`${dir}/${CONFIG_FILE}`, '{ "name": "L" }\n');
        await FileTasks.writeText(`${dir}/deno.json`, "{}\n");
        await FileTasks.writeText(
          `${dir}/zuke.ts`,
          `import { answer } from "${url}";\nconsole.log(answer);\n`,
        );
        await FileTasks.writeText(
          `${dir}/shared.lock`,
          JSON.stringify({
            version: "5",
            specifiers: { "jsr:@zuke/core@^1": "1.66.0" },
          }),
        );
        await FileTasks.symlink(`${dir}/shared.lock`, `${dir}/deno.lock`);
        const projectHost: ProjectHost = {
          ...defaultProjectHost,
          deno: (args, cwd) =>
            defaultProjectHost.deno(
              [...args, `--allow-import=${new URL(url).host}`],
              cwd,
            ),
        };
        await withEnv({ DENO_DIR: `${dir}/.deno-dir` }, async () => {
          await inDir(dir, async () => {
            const host = recordingHost();
            const code = await main(
              ["relock"],
              host,
              undefined,
              undefined,
              undefined,
              undefined,
              defaultBuildProbe,
              undefined,
              projectHost,
            );
            assertEquals(code, 0, host.logs.join("\n"));
          });
        });
        assertEquals(
          (await FileTasks.lstat(`${dir}/deno.lock`)).isSymlink,
          true,
        );
        const shared = await FileTasks.readText(`${dir}/shared.lock`);
        assertEquals(shared.includes(url), true, shared);
        assertEquals(await exists(`${dir}/deno.lock.relock-backup`), false);
      }, { prefix: "zuke-global-cli-" });
    });
  },
});

test("zuke tells a Deno build where Deno support stands once, whichever prints it", async () => {
  // The real probe over a real project, with the spawn stubbed: what is
  // asserted is the CLI's own stderr, before anything runs. The probe is not
  // confined to the temp path as written: from inside it, the working
  // directory reads as its real path (/private/var on macOS).
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/${CONFIG_FILE}`, '{ "name": "S" }\n');
    await FileTasks.writeText(`${dir}/zuke.ts`, scratchBuild());
    await FileTasks.writeText(`${dir}/deno.lock`, "{}");
    const says = async () => {
      const lines: string[] = [];
      await inDir(dir, async () => {
        const { code, out, err } = await capture(() =>
          main(
            ["hello"],
            defaultHost,
            undefined,
            undefined,
            undefined,
            () => Promise.resolve(0),
          )
        );
        assertEquals(code, 0, [...out, ...err].join("\n"));
        lines.push(...out, ...err);
      });
      return lines.filter((l) => l.includes(DENO_SUPPORT_NOTICE)).length;
    };
    // No launcher: the CLI runs Deno itself, so it says it.
    assertEquals(await says(), 1);
    // Windows reports no file mode, so a launcher is never run there.
    if (RuntimeTasks.os() === "windows") return;
    // A launcher from before the notice: the CLI says it for it.
    await FileTasks.writeText(
      `${dir}/zuke`,
      "#!/bin/sh\nexec deno run -A zuke.ts\n",
      (s) => s.mode(0o755),
    );
    assertEquals(await says(), 1);
    // Today's launcher says it itself, so the CLI does not.
    await FileTasks.writeText(
      `${dir}/zuke`,
      launcherBash({ bootstrapDeno: false }),
      (s) => s.mode(0o755),
    );
    assertEquals(await says(), 0);
    // A call a build inherited ZUKE_FORWARDED from runs Deno bare, past the
    // launcher, so the CLI says it.
    await withEnv({ ZUKE_FORWARDED: "1" }, async () => {
      assertEquals(await says(), 1);
    });
  }, { prefix: "zuke-global-cli-" });
});

test("zuke <target> in a Node project with no node anywhere says how to install one", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(
      `${dir}/${CONFIG_FILE}`,
      '{ "name": "N", "build": "build.ts", "runtime": "node" }\n',
    );
    await FileTasks.writeText(`${dir}/build.ts`, "\n");
    await withEnv(
      { PATH: `${dir}/empty`, ZUKE_NODE_HOME: `${dir}/node-home` },
      async () => {
        await inDir(dir, async () => {
          const { code, err } = await capture(() => main(["hello"]));
          assertEquals(code, 1);
          const said = err.join("\n");
          assertEquals(said.includes("this build runs on Node"), true, said);
          assertEquals(said.includes(NODE_INSTALL_DOCS), true, said);
        });
      },
    );
  }, { prefix: "zuke-global-cli-" });
});
