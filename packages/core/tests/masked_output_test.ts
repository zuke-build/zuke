// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import { ambientOutput, withAmbientOutput } from "../src/ambient_output.ts";
import { execute } from "../src/executor.ts";
import { MaskedOutput } from "../src/masked_output.ts";
import { announceSecret, recorder } from "../../../tests/_fakes.ts";
import { statusBuild } from "../../../tests/_status_build.ts";

const encoder = new TextEncoder();

/**
 * An environment with no credentials, so what a test expects never depends on
 * the variables of the machine it runs on.
 */
const NO_ENV = {};

/** A masked output to `to`, off a runner and with no environment credentials. */
function masking(to: ReturnType<typeof streams>): MaskedOutput {
  return new MaskedOutput((s) => s.to(to).runnerLog(false).env(NO_ENV));
}

/** A stdout and a stderr that record what reaches them. */
function streams() {
  const stdout = recorder();
  const stderr = recorder();
  return { stdout, stderr };
}

const SECRET = "masked-output-secret-0042";

/** A status script: it prints its last argument on stdout and on stderr. */
const STATUS =
  "console.log(process.argv.at(-1)); console.error('err', process.argv.at(-1))";

const StatusBuild = statusBuild(SECRET, STATUS);

test("MaskedOutput masks a run's command and console output with its own redactor", async () => {
  const to = streams();
  const build = new StatusBuild();
  const result = await masking(to).run(() =>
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
  await masking(to).run(() => {
    announceSecret("hunter2-secret");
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
  await masking(to).run(() => {
    announceSecret("swordfish-pass");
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
    await masking(to).run(() => {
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
  await masking(to).run(() => {
    announceSecret("left-behind-secret");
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
  await masking(to).run(() => {
    announceSecret("outer-secret-1");
    // A body that embeds `execute` announces its run's redactor as well.
    announceSecret("inner-secret-2");
    console.log("outer-secret-1 inner-secret-2");
    return Promise.resolve();
  });
  assertEquals(to.stdout.text(), "[redacted] [redacted]\n");
});

test("MaskedOutput leaves a runner's add-mask directive as printed, and masks the rest", async () => {
  const to = streams();
  await new MaskedOutput((s) => s.to(to).runnerLog(true).env(NO_ENV)).run(
    () => {
      announceSecret("runner-secret-3");
      // The directive must carry the value, or the runner masks the placeholder.
      console.log("::add-mask::runner-secret-3\nthen runner-secret-3");
      return Promise.resolve();
    },
  );
  assertEquals(
    to.stdout.text(),
    "::add-mask::runner-secret-3\nthen [redacted]\n",
  );
});

test("MaskedOutput masks an add-mask directive when the output is no runner's", async () => {
  const to = streams();
  await masking(to).run(() => {
    announceSecret("client-secret-4");
    console.log("::add-mask::client-secret-4");
    return Promise.resolve();
  });
  assertEquals(to.stdout.text(), "::add-mask::[redacted]\n");
});

test("MaskedOutput passes output on to the enclosing sink by default", async () => {
  const outer = streams();
  await withAmbientOutput(outer, () =>
    new MaskedOutput().run(() => {
      announceSecret("nested-secret-value");
      console.log("nested-secret-value");
      return Promise.resolve();
    }));
  assertEquals(outer.stdout.text(), "[redacted]\n");
});

test("MaskedOutput releases an unending line masked, never splitting a secret", async () => {
  const to = streams();
  await new MaskedOutput((s) =>
    s.to(to).maxLineChars(10).runnerLog(false).env(NO_ENV)
  ).run(() => {
    announceSecret("secret-value-123");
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
  const masked = new MaskedOutput((s) =>
    s.to(streams()).runnerLog(false).env(NO_ENV)
  );
  await masked.run(() => {
    announceSecret("thrown-secret-9");
    return Promise.resolve();
  });
  assertEquals(masked.redact("boom thrown-secret-9"), "boom [redacted]");
});

test("MaskedOutput masks the credentials of the environment it is given", async () => {
  const to = streams();
  await new MaskedOutput((s) =>
    s.to(to).runnerLog(false).env({ DEPLOY_TOKEN: "given-env-token-5" })
  ).run(() => {
    console.log("token given-env-token-5");
    return Promise.resolve();
  });
  assertEquals(to.stdout.text(), "token [redacted]\n");
});
