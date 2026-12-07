// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { reviewedHead } from "../src/reviewed_head.ts";

const MERGE = "a".repeat(40);
const BASE = "b".repeat(40);
const HEAD = "c".repeat(40);

/** A git whose `ref` resolves to {@link MERGE}, a merge of `parents`. */
function git(ref: string, parents: string[] = [BASE, HEAD]) {
  const asked: string[][] = [];
  const run = (argv: string[]) => {
    asked.push(argv);
    if (argv[1] === "rev-parse") {
      return argv.at(-1) === `${ref}^{commit}`
        ? Promise.resolve(`${MERGE}\n`)
        : Promise.reject(new Error("unknown revision"));
    }
    return Promise.resolve(
      `tree 1\n${parents.map((p) => `parent ${p}`).join("\n")}\n\nMerge\n`,
    );
  };
  return { run, asked };
}

const env = (vars: Record<string, string>) => (name: string) => vars[name];

test("a pull_request checkout of the event's merge commit stands for its second parent", async () => {
  const { run } = git("HEAD");
  assertEquals(
    await reviewedHead(
      run,
      env({ GITHUB_REF: "refs/pull/7/merge", GITHUB_SHA: MERGE }),
      undefined,
    ),
    HEAD,
  );
});

test("a fetched merge ref stands for its second parent, whatever the event", async () => {
  const ref = "refs/zuke/pull/7/merge";
  const { run } = git(ref);
  assertEquals(await reviewedHead(run, env({}), ref), HEAD);
});

test("a checkout that is not the event's merge commit cannot be pinned", async () => {
  const { run, asked } = git("HEAD");
  assertEquals(
    await reviewedHead(
      run,
      env({ GITHUB_REF: "refs/pull/7/merge", GITHUB_SHA: "d".repeat(40) }),
      undefined,
    ),
    undefined,
  );
  // Refused before the commit was read.
  assertEquals(asked.length, 1);
});

test("no pull request merge ref, no head", async () => {
  const { run, asked } = git("HEAD");
  assertEquals(
    await reviewedHead(run, env({ GITHUB_REF: "refs/heads/main" }), undefined),
    undefined,
  );
  assertEquals(asked, []);
});

test("a commit that is not a two-parent merge, or odd git output, cannot be pinned", async () => {
  const ref = "refs/zuke/pull/7/merge";
  assertEquals(
    await reviewedHead(git(ref, [BASE]).run, env({}), ref),
    undefined,
  );
  assertEquals(
    await reviewedHead(git(ref, [BASE, "nope"]).run, env({}), ref),
    undefined,
  );
  assertEquals(
    await reviewedHead(() => Promise.resolve("HEAD"), env({}), ref),
    undefined,
  );
  assertEquals(
    await reviewedHead(() => Promise.reject(new Error("no git")), env({}), ref),
    undefined,
  );
});
