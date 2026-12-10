// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Unit tests for `process_tree.ts`: which children get a process group of
 * their own, how a {@link TreeChild} stops what its child started, and how an
 * abort signal stops a child. Over a fake child: no process is started.
 */

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertThrows } from "../../../tests/_assert.ts";
import type { ChildProcess } from "../src/process.ts";
import {
  killTrees,
  stopOnAbort,
  TreeChild,
  type TreeStop,
  treeStop,
} from "../src/process_tree.ts";
import type { CommandStatus, Signal } from "../src/signal.ts";

/** A child that records the signals sent to it and exits when told. */
class FakeChild implements ChildProcess {
  readonly signals: Signal[] = [];
  readonly pid: number;
  readonly status: Promise<CommandStatus>;
  #exit: (status: CommandStatus) => void = () => {};
  #exited = false;

  constructor(pid = 42) {
    this.pid = pid;
    this.status = new Promise((resolve) => {
      this.#exit = resolve;
    });
  }

  kill(signal: Signal = "SIGTERM"): void {
    if (this.#exited) {
      throw new TypeError("Child process has already terminated");
    }
    this.signals.push(signal);
  }

  /** End the child with `code`. */
  async exit(code = 0): Promise<void> {
    this.#exited = true;
    this.#exit({ success: code === 0, code, signal: null });
    await this.status;
    // Let the TreeChild see the exit.
    await Promise.resolve();
  }

  get stdin(): WritableStream<Uint8Array> {
    return new WritableStream();
  }

  get stdout(): ReadableStream<Uint8Array> {
    return new ReadableStream();
  }

  get stderr(): ReadableStream<Uint8Array> {
    return new ReadableStream();
  }
}

/** A group stop that records what it signals. */
function recordingGroup(
  sent: Array<[number, Signal]>,
  fails = false,
  alive: { value: boolean } = { value: false },
): TreeStop {
  return {
    kind: "group",
    signal: (pgid, signal) => {
      sent.push([pgid, signal]);
      if (fails) throw new Error("ESRCH");
    },
    alive: () => alive.value,
  };
}

/** Long enough for a watch on an exited child's group to look again. */
const WATCH_TICK = () => new Promise((resolve) => setTimeout(resolve, 400));

/** The stoppers {@link treeStop} picks from, recognisable by identity. */
const STOPPERS = {
  signal: () => {},
  alive: () => false,
  end: () => Promise.resolve(true),
};

/** The kind of stop for a child, POSIX unless `windows`. */
function kindFor(
  tree: boolean,
  stdin: "piped" | "null" | "inherit" | undefined,
  terminal: boolean,
  windows = false,
  canSignal = true,
): string {
  return treeStop(
    {
      tree,
      windows,
      stdin,
      stdinIsTerminal: () => terminal,
      canSignalGroups: () => canSignal,
    },
    STOPPERS,
  ).kind;
}

test("treeStop: a child not asked to be stopped with its tree is stopped alone", () => {
  assertEquals(kindFor(false, "null", false), "alone");
  assertEquals(kindFor(false, "null", false, true), "alone");
});

test("treeStop: on POSIX a child that cannot read the terminal gets a group of its own", () => {
  assertEquals(kindFor(true, "piped", true), "group");
  assertEquals(kindFor(true, "null", true), "group");
  assertEquals(kindFor(true, "inherit", false), "group");
  assertEquals(kindFor(true, undefined, false), "group");
  const stop = treeStop({
    tree: true,
    windows: false,
    stdin: "null",
    stdinIsTerminal: () => false,
    canSignalGroups: () => true,
  }, STOPPERS);
  assertEquals(
    stop.kind === "group" && stop.signal === STOPPERS.signal &&
      stop.alive === STOPPERS.alive,
    true,
  );
});

test("treeStop: a child is stopped alone where this process may not signal a group", () => {
  assertEquals(kindFor(true, "null", false, false, false), "alone");
  // Windows walks the tree with taskkill, which needs no group signal.
  assertEquals(kindFor(true, "null", false, true, false), "tree");
});

test("treeStop: a child that reads the terminal stays in its group, stopped alone", () => {
  assertEquals(kindFor(true, "inherit", true), "alone");
  assertEquals(kindFor(true, undefined, true), "alone");
});

test("treeStop: on Windows a tree is walked, whatever its stdin", () => {
  assertEquals(kindFor(true, "inherit", true, true), "tree");
  const stop = treeStop({
    tree: true,
    windows: true,
    stdin: "null",
    stdinIsTerminal: () => false,
    canSignalGroups: () => true,
  }, STOPPERS);
  assertEquals(stop.kind === "tree" && stop.end === STOPPERS.end, true);
});

test("TreeChild: a group child's kill signals the group, which holds the child, once", async () => {
  const child = new FakeChild(7);
  const sent: Array<[number, Signal]> = [];
  const tree = new TreeChild(child, recordingGroup(sent));
  tree.kill("SIGTERM");
  assertEquals(sent, [[7, "SIGTERM"]]);
  // A second signal to the child would tell it twice: many tools read that
  // as "skip the graceful shutdown".
  assertEquals(child.signals, []);
  tree.kill();
  assertEquals(sent, [[7, "SIGTERM"], [7, "SIGTERM"]]);
  await child.exit();
});

test("TreeChild: a group that has gone does not stop the child's own kill", async () => {
  const child = new FakeChild(7);
  const sent: Array<[number, Signal]> = [];
  const tree = new TreeChild(child, recordingGroup(sent, true));
  tree.kill("SIGKILL");
  assertEquals(sent, [[7, "SIGKILL"]]);
  assertEquals(child.signals, ["SIGKILL"]);
  await child.exit();
});

test("TreeChild: once the child has exited, a group still running is signalled and kill still throws", async () => {
  const child = new FakeChild(7);
  const sent: Array<[number, Signal]> = [];
  const alive = { value: true };
  const tree = new TreeChild(child, recordingGroup(sent, false, alive));
  await child.exit();
  assertThrows(() => tree.kill(), TypeError, "already terminated");
  assertEquals(sent, [[7, "SIGTERM"]]);
  assertEquals(child.signals, []);
  alive.value = false;
  await WATCH_TICK();
});

test("TreeChild: once the child has exited, an empty group is not signalled", async () => {
  const child = new FakeChild(7);
  const sent: Array<[number, Signal]> = [];
  const tree = new TreeChild(child, recordingGroup(sent));
  await child.exit();
  assertThrows(() => tree.kill(), TypeError, "already terminated");
  assertEquals(sent, []);
});

test("TreeChild: a group that empties unobserved after the child exits is not signalled later", async () => {
  // The finding's case: nothing probes the group as it empties, and a late
  // stop must still not reach a group that has taken its id.
  const child = new FakeChild(7);
  const sent: Array<[number, Signal]> = [];
  const alive = { value: true };
  const tree = new TreeChild(child, recordingGroup(sent, false, alive));
  await child.exit();
  alive.value = false;
  await WATCH_TICK();
  // Another group now leads with the id.
  alive.value = true;
  assertThrows(() => tree.kill("SIGKILL"), TypeError, "already terminated");
  assertEquals(sent, []);
});

test("TreeChild: only a group lingers, and only while its group has a process", async () => {
  const child = new FakeChild(7);
  const alive = { value: true };
  assertEquals(
    new TreeChild(child, recordingGroup([], false, alive)).lingers(),
    true,
  );
  assertEquals(
    new TreeChild(child, recordingGroup([], false)).lingers(),
    false,
  );
  assertEquals(
    new TreeChild(new FakeChild(-1), recordingGroup([], false, alive))
      .lingers(),
    false,
  );
  alive.value = false;
  assertEquals(new TreeChild(child, { kind: "alone" }).lingers(), false);
  assertEquals(
    new TreeChild(child, { kind: "tree", end: () => Promise.resolve(true) })
      .lingers(),
    false,
  );
  await child.exit();
});

test("killTrees: kills the group of every running leader, and forgets those that exited", async () => {
  const running = new FakeChild(11);
  const exited = new FakeChild(12);
  const alone = new FakeChild(13);
  const sent: Array<[number, Signal]> = [];
  new TreeChild(running, recordingGroup(sent));
  new TreeChild(exited, recordingGroup(sent));
  new TreeChild(alone, { kind: "alone" });
  await exited.exit();
  killTrees();
  assertEquals(sent, [[11, "SIGKILL"]]);
  assertEquals(alone.signals, []);
  await running.exit();
  killTrees();
  assertEquals(sent, [[11, "SIGKILL"]]);
  await alone.exit();
});

test("TreeChild: a child that never started signals no group", () => {
  const child = new FakeChild(-1);
  const sent: Array<[number, Signal]> = [];
  const tree = new TreeChild(child, recordingGroup(sent));
  tree.kill();
  assertEquals(sent, []);
  assertEquals(child.signals, ["SIGTERM"]);
});

test("TreeChild: a child alone is killed alone", async () => {
  const child = new FakeChild();
  const tree = new TreeChild(child, { kind: "alone" });
  tree.kill("SIGINT");
  assertEquals(child.signals, ["SIGINT"]);
  await child.exit();
  assertThrows(() => tree.kill());
});

test("TreeChild: a tree is ended once, and the child's own kill is not used", async () => {
  const child = new FakeChild(9);
  const ended: number[] = [];
  const tree = new TreeChild(child, {
    kind: "tree",
    end: (pid) => {
      ended.push(pid);
      return Promise.resolve(true);
    },
  });
  tree.kill("SIGTERM");
  tree.kill("SIGKILL");
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(ended, [9]);
  assertEquals(child.signals, []);
});

test("TreeChild: a tree that cannot be ended falls back to the child's own kill", async () => {
  for (
    const end of [
      () => Promise.resolve(false),
      () => Promise.reject(new Error("taskkill is not there")),
    ]
  ) {
    const child = new FakeChild(9);
    const tree = new TreeChild(child, { kind: "tree", end });
    tree.kill("SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assertEquals(child.signals, ["SIGTERM"]);
  }
});

test("TreeChild: a fallback kill for a child that exited meanwhile is quiet", async () => {
  const child = new FakeChild(9);
  let release: (ended: boolean) => void = () => {};
  const tree = new TreeChild(child, {
    kind: "tree",
    end: () => new Promise((resolve) => release = resolve),
  });
  tree.kill();
  await child.exit();
  release(false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(child.signals, []);
});

test("TreeChild: a child whose start failed counts as exited", async () => {
  const failed: ChildProcess = {
    pid: -1,
    status: Promise.reject(new Error("not found")),
    kill: () => {},
    stdin: new WritableStream(),
    stdout: new ReadableStream(),
    stderr: new ReadableStream(),
  };
  failed.status.catch(() => {});
  const tree = new TreeChild(failed, { kind: "alone" });
  await failed.status.catch(() => {});
  await Promise.resolve();
  assertThrows(() => tree.kill());
});

test("TreeChild: passes the child's pid, status and streams through", async () => {
  const child = new FakeChild(5);
  const tree = new TreeChild(child, { kind: "alone" });
  assertEquals(tree.pid, 5);
  assertEquals(tree.stdin instanceof WritableStream, true);
  assertEquals(tree.stdout instanceof ReadableStream, true);
  assertEquals(tree.stderr instanceof ReadableStream, true);
  await child.exit(3);
  assertEquals((await tree.status).code, 3);
});

test("stopOnAbort: an abort terminates the child, once", () => {
  const child = new FakeChild();
  const controller = new AbortController();
  const stopped: ChildProcess[] = [];
  stopOnAbort(child, controller.signal, (c) => {
    stopped.push(c);
    return Promise.resolve();
  });
  assertEquals(stopped.length, 0);
  controller.abort();
  controller.abort();
  assertEquals(stopped, [child]);
});

test("stopOnAbort: a signal that has already aborted terminates the child at once", () => {
  const child = new FakeChild();
  const stopped: ChildProcess[] = [];
  stopOnAbort(child, AbortSignal.abort(), (c) => {
    stopped.push(c);
    return Promise.reject(new Error("a failed stop is not thrown"));
  });
  assertEquals(stopped, [child]);
});

test("stopOnAbort: a child that has exited is forgotten, so a later abort does nothing", async () => {
  const child = new FakeChild();
  const controller = new AbortController();
  const stopped: ChildProcess[] = [];
  stopOnAbort(child, controller.signal, (c) => {
    stopped.push(c);
    return Promise.resolve();
  });
  await child.exit();
  controller.abort();
  assertEquals(stopped, []);
});

test("TreeChild: a group seen empty is never signalled again, as its id may lead another", async () => {
  const child = new FakeChild(7);
  const sent: Array<[number, Signal]> = [];
  let alive = true;
  const tree = new TreeChild(child, {
    kind: "group",
    signal: (pgid, signal) => void sent.push([pgid, signal]),
    alive: () => alive,
  });
  await child.exit();
  assertEquals(tree.lingers(), true);
  alive = false;
  assertEquals(tree.lingers(), false);
  // A new group may lead with the id now: a late stop leaves it alone.
  alive = true;
  assertEquals(tree.lingers(), false);
  assertThrows(() => tree.kill("SIGKILL"), TypeError, "already terminated");
  assertEquals(sent, []);
});

test("TreeChild: a group whose signal failed is not signalled again", async () => {
  const child = new FakeChild(7);
  const sent: Array<[number, Signal]> = [];
  const tree = new TreeChild(
    child,
    recordingGroup(sent, true, { value: true }),
  );
  await child.exit();
  assertThrows(() => tree.kill(), TypeError);
  assertThrows(() => tree.kill("SIGKILL"), TypeError);
  assertEquals(sent, [[7, "SIGTERM"]]);
  assertEquals(tree.lingers(), false);
  await WATCH_TICK();
});
