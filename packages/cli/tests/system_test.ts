// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { FileTasks, ProcessTasks, RuntimeTasks } from "@zuke/core";
import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertRejects } from "../../../tests/_assert.ts";
import { withTemp } from "../../../tests/_temp.ts";
import { EVAL } from "../../../tests/_eval.ts";
import { defaultSystem } from "../src/system.ts";

test("modified is when a file was last written, and null when it is not there", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/first`, "");
    const first = await defaultSystem.modified(`${dir}/first`);
    await defaultSystem.sleep(20);
    await FileTasks.writeText(`${dir}/second`, "");
    const second = await defaultSystem.modified(`${dir}/second`);
    assertEquals(first !== null && second !== null && second > first, true);
    assertEquals(await defaultSystem.modified(`${dir}/absent`), null);
    // Not absence: the question could not be asked.
    await assertRejects(() => defaultSystem.modified(`${dir}/first\0`));
  });
});

test("owner is the user a path belongs to", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/mine`, "");
    assertEquals(
      await defaultSystem.owner(`${dir}/mine`),
      (await FileTasks.stat(`${dir}/mine`)).uid,
    );
  });
});

test("alive tells a running process from one that has exited", async () => {
  assertEquals(defaultSystem.alive(defaultSystem.pid()), true);
  const child = ProcessTasks.spawn(
    RuntimeTasks.execPath(),
    (s) => s.args(EVAL, "process.exit(0)"),
  );
  await child.status;
  assertEquals(defaultSystem.alive(child.pid), false);
});
