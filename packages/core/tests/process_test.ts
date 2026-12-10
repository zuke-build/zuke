// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { EnvTasks, FileTasks, RuntimeTasks } from "../mod.ts";
import { test } from "../../../tests/_testing.ts";
import { withTemp } from "../../../tests/_temp.ts";
import { ARGS, EVAL } from "../../../tests/_eval.ts";
import {
  assertEquals,
  assertRejects,
  assertThrows,
} from "../../../tests/_assert.ts";
import { isNotFound } from "../src/internal.ts";
import {
  type ChildProcess,
  outputOf,
  type ProcessOptions,
  runProcess,
  spawnProcess,
} from "../src/process.ts";
import { childEnvironment, spawnOnNode } from "../src/process_node.ts";
import { killTrees } from "../src/process_tree.ts";
import { SpawnedProcess } from "../src/shell.ts";
import { terminateProcess } from "../src/terminate.ts";

/** A way of starting a process. */
type Spawn = (command: string, options: ProcessOptions) => ChildProcess;

/**
 * The ways core starts one. On Deno both run: the Node one through Deno's
 * `node:child_process`, so every expectation below is held to on both. On
 * Node, `spawnProcess` is the Node one.
 */
const BACKENDS: [name: string, spawn: Spawn][] =
  RuntimeTasks.facts().name === "deno"
    ? [["Deno", spawnProcess], ["Node", spawnOnNode]]
    : [["Node", spawnOnNode]];

/** A script that runs until it is stopped. */
const FOREVER = "await new Promise(() => setInterval(() => {}, 1000));";

/**
 * A script that starts a grandchild (running `grandchildScript`, FOREVER
 * unless given) sharing its output, prints the
 * grandchild's pid as a line, and then runs `then`. The grandchild runs until
 * it is stopped and holds the output pipe, so the output ends only once it
 * has gone.
 */
function parentOfOne(then: string, grandchildScript = FOREVER): string {
  const grandchild = JSON.stringify([EVAL, grandchildScript]);
  return `
    const { spawn } = await import("node:child_process");
    const grandchild = spawn(process.execPath, ${grandchild}, {
      stdio: ["ignore", "inherit", "inherit"],
    });
    console.log(grandchild.pid);
    ${then}`;
}

/** Read `stream` up to its first line, and return that line and a reader for the rest. */
function firstLine(
  stream: ReadableStream<Uint8Array>,
): Promise<{ line: string; rest: () => Promise<string> }> {
  return readUntil(stream, "\n");
}

/**
 * Read `stream` until `marker` has been seen, and return the first line and
 * a reader for what comes after what was read.
 */
async function readUntil(
  stream: ReadableStream<Uint8Array>,
  marker: string,
): Promise<{ line: string; rest: () => Promise<string> }> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let seen = "";
  while (!seen.includes(marker)) {
    const { value, done } = await reader.read();
    if (done) break;
    seen += decoder.decode(value, { stream: true });
  }
  const rest = async () => {
    let more = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return more + decoder.decode();
      more += decoder.decode(value, { stream: true });
    }
  };
  return { line: seen.split("\n")[0].trim(), rest };
}

/** `work`, or a failure naming `what` once `ms` have passed without it. */
async function within<T>(
  ms: number,
  what: string,
  work: Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what}: not within ${ms} ms`)),
      ms,
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A script's way to read all of its stdin, as text, into `input`. */
const READ_INPUT =
  'let input = ""; for await (const chunk of process.stdin) input += chunk;';

/** Start the running runtime evaluating `script`, with every stream piped. */
function run(
  spawn: Spawn,
  script: string,
  extra: Partial<ProcessOptions> = {},
) {
  return spawn(RuntimeTasks.execPath(), {
    args: [EVAL, script],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
    ...extra,
  });
}

/** Everything a stream carries, as text. */
async function text(stream: ReadableStream<Uint8Array>): Promise<string> {
  return await new Response(stream).text();
}

for (const [backend, spawn] of BACKENDS) {
  test(`${backend}: spawnProcess starts the command with its arguments, one per entry`, async () => {
    const child = run(spawn, `console.log(JSON.stringify(${ARGS}))`);
    // Nothing re-splits or re-quotes an argument: this one stays whole.
    const odd = spawn(RuntimeTasks.execPath(), {
      args: [EVAL, `console.log(JSON.stringify(${ARGS}))`, "a b", '"&c'],
      stdout: "piped",
      stderr: "piped",
    });
    assertEquals(JSON.parse(await text(odd.stdout)), ["a b", '"&c']);
    await odd.stderr.cancel();
    assertEquals((await odd.status).success, true);

    await child.stdin.close();
    assertEquals(JSON.parse(await text(child.stdout)), []);
    await child.stderr.cancel();
    assertEquals(await child.status, { success: true, code: 0, signal: null });
    assertEquals(child.pid > 0, true);
  });

  test(`${backend}: spawnProcess wires stdin, stdout, stderr, the directory and the environment`, async () => {
    const dir = await FileTasks.makeTempDirectory();
    const child = run(
      spawn,
      `${READ_INPUT}
       const real = process.getBuiltinModule("node:fs").realpathSync.native;
       console.log(input + "|" + process.env.ZUKE_PROCESS_TEST + "|" + real(process.cwd()));
       console.error("to stderr");
       process.exitCode = 3;`,
      { cwd: dir, env: { ZUKE_PROCESS_TEST: "set" } },
    );
    const writer = child.stdin.getWriter();
    await writer.write(new TextEncoder().encode("typed"));
    await writer.close();
    const [out, err] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
    ]);
    assertEquals(out.trim(), `typed|set|${await FileTasks.realPath(dir)}`);
    assertEquals(err.trim(), "to stderr");
    assertEquals(await child.status, { success: false, code: 3, signal: null });
    await FileTasks.remove(dir);
  });

  test(`${backend}: a child started from a cleared environment sees none of the parent's`, async () => {
    EnvTasks.set("ZUKE_PROCESS_PARENT", "inherited");
    try {
      const script =
        `console.log(process.env.ZUKE_PROCESS_PARENT + "|" + process.env.ZUKE_PROCESS_TEST)`;
      // A Windows program cannot start without knowing the system directory.
      const system = EnvTasks.get("SystemRoot");
      const base: Record<string, string> = system === undefined
        ? {}
        : { SystemRoot: system };
      const kept = run(spawn, script, { env: { ZUKE_PROCESS_TEST: "set" } });
      const cleared = run(spawn, script, {
        env: { ...base, ZUKE_PROCESS_TEST: "set" },
        clearEnv: true,
      });
      const bare = run(spawn, script, { env: base, clearEnv: true });
      assertEquals((await text(kept.stdout)).trim(), "inherited|set");
      assertEquals((await text(cleared.stdout)).trim(), "undefined|set");
      assertEquals((await text(bare.stdout)).trim(), "undefined|undefined");
      for (const child of [kept, cleared, bare]) {
        await child.stdin.close();
        await child.stderr.cancel();
        await child.status;
      }
    } finally {
      EnvTasks.delete("ZUKE_PROCESS_PARENT");
    }
  });

  test(`${backend}: a process run to its end gives its status and what it piped`, async () => {
    const options: ProcessOptions = {
      args: [
        EVAL,
        `process.stdout.write(new Uint8Array(300_000).fill(120));
         console.error("to stderr");
         process.exitCode = 4;`,
      ],
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    };
    const output = await outputOf(
      spawn(RuntimeTasks.execPath(), options),
      options,
    );
    assertEquals(
      {
        success: output.success,
        code: output.code,
        stdout: output.stdout.length,
        stderr: new TextDecoder().decode(output.stderr).trim(),
      },
      { success: false, code: 4, stdout: 300_000, stderr: "to stderr" },
    );
    // A stream that was not piped comes back empty.
    const quiet: ProcessOptions = {
      args: [EVAL, "console.log('unseen')"],
      stdin: "null",
      stdout: "null",
      stderr: "null",
    };
    const silent = await outputOf(
      spawn(RuntimeTasks.execPath(), quiet),
      quiet,
    );
    assertEquals(
      [silent.code, silent.stdout.length, silent.stderr.length],
      [0, 0, 0],
    );
  });

  test(`${backend}: running a command that is not there rejects`, async () => {
    const options: ProcessOptions = {
      args: [],
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    };
    await assertRejects(async () =>
      await outputOf(spawn("zuke-no-such-command-anywhere", options), options)
    );
  });

  test(`${backend}: a child ends when it is killed`, async () => {
    const killed = run(spawn, FOREVER);
    killed.kill("SIGKILL");
    await Promise.all([
      killed.stdin.close(),
      killed.stdout.cancel(),
      killed.stderr.cancel(),
    ]);
    assertEquals((await killed.status).success, false);
  });

  test(`${backend}: a stream that was not piped is not there to read`, async () => {
    const child = spawn(RuntimeTasks.execPath(), {
      args: [EVAL, ""],
      stdin: "null",
      stdout: "null",
      stderr: "null",
    });
    assertThrows(() => child.stdout);
    assertEquals((await child.status).code, 0);
  });

  test(`${backend}: a child killed by a signal reports the signal and the code a shell gives`, async () => {
    const child = run(
      spawn,
      "await new Promise(() => setInterval(() => {}, 1000));",
    );
    child.kill("SIGTERM");
    await Promise.all([
      child.stdin.close().catch(() => {}),
      child.stdout.cancel(),
      child.stderr.cancel(),
    ]);
    const status = await child.status;
    if (RuntimeTasks.os() !== "windows") {
      assertEquals(status, { success: false, code: 143, signal: "SIGTERM" });
    }
    assertEquals(status.success, false);
    // It has exited, so there is nothing left to signal.
    assertThrows(() => child.kill());
  });

  test(`${backend}: output larger than a pipe holds arrives whole, with input written meanwhile`, async () => {
    const child = run(
      spawn,
      `${READ_INPUT}
       process.stdout.write("x".repeat(1_000_000) + input.length);`,
    );
    const writer = child.stdin.getWriter();
    const [out] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
      writer.write(new TextEncoder().encode("y".repeat(200_000))).then(() =>
        writer.close()
      ),
    ]);
    assertEquals(out.length, 1_000_000 + "200000".length);
    assertEquals(out.endsWith("200000"), true);
    assertEquals((await child.status).code, 0);
  });

  test(`${backend}: closing the input of a child that has exited succeeds`, async () => {
    const child = spawn(RuntimeTasks.execPath(), {
      args: [EVAL, ""],
      stdin: "piped",
      stdout: "null",
      stderr: "null",
    });
    await child.status;
    await child.stdin.close();
  });
}

test({
  name: "Deno: a command that does not exist is refused at once",
  denoOnly: "checks Deno's own NotFound from Deno.Command",
  fn: () => {
    assertThrows(
      () => spawnProcess("zuke-no-such-command-anywhere", { args: [] }),
      Deno.errors.NotFound,
    );
  },
});

test("Node: a command that does not exist is a child that never started", async () => {
  const child = spawnOnNode("zuke-no-such-command-anywhere", {
    args: [],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  });
  assertEquals(child.pid, -1);
  // Its streams are there and empty, so a caller reading and writing them
  // reaches the status, which is where the failure is.
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode("ignored"));
  await writer.close();
  assertEquals(await text(child.stdout), "");
  assertEquals(await text(child.stderr), "");
  const error = await assertRejects(() => child.status);
  assertEquals(isNotFound(error), true);
  assertThrows(() => child.kill());
});

test({
  name:
    "Node: a bare name that is a .cmd on the child's PATH runs, its argument one",
  // The real boundary: Windows, cmd.exe and a batch file found by PATHEXT.
  ignore: RuntimeTasks.os() !== "windows",
  fn: () =>
    withTemp(async (dir) => {
      await FileTasks.writeText(
        `${dir}\\probe.cmd`,
        "@echo off\r\necho %1\r\n",
      );
      const child = spawnOnNode("probe", {
        args: ["a&echo injected"],
        env: { PATH: dir },
        stdout: "piped",
        stderr: "piped",
      });
      const [out] = await Promise.all([text(child.stdout), text(child.stderr)]);
      // One quoted argument, echoed as it was: the `&` started nothing.
      assertEquals(out.trim(), '"a&echo injected"');
      assertEquals((await child.status).code, 0);
    }),
});

test("Node: a directory that does not exist is a child that never started", async () => {
  const child = spawnOnNode(RuntimeTasks.execPath(), {
    args: [EVAL, ""],
    cwd: "/zuke/no/such/directory",
    stdout: "null",
    stderr: "null",
  });
  assertEquals(isNotFound(await assertRejects(() => child.status)), true);
});

test("Node: a signal the platform does not have is refused by name", async () => {
  const child = spawnOnNode(RuntimeTasks.execPath(), {
    args: [EVAL, ""],
    stdin: "null",
    stdout: "null",
    stderr: "null",
  });
  // On every platform at least one of these is missing.
  const missing = (["SIGEMT", "SIGSTKFLT", "SIGINFO", "SIGPWR"] as const)
    .filter((name) => {
      try {
        child.kill(name);
        return false;
      } catch (error) {
        return error instanceof TypeError && error.message.includes(name);
      }
    });
  assertEquals(missing.length > 0, true);
  await child.status;
});

test("a spawned process that never started says why when it is stopped", async () => {
  const child = spawnOnNode("zuke-no-such-command-anywhere", { args: [] });
  const service = new SpawnedProcess(child, "zuke-no-such-command-anywhere");
  assertEquals(service.pid, -1);
  assertEquals(isNotFound(await assertRejects(() => service.stop())), true);
  assertEquals(isNotFound(await assertRejects(() => service.status)), true);
});

test("a child's environment is the parent's with the added variables over it", () => {
  const parent = {
    Path: "C:\\parent",
    HOME: "/home",
    EMPTY: "",
    GONE: undefined,
  };
  assertEquals(
    childEnvironment(parent, { path: "C:\\mine", NEW: "1" }, false),
    {
      Path: "C:\\parent",
      HOME: "/home",
      EMPTY: "",
      GONE: undefined,
      path: "C:\\mine",
      NEW: "1",
    },
  );
  // On Windows the two spellings are one variable, and the added one wins.
  assertEquals(childEnvironment(parent, { path: "C:\\mine", NEW: "1" }, true), {
    HOME: "/home",
    EMPTY: "",
    GONE: undefined,
    path: "C:\\mine",
    NEW: "1",
  });
});

test("runProcess starts the command and waits for it", async () => {
  const output = await runProcess(RuntimeTasks.execPath(), {
    args: [EVAL, "console.log('ran')"],
    stdin: "null",
    stdout: "piped",
    stderr: "null",
  });
  assertEquals(new TextDecoder().decode(output.stdout).trim(), "ran");
  assertEquals(output.code, 0);
});

test("spawnProcess: a child ends when its abort signal fires", async () => {
  const controller = new AbortController();
  const aborted = run(spawnProcess, FOREVER, { signal: controller.signal });
  controller.abort();
  await Promise.all([
    aborted.stdin.close(),
    aborted.stdout.cancel(),
    aborted.stderr.cancel(),
  ]);
  assertEquals((await aborted.status).success, false);
});

test("spawnProcess: a signal that has already aborted ends the child at once", async () => {
  const controller = new AbortController();
  controller.abort();
  const child = run(spawnProcess, FOREVER, { signal: controller.signal });
  await Promise.all([
    child.stdin.close().catch(() => {}),
    child.stdout.cancel(),
    child.stderr.cancel(),
  ]);
  assertEquals((await child.status).success, false);
});

test("spawnProcess: an abort ends what the child started, so its output ends with it", async () => {
  const controller = new AbortController();
  const child = run(spawnProcess, parentOfOne(FOREVER), {
    tree: true,
    signal: controller.signal,
  });
  const out = await firstLine(child.stdout);
  assertEquals(/^\d+$/.test(out.line), true);
  controller.abort();
  // The grandchild holds the pipe: had it outlived the abort, the output
  // would not end until it did, and it never does on its own.
  await within(20_000, "the output after the abort", out.rest());
  await child.stderr.cancel();
  assertEquals((await child.status).success, false);
});

test({
  name:
    "spawnProcess: a kill reaches what the child started, even after the child has gone",
  // Windows ends a tree by walking it from the child, so once the child has
  // gone there is no tree left to walk.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    // The child exits at once and leaves its grandchild holding the pipe.
    const child = run(spawnProcess, parentOfOne("process.exit(0);"), {
      tree: true,
    });
    const out = await firstLine(child.stdout);
    assertEquals((await child.status).success, true);
    // The child has exited, so kill says so, but its group is signalled
    // first all the same.
    assertThrows(() => child.kill());
    await within(20_000, "the output after the kill", out.rest());
    await child.stderr.cancel();
  },
});

/** A script that ignores SIGTERM, says it is ready, and runs until killed. */
const DEAF =
  `process.on("SIGTERM", () => {}); console.log("ready"); ${FOREVER}`;

test("terminateProcess: a grandchild that ignores SIGTERM is killed when its parent has gone", async () => {
  // The parent dies of the SIGTERM; the grandchild in its group shrugs it
  // off and holds the pipe. Without escalating to the group, the output
  // would never end.
  const child = run(spawnProcess, parentOfOne(FOREVER, DEAF), { tree: true });
  const out = await readUntil(child.stdout, "ready");
  await terminateProcess(child, "SIGTERM", 300);
  await within(20_000, "the output after the stop", out.rest());
  await child.stderr.cancel();
});

test({
  name:
    "spawnProcess: one kill delivers one signal, to a child that leads a group",
  // taskkill ends a Windows tree by force: there is no signal to count.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    const child = run(
      spawnProcess,
      `let seen = 0;
      process.on("SIGTERM", () => {
        seen++;
        setTimeout(() => { console.log(seen); process.exit(0); }, 300);
      });
      console.log("ready");
      ${FOREVER}`,
      { tree: true },
    );
    const out = await readUntil(child.stdout, "ready");
    child.kill("SIGTERM");
    const told = await within(20_000, "the count of signals", out.rest());
    await child.stderr.cancel();
    assertEquals(told.trim(), "1");
  },
});

test({
  name: "killTrees: kills a running child that leads a group, at once",
  // A Windows tree leads no group: it is not one to kill this way.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    const child = run(spawnProcess, DEAF, { tree: true });
    const out = await readUntil(child.stdout, "ready");
    killTrees();
    const status = await within(
      20_000,
      "the killed child's exit",
      child.status,
    );
    await out.rest();
    await child.stderr.cancel();
    assertEquals(status.signal, "SIGKILL");
  },
});
