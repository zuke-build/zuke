// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { WholeLines } from "../src/whole_lines.ts";

const encoder = new TextEncoder();

test("WholeLines releases complete lines and holds the rest", () => {
  const lines = new WholeLines(1024, (t) => t);
  assertEquals(lines.push(encoder.encode("tok")), "");
  assertEquals(lines.push(encoder.encode("en\nsecond\nth")), "token\nsecond\n");
  assertEquals(lines.push(encoder.encode("ird\n")), "third\n");
  assertEquals(lines.end(), "");
});

test("WholeLines keeps a character split across two writes whole", () => {
  const lines = new WholeLines(1024, (t) => t);
  const bytes = encoder.encode("ü\n");
  assertEquals(lines.push(bytes.subarray(0, 1)), "");
  assertEquals(lines.push(bytes.subarray(1)), "ü\n");
});

test("WholeLines ends the line in progress, partial character included", () => {
  const lines = new WholeLines(1024, (t) => t);
  lines.push(encoder.encode("no newline"));
  assertEquals(lines.end(), "no newline");
  // A dangling first byte of a character is flushed as a replacement.
  lines.push(encoder.encode("ü").subarray(0, 1));
  assertEquals(lines.end(), "�");
  // The stream carries on after an end.
  assertEquals(lines.push(encoder.encode("more\n")), "more\n");
});

test("WholeLines releases an unending line masked, holding its newest characters", () => {
  const lines = new WholeLines(4, (t) => t.replaceAll("SECRET", "[x]"));
  // Eight characters is not yet past twice the cap: held whole.
  assertEquals(lines.push(encoder.encode("abSECRET")), "");
  // Nine is: masked to "ab[x]i", then all but the newest four released.
  assertEquals(lines.push(encoder.encode("i")), "ab");
  assertEquals(lines.push(encoder.encode("\n")), "[x]i\n");
});

test("WholeLines never splits a secret at the cut of an unending line", () => {
  const mask = (t: string) => t.replaceAll("secret-value-123", "[redacted]");
  const lines = new WholeLines(10, mask);
  // The cut of the raw text would fall inside the secret; masked first, the
  // secret is gone before the text is cut.
  const out = lines.push(encoder.encode("padding secret-value-123")) +
    lines.end();
  assertEquals(mask(out).includes("value-123"), false);
  assertEquals(out, "padding [redacted]");
});

test("WholeLines holds a line masked shorter than the cap whole", () => {
  const lines = new WholeLines(2, () => "y");
  assertEquals(lines.push(encoder.encode("abcde")), "");
  assertEquals(lines.end(), "y");
});

test("WholeLines passes text through without holding a line", () => {
  const lines = new WholeLines(1024, (t) => t);
  assertEquals(lines.pass(encoder.encode("partial")), "partial");
  const bytes = encoder.encode("é");
  assertEquals(lines.pass(bytes.subarray(0, 1)), "");
  assertEquals(lines.pass(bytes.subarray(1)), "é");
});
