// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { announceRunRedactor, RunRedactors } from "../src/ambient_redactor.ts";
import { Redactor } from "../src/redact.ts";
import { announceSecret } from "../../../tests/_fakes.ts";

test("RunRedactors masks with every run's redactor, and records none outside", async () => {
  const seen = new RunRedactors();
  // Outside: nowhere to record it, so its secret stays unmasked.
  const outside = new Redactor();
  outside.add("zero");
  announceRunRedactor(outside);
  await seen.run(() => {
    announceSecret("one");
    announceSecret("two");
    return Promise.resolve();
  });
  assertEquals(seen.redact("zero one two"), "zero [redacted] [redacted]");
});
