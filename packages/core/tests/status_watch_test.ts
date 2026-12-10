// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Unit: the timer a live run keeps on its own record (`watchRunStatus`) and
 * the check on its interval.
 */

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertThrows } from "../../../tests/_assert.ts";
import { until } from "../../../tests/_until.ts";
import {
  checkStatusPollMs,
  RUN_STATUS_POLL_MS,
  watchRunStatus,
} from "../src/state/status_watch.ts";

/** Resolve after `ms` milliseconds. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("checkStatusPollMs takes a positive whole number of milliseconds", () => {
  checkStatusPollMs(1);
  checkStatusPollMs(RUN_STATUS_POLL_MS);
  checkStatusPollMs(2 ** 31 - 1);
  // Past a timer's longest interval the runtime fires after 1 ms instead.
  for (
    const bad of [0, -5, 2.5, 2 ** 31, Number.NaN, Number.POSITIVE_INFINITY]
  ) {
    assertThrows(() => checkStatusPollMs(bad), RangeError, "statusPollMs");
  }
});

test("the watch reads until a read stops the run, then reads no more", async () => {
  let reads = 0;
  const watch = watchRunStatus(() => Promise.resolve(++reads === 3), 5);
  await until("the third read", () => reads >= 3);
  await sleep(40);
  assertEquals(reads, 3);
  watch.stop();
});

test("a slow read is never overlapped by the next tick", async () => {
  let reads = 0;
  let inFlight = 0;
  let most = 0;
  let release: () => void = () => {};
  const watch = watchRunStatus(async () => {
    reads++;
    inFlight++;
    most = Math.max(most, inFlight);
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    inFlight--;
    return false;
  }, 5);
  await until("the first read", () => reads === 1);
  // Many ticks pass while that read is held open.
  await sleep(40);
  assertEquals(reads, 1);
  release();
  await until("a second read", () => reads === 2);
  watch.stop();
  release();
  assertEquals(most, 1);
});

test("a read that rejects does not end the watch", async () => {
  let reads = 0;
  const watch = watchRunStatus(() => {
    reads++;
    return Promise.reject(new Error("store down"));
  }, 5);
  await until("a read after a rejected one", () => reads >= 2);
  watch.stop();
});

test("a stopped watch reads no more, and stopping twice is harmless", async () => {
  let reads = 0;
  const watch = watchRunStatus(() => Promise.resolve(++reads < 0), 5);
  await until("a read", () => reads >= 1);
  watch.stop();
  watch.stop();
  const seen = reads;
  await sleep(40);
  assertEquals(reads, seen);
});

test("stopping the watch aborts the signal a read in flight was given", async () => {
  let seen: AbortSignal | undefined;
  const watch = watchRunStatus((stopped) => {
    seen = stopped;
    return new Promise<boolean>(() => {});
  }, 5);
  await until("a read", () => seen !== undefined);
  assertEquals(seen?.aborted, false);
  watch.stop();
  assertEquals(seen?.aborted, true);
});
