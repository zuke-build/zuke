// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The fallback route of a {@link "./reviewer.ts".Reviewer}: the provider, key
 * and model a review moves to when its primary provider cannot answer.
 *
 * @module
 */

import type { AnyParameter } from "@zuke/core";
import { DEFAULT_MODELS, resolveKey, type Route } from "./provider.ts";
import type { Provider } from "./types.ts";

/**
 * Settings for a reviewer's fallback, configured through
 * `Reviewer.fallback((f) => …)`. `.provider(...)` and `.apiKey(...)` are
 * required for the fallback to be used; the model defaults to the provider's
 * recommended one.
 */
export class FallbackSettings {
  #provider?: Provider;
  #apiKey?: AnyParameter | string;
  #model?: string;

  /** The fallback's provider, once `.provider(...)` has been called. */
  get provider_(): Provider | undefined {
    return this.#provider;
  }

  /** The fallback's key (a parameter — for its env var — or a literal). */
  get apiKey_(): AnyParameter | string | undefined {
    return this.#apiKey;
  }

  /** Set the fallback's provider. */
  provider(provider: Provider): this {
    this.#provider = provider;
    return this;
  }

  /** Set the fallback's key, from a secret parameter or a literal string. */
  apiKey(apiKey: AnyParameter | string): this {
    this.#apiKey = apiKey;
    return this;
  }

  /** Override the fallback's model (default: the provider's recommended). */
  model(model: string): this {
    this.#model = model;
    return this;
  }

  /** INTERNAL: the configured model, if `.model(...)` was called. */
  get model_(): string | undefined {
    return this.#model;
  }
}

/**
 * The route a fallback resolves to, or `undefined` when there is none to take:
 * no fallback configured, no provider set, or its key is empty — a fallback
 * that would only fail too is no fallback.
 */
export function resolveFallback(
  settings: FallbackSettings | undefined,
): Route | undefined {
  const provider = settings?.provider_;
  if (settings === undefined || provider === undefined) return undefined;
  const key = resolveKey(settings.apiKey_);
  if (key === "") return undefined;
  return {
    provider,
    key,
    model: settings.model_ ?? DEFAULT_MODELS[provider],
  };
}
