// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertRejects } from "../../../tests/_assert.ts";
import {
  defaultReadEnv,
  delay,
  envFlag,
  isAlreadyExists,
  isBusy,
  isNotFound,
  isPermissionDenied,
  messageOf,
  readFileOrNull,
  readTextOrNull,
  runWithTimeout,
  sha256Hex,
  statOrNull,
  writeFileEnsuringDir,
  writeTextEnsuringDir,
} from "../src/internal.ts";
import { withTemp, withTempCwd } from "../../../tests/_temp.ts";
import { EnvTasks, FileTasks } from "../mod.ts";

test("messageOf reads an Error's message, else stringifies", () => {
  assertEquals(messageOf(new Error("boom")), "boom");
  assertEquals(messageOf("plain"), "plain");
  assertEquals(messageOf(42), "42");
});

test("delay resolves after the given time", async () => {
  const start = performance.now();
  await delay(10);
  assertEquals(performance.now() - start >= 8, true);
});

test("sha256Hex returns the known lowercase-hex digest", async () => {
  // The canonical SHA-256 of the empty string.
  assertEquals(
    await sha256Hex(""),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
  // …and of "abc", the other vector everyone's test suite carries. A known
  // answer is what separates "this hashes something" from "this hashes what
  // SHA-256 says it should".
  assertEquals(
    await sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  // Distinct inputs differ; the same input is stable.
  assertEquals(await sha256Hex("a") === await sha256Hex("b"), false);
  assertEquals(await sha256Hex("x"), await sha256Hex("x"));
});

test("sha256Hex digests bytes the same as the text they encode", async () => {
  // Multi-byte on purpose: an ASCII string would pass even if the encoding
  // step were wrong, since one character would be one byte either way.
  const text = "zuke café";
  assertEquals(
    await sha256Hex(new TextEncoder().encode(text)),
    await sha256Hex(text),
  );
});

test("the NotFound readers return null, and the writers create parents", async () => {
  await withTemp(async (root) => {
    assertEquals(await readTextOrNull(`${root}/missing.txt`), null);
    assertEquals(await readFileOrNull(`${root}/missing.bin`), null);
    assertEquals(await statOrNull(`${root}/missing`), null);

    await writeTextEnsuringDir(`${root}/nested/deep/a.txt`, "text");
    assertEquals(await readTextOrNull(`${root}/nested/deep/a.txt`), "text");

    await writeFileEnsuringDir(
      `${root}/nested/deep/b.bin`,
      new Uint8Array([1, 2]),
    );
    assertEquals(
      await readFileOrNull(`${root}/nested/deep/b.bin`),
      new Uint8Array([1, 2]),
    );

    const info = await statOrNull(`${root}/nested`);
    assertEquals(info?.isDirectory, true);
  });
});

test("a parentless path is written where it is, with no mkdir", async () => {
  // `slash > 0`, not `!== -1`: a bare name has no parent to create, and a
  // root-level path's parent is the root, which already exists. Either would
  // otherwise `Deno.mkdir("")` and throw.
  await withTempCwd(async (root) => {
    await writeTextEnsuringDir("bare.txt", "here");
    assertEquals(await readTextOrNull(`${root}/bare.txt`), "here");
  });
});

test("defaultReadEnv reads a set variable through the process env", () => {
  EnvTasks.set("ZUKE_INTERNAL_TEST", "value");
  try {
    assertEquals(defaultReadEnv("ZUKE_INTERNAL_TEST"), "value");
  } finally {
    EnvTasks.delete("ZUKE_INTERNAL_TEST");
  }
  assertEquals(defaultReadEnv("ZUKE_INTERNAL_TEST_UNSET"), undefined);
});

test({
  name: "defaultReadEnv returns undefined when env access is denied (throws)",
  denoOnly: "stubs Deno.env.get, which only Deno has",
  fn: () => {
    // The whole point of the try/catch: a denied --allow-env must yield undefined,
    // not a thrown PermissionDenied. Stub Deno.env.get to throw, as the test suite
    // itself runs with -A and can't otherwise reach the catch branch.
    const original = Deno.env.get;
    Deno.env.get = () => {
      throw new Deno.errors.PermissionDenied("env access denied");
    };
    try {
      assertEquals(defaultReadEnv("ANYTHING"), undefined);
    } finally {
      Deno.env.get = original;
    }
  },
});

test("runWithTimeout without a bound runs fn to completion", async () => {
  let ran = false;
  await runWithTimeout(() => {
    ran = true;
  }, undefined);
  assertEquals(ran, true);
});

test("runWithTimeout resolves when fn finishes within the bound", async () => {
  let ran = false;
  await runWithTimeout(async () => {
    await delay(1);
    ran = true;
  }, 1000);
  assertEquals(ran, true);
});

test("runWithTimeout rejects with a timeout error when fn overruns", async () => {
  await assertRejects(
    () => runWithTimeout(() => delay(1000), 5),
    Error,
    "timed out after 5ms",
  );
});

test("runWithTimeout awaits a non-void fn's thenable and discards its value", async () => {
  // A body may return a value (e.g. a *Tasks call's CommandOutput promise);
  // the result is awaited — so a timeout still bounds it — then dropped.
  let settled = false;
  const out = await runWithTimeout(async () => {
    await delay(1);
    settled = true;
    return 42;
  }, 1000);
  assertEquals(settled, true);
  assertEquals(out, undefined);
});

test("runWithTimeout discards a returned value on the no-bound (undefined timeout) path", async () => {
  // The unbounded branch returns the mapped promise directly, so its own
  // `.then(() => undefined)` — not the timeout branch's `resolve()` — is what
  // drops the value here.
  const out = await runWithTimeout(
    () => Promise.resolve({ code: 0 }),
    undefined,
  );
  assertEquals(out, undefined);
});

test("runWithTimeout propagates a rejection from fn", async () => {
  await assertRejects(
    () => runWithTimeout(() => Promise.reject(new Error("inner")), 1000),
    Error,
    "inner",
  );
});

test("envFlag: unset and empty are off", () => {
  assertEquals(envFlag(undefined), false);
  assertEquals(envFlag(""), false);
  assertEquals(envFlag("   "), false);
});

test("envFlag: the conventional negatives are off, whatever their case", () => {
  // FALSE must not mean the opposite of false. That is the defect this
  // replaced: a hand-rolled comparison against the lowercase spellings.
  for (const value of ["false", "FALSE", "False", "0", "no", "NO", " false "]) {
    assertEquals(envFlag(value), false, value);
  }
});

test("envFlag: anything else is on", () => {
  // An unfamiliar value still means the variable was set on purpose; refusing
  // to guess would be a silent no.
  for (const value of ["1", "true", "TRUE", "yes", "on", "please"]) {
    assertEquals(envFlag(value), true, value);
  }
});

/** An error carrying an operating-system code, as Node's file system throws. */
function coded(code: string): Error {
  return Object.assign(new Error(code), { code });
}

test("the error checks read the code every runtime sets", async () => {
  // What the file system really throws.
  await withTemp(async (dir) => {
    const missing = await FileTasks.stat(`${dir}/nope`).catch((e: unknown) =>
      e
    );
    assertEquals(isNotFound(missing), true);
    const exists = await FileTasks.writeText(dir, "", (s) => s.createNew())
      .catch((e: unknown) => e);
    assertEquals(isAlreadyExists(exists), true);
    assertEquals(isNotFound(exists), false);
  });

  // A coded error with no Deno class, as another runtime throws.
  assertEquals(isNotFound(coded("ENOENT")), true);
  assertEquals(isAlreadyExists(coded("EEXIST")), true);
  assertEquals(isPermissionDenied(coded("EACCES")), true);
  assertEquals(isPermissionDenied(coded("EPERM")), true);
  assertEquals(isBusy(coded("EBUSY")), true);

  // Each check answers for its own code only, and never for a non-error.
  assertEquals(isNotFound(coded("EEXIST")), false);
  assertEquals(isAlreadyExists(coded("ENOENT")), false);
  assertEquals(isPermissionDenied(coded("ENOENT")), false);
  assertEquals(isBusy(coded("EPERM")), false);
  assertEquals(isNotFound(coded("ENOTDIR")), false);
  assertEquals(isNotFound(new Error("ENOENT")), false);
  assertEquals(isNotFound(Object.assign(new Error("n"), { code: 2 })), false);
  for (const value of [undefined, null, "ENOENT", { code: "ENOENT" }]) {
    assertEquals(isNotFound(value), false);
  }
});

test({
  name: "the error checks still know Deno's own error classes",
  denoOnly: "builds Deno's error classes, which only Deno has",
  fn: () => {
    // A Deno error built by hand carries no code, and is still recognised.
    assertEquals(isNotFound(new Deno.errors.NotFound("x")), true);
    assertEquals(isAlreadyExists(new Deno.errors.AlreadyExists("x")), true);
    assertEquals(
      isPermissionDenied(new Deno.errors.PermissionDenied("x")),
      true,
    );

    // An error of Deno's own is judged by its class alone, whatever its code.
    const mislabelled = Object.assign(new Deno.errors.InvalidData("x"), {
      code: "ENOENT",
    });
    assertEquals(isNotFound(mislabelled), false);
  },
});
