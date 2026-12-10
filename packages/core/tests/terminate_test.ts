// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import type { CommandStatus, Signal } from "../src/signal.ts";
import { terminateProcess } from "../src/terminate.ts";

/**
 * A stand-in for a child process that records the signals it receives and
 * exits only when told to — the seam the escalation logic is tested through.
 */
function fakeChild(
  options: { exitsOn?: Signal; killThrows?: boolean } = {},
) {
  const signals: Signal[] = [];
  // The Promise executor runs synchronously, so `exit` is assigned before use;
  // the no-op initialiser keeps the field definitely assigned without a `!`.
  let exit: () => void = () => {};
  const status = new Promise<CommandStatus>((resolve) => {
    exit = () => resolve({ success: false, code: 137, signal: "SIGKILL" });
  });
  return {
    signals,
    status,
    kill(signal: Signal = "SIGTERM") {
      if (options.killThrows) throw new TypeError("process already exited");
      signals.push(signal);
      if (signal === "SIGKILL" || signal === options.exitsOn) exit();
    },
  };
}

test("terminateProcess stops at SIGTERM when the process exits in grace", async () => {
  const child = fakeChild({ exitsOn: "SIGTERM" });
  await terminateProcess(child, "SIGTERM", 30_000);
  assertEquals(child.signals, ["SIGTERM"]);
});

test("terminateProcess escalates to SIGKILL when the grace window expires", async () => {
  const child = fakeChild(); // ignores SIGTERM entirely
  await terminateProcess(child, "SIGTERM", 5);
  assertEquals(child.signals, ["SIGTERM", "SIGKILL"]);
});

test("terminateProcess sends the requested signal", async () => {
  const child = fakeChild({ exitsOn: "SIGINT" });
  await terminateProcess(child, "SIGINT", 30_000);
  assertEquals(child.signals, ["SIGINT"]);
});

test("terminateProcess treats an already-exited process as stopped", async () => {
  const child = fakeChild({ killThrows: true });
  await terminateProcess(child, "SIGTERM", 5);
  // Nothing was delivered, and it did not wait out the grace window or throw.
  assertEquals(child.signals, []);
});

test("terminateProcess tolerates a process that exits as SIGKILL is sent", async () => {
  const child = fakeChild();
  let killed = 0;
  const racing = {
    status: child.status,
    kill(signal: Signal = "SIGTERM") {
      killed++;
      // The first signal lands; by the time the escalation fires the process is
      // gone, so the second kill throws — which must not surface.
      if (killed > 1) throw new TypeError("process already exited");
      child.signals.push(signal);
      setTimeout(() => child.kill("SIGKILL"), 20);
    },
  };
  await terminateProcess(racing, "SIGTERM", 5);
  assertEquals(killed, 2);
});

/**
 * A process group whose leader exits on `SIGTERM` while a member it started
 * ignores it: the group lingers until a `SIGKILL` reaches it, or until
 * `quitsAfterMs` when the member ends on its own. `kill` reaches the group
 * even after the leader has gone, and then throws, as a tree child's does.
 */
function lingeringGroup(leaderExited = false, quitsAfterMs?: number) {
  const signals: Signal[] = [];
  let leaderGone = leaderExited;
  let memberGone = false;
  let exit: () => void = () => {};
  const status = new Promise<CommandStatus>((resolve) => {
    exit = () => resolve({ success: false, code: 143, signal: "SIGTERM" });
  });
  if (leaderExited) exit();
  if (quitsAfterMs !== undefined) {
    setTimeout(() => memberGone = true, quitsAfterMs);
  }
  return {
    signals,
    status,
    lingers: () => !memberGone,
    kill(signal: Signal = "SIGTERM") {
      signals.push(signal);
      if (signal === "SIGKILL") memberGone = true;
      if (leaderGone) throw new TypeError("process already exited");
      leaderGone = true;
      exit();
    },
  };
}

test("terminateProcess kills a group that outlives its leader once the grace window expires", async () => {
  const group = lingeringGroup();
  await terminateProcess(group, "SIGTERM", 30);
  assertEquals(group.signals, ["SIGTERM", "SIGKILL"]);
  assertEquals(group.lingers(), false);
});

test("terminateProcess reaches the group of a leader that had already exited", async () => {
  const group = lingeringGroup(true);
  await terminateProcess(group, "SIGTERM", 30);
  assertEquals(group.signals, ["SIGTERM", "SIGKILL"]);
});

test("terminateProcess leaves a group that empties within the grace window", async () => {
  const group = lingeringGroup(false, 10);
  await terminateProcess(group, "SIGTERM", 30_000);
  assertEquals(group.signals, ["SIGTERM"]);
});

test("terminateProcess is done at once with an exited leader whose group has gone", async () => {
  const group = lingeringGroup(true, 0);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await terminateProcess(group, "SIGTERM", 30_000);
  assertEquals(group.signals, ["SIGTERM"]);
});
