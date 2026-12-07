// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The environment variables build parameters read.
 *
 * @module
 */

import { type AnyParameter, envVarName } from "@zuke/core";

/** Resolve the env var name for a parameter — honours `.env(...)` overrides. */
export function envOf(param: AnyParameter): string | undefined {
  if (param.envName_ !== undefined) return param.envName_;
  if (param.name_ === undefined) return undefined; // not yet discovered
  return envVarName(param.name_);
}

/**
 * The variables a CLI must not see: every one `named` (a parameter or a
 * variable's name), and the ones the `configured` credentials are read from.
 * A configured credential given as a string or a function is the secret
 * itself, or makes it, not a variable's name, so only a parameter of it
 * counts. Each name once, in order.
 */
export function withheldEnvNames(
  named: readonly (AnyParameter | string)[],
  configured: readonly (AnyParameter | string | (() => unknown) | undefined)[],
): string[] {
  const parameters = configured.flatMap((source) =>
    source === undefined || typeof source === "string" ||
      typeof source === "function"
      ? []
      : [source]
  );
  const names = [...named, ...parameters].flatMap((source) =>
    typeof source === "string" ? [source] : envOf(source) ?? []
  );
  return [...new Set(names)];
}
