// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Rendering a review {@link "./types.ts".Assessment} — to the console and to
 * the GitHub Actions job summary.
 *
 * @module
 */

import type {
  Assessment,
  AssessmentFinding,
  Provider,
  Usage,
} from "./types.ts";
import { appendJobSummary } from "@zuke/core";
import type { RetryInfo } from "./retry.ts";
import type { StoredFinding } from "./state.ts";
import { cell } from "./markdown.ts";

/** The settings echoed when a review starts, so the run shows what it's doing. */
export interface ReviewStart {
  /** The target being validated. */
  target: string;
  /** The model provider. */
  provider: Provider;
  /** The resolved model name. */
  model: string;
  /** A short description of the gate, e.g. `score>8`. */
  gate: string;
  /** Whether the assessment is also posted as a PR comment. */
  comment: boolean;
}

/**
 * The line announcing a review is starting, echoing its key settings so a slow
 * run reads as work-in-progress rather than a hang. For example:
 * `[security review] reviewing "deploy" — openai/gpt-6-luna · gate score>8 · comment`.
 */
export function reviewStartLine(name: string, start: ReviewStart): string {
  const bits = [`${start.provider}/${start.model}`, `gate ${start.gate}`];
  if (start.comment) bits.push("comment");
  return `[${name}] reviewing "${start.target}" — ${bits.join(" · ")}`;
}

/** The line announcing a retry after a transient failure. */
export function retryLine(name: string, info: RetryInfo): string {
  const delay = `${(info.delayMs / 1000).toFixed(1)}s`;
  return `[${name}] attempt ${info.attempt}/${info.attempts} failed ` +
    `(${info.reason}) — retrying in ${delay}`;
}

/** The location suffix for a finding (`file:line`, `file`, or empty). */

/**
 * A human token-usage line (`123 in · 45 out · 168 total`), or `undefined` when
 * the provider reported no counts.
 */
export function formatUsage(usage?: Usage): string | undefined {
  if (usage === undefined) return undefined;
  const parts: string[] = [];
  if (usage.inputTokens !== undefined) parts.push(`${usage.inputTokens} in`);
  if (usage.outputTokens !== undefined) parts.push(`${usage.outputTokens} out`);
  if (usage.totalTokens !== undefined) parts.push(`${usage.totalTokens} total`);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/** A model-supplied `file:line`, neutralised like any other untrusted value. */
export function location(file?: string, line?: number): string {
  if (file === undefined) return "";
  return cell(line !== undefined ? `${file}:${line}` : file);
}

/**
 * The severity label for a finding, carrying the verify pass's verdict when it
 * answered for the finding (`high · confirmed`), so a report shows which
 * findings survived verification on evidence and which merely went unresolved.
 */
export function severityLabel(f: AssessmentFinding): string {
  return f.verification === undefined
    ? f.severity
    : `${f.severity} · ${f.verification}`;
}

/**
 * Extra report context rendered alongside an assessment: cost-control and
 * suppression state that is additive to the core findings.
 */
export interface ReportExtras {
  /** Number of findings hidden by the suppress list, when any. */
  suppressed?: number;
  /**
   * The findings the suppress list hid, listed in the report so suppression is
   * auditable — it mutes the gate, it does not silently erase the record.
   */
  suppressedFindings?: AssessmentFinding[];
  /** Whether the response was served from the cache (no API call was made). */
  fromCache?: boolean;
  /** A one-line budget summary (see {@link "./budget.ts".Budget.describe_}). */
  budget?: string;
  /**
   * Candidate findings the verify pass refuted, with the verifier's reason —
   * listed so the narrowing is auditable, exactly like suppression.
   */
  refuted?: RefutedFinding[];
  /**
   * Findings dismissed through the PR discussion (a trusted rebuttal the
   * adjudication accepted) or accepted outright by a maintainer's `accept`
   * command, with who decided them and why. Auditable, not gating.
   */
  dismissed?: DismissedFinding[];
  /**
   * Whether the discussion feature is active — switches the finding-id hint
   * from "add to the suppress list" to "reply on the PR quoting the id".
   */
  discussion?: boolean;
  /**
   * The commands the reviewer takes, when it takes any — renders the collapsed
   * Commands panel.
   */
  commands?: ReviewCommands;
  /**
   * Findings from earlier rounds that no longer reproduce against the current
   * diff — the PR's progress. Cumulative: every fixed finding stays listed, so
   * each report shows how far the PR has come.
   */
  fixed?: StoredFinding[];
  /**
   * Operational notes about the run itself — a bounded pass that did not
   * compare everything, a pass skipped for budget, a pass that failed, a
   * reopened finding. Rendered in both the console output and the PR comment:
   * a cap or a skipped check that only reaches the log reads, in the comment,
   * as "nothing matched".
   */
  notes?: string[];
  /**
   * Why the review decision `.approve()` asks for did not go as the review
   * would have it — no approval, a withdrawn one, a request that did not
   * land. Shown under the heading, so it is not left to the job log.
   */
  decision?: string;
}

/**
 * The line a comment shows when the review decision did not go as the review
 * would have it, `problem` saying why.
 */
export function decisionLine(problem: string): string {
  return `⚠️ **Review decision:** ${cell(problem)}`;
}

/** What the Commands panel lists. */
export interface ReviewCommands {
  /** The mention maintainers address commands to, e.g. `@zuke-build`. */
  mention: string;
  /**
   * Whether a comment can start a run on this host — GitHub, where the
   * generated workflow runs on command. Elsewhere the `review` row is left
   * out: an `accept` is applied by the next run, whichever starts it.
   */
  onDemand: boolean;
}

/** A candidate finding the verify pass refuted, and why. */
export interface RefutedFinding {
  /** The refuted finding. */
  finding: AssessmentFinding;
  /** The verifier's one-line reason. */
  reason?: string;
  /**
   * Whether the refutation was made in an **earlier** round and is standing
   * because nothing the verifier saw has changed since — no verifier was
   * consulted this round. Shown so a reader can tell a standing decision from
   * a fresh one.
   */
  earlier?: boolean;
}

/** A finding dismissed through the PR discussion. */
export interface DismissedFinding {
  /** The dismissed finding. */
  finding: AssessmentFinding;
  /** The login of the maintainer whose rebuttal was accepted, or who accepted. */
  author?: string;
  /** The adjudicator's one-line reason for accepting the dismissal, or the maintainer's. */
  reason?: string;
  /**
   * Whether a maintainer accepted the finding outright with the `accept`
   * command, rather than the adjudicator accepting a rebuttal — listed under
   * its own heading, since no argument was weighed.
   */
  accepted?: boolean;
  /**
   * The earlier title this finding restates, when the dedup pass resolved it
   * onto an identity the state already held. Shown so an inherited dismissal
   * is never mistaken for a fresh one — the maintainer can see which earlier
   * decision is doing the silencing.
   */
  rewordedFrom?: string;
}

/** The console lines for an assessment. */
export function consoleLines(
  name: string,
  assessment: Assessment,
  usage?: Usage,
  extras: ReportExtras = {},
): string[] {
  const lines = [
    `[${name}] score ${assessment.score}/10 (${assessment.severity}) — ${assessment.findings.length} finding(s)`,
  ];
  for (const f of assessment.findings) {
    const where = location(f.file, f.line);
    const id = f.id !== undefined ? ` · ${f.id}` : "";
    lines.push(
      `  - [${severityLabel(f)}] ${f.title}${
        where === "" ? "" : ` (${where})`
      }${id}`,
    );
  }
  if (assessment.summary !== "") {
    lines.push(`  ${summaryLabel(extras)}${assessment.summary}`);
  }
  const tokens = formatUsage(usage);
  if (tokens !== undefined) lines.push(`  tokens: ${tokens}`);
  if (extras.fromCache) lines.push("  (cached — no API call)");
  if (extras.suppressed) {
    lines.push(
      `  suppressed ${extras.suppressed} finding(s) via the suppress list`,
    );
  }
  for (const f of extras.suppressedFindings ?? []) {
    const where = location(f.file, f.line);
    const id = f.id !== undefined ? ` · ${f.id}` : "";
    lines.push(
      `    suppressed: [${f.severity}] ${f.title}${
        where === "" ? "" : ` (${where})`
      }${id}`,
    );
  }
  for (const r of extras.refuted ?? []) {
    lines.push(
      `    refuted by verify${
        r.earlier ? " (earlier round)" : ""
      }: ${r.finding.title}${r.reason !== undefined ? ` — ${r.reason}` : ""}`,
    );
  }
  for (const d of extras.dismissed ?? []) {
    const by = d.author !== undefined ? ` by ${d.author}` : "";
    const reworded = d.rewordedFrom !== undefined
      ? ` (reworded from "${d.rewordedFrom}")`
      : "";
    const how = d.accepted === true ? "accepted" : "dismissed via discussion";
    lines.push(
      `    ${how}${by}: ${d.finding.title}${reworded}${
        d.reason !== undefined ? ` — ${d.reason}` : ""
      }`,
    );
  }
  for (const f of extras.fixed ?? []) {
    const where = location(f.file);
    lines.push(
      `    fixed: ${f.title}${where === "" ? "" : ` (${where})`} · ${f.id}`,
    );
  }
  for (const note of extras.notes ?? []) lines.push(`  note: ${note}`);
  if (extras.budget !== undefined) lines.push(`  budget: ${extras.budget}`);
  return lines;
}

/** A Markdown section for the GitHub Actions job summary. */
export function toMarkdown(
  name: string,
  target: string,
  assessment: Assessment,
  usage?: Usage,
  extras: ReportExtras = {},
): string {
  const decision = extras.decision === undefined
    ? ""
    : `${decisionLine(extras.decision)}\n\n`;
  return `## 🔎 ${name} — \`${target}\`\n\n${decision}` +
    reportBody(assessment, usage, extras);
}

/**
 * The report under its heading — the whole of it, as a reviewer's section of
 * a comment it shares with the other reviewers of its run.
 */
export function reportBody(
  assessment: Assessment,
  usage?: Usage,
  extras: ReportExtras = {},
): string {
  const tokens = formatUsage(usage);
  const parts = [
    `**Score:** ${assessment.score}/10 · **Severity:** ${assessment.severity} · ${assessment.findings.length} finding(s)`,
    ...(tokens !== undefined ? ["", `**Tokens:** ${tokens}`] : []),
    ...(extras.budget !== undefined
      ? ["", `**Budget:** ${extras.budget}`]
      : []),
    ...(extras.suppressed
      ? [
        "",
        `**Suppressed:** ${extras.suppressed} finding(s) via the suppress list`,
      ]
      : []),
    ...(extras.fromCache ? ["", "_Served from cache — no API call._"] : []),
    "",
  ];
  if (assessment.findings.length > 0) {
    parts.push("| Severity | Finding | Location |", "| --- | --- | --- |");
    for (const f of assessment.findings) {
      const where = location(f.file, f.line);
      parts.push(
        `| ${severityLabel(f)} | ${cell(f.title)} | ${
          where === "" ? "—" : where
        } |`,
      );
    }
    parts.push("");
    parts.push(...idHint(assessment.findings, extras.discussion === true));
  }
  if (extras.commands !== undefined) {
    parts.push(...commandsSection(extras.commands));
  }
  parts.push(...fixedSection(extras.fixed ?? []));
  parts.push(...suppressedSection(extras.suppressedFindings ?? []));
  parts.push(...refutedSection(extras.refuted ?? []));
  parts.push(...dismissedSection(extras.dismissed ?? []));
  parts.push(...notesSection(extras.notes ?? []));
  if (assessment.summary !== "") {
    const label = summaryLabel(extras);
    const prefix = label === "" ? "" : `_${label.trimEnd()}_ `;
    parts.push(`> ${prefix}${cell(assessment.summary)}`, "");
  }
  return parts.join("\n");
}

/**
 * The label prefixed to the model's summary when the verify pass removed
 * findings after it was written: the score and finding count above reflect the
 * narrowing, the prose does not, and an unlabelled summary next to a lowered
 * score reads as the report contradicting itself. Empty when nothing was
 * refuted — the summary then describes exactly what is reported.
 */
function summaryLabel(extras: ReportExtras): string {
  return (extras.refuted ?? []).length > 0
    ? "Reviewer summary, written before verification: "
    : "";
}

/**
 * The run's operational notes — a bounded check that did not compare
 * everything, a pass skipped or failed, a reopened finding. Empty when the run
 * had nothing to report about itself.
 */
function notesSection(notes: string[]): string[] {
  if (notes.length === 0) return [];
  return [
    "**Notes:**",
    "",
    ...notes.map((note) => `- ${cell(note)}`),
    "",
  ];
}

/**
 * A table of the candidates the verify pass refuted, with the verifier's
 * reason — so the narrowing is auditable rather than silent. Empty when the
 * verify pass ran clean or did not run.
 */
function refutedSection(refuted: RefutedFinding[]): string[] {
  if (refuted.length === 0) return [];
  const parts = [
    "**Refuted by verification (not reported):**",
    "",
    "| Finding | Reason |",
    "| --- | --- |",
  ];
  for (const r of refuted) {
    const standing = r.earlier ? "_(earlier round, input unchanged)_ " : "";
    parts.push(
      `| ${cell(r.finding.title)} | ${standing}${cell(r.reason ?? "—")} |`,
    );
  }
  parts.push("");
  return parts;
}

/**
 * The line closing the dismissed section: a dismissal holds for this pull
 * request only — the committed suppress list is the cross-PR override, and it
 * stays a deliberate, reviewed edit. So the report points at it rather than
 * promoting anything itself: a finding that keeps being re-argued on PR after
 * PR is a repo-wide false positive, and its ID (in the table above) is what
 * mutes it. Exported so a test can pin the wording the docs quote.
 */
export const SUPPRESS_HINT =
  "_Dismissals apply to this pull request only. If one of these keeps coming " +
  "back on other PRs, add its ID to the suppress list in your build file " +
  '(`.suppress(suppressions((s) => s.add("…")))`) to mute it repo-wide._';

/**
 * A table of the findings dismissed through the PR discussion — who refuted
 * each one and the adjudicator's reason. Dismissal mutes the gate; this
 * section keeps the record visible so it never silently buries a finding, and
 * closes with {@link SUPPRESS_HINT} pointing at the cross-PR override.
 */
function dismissedSection(dismissed: DismissedFinding[]): string[] {
  const argued = dismissed.filter((d) => d.accepted !== true);
  const accepted = dismissed.filter((d) => d.accepted === true);
  const parts: string[] = [];
  if (argued.length > 0) {
    parts.push(
      "**Dismissed via discussion (not gating):**",
      "",
      "| Finding | Refuted by | Reason | ID |",
      "| --- | --- | --- | --- |",
      ...argued.map(decidedRow),
      "",
    );
  }
  if (accepted.length > 0) {
    parts.push(
      "**Accepted by a maintainer (not gating):**",
      "",
      "| Finding | Accepted by | Reason | ID |",
      "| --- | --- | --- | --- |",
      ...accepted.map(decidedRow),
      "",
    );
  }
  if (parts.length > 0) parts.push(SUPPRESS_HINT, "");
  return parts;
}

/** One row of the dismissed or accepted table. */
function decidedRow(d: DismissedFinding): string {
  const title = d.rewordedFrom === undefined
    ? cell(d.finding.title)
    : `${cell(d.finding.title)} _(reworded from "${cell(d.rewordedFrom)}")_`;
  return `| ${title} | ${cell(d.author ?? "—")} | ${cell(d.reason ?? "—")} | ${
    d.finding.id ?? "—"
  } |`;
}

/**
 * The collapsed panel listing what a maintainer can say to the reviewer, with
 * one line of help each — rendered whenever the reviewer takes commands, so
 * the help lives on the pull request rather than in the docs. The mention
 * is build configuration, not model output, so it is rendered as given.
 */
function commandsSection({ mention, onDemand }: ReviewCommands): string[] {
  return [
    "<details><summary>Commands</summary>",
    "",
    "Only comments from maintainers the host itself attributes as such are " +
    "read; anyone else's are ignored before anything sees them.",
    "",
    "| Say | What happens |",
    "| --- | --- |",
    ...(onDemand
      ? [
        `| \`${mention} review\` | Runs the review again now, with no push: ` +
        "every rebuttal is adjudicated and answered where it was made. |",
      ]
      : []),
    `| \`${mention} accept <id> <reason>\` | Accepts a finding as intended ` +
    "for this pull request: it is recorded with your reason, its thread is " +
    "closed, and no reviewer raises it again here — reworded, moved to " +
    "another file or escalated. In the finding's own thread the id may be " +
    "left out. |",
    "| Reply in a finding's thread, or quote its `id` in a comment | " +
    "Contests it: the next run re-checks the finding against your argument " +
    "and dismisses it when the argument holds, or says what is missing. |",
    "",
    "</details>",
    "",
  ];
}

/**
 * The PR's progress: findings from earlier rounds that no longer reproduce.
 * Cumulative across rounds, so each report shows everything resolved so far —
 * alongside the open-findings table, the thread reads as a progress log.
 * Empty when nothing has been fixed (or the discussion feature is off).
 */
function fixedSection(fixed: StoredFinding[]): string[] {
  if (fixed.length === 0) return [];
  const parts = [
    "**✅ Fixed since first review:**",
    "",
    "| Severity | Finding | Location | ID |",
    "| --- | --- | --- | --- |",
  ];
  for (const f of fixed) {
    const where = location(f.file);
    parts.push(
      `| ${f.severity} | ${cell(f.title)} | ${
        where === "" ? "—" : where
      } | ${f.id} |`,
    );
  }
  parts.push("");
  return parts;
}

/**
 * A table of the findings the suppress list hid, so a reviewer can see exactly
 * what was muted (and its ID) rather than a bare count — suppression must never
 * silently bury a finding. Empty when nothing was suppressed.
 */
function suppressedSection(findings: AssessmentFinding[]): string[] {
  if (findings.length === 0) return [];
  const parts = [
    "**Suppressed (not gating):**",
    "",
    "| Severity | Finding | Location | ID |",
    "| --- | --- | --- | --- |",
  ];
  for (const f of findings) {
    const where = location(f.file, f.line);
    parts.push(
      `| ${f.severity} | ${cell(f.title)} | ${where === "" ? "—" : where} | ${
        f.id ?? "—"
      } |`,
    );
  }
  parts.push("");
  return parts;
}

/**
 * A collapsible hint listing each finding's stable ID, so a reader can copy a
 * false positive's ID into the suppress list — or, when the discussion feature
 * is on, contest it by replying on the PR with the ID quoted. Empty when no
 * finding carries an ID (e.g. an older reviewer that did not fingerprint).
 */
function idHint(
  findings: Assessment["findings"],
  discussion: boolean,
): string[] {
  const withId = findings.filter((f) => f.id !== undefined);
  if (withId.length === 0) return [];
  const lines = [
    "<details><summary>Dismiss a false positive</summary>",
    "",
    discussion
      ? "Reply on this PR quoting a finding's ID to contest it — the reviewer " +
        "reads maintainer replies, re-checks the finding, and dismisses it when " +
        "the rebuttal holds. The suppress list still works as a hard override:"
      : "Add a finding's ID to the suppress list to hide it next time:",
    "",
  ];
  for (const f of withId) lines.push(`- \`${f.id}\` — ${cell(f.title)}`);
  lines.push("</details>", "");
  return lines;
}

/** The console line announcing a skipped review (or fix). */
export function skipConsoleLine(name: string, reason: string): string {
  return `[${name}] skipped — ${reason}`;
}

/**
 * A Markdown section announcing a skipped review (or fix), for the job summary
 * and the PR comment.
 */
export function skipMarkdown(
  name: string,
  target: string,
  reason: string,
): string {
  return `## ⏭️ ${name} — \`${target}\`\n\n${skipBody(reason)}`;
}

/** A skipped review's report under its heading. */
export function skipBody(reason: string): string {
  return `_Skipped — ${cell(reason)}._\n`;
}

/**
 * Append `markdown` to the GitHub Actions job-summary file, if one is set.
 * Best-effort: a missing or unwritable file never fails the review.
 *
 * Delegates to `@zuke/core`, which redacts the run's secrets before writing —
 * closing the gap that let a reviewer's or fixer's markdown reach the job
 * summary unmasked while every other sink was redacted.
 *
 * This package used to carry its own copy of the writer, on the stated grounds
 * that its core floor predated the export. That was not so: `appendJobSummary`
 * has been exported since core 1.33.0, below the floor even then, so the copy
 * never had a reason to exist.
 *
 * The declared core floor is the release that carries that redaction, so a
 * consumer installing the floor itself gets the masking rather than a version
 * that silently lacks it.
 */
export function writeStepSummary(markdown: string): void {
  appendJobSummary(markdown);
}
