// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import { ambientOutput, type ByteWriter } from "../src/ambient_output.ts";
import { announceRunRedactor } from "../src/ambient_redactor.ts";
import { truncationNotice } from "../src/capture.ts";
import { RunOutput } from "../src/mcp/run_output.ts";
import { Redactor } from "../src/redact.ts";
import { RuntimeTasks } from "../src/runtime_tasks.ts";
import { $ } from "../src/shell.ts";
import { EVAL } from "../../../tests/_eval.ts";
import { announceSecret, recorder } from "../../../tests/_fakes.ts";
import { until } from "../../../tests/_until.ts";

const encoder = new TextEncoder();

/**
 * An environment with no credentials, so what a test expects never depends on
 * the variables of the machine it runs on.
 */
const NO_ENV = {};

/** A capture of `maxBytes` that seals into `log`, masked against no credentials. */
function capturing(maxBytes: number, log: ByteWriter = recorder()): RunOutput {
  return new RunOutput((s) => s.maxBytes(maxBytes).log(log).env(NO_ENV));
}

test("RunOutput keeps reporter lines and body output in the order they came", async () => {
  const output = capturing(1024);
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
  const output = capturing(1024);
  await output.run(() => {
    announceSecret("hunter2-secret");
    ambientOutput().stdout.writeSync(encoder.encode("token=hunter2-sec"));
    // Split across two writes: masked all the same, because the text is
    // redacted whole once the run is over.
    ambientOutput().stdout.writeSync(encoder.encode("ret\n"));
    return Promise.resolve();
  });
  assertEquals(output.finish(), "token=[redacted]");
});

test("RunOutput masks a secret registered after it was printed", async () => {
  const output = capturing(1024);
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
  const output = capturing(24);
  await output.run(() => {
    announceSecret("abcdefghij-secret");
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
  const output = capturing(4);
  await output.run(() => {
    ambientOutput().stdout.writeSync(encoder.encode("no newline at all"));
    return Promise.resolve();
  });
  assertEquals(output.finish(), truncationNotice(4));
});

test("RunOutput sends writes after finish to the log, redacted, and returns nothing twice", async () => {
  const log = recorder();
  const output = capturing(1024, log);
  let late = (): void => {};
  await output.run(() => {
    announceSecret("swordfish-pass");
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
    log.text(),
    "still here [redacted]\nüa service stopped\n",
  );
  assertEquals(output.finish(), "");
});

test("RunOutput decodes a character split across two late writes", () => {
  const log = recorder();
  const output = RunOutput.toLog((s) => s.log(log).env(NO_ENV));
  const bytes = encoder.encode("é");
  output.output.stdout.writeSync(bytes.subarray(0, 1));
  output.output.stdout.writeSync(bytes.subarray(1));
  assertEquals(log.text(), "é");
});

test("RunOutput.toLog runs code whose output goes straight to the log", async () => {
  const log = recorder();
  await RunOutput.toLog((s) => s.log(log).env(NO_ENV)).run(() => {
    console.log("resumed body output");
    return Promise.resolve();
  });
  assertEquals(log.text(), "resumed body output\n");
});

test("RunOutput survives a log that throws", () => {
  const output = RunOutput.toLog((s) =>
    s.log({
      writeSync: () => {
        throw new Error("EPIPE");
      },
    }).env(NO_ENV)
  );
  assertEquals(output.output.stdout.writeSync(encoder.encode("x")), 1);
});

test("RunOutput defaults to the bounded cap and the process's stderr", () => {
  const output = new RunOutput();
  output.reporter.info("kept");
  assertEquals(output.finish(), "kept");
});

test("RunOutput masks a secret split by a write on the other stream", async () => {
  const output = capturing(1024);
  await output.run(() => {
    announceSecret("s3cr3t-status-key-0042");
    ambientOutput().stdout.writeSync(encoder.encode("token=s3cr3t-sta"));
    console.error("heartbeat");
    ambientOutput().stdout.writeSync(encoder.encode("tus-key-0042\n"));
    return Promise.resolve();
  });
  const text = output.finish();
  assertEquals(text, "heartbeat\ntoken=[redacted]");
});

test("RunOutput decodes a character split by a write on the other stream", async () => {
  const output = capturing(1024);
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
  const output = capturing(16);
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
  const log = recorder();
  const output = capturing(1024, log);
  const code = "console.log('service up'); " +
    "setTimeout(() => console.log('service late'), 300)";
  const service = await output.run(() =>
    Promise.resolve($`${RuntimeTasks.execPath()} ${EVAL} ${code}`.spawn())
  );
  const text = output.finish();
  assertEquals(text.includes("service late"), false);
  await service.status;
  await until("the late line", () => log.text().includes("service late"));
  assertStringIncludes(log.text(), "service late\n");
});

test("RunOutput never splits an overlong line, so no part of a secret in it survives", async () => {
  const output = capturing(16);
  await output.run(() => {
    announceSecret("secret-value-1234");
    const out = ambientOutput().stdout;
    out.writeSync(encoder.encode("a".repeat(40)));
    out.writeSync(encoder.encode("secret-va"));
    out.writeSync(encoder.encode("lue-1234\nok\n"));
    return Promise.resolve();
  });
  assertEquals(output.finish(), `${truncationNotice(16)}\nok`);
});

test("RunOutput masks the credentials of the environment it is given", async () => {
  const output = new RunOutput((s) =>
    s.log(recorder()).env({ DEPLOY_TOKEN: "given-env-token-6" })
  );
  await output.run(() => {
    console.log("token given-env-token-6");
    return Promise.resolve();
  });
  assertEquals(output.finish(), "token [redacted]");
});
