// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Shared types for `@zuke/ai`: providers, assessment kinds, and the structured
 * {@link Assessment} a review produces.
 *
 * @module
 */

/**
 * A supported model provider. `claude`, `openai` and `gemini` call the vendor's
 * HTTP API with an API key; `claude-code` runs the Claude Code CLI with a
 * Claude subscription's token (`claude setup-token`) instead of API credits.
 */
export type Provider = "claude" | "openai" | "gemini" | "claude-code";

/** The kind of review an assessment performs. */
export type AssessmentType =
  | "generic"
  | "security"
  | "secrets"
  | "correctness"
  | "license";

/** A severity level, ordered `none` < `low` < `medium` < `high` < `critical`. */
export type Severity = "none" | "low" | "medium" | "high" | "critical";

/** The thinking-depth hint passed to providers that support it (Claude). */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** A single issue reported by the model. */
export interface AssessmentFinding {
  /** A short title for the issue. */
  title: string;
  /** The issue's severity. */
  severity: Severity;
  /**
   * A stable fingerprint for the finding, assigned by the reviewer (see
   * {@link "./suppress.ts".findingFingerprint}). Copy it into the suppress
   * list to dismiss a recurring false positive.
   */
  id?: string;
  /** The file the issue is in, if the model attributed one. */
  file?: string;
  /** The line the issue is at, if the model attributed one. */
  line?: number;
  /** A longer explanation, if provided. */
  detail?: string;
  /**
   * The verify pass's verdict on this finding, when `.verify()` ran and the
   * verifier answered for it: `"confirmed"` means the concrete failure path
   * was traced, `"uncertain"` means the evidence neither confirmed nor refuted
   * it. Both stay reported and gate — only a refutation (which removes the
   * finding and lists it in the report's refuted table) mutes a candidate.
   * Absent when verify did not run or returned no verdict for the finding.
   */
  verification?: "confirmed" | "uncertain";
}

/** The structured result of a review. */
export interface Assessment {
  /** Overall risk score, `0` (none) to `10` (severe). */
  score: number;
  /** The overall severity. */
  severity: Severity;
  /** A one-line summary of the assessment. */
  summary: string;
  /** The individual findings. */
  findings: AssessmentFinding[];
}

/**
 * Token counts a provider reported for a review call, when the response carries
 * them. Each field is optional because not every provider reports every count.
 */
export interface Usage {
  /** Tokens in the prompt / input. */
  inputTokens?: number;
  /** Tokens in the model's output / completion. */
  outputTokens?: number;
  /** Total tokens, reported by the provider or derived from input + output. */
  totalTokens?: number;
}
