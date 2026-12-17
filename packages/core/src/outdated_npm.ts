// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The npm half of the `outdated` command: which dependencies a Node project's
 * `package-lock.json` resolves are behind the npm registry's latest release.
 *
 * A build that runs on Node installs `@zuke-build/*` from npm and has no
 * `deno.lock`, so the JSR reading in `outdated.ts` has nothing to read there.
 * This reads the lock npm writes instead, and asks the registry npm installs
 * from.
 *
 * Only the dependencies the project's own `package.json` declares are
 * reported — the ones a person can move. A transitive dependency is pinned by
 * whatever declares it, and listing hundreds of those would bury the answer.
 *
 * Internal (not a published entrypoint).
 *
 * @module
 */

import { asObject } from "./json_shape.ts";
import { messageOf } from "./internal.ts";
import { askRegistry } from "./outdated_registry.ts";
import type { LockedEntry, OutdatedWording } from "./outdated.ts";

/** The npm registry origin; overridden in tests. */
export const NPM_REGISTRY = "https://registry.npmjs.org";

/** The lock file an unqualified run reads on Node. */
export const NPM_LOCK_PATH = "package-lock.json";

/**
 * The `package.json` fields whose entries are the project's own dependencies.
 * Peers are among them: npm 7 and later install a root project's peers.
 */
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

/**
 * The npm reading's wording: `relock` re-resolves the whole lock within
 * `package.json`'s ranges, and nothing moves a version past one.
 */
export const NPM_WORDING: OutdatedWording = {
  current: "Every dependency package.json declares is at its latest release.",
  refresh: "Run `zuke relock` to move them within package.json's ranges, " +
    "or widen a range to go past it.",
};

/**
 * The dependencies a `package-lock.json` (lockfile version 2 or 3) resolves
 * for the root project, in the order its `package.json` declares them.
 *
 * Each entry's `name` is the package the registry publishes — for an alias
 * (`"yaml": "npm:@jsr/std__yaml@1.2.0"`) that is the aliased package, since
 * that is the one with a latest release — and its `specifier` is the entry as
 * `package.json` writes it. An entry the lock records with no version (a
 * workspace link, a `file:` directory) is skipped: it is the project's own
 * source. One whose `resolved` is not under `registry` is kept, marked
 * `unreachable`, and so is a scoped one with no `resolved` at all: its scope
 * may be mapped to a private registry, whose package names must not be sent
 * to `registry`.
 *
 * @throws If the text is not a lock this can read — not JSON, or lockfile
 * version 1 (npm 6), which has no `packages` map. Reporting no packages
 * instead would read as "everything is current", which is the one answer
 * an unread lock must never give.
 */
export function lockedNpmPackages(
  lockText: string,
  registry: string,
): LockedEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(lockText);
  } catch (error) {
    throw new Error(
      `outdated: package-lock.json is not valid JSON (${messageOf(error)}). ` +
        "Run `npm install` to rewrite it.",
    );
  }
  const packages = asObject(asObject(parsed)?.packages);
  const root = asObject(packages?.[""]);
  if (packages === null || root === null) {
    throw new Error(
      'outdated: package-lock.json has no "packages" map with a root entry, ' +
        "which lockfile version 2 and later carry (npm 6 writes version 1). " +
        "Run `npm install` with npm 7 or later to rewrite it.",
    );
  }
  const entries: LockedEntry[] = [];
  for (const field of DEPENDENCY_FIELDS) {
    for (
      const [dependency, range] of Object.entries(asObject(root[field]) ?? {})
    ) {
      const locked = asObject(packages[`node_modules/${dependency}`]);
      const version = locked?.version;
      if (locked === null || typeof version !== "string") continue;
      const published = locked.name;
      const entry: LockedEntry = {
        specifier: `${dependency}@${String(range)}`,
        name: typeof published === "string" ? published : dependency,
        resolved: version,
      };
      const resolved = locked.resolved;
      if (typeof resolved === "string") {
        if (!resolved.startsWith(`${registry}/`)) {
          entry.unreachable = `installed from ${resolved}, not ${registry}`;
        }
      } else if (entry.name.startsWith("@")) {
        // npm leaves `resolved` out under `omit-lockfile-registry-resolved`,
        // and a scope can be mapped to a private registry in `.npmrc`. Asking
        // the public registry would then send a private package's name there,
        // and could report a stranger's same-named package as its latest.
        entry.unreachable = "the lock records no source for this scoped " +
          "package, which may come from a private registry";
      }
      entries.push(entry);
    }
  }
  return entries;
}

/**
 * The version the npm registry tags `latest` for `name`, or the reason there
 * is no answer.
 *
 * Asks for the `latest` manifest alone rather than the package's full
 * document: a popular package's runs to megabytes, and only one field of it is
 * wanted. A scoped name keeps its slash, which the registry accepts there.
 */
export function npmLatest(
  registry: string,
  name: string,
  fetchImpl?: typeof fetch,
): Promise<string | Error> {
  return askRegistry(
    `${registry}/${name}/latest`,
    fetchImpl,
    (manifest) => {
      const version = asObject(manifest)?.version;
      return typeof version === "string" ? version : undefined;
    },
    "the registry's latest manifest carries no version",
  );
}
