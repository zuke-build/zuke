// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Stopping a child together with everything it started.
 *
 * A signal sent to a child reaches that child alone. A shell script killed
 * that way dies, but the commands it started run on, and they hold its
 * output pipe, so the caller reading that pipe waits until the last of them
 * exits. A cancelled deploy script would keep deploying.
 *
 * So a child is started as the head of a tree that is stopped as one:
 *
 * - **On POSIX** it gets a process group of its own, and a signal goes to the
 *   whole group. The one exception is a child that reads the terminal: a
 *   process outside the terminal's foreground group cannot, so that one stays
 *   in Zuke's group. Ctrl-C reaches all of that group from the terminal
 *   anyway; only a timeout or a cancel from elsewhere stops the child alone.
 * - **On Windows**, which has no process groups, `taskkill /T` ends the tree.
 *
 * Internal (not a published entrypoint).
 *
 * @module
 */

import { clearInterval, setInterval } from "node:timers";
import type { ChildProcess, ProcessStdio } from "./process.ts";
import type { CommandStatus, Signal } from "./signal.ts";

/** Sends a signal to every process in the group `pgid` leads. */
export type SignalGroup = (pgid: number, signal: Signal) => void;

/** Whether any process of the group `pgid` leads is still running. */
export type GroupAlive = (pgid: number) => boolean;

/** Ends the process `pid` and every process under it, by force. */
export type EndTree = (pid: number) => Promise<boolean>;

/** How a {@link TreeChild} stops what its child started. */
export type TreeStop =
  | {
    /** The child leads a process group of its own: POSIX. */
    readonly kind: "group";
    /** How the group is signalled. */
    readonly signal: SignalGroup;
    /** Whether the group still has a running process. */
    readonly alive: GroupAlive;
  }
  | {
    /** The child's tree is ended by walking it: Windows. */
    readonly kind: "tree";
    /** How the tree is ended. */
    readonly end: EndTree;
  }
  | {
    /** The child shares Zuke's process group: it reads the terminal. */
    readonly kind: "alone";
  };

/** What {@link treeStop} decides from. */
export interface TreeFacts {
  /** Whether the child was asked to be stopped with what it starts. */
  readonly tree: boolean;
  /** Whether this process runs on Windows, which has no process groups. */
  readonly windows: boolean;
  /** How the child's stdin is connected; omitted is inherited. */
  readonly stdin: ProcessStdio | undefined;
  /** Whether this process's own stdin is a terminal. */
  readonly stdinIsTerminal: () => boolean;
  /**
   * Whether this process may signal a group without asking: under Deno that
   * takes unscoped run permission, and asking would stall a stop on a prompt.
   */
  readonly canSignalGroups: () => boolean;
}

/** The ways a tree is stopped, for {@link treeStop} to choose from. */
export interface TreeStoppers {
  /** How a process group is signalled. */
  readonly signal: SignalGroup;
  /** Whether a process group still has a running process. */
  readonly alive: GroupAlive;
  /** How a Windows tree is ended. */
  readonly end: EndTree;
}

/**
 * How a child is stopped with what it starts. A child not asked to be is
 * stopped alone. On POSIX it gets a process group of its own, unless it
 * reads the terminal, which only a process in the terminal's foreground
 * group may, or this process may not signal a group; on Windows its tree is
 * walked.
 *
 * @param facts The child and the platform.
 * @param stoppers The group signal and the tree walk to use.
 */
export function treeStop(facts: TreeFacts, stoppers: TreeStoppers): TreeStop {
  if (!facts.tree) return { kind: "alone" };
  if (facts.windows) return { kind: "tree", end: stoppers.end };
  const readsTerminal = facts.stdin !== "piped" && facts.stdin !== "null" &&
    facts.stdinIsTerminal();
  return readsTerminal || !facts.canSignalGroups()
    ? { kind: "alone" }
    : { kind: "group", signal: stoppers.signal, alive: stoppers.alive };
}

/**
 * How often a group that outlived its leader is checked for being empty, in
 * ms. Once it is, its id may lead another group, so it is never signalled
 * again; this bounds how long that can go unseen.
 */
const GROUP_WATCH_MS = 250;

/** The children leading a group of their own, until they exit. */
const LEADERS = new Set<TreeChild>();

/**
 * Kill every process group a running child leads, at once. For a process
 * about to exit without waiting for its children to stop: they are in groups
 * of their own, so nothing else would reach them.
 */
export function killTrees(): void {
  for (const leader of LEADERS) {
    try {
      leader.kill("SIGKILL");
    } catch {
      // Exited in the meantime.
    }
  }
}

/**
 * A {@link ChildProcess} whose `kill` reaches everything the child started,
 * as {@link TreeStop} says how.
 *
 * `kill` keeps the contract of the child's own: it throws once the child has
 * exited. A group is signalled even then, first: the child may have gone and
 * left a process of its group holding the pipe its caller reads. Once the
 * group is empty it is left alone, since its id may lead another: it is
 * watched from the child's exit until it empties.
 */
export class TreeChild implements ChildProcess {
  readonly #child: ChildProcess;
  readonly #stop: TreeStop;
  #exited = false;
  /** Whether the tree has been ended already: `taskkill` is run once. */
  #ended = false;
  /**
   * Whether the group has been seen empty. It is never signalled again: its
   * id is free once it is empty, and a new group may lead with it.
   */
  #groupGone = false;

  /**
   * Wrap `child`, which was started for `stop`.
   *
   * @param child The child, as the runtime started it.
   * @param stop How what it started is stopped with it.
   */
  constructor(child: ChildProcess, stop: TreeStop) {
    this.#child = child;
    this.#stop = stop;
    const leads = stop.kind === "group" && child.pid > 0;
    if (leads) LEADERS.add(this);
    const exited = () => {
      this.#exited = true;
      LEADERS.delete(this);
      this.#watchGroup();
    };
    child.status.then(exited, exited);
  }

  /** The operating-system process id; `-1` for a child that never started. */
  get pid(): number {
    return this.#child.pid;
  }

  /** Resolves when the child exits. Rejects if it could not be started. */
  get status(): Promise<CommandStatus> {
    return this.#child.status;
  }

  /** The child's input. */
  get stdin(): WritableStream<Uint8Array> {
    return this.#child.stdin;
  }

  /** The child's output. */
  get stdout(): ReadableStream<Uint8Array> {
    return this.#child.stdout;
  }

  /** The child's error output. */
  get stderr(): ReadableStream<Uint8Array> {
    return this.#child.stderr;
  }

  /**
   * Deliver `signal` to the child and everything it started. Throws if the
   * child has already exited, as the child's own `kill` does.
   */
  kill(signal: Signal = "SIGTERM"): void {
    const stop = this.#stop;
    const pid = this.#child.pid;
    let signalled = false;
    // Once the child has gone, its group is checked first: an empty one is
    // never signalled, as its id may lead another group by now.
    const reachable = !this.#exited || this.lingers();
    if (stop.kind === "group" && pid > 0 && !this.#groupGone && reachable) {
      try {
        stop.signal(pid, signal);
        signalled = true;
      } catch {
        // The group has gone; the child's own kill below says whether the
        // child went with it.
        this.#groupGone = true;
      }
    }
    if (this.#exited) {
      throw new TypeError("Child process has already terminated");
    }
    // The group's signal reached the child too: a second would read, to
    // many tools, as being told twice to hurry.
    if (signalled) return;
    if (stop.kind === "tree" && pid > 0) {
      this.#endTree(stop.end, pid, signal);
      return;
    }
    this.#child.kill(signal);
  }

  /**
   * Whether a process the child started is still running in its group, which
   * may outlive the child. Only a group can say: a child stopped alone, or a
   * Windows tree, never lingers.
   */
  lingers(): boolean {
    const stop = this.#stop;
    const pid = this.#child.pid;
    if (stop.kind !== "group" || pid <= 0 || this.#groupGone) return false;
    if (stop.alive(pid)) return true;
    this.#groupGone = true;
    return false;
  }

  /**
   * Once the child has exited, watch its group until it is empty, so that it
   * is known gone before its id can lead another. The watch never keeps this
   * process alive.
   */
  #watchGroup(): void {
    if (!this.lingers()) return;
    const watch = setInterval(() => {
      if (!this.lingers()) clearInterval(watch);
    }, GROUP_WATCH_MS);
    watch.unref();
  }

  /**
   * End the tree under `pid`, falling back to the child's own `kill` when
   * that cannot be done: the tool is missing, or it is not allowed to run.
   */
  #endTree(end: EndTree, pid: number, signal: Signal): void {
    if (this.#ended) return;
    this.#ended = true;
    const alone = () => {
      try {
        this.#child.kill(signal);
      } catch {
        // Gone in the meantime.
      }
    };
    end(pid).then((ended) => {
      if (!ended) alone();
    }, alone);
  }
}

/**
 * Terminate `child` when `signal` aborts, through `terminate`, and forget the
 * signal once the child has exited. A signal that has already aborted
 * terminates it at once.
 *
 * @param child The child to stop.
 * @param signal The signal that stops it.
 * @param terminate How it is stopped: politely, then by force.
 */
export function stopOnAbort(
  child: ChildProcess,
  signal: AbortSignal,
  terminate: (child: ChildProcess) => Promise<void>,
): void {
  const stop = () => {
    terminate(child).catch(() => {});
  };
  if (signal.aborted) {
    stop();
    return;
  }
  signal.addEventListener("abort", stop, { once: true });
  const forget = () => signal.removeEventListener("abort", stop);
  child.status.then(forget, forget);
}
