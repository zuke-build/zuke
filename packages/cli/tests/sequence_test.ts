// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { sequenceEdges } from "../src/sequence.ts";
import type { Named } from "../src/translate.ts";

/** A task with `deps`, its chain ordered unless `sequential` says otherwise. */
function task(
  id: string,
  deps: string[] = [],
  sequential = true,
): Named<{ sequential: boolean }> {
  return { id, task: { sequential }, deps };
}

test("sequenceEdges orders a chain's dependencies as listed", () => {
  const { kept, dropped } = sequenceEdges([
    task("a"),
    task("b"),
    task("c"),
    task("all", ["a", "b", "c"]),
  ]);
  assertEquals(kept, [["a", "b"], ["b", "c"]]);
  assertEquals(dropped, []);
});

test("sequenceEdges adds nothing for a task whose deps carry no order", () => {
  const { kept } = sequenceEdges([
    task("a"),
    task("b"),
    task("all", ["a", "b"], false),
  ]);
  assertEquals(kept, []);
});

test("sequenceEdges skips an edge the graph already implies", () => {
  // `b` depends on `a`, so `a` already runs first.
  const { kept } = sequenceEdges([
    task("a"),
    task("b", ["a"]),
    task("all", ["a", "b"]),
  ]);
  assertEquals(kept, []);
});

test("sequenceEdges drops an edge that would close a cycle", () => {
  // `x` runs a then b, `y` runs b then a: only the first one listed can hold.
  const { kept, dropped } = sequenceEdges([
    task("a"),
    task("b"),
    task("x", ["a", "b"]),
    task("y", ["b", "a"]),
  ]);
  assertEquals(kept, [["a", "b"]]);
  assertEquals(dropped, [{ edge: ["b", "a"], task: "y" }]);
});

test("sequenceEdges drops an edge a hard dependency contradicts", () => {
  // `a` depends on `b`, so `b` runs first, whatever `all` lists.
  const { kept, dropped } = sequenceEdges([
    task("b"),
    task("a", ["b"]),
    task("all", ["a", "b"]),
  ]);
  assertEquals(kept, []);
  assertEquals(dropped, [{ edge: ["a", "b"], task: "all" }]);
});

test("sequenceEdges orders the later task's own dependencies too", () => {
  // `npm run clean && npm run compile`, where compile runs gen first: the
  // shell runs clean, then gen, so gen must not run before clean.
  const { kept } = sequenceEdges([
    task("gen"),
    task("clean"),
    task("compile", ["gen"]),
    task("build", ["clean", "compile"]),
  ]);
  assertEquals(kept, [["clean", "compile"], ["clean", "gen"]]);
});

test("sequenceEdges leaves out what the earlier task needs itself", () => {
  // gen runs before both; the shell would run it twice, Zuke once, first.
  const { kept, dropped } = sequenceEdges([
    task("gen"),
    task("clean", ["gen"]),
    task("compile", ["gen"]),
    task("build", ["clean", "compile"]),
  ]);
  assertEquals(kept, [["clean", "compile"]]);
  assertEquals(dropped, []);
});
