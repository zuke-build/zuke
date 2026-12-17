// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The one registry request the `outdated` command makes, shared by its JSR
 * and npm readings: fetch a JSON document, pick the version out of it, and
 * turn every way that can fail into a reason to report.
 *
 * Internal (not a published entrypoint).
 *
 * @module
 */

import { httpJson } from "./http.ts";

/**
 * Ask `url` for a JSON document and `pick` the answer out of it.
 *
 * An `Error` rather than `undefined` when there is no answer: a transport
 * failure, a 404 and a document with no version are all "no answer", and the
 * difference between them is exactly what the caller has to print — an
 * offline runner reported as an up-to-date one is the failure the command
 * exists to prevent.
 *
 * @param missing The reason given when `pick` finds nothing in the document.
 */
export async function askRegistry<T>(
  url: string,
  fetchImpl: typeof fetch | undefined,
  pick: (document: unknown) => T | undefined,
  missing: string,
): Promise<T | Error> {
  try {
    const document = await httpJson<unknown>(
      url,
      fetchImpl === undefined ? {} : { fetch: fetchImpl },
    );
    const answer = pick(document);
    return answer !== undefined ? answer : new Error(missing);
  } catch (error) {
    // A 404, a rename, a private scope, or an offline runner — each of which
    // the caller reports as unchecked, with this as the reason.
    return error instanceof Error ? error : new Error(String(error));
  }
}
