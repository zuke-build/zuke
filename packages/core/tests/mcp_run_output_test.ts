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
import { RuntimeTasks } from "../src/runtime_tasks.ts";
import { $ } from "../src/shell.ts";
import { EVAL } from "../../../tests/_eval.ts";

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

test("RunOutput masks a secret split by a write on the other stream", async () => {
  const output = new RunOutput(1024, recordingLog());
  await output.run(() => {
    announce("s3cr3t-status-key-0042");
    ambientOutput().stdout.writeSync(encoder.encode("token=s3cr3t-sta"));
    console.error("heartbeat");
    ambientOutput().stdout.writeSync(encoder.encode("tus-key-0042\n"));
    return Promise.resolve();
  });
  const text = output.finish();
  assertEquals(text, "heartbeat\ntoken=[redacted]");
});

test("RunOutput decodes a character split by a write on the other stream", async () => {
  const output = new RunOutput(1024, recordingLog());
  const euro = encoder.encode("€\n");
  await output.run(() => {
    ambientOutput().stdout.writeSync(euro.subarray(0, 1));
    ambientOutput().stderr.writeSync(encoder.encode("between\n"));
    ambientOutput().stdout.writeSync(euro.subarray(1));
    return Promise.resolve();
  });
  assertEquals(output.finish(), "between\n€");
});

test("RunOutput keeps an unfinished line until the end, ended so lines stay apart", async () => {
  const output = new RunOutput(16, recordingLog());
  await output.run(() => {
    ambientOutput().stderr.writeSync(encoder.encode("no newline"));
    ambientOutput().stdout.writeSync(encoder.encode("x".repeat(20)));
    return Promise.resolve();
  });
  // Both lines are unfinished until the end, then each is ended: the 20-byte
  // one is cut by the cap and dropped as the cut line, and the other follows.
  assertEquals(output.finish(), `${truncationNotice(16)}\nno newline`);
});

test("RunOutput sends a service the run leaves behind to the log, never the result", async () => {
  const log = recordingLog();
  const output = new RunOutput(1024, log);
  const code = "console.log('service up'); " +
    "setTimeout(() => console.log('service late'), 300)";
  const service = await output.run(() =>
    Promise.resolve($`${RuntimeTasks.execPath()} ${EVAL} ${code}`.spawn())
  );
  const text = output.finish();
  assertEquals(text.includes("service late"), false);
  await service.status;
  const deadline = Date.now() + 5000;
  while (!log.written.join("").includes("service late")) {
    if (Date.now() > deadline) {
      throw new Error("the late line never reached the log");
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  assertStringIncludes(log.written.join(""), "service late\n");
});

test("RunOutput never splits an overlong line, so no part of a secret in it survives", async () => {
  const output = new RunOutput(16, recordingLog());
  await output.run(() => {
    announce("secret-value-1234");
    const out = ambientOutput().stdout;
    out.writeSync(encoder.encode("a".repeat(40)));
    out.writeSync(encoder.encode("secret-va"));
    out.writeSync(encoder.encode("lue-1234\nok\n"));
    return Promise.resolve();
  });
  assertEquals(output.finish(), `${truncationNotice(16)}\nok`);
});
