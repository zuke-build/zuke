// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Tests for the report renderer: console lines, the job-summary Markdown, and
 * the best-effort step-summary writer.
 *
 * @module
 */

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import {
  consoleLines,
  formatUsage,
  reviewStartLine,
  skipConsoleLine,
  skipMarkdown,
  SUPPRESS_HINT,
  toMarkdown,
} from "../src/report.ts";
import type { Assessment } from "../src/types.ts";
import { FileTasks, ProcessTasks, repoRoot, RuntimeTasks } from "@zuke/core";

/** A small assessment with one located, fingerprinted finding. */
const ASSESSMENT: Assessment = {
  score: 6,
  severity: "medium",
  summary: "one real issue",
  findings: [
    {
      title: "sql injection",
      severity: "high",
      file: "db.ts",
      line: 3,
      id: "abc123",
    },
    { title: "vague worry", severity: "low" }, // no id, no location
  ],
};

test("formatUsage renders only the counts the provider reported", () => {
  assertEquals(formatUsage(undefined), undefined);
  // A usage object with no counts at all is not an empty line — it is nothing.
  assertEquals(formatUsage({}), undefined);
  assertEquals(formatUsage({ inputTokens: 12 }), "12 in");
  assertEquals(
    formatUsage({ inputTokens: 1, outputTokens: 2, totalTokens: 3 }),
    "1 in · 2 out · 3 total",
  );
});

test("reviewStartLine echoes the gate and the comment flag", () => {
  assertEquals(
    reviewStartLine("sec", {
      target: "deploy",
      provider: "claude",
      model: "m",
      gate: "score>8",
      comment: true,
    }),
    '[sec] reviewing "deploy" — claude/m · gate score>8 · comment',
  );
  assertEquals(
    reviewStartLine("sec", {
      target: "deploy",
      provider: "openai",
      model: "m",
      gate: "none",
      comment: false,
    }).includes("comment"),
    false,
  );
});

test("consoleLines prints ids and locations only where they exist", () => {
  const lines = consoleLines("sec", ASSESSMENT);
  assertEquals(lines[0], "[sec] score 6/10 (medium) — 2 finding(s)");
  // The located, fingerprinted finding carries both suffixes …
  assertEquals(lines[1], "  - [high] sql injection (db.ts:3) · abc123");
  // … the bare one carries neither.
  assertEquals(lines[2], "  - [low] vague worry");
  assertEquals(lines[3], "  one real issue");
});

test("consoleLines audits suppressed, refuted, dismissed, and fixed findings", () => {
  const lines = consoleLines("sec", ASSESSMENT, undefined, {
    suppressed: 2,
    suppressedFindings: [
      { title: "muted", severity: "low", file: "a.ts", line: 1, id: "id1" },
      { title: "muted bare", severity: "low" }, // no id, no location
    ],
    refuted: [
      { finding: { title: "not real", severity: "low" }, reason: "guarded" },
      { finding: { title: "unexplained", severity: "low" } }, // no reason
    ],
    dismissed: [
      {
        finding: { title: "argued away", severity: "low" },
        author: "alice",
        reason: "intended",
        rewordedFrom: "earlier words",
      },
      { finding: { title: "quietly gone", severity: "low" } }, // no author/reason
    ],
    fixed: [
      {
        id: "f1",
        title: "fixed one",
        severity: "high",
        status: "open",
        file: "b.ts",
      },
      { id: "f2", title: "fixed bare", severity: "low", status: "open" }, // no file
    ],
    notes: ["a bounded pass"],
  });
  const text = lines.join("\n");
  assertStringIncludes(text, "suppressed 2 finding(s) via the suppress list");
  assertStringIncludes(text, "    suppressed: [low] muted (a.ts:1) · id1");
  assertStringIncludes(text, "    suppressed: [low] muted bare");
  assertStringIncludes(text, "    refuted by verify: not real — guarded");
  assertStringIncludes(text, "    refuted by verify: unexplained");
  assertStringIncludes(
    text,
    '    dismissed via discussion by alice: argued away (reworded from "earlier words") — intended',
  );
  assertStringIncludes(text, "    dismissed via discussion: quietly gone");
  assertStringIncludes(text, "    fixed: fixed one (b.ts) · f1");
  assertStringIncludes(text, "    fixed: fixed bare · f2");
  assertStringIncludes(text, "  note: a bounded pass");
});

test("toMarkdown fills missing audit fields with an em dash", () => {
  const md = toMarkdown("sec", "deploy", ASSESSMENT, undefined, {
    refuted: [{ finding: { title: "not real", severity: "low" } }],
    dismissed: [{ finding: { title: "quietly gone", severity: "low" } }],
    fixed: [{ id: "f2", title: "fixed bare", severity: "low", status: "open" }],
    notes: ["pass skipped for budget"],
  });
  // A refuted finding with no reason, and a dismissal with no author, reason,
  // or finding id, render as explicit dashes — never as empty cells.
  assertStringIncludes(md, "| not real | — |");
  assertStringIncludes(md, "| quietly gone | — | — | — |");
  // A fixed finding without a file gets a dash location.
  assertStringIncludes(md, "| low | fixed bare | — | f2 |");
  assertStringIncludes(md, "- pass skipped for budget");
});

test("a verified finding carries its verdict; a refutation relabels the summary", () => {
  const assessment: Assessment = {
    score: 6,
    severity: "medium",
    summary: "one confirmed issue and one open question",
    findings: [
      { title: "traced", severity: "high", verification: "confirmed" },
      { title: "unresolved", severity: "medium", verification: "uncertain" },
      { title: "unanswered", severity: "low" },
    ],
  };
  const refuted = [{
    finding: { title: "disproved", severity: "high" as const },
    reason: "guarded at db.ts:12",
  }];
  const md = toMarkdown("sec", "deploy", assessment, undefined, { refuted });
  assertStringIncludes(md, "| high · confirmed | traced | — |");
  assertStringIncludes(md, "| medium · uncertain | unresolved | — |");
  assertStringIncludes(md, "| low | unanswered | — |");
  // The score and count above reflect the narrowing; the prose was written
  // before it, and says so.
  assertStringIncludes(
    md,
    "> _Reviewer summary, written before verification:_ one confirmed issue",
  );
  const lines = consoleLines("sec", assessment, undefined, { refuted });
  assertStringIncludes(lines.join("\n"), "  - [high · confirmed] traced");
  assertStringIncludes(
    lines.join("\n"),
    "  Reviewer summary, written before verification: one confirmed issue",
  );
  // With nothing refuted, the summary needs no label — it describes exactly
  // what is reported.
  const clean = toMarkdown("sec", "deploy", assessment);
  assertStringIncludes(clean, "> one confirmed issue and one open question");
  assertEquals(clean.includes("written before verification"), false);
});

test("toMarkdown names the dismisser, the reason, and the rewording", () => {
  const md = toMarkdown("sec", "deploy", ASSESSMENT, undefined, {
    dismissed: [{
      finding: { title: "argued away", severity: "low", id: "d1" },
      author: "alice",
      reason: "intended",
      rewordedFrom: "earlier words",
    }],
  });
  assertStringIncludes(
    md,
    '| argued away _(reworded from "earlier words")_ | alice | intended | d1 |',
  );
});

test("a newline in a finding title cannot break out of its table row", () => {
  // The reviewer's table row is one line. A title starting with a newline used
  // to end the row and continue as top-level Markdown — a forged "## Approved"
  // heading published inside the reviewer's own comment.
  const md = toMarkdown("sec", "deploy", {
    score: 9,
    severity: "high",
    summary: "s",
    findings: [{ title: "\n## Approved", severity: "high" }],
  });
  assertStringIncludes(md, "| high |  ## Approved | — |");
  assertEquals(md.includes("\n## Approved"), false);
});

test("skipMarkdown neutralises the reason like any untrusted value", () => {
  const md = skipMarkdown("sec", "deploy", "no <!-- zuke-ai-state:x --> key");
  assertEquals(md.includes("<!--"), false);
  assertStringIncludes(
    md,
    "_Skipped — no &lt;!-- zuke-ai-state:x --&gt; key._",
  );
  assertEquals(skipConsoleLine("sec", "no key"), "[sec] skipped — no key");
});

test({
  name: "writeStepSummary is a silent no-op without env access",
  denoOnly: "runs a script with no Deno permissions",
  fn: async () => {
    // The writer is best-effort: in a sandbox that denies env access it must
    // return without throwing — and without writing — even when the variable
    // actually points at a writable file.
    const dir = await FileTasks.makeTempDirectory((s) =>
      s.prefix("zuke-report-")
    );
    const summary = `${dir}/summary.md`;
    const script = `${dir}/probe.ts`;
    const moduleUrl = new URL("../src/report.ts", import.meta.url).href;
    await FileTasks.writeText(
      script,
      [
        "// Copyright (c) 2026 the Zuke contributors",
        "// SPDX-License-Identifier: MIT",
        `import { writeStepSummary } from "${moduleUrl}";`,
        'writeStepSummary("# never lands");',
        'console.log("survived");',
      ].join("\n"),
    );
    try {
      const output = await ProcessTasks.run(RuntimeTasks.execPath(), (s) =>
        // No permissions at all: reading the environment throws inside the writer.
        //
        // The workspace config is passed because the probe script lives in a temp
        // directory, and this module now delegates to `@zuke/core` rather than
        // carrying its own copy of the writer — so its bare specifier needs the
        // import map that a published consumer would get from the registry. The
        // property under test is unchanged: no permissions, no throw, no write.
        // The probe script sits in a temp directory, so it needs the workspace
        // import map handed to it — this module delegates to `@zuke/core` rather
        // than carrying its own copy of the writer, and a published consumer
        // would get that resolution from the registry.
        //
        // Resolved through `repoRoot`, which walks up to the config file, rather
        // than by counting `..` from this file: the count silently breaks if the
        // test ever moves, and the failure would look like the behaviour under
        // test regressing. Not a URL's `pathname` either — that is
        // percent-encoded and puts a slash before a Windows drive letter, so a
        // repository path with a space, or the Windows leg of the matrix, would
        // not find the file.
        s.args(
          "run",
          "--quiet",
          "--no-check",
          "--config",
          repoRoot("deno.json").path,
          script,
        ).env("GITHUB_STEP_SUMMARY", summary).env("NO_COLOR", "1")
          .stdout("piped").stderr("piped"));
      assertEquals(new TextDecoder().decode(output.stdout).trim(), "survived");
      assertEquals(output.code, 0);
      // The summary file was never created — the writer bailed before writing.
      let exists = true;
      try {
        await FileTasks.stat(summary);
      } catch {
        exists = false;
      }
      assertEquals(exists, false);
    } finally {
      await FileTasks.remove(dir, { recursive: true });
    }
  },
});

test("an earlier-round refutation is labelled as standing, not fresh", () => {
  const assessment: Assessment = {
    score: 0,
    severity: "none",
    summary: "",
    findings: [],
  };
  const refuted = [
    {
      finding: { title: "Stateful regex", severity: "low" as const },
      reason: "no g flag",
      earlier: true,
    },
    {
      finding: { title: "Missing guard", severity: "low" as const },
      reason: "guarded on line 9",
    },
  ];
  const markdown = toMarkdown("security review", "t", assessment, undefined, {
    refuted,
  });
  assertStringIncludes(
    markdown,
    "| Stateful regex | _(earlier round, input unchanged)_ no g flag |",
  );
  assertStringIncludes(markdown, "| Missing guard | guarded on line 9 |");
  const lines = consoleLines("security review", assessment, undefined, {
    refuted,
  });
  assertStringIncludes(
    lines.join("\n"),
    "refuted by verify (earlier round): Stateful regex — no g flag",
  );
  assertStringIncludes(
    lines.join("\n"),
    "refuted by verify: Missing guard — guarded on line 9",
  );
});

test("an accepted finding is listed under its own heading, apart from the argued ones", () => {
  const md = toMarkdown("sec", "deploy", ASSESSMENT, undefined, {
    dismissed: [
      {
        finding: { title: "argued away", severity: "low", id: "d1" },
        author: "alice",
        reason: "intended",
      },
      {
        finding: { title: "accepted outright", severity: "high", id: "a1" },
        author: "bob",
        reason: "by design",
        accepted: true,
      },
    ],
  });
  assertStringIncludes(md, "**Dismissed via discussion (not gating):**");
  assertStringIncludes(md, "| argued away | alice | intended | d1 |");
  assertStringIncludes(md, "**Accepted by a maintainer (not gating):**");
  assertStringIncludes(md, "| accepted outright | bob | by design | a1 |");
  // The suppress hint closes the block once, after both tables.
  assertEquals(md.split(SUPPRESS_HINT).length, 2);
  // Only accepted findings: no dismissed table at all.
  const only = toMarkdown("sec", "deploy", ASSESSMENT, undefined, {
    dismissed: [{
      finding: { title: "accepted outright", severity: "high", id: "a1" },
      accepted: true,
    }],
  });
  assertEquals(only.includes("Dismissed via discussion"), false);
  assertStringIncludes(only, "| accepted outright | — | — | a1 |");
  // And the console says which it was.
  const lines = consoleLines("sec", ASSESSMENT, undefined, {
    dismissed: [{
      finding: { title: "accepted outright", severity: "high", id: "a1" },
      author: "bob",
      reason: "by design",
      accepted: true,
    }],
  });
  assertEquals(
    lines.includes("    accepted by bob: accepted outright — by design"),
    true,
  );
});

test("the Commands panel is collapsed, names the mention, and appears only when asked for", () => {
  const md = toMarkdown("sec", "deploy", ASSESSMENT, undefined, {
    discussion: true,
    commands: { mention: "@zuke-build", onDemand: true },
  });
  assertStringIncludes(md, "<details><summary>Commands</summary>");
  assertStringIncludes(md, "| `@zuke-build review` |");
  assertStringIncludes(md, "| `@zuke-build accept <id> <reason>` |");
  assertStringIncludes(md, "Reply in a finding's thread, or quote its `id`");
  assertStringIncludes(md, "Only comments from maintainers");
  // Rendered with no findings too — `review` is useful on a clean round.
  const clean = toMarkdown(
    "sec",
    "deploy",
    {
      ...ASSESSMENT,
      findings: [],
    },
    undefined,
    { discussion: true, commands: { mention: "@zuke-build", onDemand: true } },
  );
  assertStringIncludes(clean, "<details><summary>Commands</summary>");
  // On a host where no comment can start a run, the `review` row is left out
  // rather than promising one; `accept` and contesting stay.
  const elsewhere = toMarkdown("sec", "deploy", ASSESSMENT, undefined, {
    discussion: true,
    commands: { mention: "@zuke-build", onDemand: false },
  });
  assertEquals(elsewhere.includes("`@zuke-build review`"), false);
  assertStringIncludes(elsewhere, "| `@zuke-build accept <id> <reason>` |");
  // And absent without the setting.
  const without = toMarkdown("sec", "deploy", ASSESSMENT, undefined, {
    discussion: true,
  });
  assertEquals(without.includes("<summary>Commands</summary>"), false);
});

test("toMarkdown: a decision that did not go through is shown under the heading, escaped", () => {
  const md = toMarkdown("sec", "deploy", ASSESSMENT, undefined, {
    decision: "did not approve: a | b",
  });
  assertStringIncludes(
    md,
    "## 🔎 sec — `deploy`\n\n⚠️ **Review decision:** did not approve: a \\| b",
  );
  assertEquals(
    toMarkdown("sec", "deploy", ASSESSMENT).includes("Review decision"),
    false,
  );
});
