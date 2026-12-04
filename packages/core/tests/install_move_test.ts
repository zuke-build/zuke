// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Unit: `moveFileInto`, the final rename of `installRelease`, when the rename
 * is refused — as Windows refuses it while a concurrent installer holds the
 * target it has just placed.
 */

import { FileTasks } from "../mod.ts";
import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertRejects } from "../../../tests/_assert.ts";
import { moveFileInto } from "../src/install.ts";
import { withTemp } from "../../../tests/_temp.ts";

/** An error carrying an operating-system `code`, as `node:fs` throws it. */
function coded(code: string): Error {
  return Object.assign(new Error(`${code}: operation refused`), { code });
}

/** A move that throws each of `errors` in turn, then really moves. */
function failing(...errors: Error[]) {
  const calls: string[] = [];
  const move = async (from: string, to: string) => {
    const error = errors[calls.length];
    calls.push(to);
    if (error !== undefined) throw error;
    await FileTasks.move(from, to);
  };
  return { calls, move };
}

const never = () => Promise.resolve(false);

test("a refused rename onto a target with the same bytes counts as installed", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/tool.partial-x`, "binary");
    // Another installer has already placed the identical binary.
    await FileTasks.writeText(`${dir}/tool`, "binary");
    const { calls, move } = failing(coded("EPERM"));
    await moveFileInto(`${dir}/tool.partial-x`, `${dir}/tool`, never, move);
    assertEquals(calls.length, 1);
    assertEquals(await FileTasks.readText(`${dir}/tool`), "binary");
  });
});

for (const code of ["EPERM", "EACCES", "EBUSY"]) {
  test(`a rename refused with ${code} is retried until it goes through`, async () => {
    await withTemp(async (dir) => {
      await FileTasks.writeText(`${dir}/tool.partial-x`, "new");
      await FileTasks.writeText(`${dir}/tool`, "old");
      const { calls, move } = failing(coded(code), coded(code));
      await moveFileInto(`${dir}/tool.partial-x`, `${dir}/tool`, never, move);
      assertEquals(calls.length, 3);
      assertEquals(await FileTasks.readText(`${dir}/tool`), "new");
    });
  });
}

test("a rename refused on every attempt rethrows the refusal", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/tool.partial-x`, "new");
    await FileTasks.writeText(`${dir}/tool`, "old");
    const refusal = coded("EPERM");
    const { calls, move } = failing(...Array(5).fill(refusal));
    const error = await assertRejects(() =>
      moveFileInto(`${dir}/tool.partial-x`, `${dir}/tool`, never, move)
    );
    assertEquals(error, refusal);
    assertEquals(calls.length, 5);
    assertEquals(await FileTasks.readText(`${dir}/tool`), "old");
  });
});

test("a rename failing for another reason is rethrown without a retry", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/tool.partial-x`, "new");
    const failure = coded("EXDEV");
    const { calls, move } = failing(failure);
    const error = await assertRejects(() =>
      moveFileInto(`${dir}/tool.partial-x`, `${dir}/tool`, never, move)
    );
    assertEquals(error, failure);
    assertEquals(calls.length, 1);
  });
});

test("a target that cannot be read is not taken for the same binary", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/tool.partial-x`, "new");
    // A directory in the way: reading it fails, so it vouches for nothing.
    await FileTasks.createDirectory(`${dir}/tool`);
    const failure = coded("EISDIR");
    const { move } = failing(failure);
    const error = await assertRejects(() =>
      moveFileInto(`${dir}/tool.partial-x`, `${dir}/tool`, never, move)
    );
    assertEquals(error, failure);
  });
});

test("a refused rename is forgiven once the target has become valid", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/tool.partial-x`, "new");
    let checks = 0;
    // Valid on the second check: another installer finished in between.
    const valid = () => Promise.resolve(++checks > 1);
    const { calls, move } = failing(coded("EPERM"));
    await moveFileInto(`${dir}/tool.partial-x`, `${dir}/tool`, valid, move);
    assertEquals(calls.length, 1);
  });
});

test("a target already valid is kept without a rename", async () => {
  await withTemp(async (dir) => {
    const { calls, move } = failing();
    await moveFileInto(
      `${dir}/tool.partial-x`,
      `${dir}/tool`,
      () => Promise.resolve(true),
      move,
    );
    assertEquals(calls.length, 0);
  });
});

test("a validity check that fails does not hide the refusal or stop the retry", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/tool.partial-x`, "new");
    let checks = 0;
    // The first check passes; the one after the refusal cannot read.
    const valid = () =>
      ++checks === 1 ? Promise.resolve(false) : Promise.reject(coded("EPERM"));
    const { calls, move } = failing(coded("EBUSY"));
    await moveFileInto(`${dir}/tool.partial-x`, `${dir}/tool`, valid, move);
    assertEquals(calls.length, 2);
    assertEquals(await FileTasks.readText(`${dir}/tool`), "new");
  });
});
