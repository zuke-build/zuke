// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The watch a live run keeps on its own record, so a cancel from another
 * process stops it within seconds rather than at its next state write.
 *
 * A run learns that another process settled it when one of its writes
 * conflicts. A body that runs for minutes writes nothing, so without a watch a
 * `zuke cancel` would only reach the process once that body had finished, and a
 * canary would bake and promote after it was cancelled. The watch re-reads the
 * record on a timer; the writer decides what a read means
 * (`RunStateWriter.checkSettledElsewhere`).
 *
 * @module
 */

import { clearInterval, setInterval } from "node:timers";

/**
 * How often a live run re-reads its record, in milliseconds.
 *
 * One read of one record every five seconds: a cancel stops a running body
 * within that, and even a remote state service sees a small load next to the
 * writes a run already makes.
 */
export const RUN_STATUS_POLL_MS = 5_000;

/**
 * Reject a poll interval the timer cannot honour, before the run starts rather
 * than once its record says `running`.
 *
 * @param ms The requested interval, in milliseconds.
 * @throws {RangeError} If `ms` is not a whole number from 1 to the longest
 *   interval a timer keeps, about 24.8 days.
 */
export function checkStatusPollMs(ms: number): void {
  if (Number.isInteger(ms) && ms > 0 && ms <= MAX_TIMER_MS) return;
  throw new RangeError(
    `statusPollMs must be a whole number of milliseconds from 1 to ` +
      `${MAX_TIMER_MS}, got ${ms}`,
  );
}

/**
 * The longest interval a timer keeps. Past it the runtime fires after 1 ms
 * instead, which would read the store about a thousand times a second.
 */
const MAX_TIMER_MS = 2_147_483_647;

/** A running watch. Stop it once the run's targets have stopped. */
export interface StatusWatch {
  /** Stop the timer, and any read in flight from acting. Safe to call more than once. */
  stop(): void;
}

/**
 * Call `check` every `intervalMs` until it reports `true` or the watch is
 * stopped.
 *
 * A check still in flight when the next tick comes is not overlapped: a slow
 * store gets one read at a time, never a queue of them. The timer never keeps
 * the process alive.
 *
 * Stopping clears the timer, and aborts the signal each check is given. A read
 * already in flight still completes, so the check must not act on it once that
 * signal has aborted: by then the run's targets have stopped, and the run's
 * settlement is this process's own.
 *
 * @param check Re-reads the run; `true` means it was stopped and the watch is
 *   done. `stopped` aborts when the watch is stopped.
 * @param intervalMs The gap between reads, in milliseconds, already accepted
 *   by {@link checkStatusPollMs}.
 */
export function watchRunStatus(
  check: (stopped: AbortSignal) => Promise<boolean>,
  intervalMs: number,
): StatusWatch {
  const stopping = new AbortController();
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    check(stopping.signal).then(
      (done) => {
        busy = false;
        if (done) clearInterval(timer);
      },
      () => {
        busy = false;
      },
    );
  }, intervalMs);
  timer.unref();
  return {
    stop: () => {
      clearInterval(timer);
      stopping.abort();
    },
  };
}
