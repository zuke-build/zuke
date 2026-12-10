// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The status poll's interval is stated in prose in exactly two places: the
 * `statusPollMs` JSDoc and `docs/run-context.md`, which the other pages link
 * to. These tests tie both to `RUN_STATUS_POLL_MS`, so tuning the constant
 * without the prose fails here.
 */

import { test } from "./_testing.ts";
import { FileTasks } from "@zuke/core";
import { assertEquals, assertStringIncludes } from "./_assert.ts";
import { RUN_STATUS_POLL_MS } from "../packages/core/src/state/status_watch.ts";

/** The spelled-out numbers the docs use, by value. */
const WORDS: Readonly<Record<number, string>> = {
  1: "one",
  2: "two",
  3: "three",
  5: "five",
  10: "ten",
  15: "fifteen",
  30: "thirty",
};

/** The interval as the prose writes it: "five seconds". */
function spelled(ms: number): string {
  const seconds = ms / 1000;
  return `${WORDS[seconds] ?? String(seconds)} seconds`;
}

test("the poll interval reads as whole seconds", () => {
  assertEquals(RUN_STATUS_POLL_MS % 1000, 0);
  assertEquals(spelled(5_000), "five seconds");
  assertEquals(spelled(7_000), "7 seconds");
});

test("docs/run-context.md states the poll interval the constant holds", async () => {
  const doc = await FileTasks.readText("docs/run-context.md");
  assertStringIncludes(
    doc.replace(/\s+/g, " "),
    `every ${spelled(RUN_STATUS_POLL_MS)} by default`,
  );
});

test("the statusPollMs JSDoc states the default the constant holds", async () => {
  const source = await FileTasks.readText("packages/core/src/executor.ts");
  assertStringIncludes(
    source,
    `Defaults to ${spelled(RUN_STATUS_POLL_MS)}.`,
  );
});
