// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The committed workflows carry no scripts: every `run:` is one line, a call
 * into the build. AGENTS.md's "As little YAML as possible" rule, enforced
 * here so a multi-line `run: |` step cannot land quietly. A decision a step
 * needs is a target's, handed back as an output or an exit code.
 *
 * @module
 */

import { FileTasks, glob } from "@zuke/core";
import { test } from "./_testing.ts";
import { assertEquals } from "./_assert.ts";

/** The `run:` steps of `yaml` that are block scalars: scripts, not calls. */
function scriptSteps(yaml: string): string[] {
  return yaml.split("\n")
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => /^\s*(- )?run:\s*[|>]/.test(line))
    .map(({ line, number }) => `${number}: ${line.trim()}`);
}

test("no committed workflow runs a script", async () => {
  const found: string[] = [];
  for (const path of await glob(".github/workflows/*.yml")) {
    for (const step of scriptSteps(await FileTasks.readText(path))) {
      found.push(`${path}:${step}`);
    }
  }
  assertEquals(found, []);
});

test("scriptSteps finds a block-scalar run and leaves a one-line one", () => {
  assertEquals(
    scriptSteps(
      "steps:\n  - run: ./zuke test\n  - run: |\n      gh api x\n    env: {}\n" +
        "  - name: y\n    run: >-\n      a\n",
    ),
    ["3: - run: |", "7: run: >-"],
  );
});
