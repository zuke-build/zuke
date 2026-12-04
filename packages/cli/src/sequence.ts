// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Keep an imported `&&` chain's order. `npm run a && npm run b` runs `a`, then
 * `b`. A target's dependencies, though, carry no order among themselves, so the
 * executor may run `b` first, or run both at once. For each task whose
 * dependencies came from such a chain, this yields the soft ordering edges
 * (`a` before `b`) the generated build returns from `extraEdges()`.
 *
 * An edge that would close a cycle with the hard dependencies or with an edge
 * already kept is dropped and reported (two scripts that chain the same pair
 * in opposite orders cannot both hold). An edge the graph already implies is
 * left out, since it adds nothing.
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
  for (const task of tasks) {
    for (const dep of task.deps) next.get(dep)?.push(task.id);
  }
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const stack = [from];
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
      if (id === to) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(next.get(id) ?? []));
    }
    return false;
  };

  const kept: Edge[] = [];
  const dropped: DroppedEdge[] = [];
  for (const task of tasks) {
    if (!task.task.sequential) continue;
    for (let i = 1; i < task.deps.length; i++) {
      const edge: Edge = [task.deps[i - 1], task.deps[i]];
      const [before, after] = edge;
      if (reaches(before, after)) continue; // already ordered
      if (reaches(after, before)) {
        dropped.push({ edge, task: task.id });
        continue;
      }
      next.get(before)?.push(after);
      kept.push(edge);
    }
  }
  return { kept, dropped };
}
