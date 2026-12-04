// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * `Command.stdoutToFile`: a command's stdout written to a file as the shell's
 * `>` and `>>` write it — raw bytes, not echoed, not captured — and the edges a
 * redirect has: the file opened before the command runs, a failing command,
 * a failing write, and a dry run.
 */

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "../../../tests/_assert.ts";
import { withTemp } from "../../../tests/_temp.ts";
import { ARGS, EVAL } from "../../../tests/_eval.ts";
import { $, CommandError, StdoutFileError } from "../src/shell.ts";
import { withAmbientEcho } from "../src/ambient_echo.ts";
import { type ByteWriter, withAmbientOutput } from "../src/ambient_output.ts";
import { absolutePath, FileTasks, RuntimeTasks } from "../mod.ts";

const RUNTIME = RuntimeTasks.execPath();

/** A byte sink that records what reached it. */
function recorder(): ByteWriter & { readonly bytes: number[] } {
  const bytes: number[] = [];
  return {
    bytes,
    writeSync(p: Uint8Array) {
      bytes.push(...p);
      return p.length;
    },
  };
}

test("stdout goes to the file, and is neither captured nor echoed", async () => {
  await withTemp(async (dir) => {
    const path = absolutePath(dir, "out.txt");
    const stdout = recorder();
    const stderr = recorder();
    const result = await withAmbientOutput(
      { stdout, stderr },
      async () =>
        await $`${RUNTIME} ${EVAL} ${"console.log('to file');console.error('to err')"}`
          .stdoutToFile(path),
    );
    assertEquals(await FileTasks.readText(path), "to file\n");
    assertEquals(result.stdout, "");
    assertStringIncludes(result.stderr, "to err");
    assertEquals(stdout.bytes.length, 0);
    assertStringIncludes(
      new TextDecoder().decode(new Uint8Array(stderr.bytes)),
      "to err",
    );
  });
});

test("binary stdout reaches the file byte for byte", async () => {
  await withTemp(async (dir) => {
    const path = absolutePath(dir, "out.bin");
    const bytes = [0, 255, 128, 13, 10, 0xc3, 0x28, 0xff];
    await $`${RUNTIME} ${EVAL} ${`process.stdout.write(new Uint8Array([${
      bytes.join(",")
    }]))`}`.stdoutToFile(path);
    assertEquals([...await FileTasks.readBytes(path)], bytes);
  });
});

test("a redirect replaces the file, and append adds to it", async () => {
  await withTemp(async (dir) => {
    const path = absolutePath(dir, "log.txt");
    await FileTasks.writeText(path, "old contents that are longer\n");
    const say = (word: string) =>
      $`${RUNTIME} ${EVAL} ${`console.log(${ARGS}[0])`} ${word}`;
    await say("one").stdoutToFile(path);
    assertEquals(await FileTasks.readText(path), "one\n");
    await say("two").stdoutToFile(path, (s) => s.append());
    assertEquals(await FileTasks.readText(path), "one\ntwo\n");
  });
});

test("a file that cannot be opened fails before the command runs", async () => {
  await withTemp(async (dir) => {
    const marker = absolutePath(dir, "ran");
    // The path is an argument, never spliced into the script's source.
    const script =
      `import("node:fs").then((fs) => fs.writeFileSync(${ARGS}[0], ""))`;
    // The script does write the marker when it runs: the redirect is what
    // stops it here.
    await $`${RUNTIME} ${EVAL} ${script} ${marker}`.quiet();
    assertEquals(await FileTasks.exists(marker), true);
    await FileTasks.remove(marker);
    const command = $`${RUNTIME} ${EVAL} ${script} ${marker}`
      .stdoutToFile(absolutePath(dir, "missing", "out.txt"));
    const error = await assertRejects(() => command.code(), StdoutFileError);
    assertEquals(FileTasks.isNotFound(error.cause), true);
    assertStringIncludes(error.message, "out.txt could not be opened");
    assertEquals(await FileTasks.exists(marker), false);
  });
});

test("a failing command still leaves what it wrote, as the shell does", async () => {
  await withTemp(async (dir) => {
    const path = absolutePath(dir, "out.txt");
    const command =
      $`${RUNTIME} ${EVAL} ${"console.log('partial');console.error('boom');process.exit(3)"}`
        .stdoutToFile(path);
    const error = await assertRejects(() => command.then((o) => o));
    assertEquals(error instanceof CommandError, true);
    assertStringIncludes(String(error), "boom");
    assertEquals(await FileTasks.readText(path), "partial\n");
  });
});

test("text() of a redirected command is empty", async () => {
  await withTemp(async (dir) => {
    const path = absolutePath(dir, "out.txt");
    const text = await $`${RUNTIME} ${EVAL} ${"console.log('x')"}`
      .stdoutToFile(path).text();
    assertEquals(text, "");
    assertEquals(await FileTasks.readText(path), "x\n");
  });
});

test("a dry run neither runs the command nor touches the file", async () => {
  await withTemp(async (dir) => {
    const path = absolutePath(dir, "out.txt");
    await FileTasks.writeText(path, "kept\n");
    const echoed: string[] = [];
    await withAmbientEcho(
      (line) => echoed.push(line),
      async () => {
        await $`${RUNTIME} ${EVAL} ${"console.log('x')"}`.stdoutToFile(path);
        await $`${RUNTIME} ${EVAL} ${"console.log('y')"}`
          .stdoutToFile(path, (s) => s.append());
      },
    );
    // The plan shows the file each command would write, as the shell reads.
    assertEquals(echoed.length, 2);
    assertEquals(echoed[0].endsWith(` > ${path}`), true, echoed[0]);
    assertEquals(echoed[1].endsWith(` >> ${path}`), true, echoed[1]);
    assertEquals(await FileTasks.readText(path), "kept\n");
  });
});

test({
  name: "a write that fails is thrown once the command has exited",
  // /dev/full accepts the open and fails every write with ENOSPC: Linux only.
  ignore: RuntimeTasks.os() !== "linux",
  fn: async () => {
    const command = $`${RUNTIME} ${EVAL} ${"console.log('x'.repeat(100000))"}`
      .noThrow().stdoutToFile("/dev/full");
    const error = await assertRejects(() => command.code());
    assertStringIncludes(String(error), "ENOSPC");
  },
});

test("the redirect's settings are resolved once, for the echo and the file alike", async () => {
  await withTemp(async (dir) => {
    const path = String(absolutePath(dir, "out.txt"));
    await FileTasks.writeText(path, "kept\n");
    // A lambda that answers differently each time it runs: the command line
    // must show what the file is actually opened with, and run it only once.
    let calls = 0;
    const command = $`${RUNTIME} ${EVAL} ${"console.log('added')"}`
      .stdoutToFile(path, (s) => ++calls === 1 ? s.append() : s);
    assertEquals(command.commandLine.endsWith(` >> ${path}`), true);
    await command;
    assertEquals(calls, 1);
    assertEquals(await FileTasks.readText(path), "kept\nadded\n");
  });
});
