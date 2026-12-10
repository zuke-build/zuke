// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { credentialEnvRedactor } from "../src/credential_env.ts";

test("credentialEnvRedactor masks the value of every credential-named variable", () => {
  const redactor = credentialEnvRedactor({
    GITHUB_TOKEN: "not-a-real-token-value",
    AWS_SECRET_ACCESS_KEY: "aws-secret-value",
    DB_PASSWORD: "hunter2-hunter2",
    HOSTNAME: "build-host-01",
  });
  assertEquals(
    redactor.redact("not-a-real-token-value aws-secret-value hunter2-hunter2"),
    "[redacted] [redacted] [redacted]",
  );
  // A variable whose name says nothing of a secret is ordinary output.
  assertEquals(redactor.redact("on build-host-01"), "on build-host-01");
});

test("credentialEnvRedactor skips a short switch and an unset variable", () => {
  // `1` or `true` under a credential name is a switch: masking it would blank
  // those words everywhere the build prints them.
  const redactor = credentialEnvRedactor({
    USE_TOKEN: "true",
    NO_PASSWORD: " 1234567 ",
    UNSET_SECRET: undefined,
  });
  assertEquals(redactor.size, 0);
  assertEquals(redactor.redact("true 1234567"), "true 1234567");
});

test("credentialEnvRedactor masks each line of a multi-line credential", () => {
  const redactor = credentialEnvRedactor({
    SIGNING_KEY: "-----BEGIN KEY-----\nbody-of-the-key\n-----END KEY-----",
  });
  assertEquals(redactor.redact("body-of-the-key"), "[redacted]");
});
