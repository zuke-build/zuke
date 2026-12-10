// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import {
  captureStream,
  DEFAULT_MAX_CAPTURED_BYTES,
  formatByteCap,
  TailBuffer,
  truncatedText,
  truncationNotice,
} from "../src/capture.ts";

const encoder = new TextEncoder();

/** A stream that yields each string as its own chunk — the chunk seam matters. */
function streamOf(...parts: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const p of parts) controller.enqueue(encoder.encode(p));
      controller.close();
    },
  });
}

/** A sink that records every byte written, standing in for `Deno.stdout`. */
function recordingSink() {
  const written: string[] = [];
  const decoder = new TextDecoder();
  return {
    written,
    writeSync(p: Uint8Array): number {
      written.push(decoder.decode(p));
      return p.length;
    },
  };
}

test("captureStream keeps everything under the cap", async () => {
  const got = await captureStream(streamOf("abc", "def"), null, 1024);
  assertEquals(got, { text: "abcdef", truncated: false });
});

test("captureStream slices the oldest chunk when it straddles the cap", async () => {
  const got = await captureStream(streamOf("1111", "2222"), null, 6);
  assertEquals(got.text, "112222");
  assertEquals(got.truncated, true);
});

test("captureStream drops whole chunks that fall out of the window", async () => {
  const got = await captureStream(streamOf("1111", "2222", "3333"), null, 4);
  assertEquals(got.text, "3333");
  assertEquals(got.truncated, true);
});

test("captureStream still streams every byte to the sink", async () => {
  const sink = recordingSink();
  const got = await captureStream(streamOf("1111", "2222"), sink, 4);
  // Capture kept only the tail…
  assertEquals(got.text, "2222");
  // …but the live sink saw the whole thing.
  assertEquals(sink.written.join(""), "11112222");
});

test("captureStream handles an empty stream", async () => {
  const got = await captureStream(streamOf(), null, 8);
  assertEquals(got, { text: "", truncated: false });
});

test("formatByteCap renders whole MiB, whole KiB, then bytes", () => {
  assertEquals(formatByteCap(DEFAULT_MAX_CAPTURED_BYTES), "8 MiB");
  assertEquals(formatByteCap(4096), "4 KiB");
  assertEquals(formatByteCap(1500), "1500 bytes");
  assertEquals(formatByteCap(10), "10 bytes");
});

test("truncationNotice names the cap that applied", () => {
  assertEquals(
    truncationNotice(4096),
    "[output truncated to last 4 KiB]",
  );
});

test("TailBuffer keeps every pushed byte under the cap", () => {
  const tail = new TailBuffer(16);
  tail.push(encoder.encode("abc"));
  tail.push(encoder.encode("def"));
  assertEquals(tail.text(), "abcdef");
  assertEquals(tail.truncated, false);
});

test("TailBuffer drops whole chunks, then a slice, from the front", () => {
  const tail = new TailBuffer(5);
  tail.push(encoder.encode("abc"));
  tail.push(encoder.encode("123"));
  tail.push(encoder.encode("45"));
  // "123" trims one byte off "abc"; "45" then drops what is left of it whole.
  assertEquals(tail.text(), "12345");
  assertEquals(tail.truncated, true);
});

test("TailBuffer matches a naive tail over writes of every size, wrapping", () => {
  // Deterministic sizes: tiny writes, ones that straddle the wrap point, and
  // one larger than the cap on its own.
  const sizes = [1, 2, 3, 7, 0, 1, 13, 5, 40, 2, 1, 9, 17, 3, 3, 3, 64, 1];
  const tail = new TailBuffer(32);
  let all = "";
  let next = 0;
  for (const size of sizes) {
    let piece = "";
    for (let i = 0; i < size; i++) {
      piece += String.fromCharCode(97 + (next++ % 26));
    }
    all += piece;
    tail.push(encoder.encode(piece));
    assertEquals(tail.text(), all.slice(-32));
  }
  assertEquals(tail.truncated, true);
});

test("TailBuffer flags a single chunk larger than the cap as truncated", () => {
  const tail = new TailBuffer(4);
  tail.push(encoder.encode("ab1234"));
  assertEquals(tail.text(), "1234");
  assertEquals(tail.truncated, true);
});

test("TailBuffer ignores an empty chunk", () => {
  const tail = new TailBuffer(4);
  tail.push(new Uint8Array(0));
  assertEquals(tail.text(), "");
  assertEquals(tail.truncated, false);
});

test("TailBuffer with a cap of 0 keeps nothing and says so", () => {
  const tail = new TailBuffer(0);
  tail.push(encoder.encode("forwarded only"));
  assertEquals(tail.text(), "");
  assertEquals(tail.truncated, true);
});

test("truncatedText drops the cut first line under the notice, and leaves whole text alone", () => {
  assertEquals(truncatedText("all\nof it", false, 4096), "all\nof it");
  assertEquals(
    truncatedText("t-fragment\nwhole line", true, 4096),
    "[output truncated to last 4 KiB]\nwhole line",
  );
  assertEquals(
    truncatedText("only a fragment", true, 4096),
    "[output truncated to last 4 KiB]",
  );
});
