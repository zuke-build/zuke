// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The `outdated` command: which packages the lock resolves are behind their
 * latest release — the JSR packages `deno.lock` resolves on Deno, and the
 * dependencies `package-lock.json` resolves on Node (see `outdated_npm.ts`).
 *
 * It exists because nothing else answers that question for a build whose
 * specifiers are written inline (`jsr:@zuke/git@^1` in `zuke.ts`) rather than
 * in an import map. `deno outdated` reads manifests, so it says nothing about
 * them; the lock keeps resolving the versions recorded when the build was
 * written, and `--frozen` is perfectly happy with that, because a stale-but-
 * valid lock is exactly what `--frozen` is for. The result is a build that can
 * sit several minor versions behind a wrapper for months, still hand-rolling a
 * command the package has since typed, with no signal of any kind.
 *
 * The lock is the source of truth here rather than the import map: it records
 * what a run *actually resolves*, which is the number a stale pin hides.
 *
 * It needs the network, which is why it is a command a person runs rather than
 * a line in `--list` or the run summary — those must stay offline and instant.
 *
 * @module
 */

import { askRegistry } from "./outdated_registry.ts";
import { messageOf, readTextOrNull } from "./internal.ts";
import { ON_DENO } from "./runtime.ts";
import {
  lockedNpmPackages,
  NPM_LOCK_PATH,
  NPM_REGISTRY,
  NPM_WORDING,
  npmLatest,
} from "./outdated_npm.ts";

/** The default JSR registry origin; overridden in tests. */
export const JSR_REGISTRY = "https://jsr.io";

/** The lock file an unqualified run on Deno reads. */
export const DEFAULT_LOCK_PATH = "deno.lock";

/**
 * Which lock and registry `outdated` reads: `jsr` is `deno.lock` and JSR,
 * `npm` is `package-lock.json` and the npm registry.
 */
export type OutdatedEcosystem = "jsr" | "npm";

/** The ecosystem of the runtime the build runs on: JSR on Deno, npm on Node. */
export function runtimeEcosystem(): OutdatedEcosystem {
  return ON_DENO ? "jsr" : "npm";
}

/** A package whose resolved version is behind the registry's latest. */
export interface OutdatedPackage {
  /** The package name, e.g. `@zuke/git`. */
  name: string;
  /** The specifier as written, e.g. `jsr:@zuke/git@^1`. */
  specifier: string;
  /** The version the lock resolves that specifier to. */
  resolved: string;
  /**
   * The newest version the registry publishes that would install: for JSR,
   * the newest Deno's release age allows; for npm, the `latest` tag.
   */
  latest: string;
}

/** A package the registry could not be asked about, and why. */
export interface UncheckedPackage {
  /** The package name, e.g. `@zuke/git`. */
  name: string;
  /** The version the lock resolves — reported so the line is still useful. */
  resolved: string;
  /** Why there is no answer: the transport error, a document with no version, or a source other than the registry. */
  reason: string;
}

/** How a report words what only its own lock and registry can say. */
export interface OutdatedWording {
  /** The whole report when nothing is behind and everything was checked. */
  current: string;
  /** The sentence after "N packages are behind." saying how to move them. */
  refresh: string;
}

/** The JSR reading's wording: `--update` moves what `deno.lock` resolves. */
export const JSR_WORDING: OutdatedWording = {
  current: "Every JSR package the lock resolves is at its latest release.",
  // `--update` automates what this used to ask for by hand. The manual route
  // is still the only alternative: neither `--reload` flavour re-resolves a
  // locked version on its own, and `deno outdated --update` reads manifests,
  // so it cannot see an inline `jsr:` specifier — which is the case this
  // command exists for.
  refresh:
    "Run `outdated --update` to move them, or name packages to move only those.",
};

/** What {@link findOutdated} found: the stale packages, and the unanswered ones. */
export interface OutdatedReport {
  /** The wording of the lock and registry the report read. */
  wording: OutdatedWording;
  /** Packages resolved to a version older than the registry's latest. */
  behind: OutdatedPackage[];
  /**
   * Packages the registry could not answer for — a private scope, a rename, or
   * a runner with no network.
   *
   * Reported rather than dropped, because "nothing is behind" and "I could not
   * ask" must not look the same: a build offline behind a proxy would
   * otherwise be told, confidently, that every pin is current — which is the
   * exact silence this command exists to break.
   */
  unchecked: UncheckedPackage[];
}

/** Options for {@link findOutdated}. */
export interface OutdatedOptions {
  /**
   * Which lock and registry to read (default {@link runtimeEcosystem}, so a
   * build on Node reads `package-lock.json`).
   */
  ecosystem?: OutdatedEcosystem;
  /**
   * The lock file to read (default {@link DEFAULT_LOCK_PATH} for JSR,
   * `package-lock.json` for npm).
   */
  lockPath?: string;
  /** The registry origin to query (default JSR's or npm's). */
  registry?: string;
  /** The `fetch` to use; injected so the command is testable without network. */
  fetch?: typeof fetch;
  /**
   * How old a release must be to count, in any form Deno's `--min-dep-age`
   * takes (see {@link minDepAgeCutoff}); Deno's 24-hour default when omitted.
   * `--update` passes it on to `deno install` as well. JSR only: npm has no
   * such default, and the npm reading refuses the option.
   */
  minDepAge?: string;
}

/** One `jsr:` entry of a lock file's `specifiers` map. */
export interface LockedSpecifier {
  /** The specifier as written, e.g. `jsr:@zuke/git@^1`. */
  specifier: string;
  /** The package it names, e.g. `@zuke/git`. */
  name: string;
  /** The version the lock resolves it to. */
  resolved: string;
}

/** A `jsr:` specifier: the scoped name, then the range the author wrote. */
const JSR_SPECIFIER = /^jsr:(@[^/@]+\/[^@]+)(?:@(.*))?$/;

/** A version's numeric core, ignoring any prerelease or build suffix. */
const VERSION_CORE = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

/**
 * The `jsr:` specifiers a lock resolves, in the order the lock lists them.
 *
 * Tolerant by design: a lock whose shape is unfamiliar yields no entries
 * rather than throwing, because "I could not read your lock" is a worse answer
 * to `zuke outdated` than "nothing to report" only if it is silent — and the
 * caller distinguishes the two by the specifier count, not by an exception.
 */
export function lockedJsrSpecifiers(lockText: string): LockedSpecifier[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(lockText);
  } catch {
    return [];
  }
  if (parsed === null || typeof parsed !== "object") return [];
  const specifiers: unknown = Reflect.get(parsed, "specifiers");
  if (specifiers === null || typeof specifiers !== "object") return [];
  const entries: LockedSpecifier[] = [];
  for (const [specifier, resolved] of Object.entries(specifiers)) {
    if (typeof resolved !== "string") continue;
    const match = JSR_SPECIFIER.exec(specifier);
    if (match === null) continue;
    entries.push({ specifier, name: match[1], resolved });
  }
  return entries;
}

/**
 * Whether `resolved` is behind `latest`, comparing major, minor and patch
 * numerically — so `1.10.0` counts as newer than `1.9.0`, which a string
 * comparison gets wrong exactly once the tenth release lands.
 *
 * A version either side cannot parse as a numeric core is reported as *not*
 * behind: the honest answer to two versions this cannot order is silence, and
 * a wrong "you are behind" would send someone bumping a pin that is already
 * current. A prerelease sorts below the release it precedes.
 */
export function isBehind(resolved: string, latest: string): boolean {
  const a = VERSION_CORE.exec(resolved);
  const b = VERSION_CORE.exec(latest);
  if (a === null || b === null) return false;
  for (let i = 1; i <= 3; i++) {
    const mine = Number(a[i]);
    const theirs = Number(b[i]);
    if (mine !== theirs) return mine < theirs;
  }
  // Same numeric core: a prerelease (1.2.0-rc.1) is behind the release itself.
  return resolved !== latest && resolved.includes("-") && !latest.includes("-");
}

/**
 * How old a release must be before Deno will install it when no
 * `--min-dep-age` is given: Deno 2.9 refuses anything younger by default
 * (`minimumDependencyAge`, 24 hours) as a supply-chain guard. A version Deno
 * will not resolve is not one a lock can move to, so it must not count as the
 * latest either.
 *
 * Only Deno's default is assumed: a project that sets a longer
 * `minimumDependencyAge` can still be shown a version Deno will refuse, and
 * `--update` then fails and restores the lock rather than corrupting it.
 */
const DEFAULT_MIN_DEP_AGE_MS = 24 * 60 * 60 * 1000;

/** An ISO-8601 duration in weeks, days, hours, minutes and seconds. */
const ISO_DURATION =
  /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

/** An RFC3339 date, optionally followed by a time that carries its offset. */
const RFC3339 =
  /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/**
 * The publish-time cutoff a `--min-dep-age` value means at `now`: a release
 * published after it is too young to install. Accepts what Deno's own flag
 * accepts — whole minutes (`120`, `0` to disable), an ISO-8601 duration
 * (`P2D`, `PT12H`), or an RFC3339 date or timestamp (`2025-09-16`) — and
 * Deno's 24-hour default when `value` is undefined.
 *
 * Years and months are refused rather than guessed at: their length depends
 * on the calendar, and a cutoff off by a day is the wrong answer here.
 *
 * @throws If `value` is none of those forms.
 */
export function minDepAgeCutoff(
  value: string | undefined,
  now: number,
): number {
  if (value === undefined) return now - DEFAULT_MIN_DEP_AGE_MS;
  if (/^\d+$/.test(value)) return now - Number(value) * 60_000;
  const duration = ISO_DURATION.exec(value);
  if (duration !== null && value !== "P" && !value.endsWith("T")) {
    const [w, d, h, m, sec] = duration.slice(1).map((n) => Number(n ?? 0));
    return now - ((((w * 7 + d) * 24 + h) * 60 + m) * 60 + sec) * 1000;
  }
  // Strict RFC3339, as Deno is: a date alone, or a timestamp with its offset.
  // Deno silently ignores a looser form (no offset, a space, 30 February), so
  // accepting one here would compute the report with a cutoff Deno never uses.
  const rfc3339 = RFC3339.exec(value);
  if (rfc3339 !== null) {
    const date = Date.parse(
      rfc3339[2] === undefined ? `${value}T00:00:00Z` : value,
    );
    const day = new Date(Date.parse(`${rfc3339[1]}T00:00:00Z`));
    if (!Number.isNaN(date) && day.toISOString().startsWith(rfc3339[1])) {
      return date;
    }
  }
  throw new Error(
    `outdated: --min-dep-age "${value}" is not a number of minutes, an ` +
      "ISO-8601 duration (P2D, PT12H) or a date (2025-09-16).",
  );
}

/**
 * The newest version Deno would install from a JSR package's `meta.json`:
 * the highest non-yanked version published no later than `cutoff` (see
 * {@link minDepAgeCutoff}). `null` when every release is
 * still too young, `undefined` when the document has no usable version.
 *
 * Without a `versions` map, the document's `latest` is the answer.
 */
function installableLatest(
  meta: unknown,
  cutoff: number,
): string | null | undefined {
  if (meta === null || typeof meta !== "object") return undefined;
  const latest: unknown = Reflect.get(meta, "latest");
  const versions: unknown = Reflect.get(meta, "versions");
  if (versions === null || typeof versions !== "object") {
    return typeof latest === "string" ? latest : undefined;
  }
  // A package that has only ever published prereleases has one as its
  // `latest`; only then do prereleases count.
  const prereleases = typeof latest === "string" && latest.includes("-");
  let best: string | null = null;
  for (const [version, info] of Object.entries(versions)) {
    if (!VERSION_CORE.test(version)) continue;
    if (!prereleases && version.includes("-")) continue;
    if (info === null || typeof info !== "object") continue;
    if (Reflect.get(info, "yanked") === true) continue;
    // A missing or unparsable date is NaN, which fails the comparison: a
    // release whose age is unknown is not assumed old enough.
    const created = Date.parse(String(Reflect.get(info, "createdAt")));
    if (!(created <= cutoff)) continue;
    if (best === null || isBehind(best, version)) best = version;
  }
  return best;
}

/**
 * The packages the lock at `lockPath` resolves to a version older than the
 * registry's latest — JSR's for `deno.lock`, npm's for `package-lock.json` — and the ones the registry could not answer for.
 *
 * One registry request, and one reported line, per distinct package name
 * (per resolved version, where ranges split it), whatever the number of
 * specifiers pointing at it. A package that cannot be checked does not fail
 * the whole report — one unpublished or renamed dependency should not hide the
 * news about the others — but it is *reported*, because a run that reached
 * nothing at all must not read as "everything is current".
 */
export async function findOutdated(
  options: OutdatedOptions = {},
): Promise<OutdatedReport> {
  const ecosystem = options.ecosystem ?? runtimeEcosystem();
  // First, so a bad value fails before the lock or the network is read.
  const source = ecosystem === "jsr" ? jsrSource(options) : npmSource(options);
  const lockText = await readTextOrNull(source.lockPath);
  if (lockText === null) {
    throw new Error(
      `outdated: no lock file at "${source.lockPath}", so there are no ` +
        `resolved versions to compare. ${source.writeLock}`,
    );
  }
  const behind: OutdatedPackage[] = [];
  const unchecked: UncheckedPackage[] = [];
  const answers = new Map<string, string | null | Error>();
  for (const entry of source.entries(lockText)) {
    // A dependency installed from elsewhere (git, a tarball, a scoped
    // registry) is not asked about: the registry's package of that name is
    // not the one the project runs.
    let answer = entry.unreachable === undefined
      ? answers.get(entry.name)
      : new Error(entry.unreachable);
    if (answer === undefined) {
      answer = await source.latest(entry.name);
      answers.set(entry.name, answer);
    }
    if (answer instanceof Error) {
      // Once per package name, not once per specifier pointing at it.
      if (!unchecked.some((p) => p.name === entry.name)) {
        unchecked.push({
          name: entry.name,
          resolved: entry.resolved,
          reason: messageOf(answer),
        });
      }
      continue;
    }
    // `null`: every newer JSR release is still too young for Deno to install.
    if (answer === null || !isBehind(entry.resolved, answer)) continue;
    // Once per package and resolved version: every wrapper depends on its
    // own range of core, and a dozen ranges resolving one version are one
    // package to move, not twelve. Ranges resolving different versions stay
    // apart, since each is its own thing to move.
    if (
      behind.some((p) => p.name === entry.name && p.resolved === entry.resolved)
    ) continue;
    behind.push({
      name: entry.name,
      specifier: entry.specifier,
      resolved: entry.resolved,
      latest: answer,
    });
  }
  return { wording: source.wording, behind, unchecked };
}

/** A package a lock resolves, and why its registry cannot be asked, if so. */
export interface LockedEntry extends LockedSpecifier {
  /**
   * Why the registry cannot be asked about it, when it was installed from
   * somewhere else — a git repository, a tarball URL, a scoped registry —
   * whose versions the registry's package of the same name says nothing
   * about. Absent when the registry can be asked.
   */
  unreachable?: string;
}

/** Where one ecosystem's lock is, how to read it, and how to ask its registry. */
interface OutdatedSource {
  /** The lock file to read. */
  lockPath: string;
  /** The sentence telling a person how to write a missing lock. */
  writeLock: string;
  /** How the report words what is particular to this source. */
  wording: OutdatedWording;
  /** The packages the lock resolves, each saying if its registry can be asked. */
  entries: (lockText: string) => LockedEntry[];
  /** The registry's latest for a package, `null` when none is old enough. */
  latest: (name: string) => Promise<string | null | Error>;
}

/** The JSR reading: `deno.lock`, and `meta.json` filtered by release age. */
function jsrSource(options: OutdatedOptions): OutdatedSource {
  const cutoff = minDepAgeCutoff(options.minDepAge, Date.now());
  const registry = options.registry ?? JSR_REGISTRY;
  return {
    lockPath: options.lockPath ?? DEFAULT_LOCK_PATH,
    writeLock: "Run the build once, or `deno install`, to write one.",
    wording: JSR_WORDING,
    // Every JSR package comes from JSR, so every one can be asked about.
    entries: lockedJsrSpecifiers,
    latest: (name) => readLatest(registry, name, cutoff, options.fetch),
  };
}

/**
 * The npm reading: `package-lock.json`, and the registry's `latest` tag.
 *
 * @throws If `--min-dep-age` was given: it is Deno's setting, and a cutoff
 * applied here would be one npm itself never uses.
 */
function npmSource(options: OutdatedOptions): OutdatedSource {
  if (options.minDepAge !== undefined) {
    throw new Error(
      "outdated: --min-dep-age applies to JSR packages only; a Node " +
        "project's report compares against the npm registry's latest tag.",
    );
  }
  const registry = options.registry ?? NPM_REGISTRY;
  return {
    lockPath: options.lockPath ?? NPM_LOCK_PATH,
    writeLock: "Run `npm install` to write one.",
    wording: NPM_WORDING,
    entries: (lockText) => lockedNpmPackages(lockText, registry),
    latest: (name) => npmLatest(registry, name, options.fetch),
  };
}

/**
 * The newest version of `name` Deno would install, `null` when every release
 * is still too young, or the reason there is no answer.
 */
function readLatest(
  registry: string,
  name: string,
  cutoff: number,
  fetchImpl?: typeof fetch,
): Promise<string | null | Error> {
  return askRegistry(
    `${registry}/${name}/meta.json`,
    fetchImpl,
    (meta) => installableLatest(meta, cutoff),
    "the registry's meta.json carries no latest version",
  );
}

/**
 * The report `zuke outdated` prints: one aligned line per package that is
 * behind, then one per package that could not be checked, and a line saying
 * everything is current when there is neither.
 */
export function formatOutdated(report: OutdatedReport): string {
  const { wording, behind, unchecked } = report;
  const lines: string[] = [];
  if (behind.length > 0) {
    const width = Math.max(...behind.map((p) => p.name.length));
    for (const p of behind) {
      lines.push(`${p.name.padEnd(width)}  ${p.resolved}  →  ${p.latest}`);
    }
    const count = behind.length === 1
      ? "1 package is"
      : `${behind.length} packages are`;
    lines.push("", `${count} behind. ${wording.refresh}`);
  } else if (unchecked.length === 0) {
    return wording.current;
  }
  if (unchecked.length > 0) {
    if (lines.length > 0) lines.push("");
    const count = unchecked.length === 1
      ? "1 package"
      : `${unchecked.length} packages`;
    lines.push(`${count} could not be checked:`);
    for (const p of unchecked) {
      lines.push(`  ${p.name} (${p.resolved}) — ${p.reason}`);
    }
  }
  return lines.join("\n");
}
