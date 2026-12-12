// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "../../../tests/_assert.ts";
import { BUILD_FILE } from "../src/build_file.ts";
import {
  buildLabel,
  type BuildLocation,
  type BuildProbe,
  buildRunArgs,
  buildRunnerWith,
  defaultBuildProbe,
  defaultBuildRunner,
  locateBuild,
  LOCK_FILE,
  NO_LOCK_NOTICE,
  NODE,
  owesDenoSupportNotice,
  type Ownership,
  runBuild,
  runningNotice,
  UntrustedBuildError,
} from "../src/dispatch.ts";
import { EMBEDDED_ENGINE_ENV } from "../src/embedded_engine.ts";
import { NODE_PIN } from "../src/node_pin.ts";
import { NODE_INSTALL_DOCS, NodeNotFoundError } from "../src/node_path.ts";
import {
  type AbsolutePath,
  absolutePath,
  EnvTasks,
  FileTasks,
  RuntimeTasks,
} from "@zuke/core";
import type { RuntimeSetup } from "../src/runtime_install.ts";
import { writeScript } from "../../../tests/_script.ts";
import { withTemp } from "../../../tests/_temp.ts";
import { withEnv } from "../../../tests/_env.ts";

/** What a fake filesystem knows: which paths exist, and who owns what. */
interface Fixture {
  /** Paths that exist (for `exists`, the `zuke.json`/`deno.lock` probes). */
  present?: string[];
  /** File contents by path, for `readText`; an unlisted path reads as `{}`. */
  texts?: Record<string, string>;
  /** Ownership answers by path; a path not listed reports `null` (absent). */
  owned?: Record<string, Ownership>;
  /** What `uid()` reports (`null`: a platform without user ids). */
  uid?: number | null;
  /** Where `realPath` resolves a link; an unlisted path is its own. */
  links?: Record<string, string>;
  /**
   * What `readLink` reports, by path. Defaults to {@link links}: a link
   * written as one hop straight to where it resolves.
   */
  written?: Record<string, string>;
}

/** A directory or file owned by `uid` with ordinary permissions. */
function ownedBy(uid: number, mode = 0o755): Ownership {
  return { uid, mode };
}

/** A probe over a fake filesystem, recording every ownership question. */
function probe(fixture: Fixture): BuildProbe & { asked: string[] } {
  const present = new Set(fixture.present ?? []);
  const owned = fixture.owned ?? {};
  const asked: string[] = [];
  // Every root has its own build file, except the ones whose zuke.json text
  // the fixture spells out: those are the SDK roots the engine cases describe.
  const sdkRoots = new Set(
    Object.keys(fixture.texts ?? {}).map((p) =>
      p.slice(0, -"/zuke.json".length)
    ),
  );
  const buildFileAt = (path: string): boolean => {
    if (!path.endsWith("/zuke.ts")) return false;
    const root = path.slice(0, -"/zuke.ts".length);
    return present.has(`${root}/zuke.json`) && !sdkRoots.has(root);
  };
  return {
    asked,
    exists: (path) => Promise.resolve(present.has(path) || buildFileAt(path)),
    ownership: (path) => {
      asked.push(path);
      return Promise.resolve(owned[path] ?? null);
    },
    realPath: (path) => Promise.resolve(fixture.links?.[path] ?? path),
    readLink: (path) =>
      Promise.resolve(
        fixture.written?.[path] ?? fixture.links?.[path] ?? null,
      ),
    uid: () => fixture.uid ?? null,
    readText: (path) => Promise.resolve(fixture.texts?.[path] ?? "{}"),
  };
}

/** Run `locateBuild` expecting the gate to refuse, returning the error. */
async function refused(
  cwd: string,
  fixture: Fixture,
): Promise<UntrustedBuildError> {
  try {
    await locateBuild(cwd, probe(fixture));
  } catch (error) {
    if (error instanceof UntrustedBuildError) return error;
    throw error;
  }
  throw new Error("expected the trust gate to refuse");
}

test("locateBuild finds zuke.json in the cwd itself", async () => {
  const found = await locateBuild(
    "/repo",
    probe({ present: ["/repo/zuke.json"] }),
  );
  assertEquals(found, {
    root: "/repo",
    frozen: false,
    build: BUILD_FILE,
    runtime: "deno",
    engine: null,
  });
});

test("locateBuild reads the runtime from zuke.json, and refuses one it does not know", async () => {
  // A Node project: its build file is present, so no engine runs it.
  const node = probe({
    present: ["/n/zuke.json", "/n/build.ts"],
    texts: { "/n/zuke.json": '{"build":"build.ts","runtime":"node"}' },
  });
  assertEquals((await locateBuild("/n", node))?.runtime, "node");
  const bun = probe({
    present: ["/b/zuke.json"],
    texts: { "/b/zuke.json": '{"runtime":"bun"}' },
  });
  await assertRejects(() => locateBuild("/b", bun), Error, "'runtime'");
});

test("locateBuild walks up to the nearest ancestor holding zuke.json", async () => {
  // Two nested projects: the nearest one wins, so a monorepo's package-level
  // build is picked over the workspace root's.
  const found = await locateBuild(
    "/mono/packages/app/src/deep",
    probe({ present: ["/mono/zuke.json", "/mono/packages/app/zuke.json"] }),
  );
  assertEquals(found?.root, "/mono/packages/app");
});

test("locateBuild reports a lockfile beside the config as frozen", async () => {
  const found = await locateBuild(
    "/repo/src",
    probe({ present: ["/repo/zuke.json", "/repo/deno.lock"] }),
  );
  assertEquals(found, {
    root: "/repo",
    frozen: true,
    build: BUILD_FILE,
    runtime: "deno",
    engine: null,
  });
  // A lockfile elsewhere on the walk does not count: only the root's does.
  const elsewhere = await locateBuild(
    "/repo/src",
    probe({ present: ["/repo/zuke.json", "/repo/src/deno.lock"] }),
  );
  assertEquals(elsewhere?.frozen, false);
});

test("locateBuild returns null when no ancestor has zuke.json", async () => {
  assertEquals(await locateBuild("/a/b/c", probe({})), null);
  // The filesystem root is probed too, then the walk stops.
  const probed: string[] = [];
  const found = await locateBuild("/a/b", {
    exists: (path) => {
      probed.push(path);
      return Promise.resolve(false);
    },
    ownership: () => Promise.resolve(null),
    realPath: (path) => Promise.resolve(path),
    readLink: () => Promise.resolve(null),
    uid: () => null,
    readText: () => Promise.resolve("{}"),
  });
  assertEquals(found, null);
  assertEquals(probed, ["/a/b/zuke.json", "/a/zuke.json", "/zuke.json"]);
});

test("locateBuild accepts a Windows drive path", async () => {
  const found = await locateBuild(
    "C:\\work\\repo\\src",
    probe({ present: ["C:/work/repo/zuke.json"] }),
  );
  assertEquals(found?.root, "C:/work/repo");
  assertEquals(await locateBuild("C:\\other", probe({})), null);
});

test("the trust gate accepts a root the current user owns", async () => {
  const found = await locateBuild(
    "/home/me/app/src",
    probe({
      present: ["/home/me/app/zuke.json"],
      owned: { "/home/me/app": ownedBy(1000) },
      uid: 1000,
    }),
  );
  assertEquals(found, {
    root: "/home/me/app",
    frozen: false,
    build: BUILD_FILE,
    runtime: "deno",
    engine: null,
  });
});

test("the trust gate does not judge the root a launcher started zuke in, and only that root", async () => {
  // A container job runs as root over a checkout another uid owns: the
  // launcher run there names the project, as git's safe.directory would.
  const fixture: Fixture = {
    present: ["/work/app/zuke.json"],
    texts: { "/work/app/zuke.json": '{"engine": "1.3.0"}' },
    owned: {
      "/work/app": ownedBy(1001),
      "/work/app/zuke.json": ownedBy(1001, 0o644),
    },
    uid: 0,
  };
  const found = await locateBuild("/work/app/src", probe(fixture), "/work/app");
  assertEquals(found, {
    root: "/work/app",
    frozen: false,
    build: BUILD_FILE,
    runtime: "deno",
    engine: "1.3.0",
  });
  // Another root, or none named, is judged as ever.
  for (const vouched of ["/work", undefined]) {
    let refusal: unknown;
    try {
      await locateBuild("/work/app", probe(fixture), vouched);
    } catch (error) {
      refusal = error;
    }
    assertEquals(refusal instanceof UntrustedBuildError, true);
  }
});

test("the trust gate refuses a root owned by another user", async () => {
  // A `zuke.json` planted by another local user in a shared parent (`/tmp`)
  // must not have `zuke ci` below it run their `zuke.ts` with -A.
  const error = await refused("/tmp/scratch", {
    present: ["/tmp/zuke.json"],
    owned: { "/tmp": ownedBy(0, 0o1777) },
    uid: 1000,
  });
  assertEquals(error.name, "UntrustedBuildError");
  assertEquals(error.root, "/tmp");
  assertEquals(
    error.reason,
    "the directory is owned by user 0, not you (1000)",
  );
  assertEquals(
    error.message.includes("refusing to run the build at /tmp"),
    true,
  );
  // The advice is prose: never a rendered shell line built from a path the
  // filesystem chose, and never the forwarded arguments.
  assertEquals(error.message.includes("cd "), false);
  // Nor does it send the person to a launcher: the global command never runs one.
  assertEquals(error.message.includes("./zuke"), false);
  assertEquals(error.message.includes("run zuke again"), true);
});

test("the trust gate refuses a world-writable root even when the user owns it", async () => {
  // Ownership alone is not enough: anyone can plant files in a 777 directory.
  const error = await refused("/home/me/open", {
    present: ["/home/me/open/zuke.json"],
    owned: { "/home/me/open": ownedBy(1000, 0o777) },
    uid: 1000,
  });
  assertEquals(error.reason, "the directory is writable by everyone");
  // Group-writable is the user's own arrangement and passes.
  const found = await locateBuild(
    "/home/me/shared",
    probe({
      present: ["/home/me/shared/zuke.json"],
      owned: { "/home/me/shared": ownedBy(1000, 0o775) },
      uid: 1000,
    }),
  );
  assertEquals(found?.root, "/home/me/shared");
});

test("the trust gate refuses an ancestor file Deno or npm would read that another user owns", async () => {
  // Deno discovers deno.json / package.json above the root, and an import
  // map planted there rewrites what zuke.ts imports — the sibling of the
  // planted-zuke.json attack, closed the same way. npm installs a workspace's
  // member from the lockfile and config at the workspace's top.
  for (
    const name of [
      "deno.json",
      "deno.jsonc",
      "package.json",
      "package-lock.json",
      ".npmrc",
    ]
  ) {
    const error = await refused("/tmp/proj/src", {
      present: ["/tmp/proj/zuke.json"],
      owned: {
        "/tmp/proj": ownedBy(1000),
        [`/tmp/${name}`]: ownedBy(0, 0o644),
      },
      uid: 1000,
    });
    assertEquals(error.root, "/tmp/proj");
    assertEquals(
      error.reason,
      `/tmp/${name} is owned by user 0, not you (1000)`,
    );
  }
});

test("the trust gate refuses a package-lock.json or .npmrc someone else owns", async () => {
  // Both decide what is installed into the build before it runs.
  for (const name of ["package-lock.json", ".npmrc"]) {
    const error = await assertRejects(
      () =>
        locateBuild(
          "/repo",
          probe({
            present: ["/repo/zuke.json"],
            owned: { "/repo": ownedBy(501), [`/repo/${name}`]: ownedBy(0) },
            uid: 501,
          }),
        ),
      UntrustedBuildError,
    );
    assertStringIncludes(error.message, `/repo/${name} is owned by user 0`);
  }
});

test("the trust gate accepts ancestor config files the user owns, and asks only above the root", async () => {
  const fake = probe({
    present: ["/home/me/mono/app/zuke.json"],
    owned: {
      "/home/me/mono/app": ownedBy(1000),
      "/home/me/mono/deno.json": ownedBy(1000, 0o644),
      "/home/me/package.json": ownedBy(1000, 0o644),
    },
    uid: 1000,
  });
  const found = await locateBuild("/home/me/mono/app/src", fake);
  assertEquals(found?.root, "/home/me/mono/app");
  // The root is judged first, then the files in it that decide what runs,
  // then the config files of every ancestor up to the filesystem root —
  // never the subdirectories walked through — and and no launcher is asked about.
  assertEquals(fake.asked, [
    "/home/me/mono/app",
    "/home/me/mono/app/zuke.json",
    "/home/me/mono/app/zuke.ts",
    "/home/me/mono/app/deno.lock",
    "/home/me/mono/app/deno.json",
    "/home/me/mono/app/deno.jsonc",
    "/home/me/mono/app/package.json",
    "/home/me/mono/app/package-lock.json",
    "/home/me/mono/app/.npmrc",
    "/home/me/mono/deno.json",
    "/home/me/mono/deno.jsonc",
    "/home/me/mono/package.json",
    "/home/me/mono/package-lock.json",
    "/home/me/mono/.npmrc",
    "/home/me/deno.json",
    "/home/me/deno.jsonc",
    "/home/me/package.json",
    "/home/me/package-lock.json",
    "/home/me/.npmrc",
    "/home/deno.json",
    "/home/deno.jsonc",
    "/home/package.json",
    "/home/package-lock.json",
    "/home/.npmrc",
    "/deno.json",
    "/deno.jsonc",
    "/package.json",
    "/package-lock.json",
    "/.npmrc",
  ]);
});

test("the trust gate refuses a build file in the root that another user owns", async () => {
  // A `chown` of the directory alone passes the directory check; the files
  // that decide what runs must be the user's too.
  for (
    const name of ["zuke.json", "zuke.ts", "deno.lock", "deno.json"]
  ) {
    const error = await refused("/home/me/app", {
      present: ["/home/me/app/zuke.json"],
      owned: {
        "/home/me/app": ownedBy(1000),
        [`/home/me/app/${name}`]: ownedBy(0, 0o644),
      },
      uid: 1000,
    });
    assertEquals(
      error.reason,
      `/home/me/app/${name} is owned by user 0, not you (1000)`,
    );
  }
});

test("the trust gate is inert where ownership cannot be compared", async () => {
  // Windows: no user id at all — nothing is ever asked about ownership.
  const noUid = probe({
    present: ["/repo/zuke.json"],
    owned: { "/repo": ownedBy(7) },
    uid: null,
  });
  assertEquals((await locateBuild("/repo", noUid))?.root, "/repo");
  assertEquals(noUid.asked, []);
  // A filesystem that reports no owner or mode for the entries: not judged
  // on what it cannot report.
  const noOwner = probe({
    present: ["/repo/zuke.json"],
    owned: {
      "/repo": { uid: null, mode: null },
      "/deno.json": { uid: null, mode: null },
    },
    uid: 1000,
  });
  assertEquals((await locateBuild("/repo", noOwner))?.root, "/repo");
});

test("buildRunArgs: --frozen only with a lockfile", () => {
  assertEquals(
    buildRunArgs(
      {
        root: "/repo",
        frozen: true,
        build: BUILD_FILE,
        runtime: "deno",
        engine: null,
      },
      [
        "ci",
        "--parallel",
      ],
    ),
    ["run", "-A", "--frozen", BUILD_FILE, "ci", "--parallel"],
  );
  assertEquals(
    buildRunArgs(
      {
        root: "/repo",
        frozen: false,
        build: BUILD_FILE,
        runtime: "deno",
        engine: null,
      },
      [
        "--list",
        "--json",
      ],
    ),
    ["run", "-A", BUILD_FILE, "--list", "--json"],
  );
  // The argument list is forwarded verbatim — nothing is parsed or reordered,
  // so the build's own CLI sees exactly what the user typed.
  assertEquals(
    buildRunArgs(
      {
        root: "/repo",
        frozen: false,
        build: BUILD_FILE,
        runtime: "deno",
        engine: null,
      },
      [],
    ),
    ["run", "-A", BUILD_FILE],
  );
});

/** A regular file's mode with the given permission bits. */
function fileMode(permissions: number): number {
  return 0o100000 | permissions;
}

test("the trust gate refuses a root file writable by everyone", async () => {
  const error = await refused("/repo", {
    present: ["/repo/zuke.json"],
    owned: { "/repo/zuke.ts": ownedBy(1000, fileMode(0o777)) },
    uid: 1000,
  });
  assertEquals(error.reason, "/repo/zuke.ts is writable by everyone");
});

test("runBuild runs Deno with the build's argv, --frozen only with a lockfile", async () => {
  const calls: Array<[string, string[], string | undefined]> = [];
  const runner = (root: string, args: string[], program?: string) => {
    calls.push([root, args, program]);
    return Promise.resolve(3);
  };
  const location: BuildLocation = {
    root: "/repo",
    frozen: true,
    build: BUILD_FILE,
    runtime: "deno",
    engine: null,
  };
  assertEquals(await runBuild(runner, location, ["ci"]), 3);
  await runBuild(runner, { ...location, frozen: false }, ["ci"]);
  assertEquals(calls, [
    ["/repo", ["run", "-A", "--frozen", BUILD_FILE, "ci"], undefined],
    ["/repo", ["run", "-A", BUILD_FILE, "ci"], undefined],
  ]);
});

/** A binary's engine at 1.3.0, serving any 1.x pin up to it. */
const EMBEDDED = {
  version: "1.3.0",
  program: "/opt/zuke",
  serves: (pin: string) => pin.startsWith("1.") && pin <= "1.3.0",
};

test("runBuild runs a hosted build the binary's engine serves on the binary itself", async () => {
  const calls: Array<
    [string, string[], string | undefined, Record<string, string> | undefined]
  > = [];
  const runner = (
    root: string,
    args: string[],
    program?: string,
    env?: Readonly<Record<string, string>>,
  ) => {
    calls.push([
      root,
      args,
      program,
      env === undefined ? undefined : { ...env },
    ]);
    return Promise.resolve(4);
  };
  const hosted: Omit<BuildLocation, "engine"> = {
    root: "/py",
    frozen: true,
    build: BUILD_FILE,
    runtime: "deno",
  };
  assertEquals(
    await runBuild(
      runner,
      { ...hosted, engine: "1.2.0" },
      ["ci"],
      { ZUKE_PLAIN: "1" },
      EMBEDDED,
    ),
    4,
  );
  // A zuke.ts build goes the way it always did.
  await runBuild(
    runner,
    {
      root: "/ts",
      frozen: false,
      build: BUILD_FILE,
      runtime: "deno",
      engine: null,
    },
    ["ci"],
    undefined,
    EMBEDDED,
  );
  assertEquals(calls, [
    ["/py", ["ci"], "/opt/zuke", {
      ZUKE_PLAIN: "1",
      [EMBEDDED_ENGINE_ENV]: "1",
    }],
    ["/ts", ["run", "-A", BUILD_FILE, "ci"], undefined, undefined],
  ]);
});

test("the binary never falls back to Deno for a hosted build it cannot serve", async () => {
  const runner = () => Promise.reject(new Error("nothing may run"));
  const unserved: BuildLocation = {
    root: "/py",
    frozen: true,
    build: BUILD_FILE,
    runtime: "deno",
    engine: "2.0.0",
  };
  // The binary and a Deno-installed zuke both run on Deno, whatever runs this.
  const refusal = "zuke: this zuke's built-in @zuke/engine 1.3.0 cannot run " +
    "zuke.json's 2.0.0. Install a zuke release that carries it " +
    "(https://github.com/zuke-build/zuke/blob/master/docs/install.md; brew " +
    "upgrade zuke for Homebrew), or move the project with " +
    "`zuke upgrade --engine`.";
  await assertRejects(
    () => runBuild(runner, unserved, ["ci"], undefined, EMBEDDED, "deno"),
    Error,
    refusal,
  );
  // A Deno-installed zuke carries no engine, so its user is on Deno already.
  const calls: string[][] = [];
  await runBuild(
    (_root, args) => {
      calls.push(args);
      return Promise.resolve(0);
    },
    unserved,
    ["ci"],
    undefined,
    undefined,
    "deno",
  );
  assertEquals(calls, [[
    "run",
    "-A",
    "--lock=deno.lock",
    "--frozen",
    "jsr:@zuke/engine@2.0.0",
    "ci",
  ]]);
});

test("the binary's engine is named in the running notice and the build label", () => {
  const hosted: BuildLocation = {
    root: "/home/me/app",
    frozen: false,
    build: BUILD_FILE,
    runtime: "deno",
    engine: "1.2.0",
  };
  assertEquals(
    runningNotice(hosted, EMBEDDED),
    "zuke: running /home/me/app/zuke.json with the built-in @zuke/engine 1.3.0",
  );
  // The label --version and --help give it says the same.
  assertEquals(
    buildLabel(hosted, EMBEDDED),
    "/home/me/app/zuke.json, on the built-in @zuke/engine 1.3.0",
  );
  assertEquals(
    buildLabel({ ...hosted, engine: "2.0.0" }, EMBEDDED),
    "/home/me/app/zuke.json, on @zuke/engine 2.0.0",
  );
});

test("the running notice names the build file at the root, or the engine release", () => {
  assertEquals(
    runningNotice({
      root: "/home/me/app",
      frozen: false,
      build: BUILD_FILE,
      runtime: "deno",
      engine: null,
    }),
    "zuke: running /home/me/app/zuke.ts",
  );
  assertEquals(
    runningNotice({
      root: "/home/me/app",
      frozen: false,
      build: BUILD_FILE,
      runtime: "deno",
      engine: "1.2.3",
    }),
    "zuke: running /home/me/app/zuke.json with jsr:@zuke/engine@1.2.3",
  );
});

test("a root without zuke.ts runs the engine release its zuke.json names", async () => {
  const sdk = {
    present: ["/app/zuke.json"],
    texts: {
      "/app/zuke.json":
        '{ "sdk": { "command": ["python3"] }, "engine": "1.2.3" }',
    },
  };
  const location = await locateBuild("/app/src", probe(sdk));
  assertEquals(location, {
    root: "/app",
    frozen: false,
    build: BUILD_FILE,
    runtime: "deno",
    engine: "1.2.3",
  });
  if (location === null) throw new Error("unreachable");
  assertEquals(buildRunArgs(location, ["--list"]), [
    "run",
    "-A",
    "jsr:@zuke/engine@1.2.3",
    "--list",
  ]);
  // Deno finds a lock only beside a config, so the engine route names it.
  assertEquals(
    buildRunArgs({ ...location, frozen: true }, ["ci"]),
    [
      "run",
      "-A",
      "--lock=deno.lock",
      "--frozen",
      "jsr:@zuke/engine@1.2.3",
      "ci",
    ],
  );
  await assertRejects(
    () =>
      locateBuild(
        "/app",
        probe({
          present: ["/app/zuke.json"],
          texts: { "/app/zuke.json": '{ "engine": "^1" }' },
        }),
      ),
    Error,
    "zuke: zuke.json names 'engine': '^1', which is not an exact version like 1.2.3",
  );
  // A root with its own build file never reads the field.
  const own = await locateBuild(
    "/repo",
    probe({ present: ["/repo/zuke.json"] }),
  );
  assertEquals(own?.engine, null);
});

test("a root without zuke.ts and without an engine version is refused, and bad JSON is named", async () => {
  // Nothing could run it: not the binary, and never Deno for a hosted build.
  for (
    const text of ['{ "sdk": { "command": ["python3"] } }', '{ "engine": "" }']
  ) {
    await assertRejects(
      () =>
        locateBuild(
          "/app",
          probe({
            present: ["/app/zuke.json"],
            texts: { "/app/zuke.json": text },
          }),
        ),
      Error,
      "zuke: /app has no zuke.ts, and its zuke.json names no 'engine' " +
        "release to run its 'sdk' build with",
    );
  }
  await assertRejects(
    () =>
      locateBuild(
        "/app",
        probe({
          present: ["/app/zuke.json"],
          texts: { "/app/zuke.json": "{ nope" },
        }),
      ),
    Error,
    "zuke: /app/zuke.json is not valid JSON",
  );
});

test("the no-lock notice names the lockfile", () => {
  assertEquals(NO_LOCK_NOTICE.includes(LOCK_FILE), true);
});

test("defaultBuildProbe answers from the real filesystem", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/zuke.json`, "{}\n");
    assertEquals(await defaultBuildProbe.exists(`${dir}/zuke.json`), true);
    assertEquals(await defaultBuildProbe.readText(`${dir}/zuke.json`), "{}\n");
    assertEquals(await defaultBuildProbe.exists(`${dir}/deno.lock`), false);
    // A directory this process just created is owned by this process's user
    // — or both sides are null where the platform has no ownership (Windows),
    // which is exactly the pairing the gate treats as inert.
    const own = await defaultBuildProbe.ownership(dir);
    assertEquals(own?.uid, defaultBuildProbe.uid());
    assertEquals(own?.mode === null || typeof own?.mode === "number", true);
    // Nothing there: null, not a throw — an absent ancestor config is normal.
    assertEquals(await defaultBuildProbe.ownership(`${dir}/deno.json`), null);
    assertEquals(
      await defaultBuildProbe.realPath(dir),
      await FileTasks.realPath(dir),
    );
  }, { prefix: "zuke-dispatch-" });
});

test({
  name:
    "defaultBuildRunner runs the given deno argv from the root and returns its code",
  denoOnly:
    "runs a script with deno run, the program defaultBuildRunner starts for a Deno build",
  fn: async () => {
    await withTemp(async (dir) => {
      // A self-contained script proves the runner's contract without a build:
      // it runs from `dir` (the cwd it reports) and exits with the code we set.
      await FileTasks.writeText(
        `${dir}/${BUILD_FILE}`,
        "await Deno.writeTextFile('probe.txt', Deno.cwd());\nDeno.exit(7);\n",
      );
      const code = await defaultBuildRunner(dir, ["run", "-A", BUILD_FILE]);
      assertEquals(code, 7);
      // The script's relative write landed in the root, i.e. cwd was `dir`.
      const seen = await FileTasks.readText(`${dir}/probe.txt`);
      assertEquals(
        await FileTasks.realPath(seen),
        await FileTasks.realPath(dir),
      );
    }, { prefix: "zuke-dispatch-" });
  },
});

test({
  name: "defaultBuildRunner runs a program from the root with the args",
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      await writeScript(
        `${dir}/engine`,
        `pwd > probe.txt\nprintf '%s\\n' "$@" >> probe.txt\nexit 5`,
      );
      const code = await defaultBuildRunner(
        dir,
        ["ci", "--parallel"],
        `${dir}/engine`,
      );
      assertEquals(code, 5);
      const [cwd, ...args] = (await FileTasks.readText(`${dir}/probe.txt`))
        .trimEnd().split("\n");
      assertEquals(
        await FileTasks.realPath(cwd),
        await FileTasks.realPath(dir),
      );
      assertEquals(args, ["ci", "--parallel"]);
    }, { prefix: "zuke-dispatch-" });
  },
});

/** A {@link RuntimeSetup} that records what it was asked and answers as told. */
function fakeSetup(
  answers: {
    interactive?: boolean;
    yes?: boolean;
    installNode?: (root: AbsolutePath) => Promise<void>;
  } = {},
): RuntimeSetup & {
  notices: string[];
  questions: string[];
  installs: string[];
} {
  const record = {
    notices: [] as string[],
    questions: [] as string[],
    installs: [] as string[],
  };
  return {
    ...record,
    interactive: () => answers.interactive ?? true,
    confirm: (question) => {
      record.questions.push(question);
      return answers.yes ?? true;
    },
    notice: (line) => record.notices.push(line),
    installNode: async (root) => {
      record.installs.push(root.path);
      await answers.installNode?.(root);
    },
    installDeno: (bin) => {
      record.installs.push(bin.path);
      return Promise.resolve();
    },
    installUv: () => Promise.reject(new Error("no uv here")),
  };
}

/** Write a `node` stand-in that records its argv and exits 3, into `root/v<pin>/bin`. */
async function installStandIn(root: AbsolutePath): Promise<void> {
  const bin = root(`v${NODE_PIN.version}`, "bin");
  await FileTasks.createDirectory(bin.path);
  await writeScript(
    bin("node").path,
    `printf '%s\\n' "$@" > probe.txt\nexit 3`,
  );
}

test({
  name:
    "buildRunnerWith installs the pinned Node when PATH has none, then runs the build with it",
  // The stand-in Node is a shell script, which Windows cannot run by path.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      const setup = fakeSetup({ installNode: installStandIn });
      await withEnv(
        { PATH: `${dir}/empty`, ZUKE_NODE_HOME: `${dir}/node-home` },
        async () => {
          assertEquals(
            await buildRunnerWith(setup)(dir, [BUILD_FILE, "ci"], NODE),
            3,
          );
        },
      );
      assertEquals(setup.installs, [`${dir}/node-home`]);
      assertEquals(setup.questions.length, 1);
      assertEquals(
        (await FileTasks.readText(`${dir}/probe.txt`)).trimEnd().split("\n"),
        [BUILD_FILE, "ci"],
      );
    }, { prefix: "zuke-dispatch-" });
  },
});

test({
  name:
    "buildRunnerWith runs a Node build with the pinned Node already installed, without asking",
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      await installStandIn(absolutePath(`${dir}/node-home`));
      const setup = fakeSetup({ yes: false });
      await withEnv(
        { PATH: `${dir}/empty`, ZUKE_NODE_HOME: `${dir}/node-home` },
        async () => {
          assertEquals(
            await buildRunnerWith(setup)(dir, [BUILD_FILE], NODE),
            3,
          );
        },
      );
      assertEquals(setup.installs, []);
      assertEquals(setup.questions, []);
    }, { prefix: "zuke-dispatch-" });
  },
});

test({
  name:
    "buildRunnerWith installs a Node build's dependencies first, and runs no build when npm fails",
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      const home = absolutePath(`${dir}/node-home`);
      await installStandIn(home);
      const npm = home(`v${NODE_PIN.version}`, "bin", "npm").path;
      const writeNpm = (code: number) =>
        writeScript(npm, `echo "$@" >> npm.txt\nexit ${code}`);
      await FileTasks.writeText(`${dir}/package.json`, "{}");
      await FileTasks.writeText(`${dir}/package-lock.json`, "{}");
      const setup = fakeSetup();
      const run = () => buildRunnerWith(setup)(dir, [BUILD_FILE], NODE);
      await withEnv(
        { PATH: `${dir}/empty`, ZUKE_NODE_HOME: home.path },
        async () => {
          await writeNpm(8);
          assertEquals(await run(), 8);
          assertEquals(await FileTasks.exists(`${dir}/probe.txt`), false);
          await writeNpm(0);
          assertEquals(await run(), 3);
          assertEquals(await run(), 3);
        },
      );
      assertEquals(
        await FileTasks.readText(`${dir}/npm.txt`),
        "ci --ignore-scripts\nci --ignore-scripts\n",
      );
      assertStringIncludes(setup.notices.join("\n"), "the build was not run");
    }, { prefix: "zuke-dispatch-" });
  },
});

test({
  name:
    "buildRunnerWith asks a Node build for --help or --version without installing or waiting for the install lock",
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      const home = absolutePath(`${dir}/node-home`);
      await installStandIn(home);
      await FileTasks.writeText(`${dir}/package.json`, "{}");
      await FileTasks.writeText(`${dir}/package-lock.json`, "{}");
      await FileTasks.createDirectory(`${dir}/.zuke`);
      await FileTasks.writeText(`${dir}/.zuke/install.lock`, "1\n");
      await withEnv(
        { PATH: `${dir}/empty`, ZUKE_NODE_HOME: home.path },
        async () => {
          for (const flag of ["--help", "--version"]) {
            const setup = fakeSetup();
            assertEquals(
              await runBuild(
                buildRunnerWith(setup),
                {
                  root: dir,
                  build: BUILD_FILE,
                  runtime: "node",
                  frozen: false,
                  engine: null,
                },
                [flag],
              ),
              3,
            );
            // The stand-in fails, as a build with nothing installed does.
            assertEquals(setup.notices.length, 1);
            assertStringIncludes(setup.notices[0], "dependencies are missing");
          }
        },
      );
    }, { prefix: "zuke-dispatch-" });
  },
});

test("buildRunnerWith says how to install Node when the person declines the install", async () => {
  await withTemp(async (dir) => {
    const setup = fakeSetup({ yes: false });
    await withEnv(
      { PATH: `${dir}/empty`, ZUKE_NODE_HOME: `${dir}/node-home` },
      async () => {
        await assertRejects(
          () => buildRunnerWith(setup)(dir, [BUILD_FILE], NODE),
          NodeNotFoundError,
          NODE_INSTALL_DOCS,
        );
      },
    );
    assertEquals(setup.installs, []);
  }, { prefix: "zuke-dispatch-" });
});

test({
  name:
    "defaultBuildRunner gives the child a PATH even when the parent has none",
  denoOnly:
    "runs a script with deno run, the program defaultBuildRunner starts for a Deno build",
  fn: async () => {
    const inherited = EnvTasks.get("PATH");
    try {
      EnvTasks.delete("PATH");
      await withTemp(async (dir) => {
        await FileTasks.writeText(
          `${dir}/${BUILD_FILE}`,
          "await Deno.writeTextFile('path.txt', Deno.env.get('PATH') ?? '');\n",
        );
        assertEquals(
          await defaultBuildRunner(dir, ["run", "-A", BUILD_FILE]),
          0,
        );
        const path = await FileTasks.readText(`${dir}/path.txt`);
        // Just the running Deno's directory. Deno 2.9 and later put their own
        // node_compat_bin first in every process they run, so that entry is
        // Deno's, not the runner's.
        const separator = RuntimeTasks.os() === "windows" ? ";" : ":";
        const entries = path.split(separator)
          .filter((entry) => !/node_compat_bin$/.test(entry));
        assertEquals(entries.length, 1, path);
        assertEquals(entries[0].length > 0, true);
      }, { prefix: "zuke-dispatch-" });
    } finally {
      if (inherited !== undefined) EnvTasks.set("PATH", inherited);
    }
  },
});

test({
  name: "defaultBuildRunner puts the running Deno first on the child's PATH",
  denoOnly:
    "runs a script with deno run, the program defaultBuildRunner starts for a Deno build",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.writeText(
        `${dir}/${BUILD_FILE}`,
        "await Deno.writeTextFile('path.txt', Deno.env.get('PATH') ?? '');\n",
      );
      assertEquals(await defaultBuildRunner(dir, ["run", "-A", BUILD_FILE]), 0);
      const path = await FileTasks.readText(`${dir}/path.txt`);
      const separator = RuntimeTasks.os() === "windows" ? ";" : ":";
      const [first, ...rest] = path.split(separator);
      const binDir = RuntimeTasks.execPath().replaceAll("\\", "/").replace(
        /\/[^/]+$/,
        "",
      );
      assertEquals(first, binDir);
      // The inherited PATH follows, so nothing the user had is lost.
      const inherited = EnvTasks.get("PATH") ?? "";
      assertEquals(rest.join(separator), inherited);
    }, { prefix: "zuke-dispatch-" });
  },
});

test("runBuild hands an env to the runner on the Deno path", async () => {
  const seen: Array<Readonly<Record<string, string>> | undefined> = [];
  const runner = (
    _root: string,
    _args: string[],
    _program?: string,
    env?: Readonly<Record<string, string>>,
  ) => {
    seen.push(env);
    return Promise.resolve(0);
  };
  const env = { ZUKE_PLAIN: "1" };
  const location: BuildLocation = {
    root: "/r",
    frozen: false,
    build: BUILD_FILE,
    runtime: "deno",
    engine: null,
  };
  await runBuild(runner, location, ["--help"], env);
  await runBuild(runner, location, ["--help"]);
  assertEquals(seen, [env, undefined]);
});

test("a root whose zuke.json names its build file runs that file", async () => {
  const found = await locateBuild(
    "/repo/src",
    probe({
      present: ["/repo/zuke.json", "/repo/build.ts"],
      texts: { "/repo/zuke.json": '{ "name": "Acme", "build": "build.ts" }' },
    }),
  );
  if (found === null) throw new Error("expected a location");
  assertEquals(found.build, "build.ts");
  assertEquals(found.engine, null);
  assertEquals(buildRunArgs(found, ["ci"]), ["run", "-A", "build.ts", "ci"]);
  assertEquals(buildLabel(found), "/repo/build.ts");
  assertEquals(runningNotice(found), "zuke: running /repo/build.ts");
});

test("a zuke.json that is not JSON still means zuke.ts beside it", async () => {
  // The file's presence alone marked a project before the build field.
  const found = await locateBuild(
    "/repo",
    probe({
      present: ["/repo/zuke.json", "/repo/zuke.ts"],
      texts: { "/repo/zuke.json": "" },
    }),
  );
  assertEquals(found?.build, BUILD_FILE);
  assertEquals(found?.engine, null);
});

test("a build name that is not a plain file name is refused before anything runs", async () => {
  for (const name of ["-A.ts", "../evil.ts", "a b.ts", "build.py"]) {
    await assertRejects(
      () =>
        locateBuild(
          "/repo",
          probe({
            present: ["/repo/zuke.json"],
            texts: { "/repo/zuke.json": JSON.stringify({ build: name }) },
          }),
        ),
      Error,
      "not a plain TypeScript file name",
    );
  }
});

test("the trust gate judges the build file zuke.json names", async () => {
  const fixture = {
    present: ["/home/me/app/zuke.json", "/home/me/app/build.ts"],
    texts: { "/home/me/app/zuke.json": '{ "build": "build.ts" }' },
    uid: 1000,
  };
  const error = await refused("/home/me/app", {
    ...fixture,
    owned: {
      "/home/me/app": ownedBy(1000),
      "/home/me/app/build.ts": ownedBy(0, 0o644),
    },
  });
  assertEquals(
    error.reason,
    "/home/me/app/build.ts is owned by user 0, not you (1000)",
  );
  // zuke.ts is judged beside the named file, so one someone else owns is
  // refused as it always was.
  const stale = await refused("/home/me/app", {
    ...fixture,
    owned: {
      "/home/me/app": ownedBy(1000),
      "/home/me/app/build.ts": ownedBy(1000, 0o644),
      "/home/me/app/zuke.ts": ownedBy(0, 0o644),
    },
  });
  assertEquals(
    stale.reason,
    "/home/me/app/zuke.ts is owned by user 0, not you (1000)",
  );
  // The root a script vouched for is not judged, its build file included.
  const fake = probe({
    ...fixture,
    owned: { "/home/me/app/build.ts": ownedBy(0, 0o644) },
  });
  const found = await locateBuild("/home/me/app", fake, "/home/me/app");
  assertEquals(found?.build, "build.ts");
  assertEquals(fake.asked, []);
});

test("a root missing the build file it names, with no engine, says which file", async () => {
  await assertRejects(
    () =>
      locateBuild(
        "/repo",
        probe({
          present: ["/repo/zuke.json"],
          texts: { "/repo/zuke.json": '{ "build": "build.ts" }' },
        }),
      ),
    Error,
    "/repo has no build.ts",
  );
});

test("runBuild on Node refuses a hosted build, rather than ask for Deno", async () => {
  const calls: string[][] = [];
  const runner = (_root: string, args: string[], program?: string) => {
    calls.push(program === undefined ? args : [program, ...args]);
    return Promise.resolve(0);
  };
  const hosted: BuildLocation = {
    root: "/repo",
    frozen: true,
    build: BUILD_FILE,
    runtime: "deno",
    engine: "1.2.0",
  };
  const err = await assertRejects(() =>
    runBuild(runner, hosted, ["ci"], undefined, undefined, "node")
  );
  assertStringIncludes(err.message, "runs on Node");
  assertStringIncludes(err.message, "Install the zuke binary");
  assertEquals(err.message.includes("./zuke"), false);
  // A build file still runs as before.
  await runBuild(
    runner,
    { ...hosted, engine: null },
    ["ci"],
    undefined,
    undefined,
    "node",
  );
  assertEquals(calls, [["run", "-A", "--frozen", BUILD_FILE, "ci"]]);
});

test("runBuild runs a build file on Node as node <build>, unless an engine runs it", async () => {
  const calls: Array<[string[], string | undefined]> = [];
  const runner = (_root: string, args: string[], program?: string) => {
    calls.push([args, program]);
    return Promise.resolve(0);
  };
  const node: BuildLocation = {
    root: "/n",
    frozen: true,
    build: "build.ts",
    runtime: "node",
    engine: null,
  };
  await runBuild(runner, node, ["ci"]);
  // A build another SDK hosts is the engine's, whatever the field says.
  await runBuild(runner, { ...node, engine: "1.2.0" }, ["ci"], undefined, {
    ...EMBEDDED,
    serves: () => true,
  });
  assertEquals(calls, [
    [["build.ts", "ci"], "node"],
    [["ci"], "/opt/zuke"],
  ]);
});

test("owesDenoSupportNotice: a build file on Deno, and nothing else", () => {
  const deno: BuildLocation = {
    root: "/d",
    frozen: true,
    build: "zuke.ts",
    runtime: "deno",
    engine: null,
  };
  assertEquals(owesDenoSupportNotice(deno), true);
  assertEquals(owesDenoSupportNotice({ ...deno, runtime: "node" }), false);
  assertEquals(owesDenoSupportNotice({ ...deno, engine: "1.0.0" }), false);
});
