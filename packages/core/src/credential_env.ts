// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The credentials in a process's environment, as a {@link Redactor} — for the
 * output of a target body that the run masks on its way out, which the body can
 * fill with a secret it never registered. Every consumer of
 * {@link "./ambient_redactor.ts".RunRedactors} applies it: the MCP run capture
 * (`./mcp/run_output.ts`) and `--mask-output` (`./masked_output.ts`), whether
 * that output goes to an MCP client or to a CI log.
 *
 * A run masks the values it knows are secret: every `secret` parameter, and
 * every value registered while it runs. A body that reads a token straight
 * from the environment and prints it registered nothing, so that value would
 * pass on as it was printed. The environment is where such a secret
 * usually comes from, and a variable's name says whether it holds one
 * (`GITHUB_TOKEN`, `NPM_AUTH_TOKEN`, `AWS_SECRET_ACCESS_KEY`, `DB_PASSWORD`;
 * see `./credential_name.ts`). Each such value is registered, so the capture
 * masks it wherever it appears.
 *
 * A value shorter than {@link MIN_DERIVED_LENGTH} is skipped: a credential-named
 * variable set to `1` or `true` is a switch, and masking it would blank
 * ordinary output everywhere. A secret the body computes, fetches, or reads
 * from a file is still unknown here and passes as printed. Internal (not a
 * published entrypoint).
 *
 * @module
 */

import process from "node:process";
import { isCredentialName } from "./credential_name.ts";
import { MIN_DERIVED_LENGTH, Redactor } from "./redact.ts";

/** A process environment: each variable's name and value. */
export type Environment = Readonly<Record<string, string | undefined>>;

/**
 * A redactor holding the value of every variable in `env` whose name marks it
 * as a credential, from {@link MIN_DERIVED_LENGTH} characters.
 *
 * @param env The environment to read; this process's by default.
 */
export function credentialEnvRedactor(
  env: Environment = process.env,
): Redactor {
  const redactor = new Redactor();
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || value.trim().length < MIN_DERIVED_LENGTH) {
      continue;
    }
    if (isCredentialName(name)) redactor.add(value);
  }
  return redactor;
}
