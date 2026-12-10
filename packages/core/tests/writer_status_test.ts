// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Unit: `RunStateWriter.checkSettledElsewhere`, the read a live run makes on a
 * timer to notice that another process cancelled or settled it, when the run
 * itself has written nothing that would have conflicted.
 */

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { Redactor } from "../src/redact.ts";
import { RunStateWriter } from "../src/state/writer.ts";
import type { RunRecord, RunStatus } from "../src/state/types.ts";
import { MemStateStore, runRecord } from "../../../tests/_fakes.ts";

const NOW = "2026-12-10T10:00:00.000Z";

/** The signal of a watch that is still running: never aborted. */
const live = new AbortController().signal;

/** A minimal run record with one target, `canary`. */
function sampleRecord(status: RunStatus): RunRecord {
  return runRecord({
    build: "Release",
    rootTarget: "canary",
    status,
    actor: "tester",
    createdAt: NOW,
    updatedAt: NOW,
    graph: [{ name: "canary", dependsOn: [] }],
    targets: { canary: { status: "running", meta: {} } },
  });
}

/** A store whose reads fail, as a state service having a bad moment does. */
class UnreadableStore extends MemStateStore {
  /** How many reads were attempted. */
  reads = 0;
  override getRun(): Promise<null> {
    this.reads++;
    return Promise.reject(new Error("503 from the state service"));
  }
}

/** A store whose next read can be held open until the test releases it. */
class GatedStore extends MemStateStore {
  /** Hold the next read until {@link open}. */
  hold = false;
  #release: () => void = () => {};
  override async getRun(): Promise<
    { record: RunRecord; version: string } | null
  > {
    if (this.hold) {
      this.hold = false;
      await new Promise<void>((resolve) => {
        this.#release = resolve;
      });
    }
    return await super.getRun();
  }
  /** Let the held read through. */
  open(): void {
    this.#release();
  }
}

/** A writer over `store` seeded `status`, counting the stops it asks for. */
async function writerFor(
  store: MemStateStore,
  status: RunStatus = "running",
): Promise<{ writer: RunStateWriter; stops: () => number }> {
  let stops = 0;
  const writer = await RunStateWriter.open(
    store,
    sampleRecord(status),
    () => NOW,
    new Redactor(),
    undefined,
    () => void stops++,
  );
  return { writer, stops: () => stops };
}

for (const settled of ["cancelling", "cancelled", "failed"] as const) {
  test(`a run another process moved to ${settled} is stopped by the read`, async () => {
    const store = new MemStateStore();
    const { writer, stops } = await writerFor(store);
    store.freshStatus = settled;
    assertEquals(await writer.checkSettledElsewhere(live), true);
    assertEquals(stops(), 1);
  });
}

test("a run still running, or parked, in the store is left alone", async () => {
  const store = new MemStateStore();
  const { writer, stops } = await writerFor(store);
  assertEquals(await writer.checkSettledElsewhere(live), false);
  store.freshStatus = "suspended";
  assertEquals(await writer.checkSettledElsewhere(live), false);
  assertEquals(stops(), 0);
});

test("a run this process has already settled reads nothing", async () => {
  const store = new MemStateStore();
  const { writer, stops } = await writerFor(store);
  await writer.markRunFinished(true);
  // Its own `succeeded` in the store is not somebody else's settlement.
  assertEquals(await writer.checkSettledElsewhere(live), false);
  assertEquals(stops(), 0);
});

test("a run this process no longer owns reads nothing", async () => {
  const store = new MemStateStore();
  const { writer, stops } = await writerFor(store);
  writer.disown();
  store.freshStatus = "cancelling";
  assertEquals(await writer.checkSettledElsewhere(live), false);
  assertEquals(stops(), 0);
});

test("a run settled here while the read was in flight is not stopped", async () => {
  const store = new GatedStore();
  const { writer, stops } = await writerFor(store);
  // The read is held open while this process writes its own terminal status,
  // so the `failed` the read then returns is this process's, not another's.
  store.hold = true;
  const check = writer.checkSettledElsewhere(live);
  await writer.markRunFinished(false);
  store.open();
  assertEquals(await check, false);
  assertEquals(stops(), 0);
});

test("a vanished record and an unreadable store both say nothing", async () => {
  const store = new MemStateStore();
  const { writer, stops } = await writerFor(store);
  store.vanish = true;
  assertEquals(await writer.checkSettledElsewhere(live), false);

  const unreadable = new UnreadableStore();
  const other = await writerFor(unreadable);
  assertEquals(await other.writer.checkSettledElsewhere(live), false);
  assertEquals(unreadable.reads, 1);
  assertEquals(stops() + other.stops(), 0);
});

test("a read that completes after the watch stopped is not acted on", async () => {
  const store = new GatedStore();
  const { writer, stops } = await writerFor(store);
  store.freshStatus = "cancelling";
  const watch = new AbortController();
  store.hold = true;
  const check = writer.checkSettledElsewhere(watch.signal);
  // The run's targets stop, so the watch stops, while the read is in flight.
  watch.abort();
  store.open();
  assertEquals(await check, false);
  assertEquals(stops(), 0);
  // Without a stopped watch, the same record stops the run.
  assertEquals(await writer.checkSettledElsewhere(live), true);
});
