// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { WholeLines } from "../src/whole_lines.ts";

const encoder = new TextEncoder();

test("WholeLines releases complete lines and holds the rest", () => {
  const lines = new WholeLines(1024);
  assertEquals(lines.push(encoder.encode("tok")), "");
  assertEquals(lines.push(encoder.encode("en\nsecond\nthi")), "token\nsecond\n");
  assertEquals(lines.push(encoder.encode("rd\n")), "third\n");
  assertEquals(lines.end(), "");
});

test("WholeLines keeps a character split across two writes whole", () => {
  const lines = new WholeLines(1024);
  const bytes = encoder.encode("ü\n");
  assertEquals(lines.push(bytes.subarray(0, 1)), "");
  assertEquals(lines.push(bytes.subarray(1)), "ü\n");
});

test("WholeLines ends the line in progress, partial character included", () => {
  const lines = new WholeLines(1024);
  lines.push(encoder.encode("no newline"));
  assertEquals(lines.end(), "no newline");
  // A dangling first byte of a character is flushed as a replacement.
  lines.push(encoder.encode("ü").subarray(0, 1));
  assertEquals(lines.end(), "�");
  // The stream carries on after an end.
  assertEquals(lines.push(encoder.encode("more\n")), "more\n");
});

test("WholeLines keeps an unending line to its newest characters", () => {
  const lines = new WholeLines(4);
  // Eight characters is not yet past twice the cap: kept whole.
  assertEquals(lines.push(encoder.encode("abcdefgh")), "");
  // Nine is: only the newest four survive, and nothing is released.
  assertEquals(lines.push(encoder.encode("i")), "");
  assertEquals(lines.push(encoder.encode("\n")), "fghi\n");
});

test("WholeLines passes text through without holding a line", () => {
  const lines = new WholeLines(1024);
  assertEquals(lines.pass(encoder.encode("partial")), "partial");
  const bytes = encoder.encode("é");
  assertEquals(lines.pass(bytes.subarray(0, 1)), "");
  assertEquals(lines.pass(bytes.subarray(1)), "é");
});
