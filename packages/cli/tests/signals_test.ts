// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { ProcessTasks, RuntimeTasks } from "@zuke/core";
import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { EVAL } from "../../../tests/_eval.ts";
import { until } from "../../../tests/_until.ts";
import { holdingSignals } from "../src/signals.ts";

/** A child running `script`, whose `process.ppid` is this process. */
function child(script: string) {
  return ProcessTasks.spawn(
    RuntimeTasks.execPath(),
    (s) => s.args(EVAL, script),
  );
}

/** A script that sends this process `signal`. */
const signalParent = (signal: string) =>
  `process.kill(process.ppid, "${signal}");`;

/** A script that stays, and fails when nothing has stopped it in 10 s. */
const STAY = "setTimeout(() => process.exit(1), 10000);";

/** Send this process a SIGTERM, and return once `stopped` says it came. */
async function terminated(stopped: () => number | null): Promise<void> {
  await child(signalParent("SIGTERM")).status;
  await until("the SIGTERM", () => stopped() !== null);
}

// Windows has no signal to send another process.
const ignore = RuntimeTasks.os() === "windows";

test({
  name: "holdingSignals leaves a Ctrl-C to the child, which shares it",
  // `deno test` stops at a SIGINT of its own; global_cli_signal_e2e.ts proves
  // this one there, in a process of its own.
  ignore: ignore || RuntimeTasks.facts().name === "deno",
  fn: async () => {
    const ended = await holdingSignals(async (watch, stopped) => {
      // Ends by itself only after its stdin closes, so once the signal came.
      const build = ProcessTasks.spawn(
        RuntimeTasks.execPath(),
        (s) =>
          s.args(
            EVAL,
            `process.stdin.on("end", () => process.exit(4)).resume();` +
              signalParent("SIGINT"),
          ).stdin("piped"),
      );
      const code = watch(build);
      await until("the SIGINT", () => stopped() !== null);
      await build.stdin.close();
      return [await code, stopped()];
    });
    assertEquals(ended, [4, 130]);
  },
});

for (const signal of ["SIGTERM", "SIGHUP"]) {
  test({
    name: `holdingSignals forwards ${signal} to the child and outlives it`,
    ignore,
    fn: async () => {
      const code = await holdingSignals((watch) =>
        watch(child(
          `process.on("${signal}", () => process.exit(9));` +
            signalParent(signal) + STAY,
        ))
      );
      assertEquals(code, 9);
    },
  });
}

test({
  name: "a signal that arrives before the child starts is given to it",
  ignore,
  fn: async () => {
    const code = await holdingSignals(async (watch, stopped) => {
      await terminated(stopped);
      return await watch(child(STAY));
    });
    // Ended by the signal, not by itself.
    assertEquals(code, 143);
  },
});

test({
  name: "a signal that finds its child already gone is no failure",
  ignore,
  fn: async () => {
    const ended = await holdingSignals(async (watch, stopped) => {
      const before = stopped();
      await terminated(stopped);
      const gone = child("process.exit(5)");
      await gone.status;
      return [before, await watch(gone), stopped()];
    });
    // The child never saw it, so the caller is told.
    assertEquals(ended, [null, 5, 143]);
  },
});
