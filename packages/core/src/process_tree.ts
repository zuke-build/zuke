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

import type { ChildProcess, ProcessStdio } from "./process.ts";
import type { CommandStatus, Signal } from "./signal.ts";

/** Sends a signal to every process in the group `pgid` leads. */
export type SignalGroup = (pgid: number, signal: Signal) => void;

/** Ends the process `pid` and every process under it, by force. */
export type EndTree = (pid: number) => Promise<boolean>;

/** How a {@link TreeChild} stops what its child started. */
export type TreeStop =
  | {
    /** The child leads a process group of its own: POSIX. */
    readonly kind: "group";
    /** How the group is signalled. */
    readonly signal: SignalGroup;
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
}

/** The ways a tree is stopped, for {@link treeStop} to choose from. */
export interface TreeStoppers {
  /** How a process group is signalled. */
  readonly signal: SignalGroup;
  /** How a Windows tree is ended. */
  readonly end: EndTree;
}

/**
 * How a child is stopped with what it starts. A child not asked to be is
 * stopped alone. On POSIX it gets a process group of its own, unless it
 * reads the terminal, which only a process in the terminal's foreground
 * group may; on Windows its tree is walked.
 *
 * @param facts The child and the platform.
 * @param stoppers The group signal and the tree walk to use.
 */
export function treeStop(facts: TreeFacts, stoppers: TreeStoppers): TreeStop {
  if (!facts.tree) return { kind: "alone" };
  if (facts.windows) return { kind: "tree", end: stoppers.end };
  const readsTerminal = facts.stdin !== "piped" && facts.stdin !== "null" &&
    facts.stdinIsTerminal();
  return readsTerminal
    ? { kind: "alone" }
    : { kind: "group", signal: stoppers.signal };
}

/**
 * A {@link ChildProcess} whose `kill` reaches everything the child started,
 * as {@link TreeStop} says how.
 *
 * `kill` keeps the contract of the child's own: it throws once the child has
 * exited. A group is signalled even then, first: the child may have gone and
 * left a process of its group holding the pipe its caller reads.
 */
export class TreeChild implements ChildProcess {
  readonly #child: ChildProcess;
  readonly #stop: TreeStop;
  #exited = false;
  /** Whether the tree has been ended already: `taskkill` is run once. */
  #ended = false;

  /**
   * Wrap `child`, which was started for `stop`.
   *
   * @param child The child, as the runtime started it.
   * @param stop How what it started is stopped with it.
   */
  constructor(child: ChildProcess, stop: TreeStop) {
    this.#child = child;
    this.#stop = stop;
    child.status.then(
      () => this.#exited = true,
      () => this.#exited = true,
    );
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
    if (stop.kind === "group" && pid > 0) {
      try {
        stop.signal(pid, signal);
      } catch {
        // The group has gone; the child's own kill below says whether the
        // child went with it.
      }
    }
    if (this.#exited) {
      throw new TypeError("Child process has already terminated");
    }
    if (stop.kind === "tree" && pid > 0) {
      this.#endTree(stop.end, pid, signal);
      return;
    }
    this.#child.kill(signal);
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
