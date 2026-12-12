// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * How `zuke` takes a signal while a process it started does the work.
 *
 * The launchers `exec` the build, so there is no parent to get in the way.
 * This command is a real parent, and must not die before its child: a build
 * would be orphaned with its exit code lost, and an interrupted install would
 * leave its lock behind.
 *
 * @module
 */

import { type ChildProcess, ProcessTasks, RuntimeTasks } from "@zuke/core";

/** The signals the parent listens for. */
type HeldSignal = "SIGINT" | "SIGTERM" | "SIGHUP" | "SIGBREAK";

/** Their numbers, which a shell adds to 128 for the exit code. */
const SIGNAL_NUMBERS: Readonly<Record<HeldSignal, number>> = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGTERM: 15,
  SIGBREAK: 21,
};

/**
 * Run `body` with the signals held, and stop holding them when it settles.
 * `body` names each child it starts to `watch`, which returns its exit code,
 * and asks `stopped` whether a signal came: the exit code to end with, 128 and
 * the signal's number, or `null`. The child may have missed it by exiting
 * first, so a caller with more to do asks before going on.
 *
 * A Ctrl-C reaches the whole foreground group, and the child's own handler
 * acts on it (a build cancels gracefully, and a second Ctrl-C force-exits), so
 * SIGINT is only **ignored** here: forwarding it would deliver that second
 * signal. SIGTERM and SIGHUP can be addressed to one process, so they are
 * **forwarded**. Windows has neither to listen for; its Ctrl-Break is ignored
 * like Ctrl-C.
 *
 * A signal that arrives before the child has started is given to it when it
 * does.
 */
export async function holdingSignals<T>(
  body: (
    watch: (child: ChildProcess) => Promise<number>,
    stopped: () => number | null,
  ) => Promise<T>,
): Promise<T> {
  let running: ChildProcess | undefined;
  let owed: HeldSignal | undefined;
  let came: HeldSignal | undefined;
  const deliver = (child: ChildProcess, signal: HeldSignal): void => {
    try {
      child.kill(signal);
    } catch {
      // It already exited; its status is what the caller awaits.
    }
  };
  const hold = (signal: HeldSignal, forward: boolean): void => {
    came = signal;
    if (running === undefined) owed = signal;
    else if (forward) deliver(running, signal);
  };
  const signals: Array<[HeldSignal, () => void]> =
    RuntimeTasks.os() === "windows"
      ? [
        ["SIGINT", () => hold("SIGINT", false)],
        ["SIGBREAK", () => hold("SIGBREAK", false)],
      ]
      : [
        ["SIGINT", () => hold("SIGINT", false)],
        ["SIGTERM", () => hold("SIGTERM", true)],
        ["SIGHUP", () => hold("SIGHUP", true)],
      ];
  for (const [signal, handler] of signals) {
    ProcessTasks.addSignalListener(signal, handler);
  }
  try {
    return await body(async (child) => {
      running = child;
      if (owed !== undefined) deliver(child, owed);
      try {
        return (await child.status).code;
      } finally {
        running = undefined;
      }
    }, () => came === undefined ? null : 128 + SIGNAL_NUMBERS[came]);
  } finally {
    for (const [signal, handler] of signals) {
      ProcessTasks.removeSignalListener(signal, handler);
    }
  }
}
