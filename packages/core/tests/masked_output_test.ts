// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import { ambientOutput, withAmbientOutput } from "../src/ambient_output.ts";
import { announceRunRedactor } from "../src/ambient_redactor.ts";
import { Build } from "../src/build.ts";
import { execute } from "../src/executor.ts";
import { MaskedOutput } from "../src/masked_output.ts";
import { parameter } from "../src/params.ts";
import { Redactor } from "../src/redact.ts";
import { RuntimeTasks } from "../src/runtime_tasks.ts";
import { $ } from "../src/shell.ts";
import { target } from "../src/target.ts";
import { EVAL } from "../../../tests/_eval.ts";
import { recorder } from "../../../tests/_fakes.ts";

const encoder = new TextEncoder();

/** A stdout and a stderr that record what reaches them. */
function streams() {
  const stdout = recorder();
  const stderr = recorder();
  return { stdout, stderr };
}

/** A redactor that masks `secret`, announced as a run's would be. */
function announce(secret: string): Redactor {
  const redactor = new Redactor();
  redactor.add(secret);
  announceRunRedactor(redactor);
  return redactor;
}

const SECRET = "masked-output-secret-0042";

class StatusBuild extends Build {
  token = parameter("Status API key").secret().from({
    resolve: () => Promise.resolve(SECRET),
  });
  status = target().executes(async () => {
    await $`${RuntimeTasks.execPath()} ${EVAL} ${"console.log(process.argv.at(-1)); console.error('err', process.argv.at(-1))"} ${
      this.token.value ?? ""
    }`;
    console.log(`console says ${this.token.value}`);
  });
}

test("MaskedOutput masks a run's command and console output with its own redactor", async () => {
  const to = streams();
  const build = new StatusBuild();
  const result = await new MaskedOutput(to).run(() =>
    execute(build, build.status, { silent: true })
  );
  assertEquals(result.ok, true);
  assertStringIncludes(to.stdout.text(), "[redacted]\n");
  assertStringIncludes(to.stdout.text(), "console says [redacted]\n");
  assertStringIncludes(to.stderr.text(), "err [redacted]\n");
  assertEquals(to.stdout.text().includes(SECRET), false);
  assertEquals(to.stderr.text().includes(SECRET), false);
});

test("MaskedOutput masks a secret split across two writes, the other stream between", async () => {
  const to = streams();
  await new MaskedOutput(to).run(() => {
    announce("hunter2-secret");
    ambientOutput().stdout.writeSync(encoder.encode("token=hunter2-sec"));
    ambientOutput().stderr.writeSync(encoder.encode("a warning\n"));
    ambientOutput().stdout.writeSync(encoder.encode("ret\nnext\n"));
    return Promise.resolve();
  });
  assertEquals(to.stdout.text(), "token=[redacted]\nnext\n");
  assertEquals(to.stderr.text(), "a warning\n");
});

test("MaskedOutput releases each stream's unfinished line when the run ends", async () => {
  const to = streams();
  await new MaskedOutput(to).run(() => {
    announce("swordfish-pass");
    ambientOutput().stdout.writeSync(encoder.encode("out swordfish-pass"));
    ambientOutput().stderr.writeSync(encoder.encode("err"));
    assertEquals(to.stdout.text(), "");
    return Promise.resolve();
  });
  assertEquals(to.stdout.text(), "out [redacted]");
  assertEquals(to.stderr.text(), "err");
});

test("MaskedOutput releases what it holds when the run throws", async () => {
  const to = streams();
  let thrown: unknown;
  try {
    await new MaskedOutput(to).run(() => {
      ambientOutput().stdout.writeSync(encoder.encode("before the throw"));
      return Promise.reject(new Error("boom"));
    });
  } catch (error) {
    thrown = error;
  }
  assertEquals(thrown instanceof Error ? thrown.message : thrown, "boom");
  assertEquals(to.stdout.text(), "before the throw");
});

test("MaskedOutput keeps masking a process that outlives the run", async () => {
  const to = streams();
  let late = (): void => {};
  await new MaskedOutput(to).run(() => {
    announce("left-behind-secret");
    // A service the run started keeps the sink it was started with.
    const sink = ambientOutput();
    late = () => {
      sink.stdout.writeSync(encoder.encode("still left-behind-secret\n"));
    };
    return Promise.resolve();
  });
  late();
  assertEquals(to.stdout.text(), "still [redacted]\n");
});

test("MaskedOutput applies an embedded run's redactor too", async () => {
  const to = streams();
  await new MaskedOutput(to).run(() => {
    announce("outer-secret-1");
    // A body that embeds `execute` announces its run's redactor as well.
    announce("inner-secret-2");
    console.log("outer-secret-1 inner-secret-2");
    return Promise.resolve();
  });
  assertEquals(to.stdout.text(), "[redacted] [redacted]\n");
});

test("MaskedOutput passes output on to the enclosing sink by default", async () => {
  const outer = streams();
  await withAmbientOutput(outer, () =>
    new MaskedOutput().run(() => {
      announce("nested-secret-value");
      console.log("nested-secret-value");
      return Promise.resolve();
    }));
  assertEquals(outer.stdout.text(), "[redacted]\n");
});

test("MaskedOutput releases an unending line masked, never splitting a secret", async () => {
  const to = streams();
  await new MaskedOutput(to, 10).run(() => {
    announce("secret-value-123");
    // Past twice the cap with no newline, the raw cut would fall inside the
    // secret and release its tail on its own.
    ambientOutput().stdout.writeSync(
      encoder.encode("padding secret-value-123"),
    );
    return Promise.resolve();
  });
  assertEquals(to.stdout.text(), "padding [redacted]");
});

test("MaskedOutput.redact masks text with every run's redactor", async () => {
  const masked = new MaskedOutput(streams());
  await masked.run(() => {
    announce("thrown-secret-9");
    return Promise.resolve();
  });
  assertEquals(masked.redact("boom thrown-secret-9"), "boom [redacted]");
});
