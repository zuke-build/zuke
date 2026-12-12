// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { ProcessTasks, RuntimeTasks } from "@zuke/core";
import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { holdingSignals } from "../src/signals.ts";
import { defaultSystem } from "../src/system.ts";

/** A shell script, started by this process, so `$PPID` is this process. */
function shell(script: string) {
  return ProcessTasks.spawn("sh", (s) => s.args("-c", script));
}

// Windows has no signal to send another process.
const ignore = RuntimeTasks.os() === "windows";

test({
  name: "holdingSignals leaves a Ctrl-C to the child, which shares it",
  // `deno test` stops at a SIGINT of its own; global_cli_signal_e2e.ts proves
  // this one there, in a process of its own.
  ignore: ignore || RuntimeTasks.facts().name === "deno",
  fn: async () => {
    const code = await holdingSignals((watch) =>
      watch(shell("kill -INT $PPID; sleep 0.3; exit 4"))
    );
    assertEquals(code, 4);
  },
});

for (const signal of ["TERM", "HUP"]) {
  test({
    name: `holdingSignals forwards SIG${signal} to the child and outlives it`,
    ignore,
    fn: async () => {
      const code = await holdingSignals((watch) =>
        watch(shell(
          `trap 'exit 9' ${signal}; kill -${signal} $PPID; ` +
            "i=0; while [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done",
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
    const code = await holdingSignals(async (watch) => {
      await shell("kill -TERM $PPID").status;
      await defaultSystem.sleep(50);
      return await watch(shell("exec sleep 10"));
    });
    assertEquals(code === 0, false);
  },
});

test({
  name: "a signal that finds its child already gone is no failure",
  ignore,
  fn: async () => {
    const ended = await holdingSignals(async (watch, stopped) => {
      const before = stopped();
      await shell("kill -TERM $PPID").status;
      await defaultSystem.sleep(50);
      const child = shell("exit 5");
      await child.status;
      return [before, await watch(child), stopped()];
    });
    // The child never saw it, so the caller is told.
    assertEquals(ended, [null, 5, 143]);
  },
});
