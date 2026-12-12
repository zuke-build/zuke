// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Reading a runtime release out of an environment variable.
 *
 * `NODE_VERSION` and `DENO_VERSION` name the release `zuke` installs, and the
 * name becomes part of a path and of a URL. So this one guard lets through an
 * exact release and nothing else.
 *
 * @module
 */

import { type DenoHost, firstSet } from "./deno_path.ts";

/** A runtime `zuke` installs, as its `_VERSION` and `_SHA256` variables start. */
export type ReleasedRuntime = "NODE" | "DENO";

/** One exact release: anything else could name a path outside the cache. */
const EXACT_RELEASE = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;

/**
 * The release of `runtime` to use, without a leading `v`: the one its
 * `_VERSION` variable names, else the `pinned` one.
 *
 * @throws {Error} when it is not one exact release, such as `latest`, which
 * has no fixed checksum to verify a download against.
 */
export function exactRelease(
  host: DenoHost,
  runtime: ReleasedRuntime,
  pinned: string,
): string {
  const named = firstSet(host, `${runtime}_VERSION`) ?? pinned;
  const version = named.replace(/^v/, "");
  if (!EXACT_RELEASE.test(version)) {
    throw new Error(
      `zuke: ${runtime}_VERSION=${named} is not one exact release (e.g. ` +
        `${pinned}), so there is no checksum to verify it against. Name one, ` +
        `with ${runtime}_SHA256, or unset it to use the pinned ${pinned}.`,
    );
  }
  return version;
}
