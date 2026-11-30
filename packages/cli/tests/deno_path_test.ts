// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "../../../tests/_assert.ts";
import {
  defaultDenoHost,
  denoCandidates,
  type DenoHost,
  DenoNotFoundError,
  pathWithDeno,
  QUIET_DENO_ENV,
  spawnDeno,
  spawnFirst,
} from "../src/deno_path.ts";
import { launcherBash, launcherPwsh } from "../src/launcher.ts";
import { denoExecutable, EnvTasks, FileTasks, RuntimeTasks } from "@zuke/core";
import { withEnv } from "../../../tests/_env.ts";

/** A {@link DenoHost} whose three answers the test dictates. */
function host(overrides: Partial<DenoHost> = {}): DenoHost {
  return {
    standalone: () => true,
    env: () => undefined,
    windows: () => false,
    ...overrides,
  };
}

/** A host whose `env` answers from a plain record. */
function envHost(
  vars: Record<string, string>,
  overrides: Partial<DenoHost> = {},
): DenoHost {
  return host({ env: (name) => vars[name], ...overrides });
}

/** A name no executable on any machine answers to. */
const MISSING = "zuke-no-such-deno-8f3a1c";

test({
  name: "running under deno run, the running executable is the only candidate",
  denoOnly: "spawns the running deno",
  fn: () => {
    // Which executable is Deno is `denoExecutable`'s answer, shared with the
    // build CLI and the MCP registry rather than decided again here — so under
    // `deno test` it is this process, with nothing to look up.
    const candidates = denoCandidates(host({ standalone: () => false }));
    assertEquals(candidates, [RuntimeTasks.execPath()]);
    assertEquals(candidates, [denoExecutable(false)]);
  },
});

test("compiled, the first candidate is the shared answer, not a local one", () => {
  // The bare name the OS resolves on PATH — the same string core returns for a
  // process that is not Deno, so the two cannot drift apart.
  assertEquals(denoCandidates(envHost({}))[0], denoExecutable(true));
});

test("compiled, PATH comes first and DENO_INSTALL second", () => {
  const candidates = denoCandidates(
    envHost({ DENO_INSTALL: "/opt/zuke-deno", HOME: "/home/ana" }),
  );
  assertEquals(candidates, ["deno", "/opt/zuke-deno/bin/deno"]);
});

test("compiled, an unset DENO_INSTALL falls back to ~/.deno", () => {
  assertEquals(denoCandidates(envHost({ HOME: "/home/ana" })), [
    "deno",
    "/home/ana/.deno/bin/deno",
  ]);
});

test("compiled, an empty DENO_INSTALL falls back to ~/.deno", () => {
  assertEquals(
    denoCandidates(envHost({ DENO_INSTALL: "", HOME: "/home/ana" })),
    ["deno", "/home/ana/.deno/bin/deno"],
  );
});

test("compiled on windows, USERPROFILE stands in for HOME and the binary is deno.exe", () => {
  assertEquals(
    denoCandidates(
      envHost({ USERPROFILE: "C:/Users/Ana" }, { windows: () => true }),
    ),
    ["deno", "C:/Users/Ana/.deno/bin/deno.exe"],
  );
});

test("compiled with no home directory at all, PATH is the only candidate", () => {
  assertEquals(denoCandidates(envHost({})), ["deno"]);
});

test("compiled with an empty HOME, PATH is the only candidate", () => {
  assertEquals(denoCandidates(envHost({ HOME: "" })), ["deno"]);
});

test("a bare candidate overlays no PATH", () => {
  assertEquals(pathWithDeno("deno", envHost({ PATH: "/usr/bin" })), {});
});

test("a resolved candidate puts its own directory first on PATH", () => {
  assertEquals(
    pathWithDeno("/home/ana/.deno/bin/deno", envHost({ PATH: "/usr/bin" })),
    { PATH: "/home/ana/.deno/bin:/usr/bin" },
  );
});

test("with no inherited PATH, the candidate's directory is the whole PATH", () => {
  assertEquals(pathWithDeno("/home/ana/.deno/bin/deno", envHost({})), {
    PATH: "/home/ana/.deno/bin",
  });
});

test("a windows PATH is joined with semicolons", () => {
  assertEquals(
    pathWithDeno(
      "C:\\Users\\Ana\\.deno\\bin\\deno.exe",
      envHost({ PATH: "C:/Windows" }, { windows: () => true }),
    ),
    { PATH: "C:/Users/Ana/.deno/bin;C:/Windows" },
  );
});

test({
  name: "spawnDeno skips a candidate that is not installed",
  denoOnly: "spawns the running deno",
  fn: async () => {
    // Only the second candidate can have produced this output, so the skip is
    // what the assertions prove.
    const child = await spawnDeno(
      ["eval", "console.log('ok')"],
      { stdout: "piped", stderr: "null" },
      [MISSING, RuntimeTasks.execPath()],
    );
    const [{ code }, stdout] = await Promise.all([
      child.status,
      new Response(child.stdout).text(),
    ]);
    assertEquals(code, 0);
    assertStringIncludes(stdout, "ok");
  },
});

test("spawnFirst spawns what provision installs when every candidate is missing, once", async () => {
  const seen: Error[] = [];
  const child = await spawnFirst(
    ["--version"],
    { stdout: "piped", stderr: "null" },
    [MISSING],
    (tried) => new Error(`tried ${tried.join()}`),
    (notFound) => {
      seen.push(notFound);
      return Promise.resolve(RuntimeTasks.execPath());
    },
  );
  const [{ code }] = await Promise.all([
    child.status,
    new Response(child.stdout).text(),
  ]);
  assertEquals(code, 0);
  // The step is handed the error the caller would otherwise see.
  assertEquals(seen.map((e) => e.message), [`tried ${MISSING}`]);
});

test("spawnFirst surfaces the error a provision throws", async () => {
  const declined = new Error("declined");
  const error = await assertRejects(() =>
    spawnFirst(
      ["--version"],
      {},
      [MISSING],
      () => new Error("not found"),
      () => Promise.reject(declined),
    )
  );
  assertEquals(error, declined);
});

test("spawnDeno reports every candidate it tried when none is installed", async () => {
  const error = await assertRejects(
    () => spawnDeno(["--version"], {}, [MISSING, `${MISSING}-2`]),
    DenoNotFoundError,
  );
  assertEquals(
    error instanceof DenoNotFoundError ? error.tried : [],
    [MISSING, `${MISSING}-2`],
  );
  assertStringIncludes(error.message, MISSING);
  assertStringIncludes(error.message, "let it install Deno");
  assertEquals(error.message.includes("./zuke"), false);
});

test({
  name: "spawnDeno surfaces a failure that is not a missing binary",
  // Windows refuses a non-executable file differently, and the point of the
  // branch — do not report "not found" for a candidate that is there — is the
  // same wherever it is proved.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    const dir = await FileTasks.makeTempDirectory((s) =>
      s.prefix("zuke-deno-path-")
    );
    try {
      const notExecutable = `${dir}/deno`;
      await FileTasks.writeText(notExecutable, "not a binary\n");
      const error = await assertRejects(() =>
        spawnDeno(["--version"], {}, [
          notExecutable,
        ])
      );
      assertEquals(error instanceof DenoNotFoundError, false);
    } finally {
      await FileTasks.remove(dir, { recursive: true });
    }
  },
});

test("the default host answers from the running process", () => {
  assertEquals(defaultDenoHost.standalone(), false);
  assertEquals(defaultDenoHost.windows(), RuntimeTasks.os() === "windows");
  assertEquals(defaultDenoHost.env("PATH"), EnvTasks.get("PATH"));
});

test("compiled, a relative DENO_INSTALL is refused rather than resolved", () => {
  // `absolutePath` refuses a path with no root instead of guessing a base, so
  // the candidate cannot be built — and a crash on the way to spawning a build
  // would be worse than falling back to PATH alone.
  assertEquals(denoCandidates(envHost({ DENO_INSTALL: "relative/deno" })), [
    "deno",
  ]);
});

test("compiled, a relative HOME is refused rather than resolved", () => {
  assertEquals(denoCandidates(envHost({ HOME: "relative" })), ["deno"]);
});

test("an empty inherited PATH is not joined onto", () => {
  // A zero-length PATH element is the POSIX spelling of "the current
  // directory", so `"<binDir>:"` would put the build's own working directory
  // on every child's PATH.
  assertEquals(
    pathWithDeno("/home/ana/.deno/bin/deno", envHost({ PATH: "" })),
    {
      PATH: "/home/ana/.deno/bin",
    },
  );
});

test("spawnDeno does not blame Deno for a cwd that is gone", async () => {
  const dir = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-deno-path-")
  );
  await FileTasks.remove(dir);
  const error = await assertRejects(() =>
    spawnDeno(["--version"], { cwd: dir }, [RuntimeTasks.execPath()])
  );
  assertEquals(error instanceof DenoNotFoundError, false);
  assertEquals(FileTasks.isNotFound(error), true);
});

test("spawnDeno does not blame Deno for a cwd that is a file", async () => {
  const dir = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-deno-path-")
  );
  try {
    const file = `${dir}/not-a-directory`;
    await FileTasks.writeText(file, "");
    const error = await assertRejects(() =>
      spawnDeno(["--version"], { cwd: file }, [RuntimeTasks.execPath()])
    );
    assertEquals(error instanceof DenoNotFoundError, false);
  } finally {
    await FileTasks.remove(dir, { recursive: true });
  }
});

test("the compiled order is the one the launchers use in shell", () => {
  // The module doc says the compiled resolution mirrors the launchers. They
  // answer the same question in bash and PowerShell — before Deno exists, so
  // there is no module for either side to import and the two statements of
  // the order can only be held together by asserting them against each other.
  // Change a launcher's order and this fails, naming the resolver that has to
  // follow.
  const bash = launcherBash({ bootstrapDeno: true });
  const pwsh = launcherPwsh({ bootstrapDeno: true });
  const before = (haystack: string, first: string, second: string) => {
    const at = haystack.indexOf(first);
    const then = haystack.indexOf(second);
    assertEquals(at >= 0 && then >= 0 && at < then, true);
  };
  // PATH first, the bootstrap directory second — in both launchers, and in
  // `denoCandidates` below.
  before(bash, "command -v deno", '"$deno_install/bin/deno"');
  before(
    pwsh,
    "Get-Command deno",
    'Join-Path $env:DENO_INSTALL "bin\\deno.exe"',
  );
  // And the bootstrap directory is the same one, spelled the same way.
  assertStringIncludes(bash, 'deno_install="${DENO_INSTALL:-$HOME/.deno}"');
  assertStringIncludes(pwsh, '$env:DENO_INSTALL = Join-Path $HOME ".deno"');
  assertEquals(denoCandidates(envHost({ HOME: "/home/ana" })), [
    "deno",
    "/home/ana/.deno/bin/deno",
  ]);
});

test({
  name:
    "every spawned Deno skips its update check, so its notice cannot land in our output",
  denoOnly: "spawns the running deno",
  fn: async () => {
    await withEnv({ DENO_NO_UPDATE_CHECK: undefined }, async () => {
      const child = await spawnDeno(
        ["eval", "console.log(Deno.env.get('DENO_NO_UPDATE_CHECK'))"],
        { stdout: "piped", stderr: "null" },
        [RuntimeTasks.execPath()],
      );
      const [{ code }, stdout] = await Promise.all([
        child.status,
        new Response(child.stdout).text(),
      ]);
      assertEquals(code, 0);
      assertEquals(stdout.trim(), "1");
    });
    assertEquals(QUIET_DENO_ENV, { DENO_NO_UPDATE_CHECK: "1" });
  },
});

test({
  name:
    "a caller's env reaches the spawned Deno, but cannot turn the update check back on",
  denoOnly: "spawns the running deno",
  fn: async () => {
    const child = await spawnDeno(
      [
        "eval",
        "console.log(Deno.env.get('EXTRA'), Deno.env.get('DENO_NO_UPDATE_CHECK'))",
      ],
      {
        stdout: "piped",
        stderr: "null",
        env: { EXTRA: "yes", DENO_NO_UPDATE_CHECK: "0" },
      },
      [RuntimeTasks.execPath()],
    );
    const [{ code }, stdout] = await Promise.all([
      child.status,
      new Response(child.stdout).text(),
    ]);
    assertEquals(code, 0);
    assertEquals(stdout.trim(), "yes 1");
  },
});
