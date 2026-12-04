// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: wrappers for CLIs that ship only on npm resolve their binary
 * from the project's `node_modules/.bin`, driven through a real build and the
 * CLI `main()`. A project that installs such a CLI as a dev dependency has the
 * binary there and nowhere on `PATH`. An explicit `.toolPath(...)` still wins,
 * which is what Zuke's own `release` target relies on: it installs
 * release-please with `installCli` and passes the result in.
 */

import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import {
  Build,
  FileTasks,
  RuntimeTasks,
  target,
} from "../../packages/core/mod.ts";
import { JsrAddSettings, JsrPublishSettings } from "../../packages/jsr/mod.ts";
import {
  ReleasePleaseGithubReleaseSettings,
  ReleasePleaseReleasePrSettings,
} from "../../packages/release-please/mod.ts";
import { runCli } from "./_harness.ts";

/** Anything whose argv can be resolved against a working directory. */
interface Resolvable {
  /** Set the working directory the resolution walks up from. */
  cwd(dir: string): this;
  /** Point at an explicit binary, bypassing resolution. */
  toolPath(path: string): this;
  /** The argv with `node_modules/.bin` resolution applied. */
  resolvedArgv(): string[];
}

/** A subcommand under test: how to make its settings, and its argv. */
interface Subcommand {
  /** Fresh settings for the subcommand. */
  make: () => Resolvable;
  /** The argv it produces after the binary. */
  args: string[];
}

/** One npm-distributed wrapper under test: its binary and two subcommands. */
interface Case {
  /** The binary the wrapper runs. */
  tool: string;
  /** The subcommands the build resolves, in order. */
  subcommands: [Subcommand, Subcommand];
}

const CASES: Case[] = [
  {
    tool: "release-please",
    subcommands: [
      {
        make: () => new ReleasePleaseReleasePrSettings().token("t"),
        args: ["release-pr", "--token", "t"],
      },
      {
        make: () => new ReleasePleaseGithubReleaseSettings().token("t"),
        args: ["github-release", "--token", "t"],
      },
    ],
  },
  {
    tool: "jsr",
    subcommands: [
      {
        make: () => new JsrPublishSettings().dryRun(),
        args: ["publish", "--dry-run"],
      },
      {
        make: () => new JsrAddSettings().packages("@std/assert"),
        args: ["add", "@std/assert"],
      },
    ],
  },
];

/**
 * Plant a `<tool>` shim under `<dir>/node_modules/.bin`, under the name the
 * resolver looks for on this OS (a batch shim on Windows).
 */
async function plantShim(dir: string, tool: string): Promise<void> {
  const name = RuntimeTasks.os() === "windows" ? `${tool}.cmd` : tool;
  await FileTasks.createDirectory(`${dir}/node_modules/.bin`);
  await FileTasks.writeText(`${dir}/node_modules/.bin/${name}`, "");
}

/** Run `fn` in a fresh temp directory, removed afterwards. */
async function withDir(
  tool: string,
  fn: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await FileTasks.makeTempDirectory((s) =>
    s.prefix(`zuke-it-${tool}-`)
  );
  try {
    await fn(dir);
  } finally {
    await FileTasks.remove(dir, { recursive: true });
  }
}

for (const c of CASES) {
  test(`a build resolves ${c.tool} from node_modules/.bin`, async () => {
    await withDir(c.tool, async (dir) => {
      await plantShim(dir, c.tool);
      const seen: string[][] = [];
      class Resolve extends Build {
        resolve = target().executes(() => {
          for (const sub of c.subcommands) {
            seen.push(sub.make().cwd(dir).resolvedArgv());
          }
        });
      }
      const { code, err } = await runCli(Resolve, ["resolve"]);
      assertEquals(code, 0, err);
      const shim = seen[0]?.[0] ?? "";
      assertEquals(shim.includes("node_modules"), true, shim);
      assertEquals(
        seen,
        c.subcommands.map((sub) => [shim, ...sub.args]),
      );
    });
  });

  test(`an explicit toolPath still wins over node_modules/.bin for ${c.tool}`, async () => {
    await withDir(c.tool, async (dir) => {
      await plantShim(dir, c.tool);
      const seen: string[][] = [];
      const [first] = c.subcommands;
      const explicit = `/opt/tools/${c.tool}`;
      class Resolve extends Build {
        resolve = target().executes(() => {
          seen.push(
            first.make().cwd(dir).toolPath(explicit).resolvedArgv(),
          );
        });
      }
      const { code, err } = await runCli(Resolve, ["resolve"]);
      assertEquals(code, 0, err);
      assertEquals(seen, [[explicit, ...first.args]]);
    });
  });
}
