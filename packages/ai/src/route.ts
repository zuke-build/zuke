// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Where the calls of one review go: the primary route, its fallback, and the
 * switch to the fallback once the primary has failed.
 *
 * @module
 */

import type { Route } from "./provider.ts";
import type { RetryOptions } from "./retry.ts";
import { firstLine, SNIPPET_MAX } from "./text.ts";
import type { Provider } from "./types.ts";

/** A route a call takes: the provider, key and model, and its retries. */
export interface ReviewRoute extends Route {
  /** Retry knobs for an HTTP provider's transient failures. */
  retry: RetryOptions;
  /** The route to take when a call on this one fails. */
  fallback?: Route;
}

/** A call the fallback answered, and why the primary did not. */
export interface FallbackUse {
  /** The route that answered. */
  route: Route;
  /** Why the primary did not. */
  reason: string;
}

/** The report's line for a call the fallback answered. */
function fallbackNote(primary: Provider, used: FallbackUse): string {
  return `${primary} did not review (${
    firstLine(used.reason, SNIPPET_MAX)
  }); ` +
    `${used.route.provider}/${used.route.model} reviewed instead.`;
}

/**
 * The primary route to take, and its fallback: the configured ones, or the
 * fallback alone when the primary has no key and the fallback has one. The
 * substitution is returned as a {@link FallbackUse}, for the report to say.
 */
export function resolveRoute(
  primary: Route,
  fallback: Route | undefined,
): { route: Route; fallback?: Route; substituted?: FallbackUse } {
  if (primary.key === "" && fallback !== undefined) {
    return {
      route: fallback,
      substituted: { route: fallback, reason: "no key is set" },
    };
  }
  return { route: primary, ...(fallback !== undefined ? { fallback } : {}) };
}

/**
 * The route every call of one review takes. Sticky: once the primary has
 * failed and the fallback answered, the rest of the review goes to the
 * fallback directly, so a primary that fails slowly — a CLI waiting out a
 * revoked token, say — costs its wait once, not once per call. Each fallback
 * is noted once per reason, for the report, so a stand-in review is never
 * mistaken for the primary's.
 */
export class StickyRoute {
  /** The provider the reviewer was configured with, which the notes name. */
  readonly #primary: Provider;
  /** Where the next call goes. */
  #current: ReviewRoute;
  /** One line per distinct fallback, in order. */
  readonly #notes: string[] = [];
  /** Where a new note is said as it happens. */
  readonly #warn: (line: string) => void;

  /** A route starting on `route`, whose notes name `primary`. */
  constructor(
    primary: Provider,
    route: ReviewRoute,
    warn: (line: string) => void,
  ) {
    this.#primary = primary;
    this.#current = route;
    this.#warn = warn;
  }

  /** The route the next call takes. */
  get current(): ReviewRoute {
    return this.#current;
  }

  /** The report's fallback notes so far. */
  get notes(): readonly string[] {
    return this.#notes;
  }

  /**
   * Record that the fallback answered a call: later calls go to it directly,
   * and the report says so once per reason.
   */
  fellBack(used: FallbackUse): void {
    if (this.#current.fallback !== undefined) {
      this.#current = {
        provider: used.route.provider,
        key: used.route.key,
        model: used.route.model,
        retry: this.#current.retry,
      };
    }
    const note = fallbackNote(this.#primary, used);
    if (this.#notes.includes(note)) return;
    this.#notes.push(note);
    this.#warn(note);
  }
}
