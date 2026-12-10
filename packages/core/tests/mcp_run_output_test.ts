// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import { ambientOutput } from "../src/ambient_output.ts";
import {
  announceRunRedactor,
  withRunRedactors,
} from "../src/ambient_redactor.ts";
import { truncationNotice } from "../src/capture.ts";
import { RunOutput } from "../src/mcp/run_output.ts";
import { Redactor } from "../src/redact.ts";

const encoder = new TextEncoder();

/** A log that records what is written to it, standing in for stderr. */
function recordingLog() {
  const decoder = new TextDecoder();
  const written: string[] = [];
  return {
    written,
    writeSync(p: Uint8Array): number {
      written.push(decoder.decode(p));
      return p.length;
    },
  };
}

/** A redactor that masks `secret`, announced as a run's would be. */
function announce(secret: string): void {
  const redactor = new Redactor();
  redactor.add(secret);
  announceRunRedactor(redactor);
}

test("RunOutput keeps reporter lines and body output in the order they came", async () => {
  const output = new RunOutput(1024, recordingLog());
  await output.run(() => {
    output.reporter.info("── build ──");
    ambientOutput().stdout.writeSync(encoder.encode("from a command\n"));
    console.log("from the console");
    ambientOutput().stderr.writeSync(encoder.encode("a warning\n"));
    output.reporter.error("✘ failed");
    return Promise.resolve();
  });
  assertEquals(
    output.finish(),
    "── build ──\nfrom a command\nfrom the console\na warning\n✘ failed",
  );
});

test("RunOutput masks body output with the run's own redactor", async () => {
  const output = new RunOutput(1024, recordingLog());
  await output.run(() => {
    announce("hunter2-secret");
    ambientOutput().stdout.writeSync(encoder.encode("token=hunter2-sec"));
    // Split across two writes: masked all the same, because the text is
    // redacted whole once the run is over.
    ambientOutput().stdout.writeSync(encoder.encode("ret\n"));
    return Promise.resolve();
  });
  assertEquals(output.finish(), "token=[redacted]");
});

test("RunOutput masks a secret registered after it was printed", async () => {
  const output = new RunOutput(1024, recordingLog());
  await output.run(() => {
    const redactor = new Redactor();
    announceRunRedactor(redactor);
    console.log("late-registered-value");
    redactor.add("late-registered-value");
    return Promise.resolve();
  });
  assertEquals(output.finish(), "[redacted]");
});

test("RunOutput keeps the newest bytes and drops the cut first line", async () => {
  const output = new RunOutput(24, recordingLog());
  await output.run(() => {
    announce("abcdefghij-secret");
    // The cap cuts into the secret's line: what is left of it would match no
    // pattern, so the whole fragment goes.
    console.log("abcdefghij-secret");
    console.log("line two");
    console.log("line three");
    return Promise.resolve();
  });
  const text = output.finish();
  assertEquals(text, `${truncationNotice(24)}\nline two\nline three`);
  assertEquals(text.includes("secret"), false);
});

test("RunOutput reports only the notice when the tail is one cut line", async () => {
  const output = new RunOutput(4, recordingLog());
  await output.run(() => {
    ambientOutput().stdout.writeSync(encoder.encode("no newline at all"));
    return Promise.resolve();
  });
  assertEquals(output.finish(), truncationNotice(4));
});

test("RunOutput sends writes after finish to the log, redacted, and returns nothing twice", async () => {
  const log = recordingLog();
  const output = new RunOutput(1024, log);
  let late = (): void => {};
  await output.run(() => {
    announce("swordfish-pass");
    // A process the run left behind keeps the sink it was started with.
    const sink = ambientOutput();
    late = () => {
      sink.stdout.writeSync(encoder.encode("still here swordfish-pass\n"));
      sink.stderr.writeSync(encoder.encode("ü"));
    };
    return Promise.resolve();
  });
  assertEquals(output.finish(), "");
  late();
  output.reporter.info("a service stopped");
  assertEquals(
    log.written.join(""),
    "still here [redacted]\nüa service stopped\n",
  );
  assertEquals(output.finish(), "");
});

test("RunOutput decodes a character split across two late writes", () => {
  const log = recordingLog();
  const output = RunOutput.toLog(log);
  const bytes = encoder.encode("é");
  output.output.stdout.writeSync(bytes.subarray(0, 1));
  output.output.stdout.writeSync(bytes.subarray(1));
  assertEquals(log.written.join(""), "é");
});

test("RunOutput.toLog runs code whose output goes straight to the log", async () => {
  const log = recordingLog();
  await RunOutput.toLog(log).run(() => {
    console.log("resumed body output");
    return Promise.resolve();
  });
  assertEquals(log.written.join(""), "resumed body output\n");
});

test("RunOutput survives a log that throws", () => {
  const output = RunOutput.toLog({
    writeSync: () => {
      throw new Error("EPIPE");
    },
  });
  assertEquals(output.output.stdout.writeSync(encoder.encode("x")), 1);
});

test("RunOutput defaults to the bounded cap and the process's stderr", () => {
  const output = new RunOutput();
  output.reporter.info("kept");
  assertEquals(output.finish(), "kept");
});

test("withRunRedactors collects every run's redactor, and none outside", async () => {
  const seen: Redactor[] = [];
  announceRunRedactor(new Redactor()); // outside: nowhere to record it
  await withRunRedactors(seen, () => {
    announce("one");
    announce("two");
    return Promise.resolve();
  });
  assertEquals(seen.length, 2);
  assertStringIncludes(seen[1].redact("two"), "[redacted]");
});
