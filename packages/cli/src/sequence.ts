// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Keep an imported `&&` chain's order. `npm run a && npm run b` runs `a` —
 * with everything `a` runs first — and only then `b`, with everything `b` runs
 * first. A target's dependencies carry no order among themselves, so the
 * executor may run `b` first, or run both at once. For each task whose
 * dependencies came from such a chain, this yields the soft ordering edges the
 * generated build returns from `extraEdges()`: `a` before `b`, and before each
 * of `b`'s own dependencies that `a` does not itself need (so `npm run clean &&
 * npm run compile` cannot have `compile`'s code generator run before `clean`).
 *
 * An edge that would close a cycle — `b` must already run before `a`, through
 * the hard dependencies or an edge already kept (two scripts chaining the same
 * pair in opposite orders cannot both hold) — is dropped and reported. An edge
 * the graph already implies is left out, since it adds nothing.
 *
 * Two limits remain, both noted in the docs. A dependency the shell would run
 * twice (once under `a`, again under `b`) runs once. And a soft edge orders the
 * pair in every run that includes both, not only in the script that asked.
 *
 * @module
 */

import type { Named } from "./translate.ts";

/** A soft ordering edge between two target ids: the first runs before the second. */
export type Edge = readonly [before: string, after: string];

/** An edge {@link sequenceEdges} could not keep, and the task whose chain asked for it. */
export interface DroppedEdge {
  /** The edge that would have closed a cycle. */
  readonly edge: Edge;
  /** The id of the task whose `&&` chain implied it. */
  readonly task: string;
}

/** The ordering edges an import keeps, and the ones it had to drop. */
export interface SequenceEdges {
  /** The edges to emit, in a deterministic order. */
  readonly kept: readonly Edge[];
  /** The edges that would have closed a cycle. */
  readonly dropped: readonly DroppedEdge[];
}

/**
 * The soft edges that make each sequential task's dependencies run in the order
 * listed. `tasks` is the declaration order from `order()`: every dependency id
 * names a task in it.
 */
export function sequenceEdges<T extends { readonly sequential: boolean }>(
  tasks: readonly Named<T>[],
): SequenceEdges {
  // "Runs before" successors: a hard dependency runs before its dependent.
  const next = new Map<string, string[]>(tasks.map((t) => [t.id, []]));
  const prev = new Map<string, string[]>(tasks.map((t) => [t.id, []]));
  const link = (before: string, after: string) => {
    next.get(before)?.push(after);
    prev.get(after)?.push(before);
  };
  for (const task of tasks) {
    for (const dep of task.deps) link(dep, task.id);
  }
  /** `from` and every id reachable from it along `edges`. */
  const closure = (from: string, edges: Map<string, string[]>) => {
    const seen = new Set<string>();
    const stack = [from];
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(edges.get(id) ?? []));
    }
    return seen;
  };

  const kept: Edge[] = [];
  const dropped: DroppedEdge[] = [];
  for (const task of tasks) {
    if (!task.task.sequential) continue;
    for (let i = 1; i < task.deps.length; i++) {
      const before = task.deps[i - 1];
      const after = task.deps[i];
      const needed = closure(before, prev); // `before` and what it runs first
      if (needed.has(after)) {
        dropped.push({ edge: [before, after], task: task.id });
        continue;
      }
      // `after` and what it runs first, less what `before` needs anyway — so
      // no edge here can close a cycle — and less what already follows it.
      const follows = closure(before, next);
      for (const id of closure(after, prev)) {
        if (needed.has(id) || follows.has(id)) continue;
        link(before, id);
        kept.push([before, id]);
      }
    }
  }
  return { kept, dropped };
}
