// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { parameter } from "@zuke/core";
import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { envOf, withheldEnvNames } from "../src/env_name.ts";

test("envOf: an explicit .env name, else the derived one", () => {
  assertEquals(envOf(parameter("k").env("MY_KEY")), "MY_KEY");
  const named = parameter("k");
  named.name_ = "openaiKey";
  assertEquals(envOf(named), "OPENAI_KEY");
  assertEquals(envOf(parameter("undiscovered")), undefined);
});

test("withheldEnvNames: named variables and the configured parameters' variables", () => {
  const appKey = parameter("app key").secret().env("APP_KEY");
  const fallbackKey = parameter("fallback").secret().env("GEMINI_API_KEY");
  const commentToken = parameter("token").secret().env("REVIEW_TOKEN");
  assertEquals(
    withheldEnvNames(
      [appKey, "APP_ID", "APP_ID"],
      [fallbackKey, commentToken, undefined],
    ),
    ["APP_KEY", "APP_ID", "GEMINI_API_KEY", "REVIEW_TOKEN"],
  );
});

test("withheldEnvNames: a literal or minted credential is never taken as a name", () => {
  assertEquals(
    withheldEnvNames([], ["sk-literal-secret", () => Promise.resolve("t")]),
    [],
  );
});
