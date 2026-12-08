// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Zuke's own build, authored with Zuke — the project builds itself.
 *
 * Every CI and release step is a target here, so the GitHub workflows collapse
 * to `deno task zuke <target>` invocations (equivalently
 * `deno run -A build.ts <target>`):
 *
 *   deno task zuke ci        # fmt → lint → spell → check → test → coverage gate
 *   deno task zuke test      # type-check, then run the suite with coverage
 *   deno task zuke release   # release-please: maintain release PRs & releases
 *   deno task zuke publish   # publish new package versions to JSR, core first
 *   deno task zuke --list    # show every target
 *
 * The reusable helpers behind these targets live in `./build/*.ts`; this file
 * is just the build definition (the `ZukeBuild` class) plus `run()`.
 */

import {
  type AbsolutePath,
  absolutePath,
  appendJobSummary,
  Build,
  discoverTargets,
  EnvTasks,
  FileTasks,
  glob,
  isCI,
  parameter,
  repoRoot,
  run,
  RuntimeTasks,
  target,
} from "@zuke/core";
import { GitTasks } from "@zuke/git";
import { GhTasks } from "@zuke/gh";
import { consoleRenderer, ConsoleTasks } from "@zuke/console";
import {
  aiFixer,
  aiReviewWorkflow,
  budget,
  genericReviewer,
  securityReviewer,
  suppressions,
} from "@zuke/ai";
import { DenoTasks } from "@zuke/deno";
import { NpmTasks } from "@zuke/npm";
import { DprintTasks } from "@zuke/dprint";
import { OxlintTasks } from "@zuke/oxlint";
import { TscTasks } from "@zuke/tsc";
import { $ } from "@zuke/core/shell";
import { delay } from "./packages/core/src/internal.ts";
import { CspellTasks } from "@zuke/cspell";
import { CodecovTasks } from "@zuke/codecov";
import { isPublished } from "@zuke/jsr";
import {
  type ReleasePleaseGithubReleaseSettings,
  type ReleasePleaseReleasePrSettings,
  ReleasePleaseTasks,
} from "@zuke/release-please";
import { SecurityTasks } from "@zuke/security";
import { DocsTasks } from "@zuke/docs";
import {
  ACTION_PIN,
  ACTION_SLUG,
  ACTION_VERSION_FILE,
  assertCiOnReleaseBranch,
  assertWorkflowInputsAvailable,
  pinBody,
  pinBranch,
  pinnedSha,
  pinSubject,
  RELEASE_BRANCH,
  releaseAction,
  releaseIsOwed,
  workflowActionInputs,
} from "./build/action_release.ts";
import { mintAppToken, resolveAppCredentials } from "./build/app_token.ts";
import {
  CLI_TAP,
  httpCliReleaseProbe,
  planCliRelease,
} from "./build/cli_release.ts";
import { binaryPath, packageCliArchives } from "./build/cli_package.ts";
import {
  assertReportsVersion,
  awaitJsrListing,
  compileCliBinaries,
} from "./build/cli_compile.ts";
import { signingCredentials, signMacBinaries } from "./build/cli_sign.ts";
import {
  binaryEntry,
  embeddedReleases,
  releaseEntry,
} from "./build/cli_binary.ts";
import { VitestTasks } from "@zuke/vitest";
import { PYTHON_REPO, startPythonSync } from "./build/python_sync.ts";
import {
  staleManifests,
  workspaceManifests,
} from "./build/workspace_manifest.ts";
import {
  publishCliChocolatey,
  verifyCliChocolatey,
} from "./build/cli_chocolatey.ts";
import {
  publishCliFormula,
  publishStrandedCliDrafts,
  uploadCliRelease,
  verifyCliFormula,
} from "./build/cli_publish.ts";
import { writeStepOutputs } from "./build/step_outputs.ts";
import { mintReleaseToken } from "./build/release_token.ts";
import {
  localVersion,
  PACKAGE_DEPENDENCIES,
  PACKAGES,
} from "./build/packages.ts";
import {
  installCli,
  publishAll,
  publishAllTo,
  publishPackage,
  standingOf,
  TOOLS_ROOT,
  waitFor,
} from "./build/publish.ts";
import {
  collectDocLintReports,
  collectPackageDocs,
  docsOptions,
} from "./build/docs.ts";
import { writeApiJson } from "./build/api_reference.ts";
import {
  checkToolSpec,
  TOOL_SPEC_PATH,
  writeToolSpec,
} from "./build/tool_spec.ts";
import { runWebsiteSync } from "./build/website_sync.ts";
import {
  gitleaksSummary,
  parseGitleaksReport,
} from "./build/gitleaks_report.ts";
import {
  checkSnippets,
  collectInlineSpecifiers,
  formatInlineSpecifiers,
  formatSnippetFailures,
} from "./build/snippets.ts";
import {
  checkExamples,
  discoverExamples,
  formatExampleFailures,
} from "./build/examples.ts";
import { checkHclWrappers, generateHclWrappers } from "./build/hcl_gen.ts";
import {
  checkGraphDoc,
  GRAPH_DOC_PATH,
  writeGraphDoc,
} from "./build/graph_doc.ts";
import { lintPrBody } from "./build/pr_body_lint.ts";
import { assertLockUnchanged } from "./build/lock_check.ts";
import { checkCoreFloors, formatFloorFailures } from "./build/core_floor.ts";
import {
  checkPluginSkillsSync,
  syncPluginSkills,
} from "./build/plugin_sync.ts";
import { checkCliEmbed, syncCliEmbed } from "./build/cli_embed.ts";
import { checkRootLaunchers, syncRootLaunchers } from "./build/launchers.ts";
import { checkSkillTree } from "./build/skill_check.ts";
import {
  discoverTestFiles,
  HERMETIC_ENV,
  partitionShards,
  pruneEmptyProfiles,
  runShards,
  shardCount,
} from "./build/test_shards.ts";
import {
  buildGeminiArchive,
  GEMINI_ASSET_NAMES,
} from "./build/gemini_archive.ts";
import {
  checkPluginVersionBump,
  defaultGitHistory,
  reportFor,
  resolveBaseRef,
} from "./build/plugin_version_check.ts";
import { actionPin } from "./build/action_pins.ts";
import { provisionedDeno } from "./build/deno_tool.ts";
import { buildNpm, installNpmToolchain, NPM_TOOLS } from "./build/npm_build.ts";
import {
  consumerManifest,
  SMOKE_BUILD,
  SMOKE_PACKAGES,
} from "./build/npm_smoke.ts";
import {
  listPublishers,
  npmRegistry,
  trustAll,
  trustPublisher,
} from "./build/npm_publish.ts";
import { npmPackages } from "./build/npm_manifest.ts";
import {
  RELEASE_PROVENANCE,
  sigstorePolicy,
  sigstoreVerifier,
  slsaBundle,
} from "./build/npm_provenance.ts";
import { registrySource } from "./build/npm_registry.ts";
import { masterCheck } from "./build/npm_release.ts";
import { rebuildBuild, rebuilder, rebuildGit } from "./build/npm_rebuild.ts";
import {
  auditSignatures,
  failures,
  REAL_NPM,
  verifyAll,
} from "./build/npm_verify.ts";
import { scannerConfigDenial } from "./build/scanner_policy.ts";
import {
  ACTIONLINT_VERSION,
  buildToolchain,
  CODECOV_CLI_VERSION,
  GITLEAKS_VERSION,
  ZIZMOR_VERSION,
} from "./build/scanners.ts";
import { BOOTSTRAP_ENDPOINTS, githubWorkflows } from "./build/workflows.ts";

/** The packages published to npm: all but the Deno-only ones. */
const NPM_PACKAGES = npmPackages(PACKAGES);

/**
 * Where the `security` target writes gitleaks' findings. The security workflow
 * uploads this path as an artifact, so the two must agree; it is git-ignored
 * because a local `./zuke security` writes it too.
 */
const GITLEAKS_REPORT = "gitleaks-report.json";

/**
 * The ruleset `./zuke security` scans with: gitleaks' own defaults, extended by
 * nothing.
 *
 * Written to a file the build controls and passed with `--config`, rather than
 * left to gitleaks' own lookup, which reads `<source>/.gitleaks.toml`. That
 * lookup is the hole: a config file that merged unnoticed would narrow every
 * later scan — including the scheduled full-history one, which no pull-request
 * diff can see. Refusing a diff that *changes* such a file (see the `security`
 * target) covers the branch; this covers the branch that already landed.
 */
const GITLEAKS_CONFIG = ["[extend]", "useDefault = true", ""].join("\n");

/** Where the CLI's compiled binaries are built, one directory per target. */
const CLI_BIN_DIR = "dist/cli/bin";

/** Where the CLI's release archives and SHA256SUMS are packed. */
const CLI_RELEASE_DIR = "dist/cli/release";

/** Where the CLI's formula is rendered for verification. */
const CLI_FORMULA_FILE = "dist/cli/zuke.rb";

/**
 * What the `check` target type-checks: the roots of the root `check` task in
 * `deno.json`, which stays the entry point for a plain `deno task check`.
 *
 * Directories rather than expanded globs: every `.ts` file under them is one
 * the globs matched, and handing `deno check` all thousand-odd paths outgrew
 * Windows' 32 KB command line, which fails the spawn itself ("The filename or
 * extension is too long").
 */
const CHECK_ROOTS = ["build.ts", "build", "tests", "packages", "examples"];
class ZukeBuild extends Build {
  clean = target()
    .description("Remove build artifacts")
    .executes(async () => {
      await FileTasks.remove("dist", { recursive: true });
    });

  restore = target()
    .description("Warm the module cache")
    .executes(async () => {
      const mods = PACKAGES.map((p) => `packages/${p}/mod.ts`);
      // Frozen so warming the cache can never *heal* a stale `deno.lock` by
      // writing the resolutions it is missing. These entrypoints reach a wider
      // module graph than loading `build.ts` does, so this covers a dependency
      // that only a package's `mod.ts` pulls in. The outer `deno run` that
      // loads this file is frozen too — see the launchers and the root tasks —
      // which is what stops the lock being rewritten before the build starts.
      await DenoTasks.cache((s) => s.frozen().paths(...mods));
    });

  // The npm workspace from its lock: the Node toolchain the gate runs (dprint,
  // Oxlint, Vitest). One target, which the rest depend on, because `npm ci`
  // starts by removing node_modules, and targets run in parallel.
  npmInstall = target()
    .description("Install the npm workspace from its lock")
    .executes(async () => {
      await NpmTasks.ci((s) => s.ignoreScripts().noAudit().noFund());
    });

  format = target()
    .description("Check formatting (dprint check)")
    .dependsOn(this.npmInstall)
    .executes(async () => {
      await DprintTasks.check();
    });

  // The OpenAI key (org secret OPENAI_API_KEY) is shared by the AI security
  // review below and the lint self-healing fixer here. Declared above `lint`
  // because a target field can only reference siblings declared above it.
  openaiKey = parameter("OpenAI API key for the AI review and lint fixer")
    .secret()
    .env("OPENAI_API_KEY");

  // The Claude subscription token (`claude setup-token`, repository secret
  // CLAUDE_CODE_OAUTH_TOKEN) the two reviewers run on through the Claude Code
  // CLI, so a review spends the subscription rather than API credits. When it
  // is absent, or a subscription call fails (its usage limit, say), each
  // reviewer falls back to OpenAI on `openaiKey`, and its report says so.
  claudeCodeToken = parameter(
    "Claude subscription token (claude setup-token) for the AI reviews",
  )
    .secret()
    .env("CLAUDE_CODE_OAUTH_TOKEN");

  // One budget shared by everything that spends that key in a run: the lint
  // fixer below and both reviewers further down. It is a runaway guard, not a
  // throttle — 500k tokens is far above what a normal run costs (a review is a
  // capped 20k-token diff plus file context, verify, and adjudication), so it
  // only bites when something loops. Whatever trips it is skipped, not failed:
  // the reviewer reports the skip on the console and in the summary, and the
  // fixer leaves the underlying lint failure standing. Declared here because a
  // field can only be referenced by fields declared below it.
  aiBudget = budget((b) => b.maxTokens(500_000));

  // The `zuke-build` GitHub App's credentials, present on both review jobs
  // (the workflow passes them as secrets) and absent locally and on a fork's
  // run. Ours alone: another project names its own App here, or names none
  // and posts as `github-actions[bot]` — see docs/ai-review.md, "Who the
  // reviews post as".
  zukeBuildAppId = parameter("GitHub App id of the zuke-build App")
    .env("ZUKE_BUILD_APP_ID");
  zukeBuildAppKey = parameter("Private key (PEM) of the zuke-build App")
    .secret()
    .env("ZUKE_BUILD_APP_KEY");

  // The token both reviewers post with: the App's when its credentials are
  // set, so the assessments come from `zuke-build[bot]`, the account a
  // maintainer addresses, and the reviewer can resolve the threads it answers
  // (GitHub allows that mutation to repository write access, which for an
  // installation token is `contents: write`; the Actions token is refused);
  // `GITHUB_TOKEN` otherwise. Minted once per run and shared. Pinned to this
  // repository, so a run anywhere else gets the fallback rather than a token
  // minted for whatever the environment names.
  reviewToken = GhTasks.appTokenSource((s) =>
    s.app(this.zukeBuildAppId, this.zukeBuildAppKey)
      .repository("zuke-build/zuke")
      .permission("pull-requests", "write")
      .permission("issues", "write")
      .permission("contents", "write")
  );

  lint = target()
    .description("Lint the workspace (deno lint)")
    // Self-heal lint failures with @zuke/ai, dogfooding the full loop: on a
    // failing `deno lint` the fixer applies the fix, commits and pushes it to
    // the PR branch, re-runs lint to verify, and — because it auto-fixed —
    // posts an overview comment of what it changed (with the code) plus the job
    // summary. The CI workflow grants this job `contents: write` so the push
    // can land.
    //
    // `.runOnly("ci")` is what keeps that loop off a contributor's machine. It
    // used to be `.allowCI()`, which permits both hosts, and the
    // local safety was assumed to come from the key being absent outside CI —
    // which is false wherever OPENAI_API_KEY is exported, as it is in agent
    // environments. A local `zuke lint` on a red tree therefore rewrote,
    // committed and pushed it. Off CI the fixer now returns before the model
    // call and the lint failure stands, which is the right outcome locally: the
    // person running it is already looking at the error.
    .recoverWith(
      aiFixer((f) =>
        f
          .provider("openai")
          .apiKey(this.openaiKey)
          .budget(this.aiBudget)
          .autoApply()
          .runOnly("ci")
          .commitFixes()
          .allowPaths("packages/**", "tests/**", "build.ts")
          // Fetch the PR base branch itself (auto-detected from the CI env) for
          // diff context — no manual `git fetch` step in the workflow.
          .diff((d) => d.fetchBase())
      ),
    )
    .executes(async () => {
      const deno = await provisionedDeno();
      await DenoTasks.lint((s) => s.toolPath(deno));
    });

  // Oxlint, the Node gate's linter (#993), alongside deno lint until the gate
  // moves to Node; `.oxlintrc.json` holds its rules.
  oxlint = target()
    .description("Lint the workspace with Oxlint")
    .dependsOn(this.npmInstall)
    .executes(async () => {
      await OxlintTasks.lint();
    });

  spell = target()
    .description("Spell-check the repository (cspell)")
    .dependsOn(this.npmInstall)
    .executes(async () => {
      await CspellTasks.lint((s) => s.files("**").noProgress());
    });

  check = target()
    .description("Type-check the whole workspace")
    .dependsOn(this.restore)
    .executes(async () => {
      // The same roots the root `check` task names, run through the wrapper
      // rather than `deno task` so the row can say `// Errors: 0`.
      await DenoTasks.check((s) => s.frozen().paths(...CHECK_ROOTS));
    });

  // tsc, the Node gate's type-checker (#993), alongside deno check until the
  // gate moves to Node. tsconfig.json covers the same roots, the examples aside,
  // which examplesCheck type-checks with Deno.
  tsc = target()
    .description("Type-check the workspace with tsc")
    .dependsOn(this.npmInstall)
    .executes(async () => {
      await TscTasks.tsc((s) => s.project("tsconfig.json"));
    });

  test = target()
    .description("Run the test suite with coverage")
    .dependsOn(this.check)
    .executes(async () => {
      // The test processes get HERMETIC_ENV (see build/test_shards.ts): the
      // job's step summary and remote cache are blanked for them, so a test
      // never appends to the real Actions summary or restores outputs from the
      // job's cache, while the parent `./zuke ci` run keeps both.
      //
      // The files are split across one `deno test` process per CPU (see
      // build/test_shards.ts for why processes rather than `--parallel`), all
      // writing into the one coverage profile. `--clean` can't empty it here —
      // concurrent shards would race to wipe each other's profiles — so the
      // directory is emptied once up front. `noCheck`: the `check` target this
      // depends on already type-checked every test file, and each shard would
      // otherwise re-check its own slice of the graph from scratch.
      await FileTasks.remove("cov_profile", { recursive: true });
      const files = await discoverTestFiles();
      await runShards(
        partitionShards(files, shardCount()),
        (paths) =>
          DenoTasks.test((s) =>
            s.allowAll().coverage("cov_profile").frozen().noCheck()
              .paths(...paths).env(HERMETIC_ENV).quiet().noThrow()
          ),
      );
    });

  // The suite on Node with the coverage gate (#993), the gate's test run: the
  // npm workspace installed from its lock, then Vitest over every test file,
  // with the thresholds vitest.config.ts sets. The Deno lane runs `test`.
  nodeTest = target()
    .description(
      "Run the test suite on Node, with the 95% coverage gate on Linux",
    )
    .dependsOn(this.npmInstall)
    .executes(async () => {
      // HERMETIC_ENV as the Deno `test` target gives its shards, so no test
      // build restores outputs from, or writes a summary to, the job's own.
      // Coverage is gated on Linux, where the whole suite runs: macOS and
      // Windows skip some files' tests, so a threshold there would measure the
      // platform, as the Deno lane's does.
      const gated = RuntimeTasks.os() === "linux";
      const run = (env: Record<string, string>) =>
        VitestTasks.run((s) => {
          const tests = s.reporter("dot").env({ ...HERMETIC_ENV, ...env });
          return gated ? tests.coverage() : tests;
        });
      // A `deno` that only fails goes first on PATH, so a test that quietly
      // needs Deno fails here rather than passing because the build runs on it.
      // shortcut: a shell-free spawn on Windows looks for deno.exe, which this
      // POSIX stub is not, so Windows runs without it; the gate's Windows job
      // installs no Deno, so a test needing one still fails there.
      if (RuntimeTasks.os() === "windows") {
        await run({});
        return;
      }
      const stub = await FileTasks.makeTempDirectory((s) =>
        s.prefix("zuke-no-deno-")
      );
      try {
        await FileTasks.writeText(
          `${stub}/deno`,
          "#!/bin/sh\nexit 127\n",
          (s) => s.mode(0o755),
        );
        await run({ PATH: `${stub}:${EnvTasks.get("PATH") ?? ""}` });
      } finally {
        await FileTasks.remove(stub, { recursive: true });
      }
    });

  // The subprocess e2e suite (tests/e2e/), kept OUT of `test`/`ci` so the fast
  // gate stays hermetic and quick. These tests spawn real `deno` processes to
  // exercise what an in-process test cannot — genuine inter-process races (e.g.
  // exactly-once resume). Their files are named `*_e2e.ts` so the default test
  // discovery skips them; this target runs them by explicit path. The dedicated
  // `integration.yml` workflow (declared below) runs this on an OS matrix, where
  // Windows filesystem-lock semantics get real coverage.
  integration = target()
    .description("Run the subprocess e2e suite (real processes, OS matrix)")
    .executes(async () => {
      // Discovered by glob (sorted, so run order stays deterministic) rather
      // than a hardcoded list — a new `*_e2e.ts` file is picked up on its own
      // instead of silently running nowhere until someone remembers to add it
      // here.
      const paths = await glob("tests/e2e/*_e2e.ts");
      // HERMETIC_ENV for the suite, as the `test` target does. These fixtures
      // are whole builds run as real subprocesses, so each one appends its own
      // result table to the Actions summary — including the
      // ones that are *meant* to fail or suspend (a target reaped by a timeout,
      // a `waitsFor` gate that never opens). The job then displays a red,
      // half-finished build table while passing, which reads as a broken suite
      // and buries the one table that describes the actual run.
      await DenoTasks.test((s) =>
        s.allowAll().paths(...paths).env(HERMETIC_ENV)
      );
    });

  coverage = target()
    .description("Enforce the 95% coverage gate")
    .dependsOn(this.test)
    .executes(async () => {
      // A 95% aggregate gate, plus a per-file floor so a wholly-untested file or
      // package can't hide inside the average. The floor (50%) sits well below
      // the current lowest src file (~82%), so it flags only a genuinely
      // neglected file rather than churning on the existing spread.
      // A worker cut off mid-dump leaves an empty profile the report would
      // refuse (see pruneEmptyProfiles); it carries nothing, so it goes.
      const pruned = await pruneEmptyProfiles("cov_profile");
      if (pruned > 0) {
        ConsoleTasks.warn(`${pruned} empty coverage profile(s) dropped.`);
      }
      await DenoTasks.coverage((s) =>
        s.dir("cov_profile").exclude("tests/").output("cov.lcov")
          .threshold(95).perFileThreshold(50)
      );
    });

  // The Codecov upload token, as a masked secret build input. `.secret()` makes
  // Zuke emit a `::add-mask::` for the value, so it never leaks into CI logs.
  // It is optional: absent on local runs and fork PRs, where the upload skips.
  codecovToken = parameter("Codecov upload token")
    .secret()
    .env("CODECOV_TOKEN");

  // The build's external CLIs, declared with `toolchain()` so the build file
  // describes the environment it needs — dogfooding the toolchain provisioner.
  // `install()` fetches each on demand (concurrently), verifies it against the
  // SHA-256 pinned in build/scanners.ts, caches it, and returns its path for a
  // wrapper's `.toolPath(...)`. Declared there so a test holds every tool to a
  // pinned checksum.
  tools = buildToolchain(TOOLS_ROOT);

  // The toolchain as a cacheable target, keyed by platform and pinned
  // versions, with the binaries and their checksum markers as outputs, so a
  // warm checkout skips it. The markers never travel through the remote cache
  // — archiving leaves them out and restore refuses them, since a marker would
  // vouch for whatever binary it was restored beside — so on a fresh runner
  // the restored binaries carry no marker and `install()` downloads and
  // verifies each afresh.
  provisionTools = target()
    .description("Provision the pinned scanner binaries into .zuke/tools")
    .cacheKey(() =>
      [
        RuntimeTasks.os(),
        RuntimeTasks.arch(),
        CODECOV_CLI_VERSION,
        ZIZMOR_VERSION,
        ACTIONLINT_VERSION,
        GITLEAKS_VERSION,
      ].join(":")
    )
    .outputs(
      ...["codecov", "zizmor", "actionlint", "gitleaks"].flatMap((name) => {
        const bin = RuntimeTasks.os() === "windows" ? `${name}.exe` : name;
        return [`.zuke/tools/${bin}`, `.zuke/tools/${bin}.install.json`];
      }),
    )
    .executes(async () => {
      await this.tools.install();
    });

  // Publish the coverage report to Codecov, dogfooding @zuke/codecov. True to
  // Zuke's model, the build owns its own tooling: it provisions the Codecov CLI
  // from the `tools` toolchain above (no global install, no extra CI step) and
  // points the wrapper at it. Depends on `coverage`, so it has a fresh
  // `cov.lcov`. Skips with a message when the token is absent (local, fork PRs).
  coverageUpload = target()
    .description("Upload the coverage report to Codecov")
    .dependsOn(this.nodeTest, this.provisionTools)
    .executes(async () => {
      const token = this.codecovToken.value;
      if (token === undefined || token === "") {
        ConsoleTasks.warn(
          "CODECOV_TOKEN not set — skipping the Codecov upload.",
        );
        return;
      }
      // Provision the CLI from the declared toolchain (fetched on demand).
      const bin = (await this.tools.install()).get("codecov");
      if (bin === undefined) {
        throw new Error("codecov was not provisioned by the toolchain.");
      }
      // The token rides through the masked `.env(...)` chainer, never argv;
      // fail-on-error makes a failed upload loud. Telemetry is off so the CLI
      // never calls Sentry, which the job's blocked egress would refuse anyway.
      await CodecovTasks.upload((s) =>
        s
          .toolPath(bin)
          .disableTelem()
          .files("coverage/lcov.info")
          .slug("zuke-build/zuke")
          .failOnError()
          .env({ CODECOV_TOKEN: token })
      );
    });

  apiDocs = target()
    .description(
      "Generate agent-readable API docs (llms.txt, llms-full.txt, READMEs)",
    )
    .executes(async () => {
      const written = await DocsTasks.apiDocs(
        await collectPackageDocs(),
        docsOptions(this),
      );
      ConsoleTasks.info(
        written.length === 0
          ? "API docs already up to date."
          : `Regenerated ${written.length} file(s):\n  ${written.join("\n  ")}`,
      );
    });

  apiDocsCheck = target()
    .description("Verify the generated API docs are current")
    .executes(async () => {
      const stale = await DocsTasks.checkApiDocs(
        await collectPackageDocs(),
        docsOptions(this),
      );
      if (stale.length > 0) {
        throw new Error(
          `API docs are out of date:\n  ${stale.join("\n  ")}\n` +
            "Run `./zuke apiDocs` and commit the result.",
        );
      }
    });

  apiReference = target()
    .description(
      "Generate the structured API reference (dist/api.json) for the website",
    )
    .executes(async () => {
      const reference = await writeApiJson();
      ConsoleTasks.info(
        `Wrote dist/api.json (${reference.packages.length} packages).`,
      );
    });

  syncWebsite = target()
    .description(
      "Open and merge a website PR with refreshed llms.txt + api.json",
    )
    .executes(async () => {
      assertCiOnReleaseBranch(
        "sync the website",
        "it hands the build the app's private key",
      );
      await runWebsiteSync(this);
    });

  docLint = target()
    .description(
      "Fail on missing JSDoc or first-party private-type refs (deno doc --lint)",
    )
    .executes(async () => {
      const violations = DocsTasks.checkDocLint(await collectDocLintReports());
      if (violations.length > 0) {
        const lines = violations.map(
          (v) => `  ${v.pkg}: [${v.kind}] ${v.message}`,
        );
        throw new Error(
          `Documentation lint found ${violations.length} issue(s):\n` +
            `${lines.join("\n")}\n` +
            "Export the referenced first-party type, or add the missing JSDoc.",
        );
      }
      ConsoleTasks.info("Documentation lint clean.");
    });

  snippetsCheck = target()
    .description("Type-check marked doc snippets; ban inline jsr: imports")
    .executes(async () => {
      // Opt-in: only `<!-- check -->`-marked ```ts blocks are checked (the rest
      // of the corpus is intentionally-elided prose). Snippets resolve `@zuke/…`
      // against the local workspace, so the gate holds every checkable example
      // to the real API — never a published version that could drift.
      const files = [
        ...await glob("docs/*.md"),
        ...await glob("docs/recipes/*.md"),
        ...await glob("skills/**/*.md"),
      ];
      const failures = await checkSnippets(files);
      if (failures.length > 0) {
        throw new Error(formatSnippetFailures(failures));
      }

      // Every reader-facing import must use the bare specifier. Checked by a
      // direct scan over a wider corpus than the type-check: `checkSnippets`
      // normalises the specifier before running `deno check`, and inside this
      // repository the inline form resolves to the workspace and type-checks
      // happily, so nothing else can notice it coming back. `examples/` is
      // excluded on purpose — see `examplesCheck`.
      const documented = [
        ...files,
        "README.md",
        "AGENTS.md",
        "SECURITY.md",
        ...await glob("packages/*/README.md"),
      ];
      const inlined = await collectInlineSpecifiers(documented);
      if (inlined.length > 0) {
        throw new Error(formatInlineSpecifiers(inlined));
      }
      ConsoleTasks.info(
        `Doc snippets type-check clean; ${documented.length} file(s) import ` +
          "@zuke/* by bare specifier.",
      );
    });

  examplesCheck = target()
    .description("Type-check every example, list its targets, verify its CI")
    .executes(async () => {
      // The examples import `@zuke/*`, which resolves to the workspace from
      // inside this repository, and their builds run on this build's runtime
      // — so each one is held to the real source, not a published version
      // that could lag behind it. A failing `--list` catches
      // what a type-check cannot: a build that no longer constructs. And
      // `generate-ci --check` catches what neither can: an example that commits
      // generated pipeline files the current renderer no longer produces.
      const examples = await discoverExamples();
      const failures = await checkExamples(examples);
      if (failures.length > 0) {
        throw new Error(formatExampleFailures(failures));
      }
      ConsoleTasks.info(
        `${examples.length} example(s) type-check, list their targets, and ` +
          "carry up-to-date pipeline files.",
      );
    });

  toolSpec = target()
    .description(
      "Regenerate packages/engine/spec/tools.json — every wrapper's tasks and settings, for SDK generators",
    )
    .executes(async () => {
      const changed = await writeToolSpec();
      ConsoleTasks.info(
        changed
          ? `Regenerated ${TOOL_SPEC_PATH}.`
          : `${TOOL_SPEC_PATH} already up to date.`,
      );
    });

  toolSpecCheck = target()
    .description("Verify packages/engine/spec/tools.json matches the wrappers")
    .executes(async () => {
      const stale = await checkToolSpec();
      if (stale !== undefined) {
        throw new Error(
          `The tool spec is out of date: ${stale}\n` +
            "Run `./zuke toolSpec` and commit the result.",
        );
      }
      ConsoleTasks.info(`${TOOL_SPEC_PATH} matches the wrappers.`);
    });

  hclGen = target()
    .description("Regenerate the Terraform/OpenTofu wrappers from one template")
    .dependsOn(this.npmInstall)
    .executes(async () => {
      const written = await generateHclWrappers();
      ConsoleTasks.info(
        `Regenerated ${written.length} wrapper(s):\n  ${written.join("\n  ")}`,
      );
    });

  hclSyncCheck = target()
    .description("Verify the Terraform/OpenTofu wrappers match their template")
    .dependsOn(this.npmInstall)
    .executes(async () => {
      const stale = await checkHclWrappers();
      if (stale.length > 0) {
        throw new Error(
          `Terraform/OpenTofu wrappers are out of date:\n  ${
            stale.join("\n  ")
          }\n` +
            "Run `./zuke hclGen` and commit the result (edit " +
            "internal/hcl_tool.ts.tmpl, not the generated package files).",
        );
      }
      ConsoleTasks.info("Terraform/OpenTofu wrappers are in sync.");
    });

  pluginSync = target()
    .description(
      "Sync plugins/zuke/skills/ from skills/ (real copies, not a symlink)",
    )
    .executes(async () => {
      const written = await syncPluginSkills();
      ConsoleTasks.info(
        `Synced ${written.length} file(s):\n  ${written.join("\n  ")}`,
      );
    });

  pluginSyncCheck = target()
    .description("Verify plugins/zuke/skills/ matches skills/ (no drift)")
    .executes(async () => {
      const stale = await checkPluginSkillsSync();
      if (stale.length > 0) {
        throw new Error(
          `plugins/zuke/skills/ has drifted from skills/:\n  ${
            stale.join("\n  ")
          }\n` +
            "Run `./zuke pluginSync` and commit the result.",
        );
      }
      ConsoleTasks.info("plugins/zuke/skills/ is in sync with skills/.");
    });

  packageJsonSync = target()
    .description(
      "Regenerate each package's workspace package.json from its deno.json",
    )
    .executes(async () => {
      const manifests = await workspaceManifests(PACKAGES);
      for (const [path, text] of manifests) {
        await FileTasks.writeText(path, text);
      }
      ConsoleTasks.info(`Wrote ${manifests.size} package.json files.`);
    });

  packageJsonSyncCheck = target()
    .description(
      "Verify each package's workspace package.json matches its deno.json",
    )
    .executes(async () => {
      const stale = await staleManifests(await workspaceManifests(PACKAGES));
      if (stale.length > 0) {
        throw new Error(
          `These package.json files have drifted from their deno.json:\n  ${
            stale.join("\n  ")
          }\nRun \`./zuke packageJsonSync\` and commit the result.`,
        );
      }
    });

  launcherSync = target()
    .description(
      "Regenerate ./zuke and zuke.ps1 from @zuke/cli's launcher template",
    )
    .executes(async () => {
      const written = await syncRootLaunchers();
      ConsoleTasks.info(`Wrote ${written.join(", ")}.`);
    });

  launcherSyncCheck = target()
    .description(
      "Verify ./zuke and zuke.ps1 match @zuke/cli's launcher template",
    )
    .executes(async () => {
      const stale = await checkRootLaunchers();
      if (stale.length > 0) {
        throw new Error(
          `The launchers have drifted from the template:\n  ${
            stale.join("\n  ")
          }\n` +
            "Run `./zuke launcherSync` and commit the result (edit " +
            "packages/cli/src/launcher.ts or deno_pin.ts, never the scripts).",
        );
      }
      ConsoleTasks.info("./zuke and zuke.ps1 are in sync with the template.");
    });

  cliEmbedSync = target()
    .description(
      "Record the sources of every package the zuke binary embeds in packages/cli/embedded.sha256",
    )
    .executes(async () => {
      ConsoleTasks.info(`Wrote ${await syncCliEmbed()}.`);
    });

  cliEmbedCheck = target()
    .description(
      "Verify packages/cli/embedded.sha256 records the embedded packages' current sources",
    )
    .executes(async () => {
      const stale = await checkCliEmbed();
      if (stale.length > 0) {
        throw new Error(
          `packages/cli/embedded.sha256 is out of date:\n  ${
            stale.join("\n  ")
          }\n` +
            "The zuke binary embeds these packages, and only a change under " +
            "packages/cli/ releases it. Run `./zuke cliEmbedSync` and commit " +
            "the result, so the release that ships them ships the CLI too.",
        );
      }
      ConsoleTasks.info("packages/cli/embedded.sha256 is current.");
    });

  skillsCheck = target()
    .description(
      "Validate skills/ against the Agent Skills spec (frontmatter, names)",
    )
    .executes(async () => {
      const problems = await checkSkillTree();
      if (problems.length > 0) {
        throw new Error(
          `skills/ violates the Agent Skills spec:\n  ${
            problems.join("\n  ")
          }\n` +
            "Codex and Gemini CLI load these folders directly, so a " +
            "non-conforming skill silently fails to load there.",
        );
      }
      ConsoleTasks.info("skills/ conforms to the Agent Skills spec.");
    });

  graphDoc = target()
    .description(
      "Regenerate docs/graph.md — this build's graph as a Mermaid page",
    )
    .dependsOn(this.npmInstall)
    .executes(async () => {
      const changed = await writeGraphDoc(discoverTargets(this));
      ConsoleTasks.info(
        changed
          ? `Regenerated ${GRAPH_DOC_PATH}.`
          : `${GRAPH_DOC_PATH} already up to date.`,
      );
    });

  graphDocCheck = target()
    .description("Verify docs/graph.md matches the current build graph")
    .dependsOn(this.npmInstall)
    .executes(async () => {
      const stale = await checkGraphDoc(discoverTargets(this));
      if (stale.length > 0) {
        throw new Error(
          `The build-graph page is out of date:\n  ${stale.join("\n  ")}\n` +
            "Run `./zuke graphDoc` and commit the result.",
        );
      }
      ConsoleTasks.info(`${GRAPH_DOC_PATH} matches the build graph.`);
    });

  pluginVersionCheck = target()
    .description("Verify a skills change also bumped the plugin version")
    .executes(async () => {
      const base = resolveBaseRef();
      const verdict = await checkPluginVersionBump(
        defaultGitHistory(),
        base,
        (path) => FileTasks.readText(path).catch(() => null),
      );
      // Unlike the rest of the gate this needs history, so it can genuinely be
      // unable to run — and on CI that inability is itself the failure. The
      // decision, including which outcome a skip gets, lives in the module so
      // every branch of it is tested; this stays the dispatch.
      const report = reportFor(verdict, base, isCI());
      if (report.level === "error") throw new Error(report.message);
      ConsoleTasks.info(report.message);
    });

  // Only meaningful on a `pull_request`-triggered run (the workflow passes it
  // via env from `github.event.pull_request.body` — never interpolated into
  // a shell line, so an adversarial PR body can't inject a command). Unset
  // locally and empty on a `push` run, where `prBodyLint` is then a no-op.
  // The body is frozen into the run's event payload: re-running a failed job
  // lints the body as it was when the event fired, so after editing a flagged
  // PR description, push a commit (a `synchronize` event) rather than
  // re-running — the re-run would report the old text forever.
  prBody = parameter(
    "Pull request body to lint for code fragments that break release-please's parser",
  )
    .env("PR_BODY");

  prBodyLint = target()
    .description(
      "Fail if the PR body has code release-please's parser can't handle",
    )
    .executes(() => {
      const body = this.prBody.value;
      // The workflow sets PR_BODY to "" on a non-`pull_request` run (a GitHub
      // Actions `env:` value can't be conditionally absent), so treat an
      // empty body the same as an unset one.
      if (body === undefined || body === "") {
        ConsoleTasks.info("No PR body to lint (not a pull_request run).");
        return;
      }
      const findings = lintPrBody(body);
      if (findings.length > 0) {
        throw new Error(
          `The PR body has ${findings.length} issue(s) release-please's ` +
            `parser can choke on and silently drop from the release:\n  ${
              findings.join("\n  ")
            }\n` +
            "Describe the change in prose; see RELEASING.md.",
        );
      }
      ConsoleTasks.info("PR body is clean.");
    });

  coreFloorCheck = target()
    .description(
      "Type-check every package against the @zuke/core version it declares",
    )
    .executes(async () => {
      // Deliberately not part of `ci`: this reaches JSR for the published core,
      // and the gate must stay runnable offline.
      const results = await checkCoreFloors(PACKAGES);
      const failures = formatFloorFailures(results);
      if (failures.length > 0) throw new Error(failures.join("\n"));
      ConsoleTasks.info(
        `${results.length} package(s) type-check against their declared ` +
          `@zuke/core floor.`,
      );
    });

  lockCheck = target()
    .description("Verify the run did not rewrite deno.lock")
    // Soft-ordered last: it reports what the whole run did to the lock, so
    // every step that resolves modules must already have run. A `dependsOn`
    // would be a lie — it needs nothing these produce, only their side effects.
    .after(this.coverage, this.apiDocsCheck, this.prBodyLint)
    .executes(async () => {
      const verdict = await assertLockUnchanged();
      ConsoleTasks.info(
        verdict.checked
          ? "deno.lock is unchanged."
          : `Skipped the deno.lock check — ${verdict.reason}.`,
      );
    });

  // Supply-chain scanning, dogfooding @zuke/security. The scanners come from
  // the `tools` toolchain above — pinned, checksum-verified, and cached — so
  // this target needs nothing on PATH and the workflow needs no install step.
  // Every scanner runs (noThrow) so one finding doesn't mask the rest, then the
  // target fails if any reported issues.
  security = target()
    .description("Run supply-chain security scanners (zuke/security)")
    .dependsOn(this.provisionTools)
    .executes(async () => {
      const failures: string[] = [];
      const gate = async (name: string, output: Promise<{ code: number }>) => {
        const { code } = await output;
        if (code !== 0) failures.push(`${name} (exit ${code})`);
      };
      const installed = await this.tools.install();
      const scanner = (name: string): AbsolutePath => {
        const bin = installed.get(name);
        if (bin === undefined) {
          throw new Error(`${name} was not provisioned by the toolchain.`);
        }
        return bin;
      };
      await gate(
        "zizmor",
        // `action.yml` as well as the workflows: the root composite action is
        // audited by the same rules and is *more* exposed, since another
        // repository can consume it. Scoping the scan to the workflow directory
        // let a template injection in it reach CI — the finding that added this
        // path.
        SecurityTasks.zizmor((s) =>
          s.toolPath(scanner("zizmor"))
            .paths(".github/workflows", "action.yml")
            .noThrow()
        ),
      );
      await gate(
        "actionlint",
        SecurityTasks.actionlint((s) =>
          s.toolPath(scanner("actionlint")).noThrow()
        ),
      );
      // `gitleaks detect` walks the history reachable from every ref in the
      // checkout, and the security workflow fetches all of them — so without a
      // range, one secret-shaped string on any branch fails the scan on every
      // open pull request, blaming whichever one is looked at. On a pull request
      // (`GITHUB_BASE_REF` is set only there) the scan is scoped to the commits
      // under review; a push to the default branch and the weekly schedule still
      // walk the whole history, so nothing stops being covered.
      const prBase = EnvTasks.get("GITHUB_BASE_REF");
      // On a pull request, refuse a diff that changes what the scanners look
      // for. They read their rules from the working tree, so a branch that adds
      // a config chooses the scan that judges it. This is visibility, not a
      // seal: the gate runs the branch's own `build.ts` and could simply drop
      // the scanner call — but a config change now has to be argued for rather
      // than merged as a detail of something else.
      if (prBase !== undefined && prBase !== "") {
        const diff = await GitTasks.run((s) =>
          s.command(
            "diff",
            "--name-only",
            `origin/${prBase}...HEAD`,
          ).noThrow()
        );
        if (diff.code !== 0) {
          // Fail closed. A missing `origin/<base>` — a shallow checkout, a
          // renamed branch — makes the diff empty, and an empty diff is
          // indistinguishable from "changed nothing". Reporting nothing here
          // would turn the check off exactly when it could not run, which is
          // the failure mode `pluginVersionCheck` already learned the hard way.
          failures.push(
            `scanner config (could not diff against origin/${prBase}; ` +
              `the check needs the base ref, so a shallow checkout disables ` +
              `it silently)`,
          );
        } else {
          const denial = scannerConfigDenial(diff.text().split("\n"));
          if (denial !== null) failures.push(`scanner config\n${denial}`);
        }
      }
      // The report stays redacted — it carries the file, line, rule and
      // fingerprint of each finding but not the secret itself, which is what
      // makes a failure diagnosable from the uploaded artifact instead of only
      // from a bare count in the log.
      const gitleaksConfig = await FileTasks.makeTempFile((s) =>
        s.suffix(".toml")
      );
      try {
        await FileTasks.writeText(gitleaksConfig, GITLEAKS_CONFIG);
        await gate(
          "gitleaks",
          SecurityTasks.gitleaks((s) => {
            const settings = s.toolPath(scanner("gitleaks")).source(".")
              .config(gitleaksConfig).redact()
              .reportFormat("json").reportPath(GITLEAKS_REPORT).noThrow();
            return prBase === undefined || prBase === ""
              ? settings
              : settings.logOpts(`origin/${prBase}..HEAD`);
          }),
        );
      } finally {
        await FileTasks.remove(gitleaksConfig).catch(() => {});
      }
      // osv-scanner is omitted here: it has no extractor for Deno's lockfile.
      // The @zuke/security wrapper still ships it for projects with npm/cargo/
      // go/etc. lockfiles it does understand.
      //
      // Publish the redacted findings to the job summary. This replaced the
      // workflow's `upload-artifact` step: the artifact existed only so a
      // failure was diagnosable (the log carries a bare count), and the summary
      // carries the same file/line/rule/fingerprint with no step, no retention
      // window, and no download.
      const report = await FileTasks.exists(GITLEAKS_REPORT)
        ? await FileTasks.readText(GITLEAKS_REPORT)
        : "";
      const summary = gitleaksSummary(parseGitleaksReport(report));
      if (summary !== null) appendJobSummary(summary);
      if (failures.length > 0) {
        throw new Error(
          `Security scan reported issues: ${failures.join("; ")}`,
        );
      }
    });

  actionPinCheck = target()
    .description("Verify the workflows only use inputs the released action has")
    .executes(async () => {
      // A malformed pin means the generated workflows are unpinned whatever
      // else is true, so that is checked first and separately.
      pinnedSha(ACTION_PIN);

      // What the workflows actually pass, read back out of the committed
      // files rather than from the build that wrote them — the point is to
      // catch a workflow that is on disk asking for something the pinned
      // release cannot honour.
      const used = new Set<string>();
      for (const file of await glob(".github/workflows/*.yml")) {
        for (
          const name of workflowActionInputs(await FileTasks.readText(file))
        ) {
          used.add(name);
        }
      }
      assertWorkflowInputsAvailable(ACTION_PIN, used);
      ConsoleTasks.success(
        `the workflows use ${used.size} input(s), all present in ` +
          `${ACTION_PIN.version}.`,
      );

      // Reported, not failed. A change that adds no input breaks no workflow —
      // it simply has not reached consumers yet, and it cannot until the tag
      // moves, which cannot happen until it has merged. Failing on it is what
      // made the first version of this check unpassable on any pull request
      // that touched the file, Dependabot's included.
      if (
        await releaseIsOwed(
          ACTION_PIN,
          await FileTasks.readText(
            repoRoot("action.yml"),
          ),
        )
      ) {
        ConsoleTasks.warn(
          `action.yml has changed since ${ACTION_PIN.version} in a way no ` +
            `workflow passes — a guard, a step, a bumped pin. Consumers get ` +
            `it when the tag moves: run \`./zuke actionRelease\` on master ` +
            `after this merges.`,
        );
      }
    });

  // Not on `npmBuild`: it compiles core, deno and cli into its own temp dir, so
  // it never touches dist/npm. The compile needs the registry, which a build
  // target may use (as `spell` does).
  npmSmoke = target()
    .description(
      "Install the npm build of core, deno and cli into a scratch project and run both under Node",
    )
    .executes(async () => {
      const work = absolutePath(
        await FileTasks.makeTempDirectory((s) => s.prefix("zuke-npm-")),
      );
      try {
        await buildNpm(SMOKE_PACKAGES, work("dist"));
        await FileTasks.createDirectory(work("tarballs"));
        const tarballs: Record<string, string> = {};
        for (const pkg of SMOKE_PACKAGES) {
          const { stdout } = await NpmTasks.pack((s) =>
            s.packages(String(work("dist", pkg)))
              .packDestination(work("tarballs"))
          );
          // `npm pack` prints the tarball's file name on its last line.
          const file = stdout.trim().split("\n").at(-1);
          tarballs[`@zuke/${pkg}`] = `file:${work("tarballs", String(file))}`;
        }
        const consumer = work("consumer");
        await FileTasks.createDirectory(consumer);
        await FileTasks.writeText(
          consumer("package.json"),
          JSON.stringify(consumerManifest(tarballs), null, 2),
        );
        await FileTasks.writeText(consumer("build.mjs"), SMOKE_BUILD);
        await NpmTasks.install((s) => s.cwd(consumer).noAudit().noFund());
        const ran = await $`node build.mjs hello`.cwd(consumer);
        if (!ran.stdout.includes("hello from function")) {
          throw new Error(`the smoke build did not run: ${ran.stdout}`);
        }
        const bin = consumer(
          "node_modules",
          ".bin",
          RuntimeTasks.os() === "windows" ? "zuke.cmd" : "zuke",
        );
        const version = await $`${bin} --version`.cwd(consumer);
        const cli = await FileTasks.readJson("packages/cli/deno.json");
        if (
          typeof cli !== "object" || cli === null || !("version" in cli) ||
          !version.stdout.includes(String(cli.version))
        ) {
          throw new Error(`zuke --version printed: ${version.stdout}`);
        }
      } finally {
        await FileTasks.remove(work, { recursive: true });
      }
      ConsoleTasks.success("The npm build installs and runs under Node.");
    });

  // The fixture is sigstore@5.0.1's real attestation: it must verify under its
  // own identity and be refused under ours, and under its own with another
  // commit. It fetches Sigstore's trusted root over TUF, so it needs the
  // network, as npmSmoke needs the registry.
  npmSigstoreCheck = target()
    .description(
      "Check that sigstore-js verifies a real npm attestation under its own identity and refuses ours",
    )
    .executes(async () => {
      const work = absolutePath(
        await FileTasks.makeTempDirectory((s) => s.prefix("zuke-sigstore-")),
      );
      try {
        await installNpmToolchain();
        const verify = sigstoreVerifier(NPM_TOOLS, work);
        const fixture = await FileTasks.readJson(
          "tests/fixtures/npm_attestation_sigstore-5.0.1.json",
        );
        const bundle = slsaBundle(fixture);
        const theirs = {
          repository: "https://github.com/sigstore/sigstore-js",
          path: ".github/workflows/release.yml",
          ref: "refs/heads/main",
          commit: "4576519f81b93bf96bd7457fc7252b8cfa11e67f",
        };
        await verify(bundle, sigstorePolicy(theirs));
        for (
          const wrong of [
            { ...RELEASE_PROVENANCE, commit: theirs.commit },
            { ...theirs, commit: "0".repeat(40) },
          ]
        ) {
          const accepted = await verify(bundle, sigstorePolicy(wrong)).then(
            () => true,
            () => false,
          );
          if (accepted) {
            throw new Error(
              `sigstore-js accepted the attestation for ${wrong.repository}@${wrong.commit}.`,
            );
          }
        }
        ConsoleTasks.success(
          "sigstore-js verifies the real attestation, and refuses another identity or commit.",
        );
      } finally {
        await FileTasks.remove(work, { recursive: true });
      }
    });

  ci = target()
    .description("Full pre-commit / CI gate")
    .dependsOn(
      this.format,
      this.lint,
      this.oxlint,
      this.tsc,
      this.spell,
      this.nodeTest,
      this.coverageUpload,
      this.apiDocsCheck,
      this.docLint,
      this.snippetsCheck,
      this.examplesCheck,
      this.hclSyncCheck,
      this.pluginSyncCheck,
      this.launcherSyncCheck,
      this.cliEmbedCheck,
      this.packageJsonSyncCheck,
      this.skillsCheck,
      this.graphDocCheck,
      this.toolSpecCheck,
      this.pluginVersionCheck,
      this.prBodyLint,
      this.actionPinCheck,
      this.npmSmoke,
      this.npmSigstoreCheck,
      // In the gate now that the scanners are provisioned by the `tools`
      // toolchain rather than assumed on PATH — the reason it used to be
      // excluded. The dedicated security workflow still runs it separately,
      // where a full-depth checkout lets gitleaks walk the whole history.
      this.security,
      // Last: it asserts what the whole run did to the lock, so anything that
      // rewrites it must already have run.
      this.lockCheck,
    )
    .executes(() => {});

  // The OpenSSF Scorecard is the supply-chain score behind the README badge.
  // Like `codeql` below, the job in the generated `scorecard.yml` (declared in
  // `build/workflows.ts`) is the marketplace actions and nothing else: the
  // scorecard action computes and publishes the score, and `upload-sarif` puts
  // its report on the Security tab. That is not a choice — scorecard.dev only
  // accepts a score from a job made of a short allowlist of actions, so the
  // Zuke prelude and a `./zuke` step that used to upload the SARIF through
  // @zuke/gh both kept the badge frozen (issue #514). This body therefore runs
  // only on a *local* invocation, where there is no scorecard CLI in the
  // toolchain, and it fails rather than reports for the same reason `codeql`
  // does.
  scorecard = target()
    .description("OpenSSF Scorecard (runs in CI via scorecard.yml)")
    .executes(() => {
      throw new Error(
        "The OpenSSF Scorecard cannot run locally: there is no scorecard CLI " +
          "in the toolchain. It runs in CI — the generated " +
          ".github/workflows/scorecard.yml scores every push to master and " +
          "a weekly schedule, publishes the result to scorecard.dev, and " +
          "uploads the SARIF to the repository's Security tab.",
      );
    });

  // CodeQL is the SAST lane: GitHub's hosted static analysis over the
  // TypeScript sources and the workflow files (the `actions` language), run on
  // every pull request so each commit lands with a code-scanning check — which
  // is also what the OpenSSF Scorecard SAST check measures. The analysis
  // itself is the marketplace init/analyze pair in the generated `codeql.yml`
  // (declared in `build/workflows.ts`), which replaces this target's step
  // entirely — so this body runs only on a *local* invocation, where there is
  // no CodeQL CLI in the toolchain to run. It fails rather than reports,
  // because a target that printed a note and exited 0 would look like a scan
  // that ran and passed.
  codeql = target()
    .description("CodeQL static analysis (runs in CI via codeql.yml)")
    .executes(() => {
      throw new Error(
        "CodeQL cannot run locally: there is no CodeQL CLI in the " +
          "toolchain. The scan runs in CI — the generated " +
          ".github/workflows/codeql.yml analyzes the TypeScript sources and " +
          "the GitHub Actions workflows on every pull request, push to " +
          "master, and weekly schedule. Findings land on the repository's " +
          "Security tab (code scanning).",
      );
    });

  // Dogfood @zuke/ai: two reviewers gate the `review` target — a security
  // scan and a code-quality review, both on the Claude subscription
  // (CLAUDE_CODE_OAUTH_TOKEN) with OpenAI (OPENAI_API_KEY) as the fallback.
  // `skipIfKeyMissing()` skips a review (announcing it on the console and in
  // the summary) only when neither key is set, e.g. on local runs.
  // `onError("warn")` keeps an API hiccup from breaking the build, and each
  // assessment lands in the job summary and as a PR comment. Both parameters
  // are declared above, beside the `lint` target that shares `openaiKey`.
  securityReview = securityReviewer((r) =>
    r
      // On the Claude subscription, through the Claude Code CLI; the default
      // model is Claude Opus 5.5. OpenAI, which reviewed alone before, stands
      // in when the subscription cannot — so a review is never lost to it.
      .provider("claude-code")
      .apiKey(this.claudeCodeToken)
      .effort("high")
      .fallback((f) =>
        f.provider("openai").model("gpt-6.1-sol").apiKey(this.openaiKey)
      )
      .budget(this.aiBudget)
      .skipIfKeyMissing()
      // A fresh PR comment per run: earlier assessments — and their finding
      // ids — stay on the thread as history instead of being overwritten in
      // place. Posted as the zuke-build App when its credentials are present,
      // as GITHUB_TOKEN otherwise (see `reviewToken`).
      .comment("append")
      .commentToken(this.reviewToken)
      // The App's credentials reach the review step for `reviewToken` to
      // mint with; the Claude Code CLI is not handed them.
      .withholdEnv(this.zukeBuildAppId, this.zukeBuildAppKey)
      // The base for a review of the checkout. On a comment-started run
      // `ZUKE_REVIEW_PR` takes over: the reviewer fetches that pull request's
      // merge and diffs it against the base it was merged onto, and nothing
      // from this checkout — the default branch — is reviewed.
      .diff((d) => d.base(EnvTasks.get("ZUKE_REVIEW_BASE") ?? "origin/master"))
      .maxDiffTokens(60000)
      // Deeper review: judge against this file's documented conventions (read
      // from the diff base, so a PR can't rewrite the rules it's judged by),
      // see the changed files whole rather than as bare hunks, and
      // adversarially verify each candidate finding before reporting it.
      .conventionsFile("AGENTS.md")
      // Accepted design, so the review judges its implementation rather than
      // restating its existence (which it did five times, under five ids, on
      // #579 — see the rationale beside those ids below). Read from the diff
      // base, like the conventions document above and for the same reason: a
      // note recording an accepted design suppresses the findings that restate
      // it, which makes it a rule this review is judged by, and a pull request
      // should not be able to add one to its own run (#589).
      .criteriaFile(".github/review-criteria.md")
      .fileContext()
      .verify()
      // Engage with the PR thread: a maintainer contests a finding by replying
      // with its id quoted; a sound rebuttal dismisses it durably instead of it
      // resurfacing (reworded) every push. Only comments whose author GitHub
      // itself attributes as OWNER/MEMBER/COLLABORATOR are ever read — a
      // drive-by comment never reaches the model.
      // Threads: each finding is anchored to its line, and a maintainer
      // contests it by replying there. This repo reviewing its own PRs is the
      // only real-world exercise this feature gets. Commands: the comment
      // carries a Commands panel, and `@zuke-build accept <id> reason` records
      // a finding as accepted for the PR — the honest vehicle for "by design"
      // that the reworded-finding loop on #634 lacked (#637, #641).
      .discussion((d) => d.threads().commands("@zuke-build"))
      // The reviewers' decision on the pull request, as `zuke-build[bot]`:
      // approve when every reviewer of the target passes with no open
      // finding, request changes while any is open. The App's approval counts
      // toward the default branch's required review only once the ruleset lets
      // it (no Code Owner review); a request for changes blocks the merge until
      // a clean run replaces it. See docs/ai-review.md, "Approving the pull
      // request", for the settings and the trade it makes. The trade taken
      // here: the master ruleset needs one approval, so a clean review is
      // enough to make a pull request mergeable, and a diff that talks the
      // model into a clean verdict gets that far; but only the maintainer may
      // merge (Restrict updates, with the maintainer as the one bypass), so a
      // person still signs off every merge.
      .approve((a) => a.requestChanges())
      // Dismissed false positives, kept auditable under "Suppressed": a build's
      // own readiness probe / tcpReachable run build-author code that connects
      // to an address the author typed — no more capability than any other line
      // in the build file, and no untrusted input. `1xwg7am` is AlreadyResumedError
      // naming the `--actor` that won a resume race — operator attribution by
      // design (like LockConflictError naming the holder), not a secret leak.
      // `3f7a0g` is `zuke runs`, a local read-only inspect of an operator-owned
      // store of non-secret records — the FS/HTTP layer already owns access;
      // agent/network authz is the M5 MCP surface. `z2fmcx` is a forEach item
      // key in a sub-target name: keys are author-chosen identifiers (console
      // output is redacted; secrets belong in excluded `.secret()` params), as
      // documented in docs/orchestration.md. `1ownw8s` is a false positive —
      // signal_run/resume_check DO enforce the operator token (runtools.ts
      // gates on deps.authorize → #authorizeTarget → #checkOperatorToken, with
      // tests). `1eav335` is by design: list_runs/show_run are read-only over
      // non-secret records, "always exposed when a store resolves" per M5, and
      // gated by the transport's auth. (IDs are opaque fingerprints.)
      // `3ud7i3zbigfl0` is a false positive: a static, author-written workflow
      // comment documenting the website-sync job — it does not execute and
      // feeds no runtime model, so there is no prompt-injection surface.
      // `pm3oldslqkyj` and `io22vnfjvb1t` are two phrasings of one false
      // positive on the `jsr:@zuke/core@^1` pin in the `import` scaffold: it
      // cannot "pull in future major releases" (`^1` is `>=1.0.0 <2.0.0`, so a
      // 2.0.0 never satisfies it) and it cannot "bypass lockfile pinning" (a
      // range in a source file is resolved *through* the consumer's lock). The
      // line replaced an unpinned specifier that did resolve any future major,
      // so the change narrows exposure rather than widening it.
      // `3bja5rj1xp93t` — dropping `@zuke/tsgo` with no in-repo shim — is a
      // deliberate decision, not an oversight: JSR versions are immutable, so
      // `@zuke/tsgo@0.1.3` keeps resolving for anyone pinned to it, and a shim
      // package would have to carry its own semver promise for a wrapper that
      // duplicated `TscSettings`. The migration is documented in the root
      // CHANGELOG; the residual cost is that the package's JSR page keeps its
      // last-published README.
      // `27b6343dtit6d`, `22uhzbksic6rf`, `trsbgqqlurzb` and `3u2ilv23j9jb2`
      // all say the automated website merge removes the approval on that repo.
      // They are right that it does — an earlier answer here claimed the repo's
      // default branch was unprotected and the token could already write to it
      // directly, which was wrong: protection lives in a *ruleset* (invisible
      // to the branch-protection API), and it required an approving review.
      // They are suppressed because the gate was replaced, not deleted: that
      // ruleset now requires the website's own `Build the site` check instead
      // of an approval, and the sync merges with `--auto`, so a PR lands only
      // when that build accepts the artifacts. The trade and its limits are
      // written next to the job in release.yml.
      // `3lk27fag8hqxu` additionally claims release.yml "now grants" the sync
      // job new ability — false about the diff: `permissions:` and every
      // `permission-*` input are byte-identical; only comments and a step name
      // changed.
      // `7p24ls729f3e` and `3u5kom8amw7hi` are two phrasings of one finding on
      // `NodeTasks.evaluate`: that it "executes arbitrary/attacker-controlled
      // module code from a path argument". The first was answered on the PR and
      // the reviewer dismissed it; the second restates it against the same
      // code, so the hard override belongs here. The task runs a module the
      // *build author* names, in a Node process with the build's own
      // permissions — no more capability than any other line in a build file,
      // and the same trust level as `NodeTasks.run`, `CmdTasks.exec`, or `$`,
      // exactly as for the readiness-probe finding at the top of this list.
      // "Attacker-controlled" is the premise that fails: no untrusted input
      // reaches the path, and one that did would be the calling build's bug,
      // not this API's. Call arguments cannot inject into the generated driver
      // — every embedded value is a JSON literal, with a test that feeds a
      // quote-and-`process.exit` payload through both. A path validation was
      // considered and rejected: nothing about a path distinguishes a trusted
      // build-authored one from an untrusted one, so the check would be a
      // boundary in appearance only (guideline 10). The trust boundary is now
      // stated in the task's JSDoc instead.
      // `3kjblk57s60pw` and `1vowr25jzpja6` are the global CLI's forwarding
      // (#578) restated as findings: "arbitrary commands into a discovered
      // build" and "discovery can reach a parent project". Nearest-marker
      // discovery is how npm, Deno and git themselves find `package.json`,
      // `deno.json` and `.git` from any subdirectory, and the forwarding is
      // bounded by a trust gate git's `safe.directory` does not exceed: the
      // root, the build files in it and every discoverable ancestor config
      // must belong to the caller, and a root above the working directory is
      // announced on stderr. Three independent adversarial reviewers found no
      // path past it, and the one they did find (a planted ancestor import
      // map) is closed. What the findings ask for — a build root that must be
      // the working directory — is `./zuke`, which stays the launcher.
      // Accepted by the maintainer on the PR as the design, not a defect.
      // `3izcwagpzb755` and `3kl4yht0w30c7` are the same two findings issued
      // again under fresh ids once the first pair was suppressed: the
      // reviewer's rewording pass only maps a fresh id onto a recorded one
      // when the severity did not grow, and each restatement grew it
      // (high to critical, medium to high) without a new path. Same
      // decision, same rationale. `2ppk9wpe9podo` is the fourth wording of
      // the first. `picgsdqxfo3` and `3gvbeiyh1t7xn` are the generic
      // reviewer's two: that the CLI keeps `setup`, `import`, `doc`,
      // `--help` and `--version` for itself (deliberate — the installed
      // command's own words cannot change meaning when a `zuke.json`
      // appears above the cwd — with `zuke -- <target>` as the way through,
      // and a test pinning it), and that `forwardToBuild` reports a refusal
      // or a failed spawn as one stderr line and exit 1, which is what
      // `main` already does for the CLI's own commands. Each was dismissed
      // by the reviewer after its rebuttal and re-issued under a fresh id
      // with no new argument. `3hq0fvf31l0z2` is the fifth wording of the
      // first ("the previous finding remains in substance", it opens), and
      // the reason the accepted design is now stated in the reviewer's
      // criteria document: a suppressed finding leaves the review's state, so
      // its next rewording can never be matched back to it.
      // `1kowaq3p0bgh2` is the same thing happening to #586's Deno
      // resolution: `obiimxnj848z` said the compiled CLI prefers a
      // PATH-controlled `deno` over the bootstrap copy, was answered on its
      // thread, and the reviewer itself marked it fixed — then re-issued it
      // against unchanged code under this id, with no new argument and the
      // same remedy. The rebuttal stands on the thread and in the criteria
      // document: the order is byte-for-byte the launchers' own, PATH first and
      // `${DENO_INSTALL:-~/.deno}/bin/deno` second, and every input to the
      // choice is the caller\'s own environment, so preferring one over
      // another moves the lever rather than removing it. A test now pins the
      // two orders to each other. `37q55zy2rwy3t` is not suppressed: it read
      // the criteria paragraph, inline here at the time, as planted prompt
      // injection, which gets the premise wrong — first-party build code,
      // reviewed in the PR that changes it, is not attacker-controlled, and
      // stating an accepted design is what the setting is for. The next run
      // refuted that framing itself, twice, in its own words: repository-owned
      // review criteria, not attacker-controlled input. The real asymmetry it
      // gestured at — criteria read from the PR head while `conventionsFile`
      // is deliberately read from the diff base — was #589, and it is closed
      // rather than argued: `.criteriaFile(...)` above reads this reviewer's
      // accepted designs from the base, so the paragraph is no longer
      // editable by the change it judges.
      // `2d10cq6cfeofm` is the third wording of the Deno resolution finding,
      // issued one run after the reviewer marked the second fixed, against
      // the same unchanged file. The ladder is the documented one — high,
      // then medium, then critical — and severity is why each wording gets a
      // fresh id: the rewording pass only aliases onto a recorded finding
      // when the severity did not grow. Critical is the top of that ladder,
      // so this entry is the one that can finally absorb the next
      // restatement instead of yielding another id. If it does not, the loop
      // stops here rather than growing this list one push at a time: the
      // answer is on the threads, the design is in the criteria document, and
      // the decision is the maintainer's.
      // cspell:ignore kowaq bgh zy rwy cq cfeofm
      // cspell:ignore myee fmcx ownw eav zbigfl oldslqkyj vnfjvb bja rj xp dtit
      // cspell:ignore uhzbksic lk fag hqxu trsbgqqlurzb ilv ls kom amw
      // cspell:ignore kjblk pw vowr jzpja izcwagpzb kl yht podo picgsdqxfo
      // cspell:ignore gvbeiyh
      .suppress(
        suppressions((s) =>
          s.add(
            "1g3myee",
            "1mwn3kn",
            "1xwg7am",
            "3f7a0g",
            "z2fmcx",
            "1ownw8s",
            "1eav335",
            "3ud7i3zbigfl0",
            "pm3oldslqkyj",
            "io22vnfjvb1t",
            "3bja5rj1xp93t",
            "27b6343dtit6d",
            "22uhzbksic6rf",
            "3lk27fag8hqxu",
            "trsbgqqlurzb",
            "3u2ilv23j9jb2",
            "7p24ls729f3e",
            "3u5kom8amw7hi",
            "3kjblk57s60pw",
            "1vowr25jzpja6",
            "3izcwagpzb755",
            "3kl4yht0w30c7",
            "2ppk9wpe9podo",
            "picgsdqxfo3",
            "3gvbeiyh1t7xn",
            "3hq0fvf31l0z2",
            "1kowaq3p0bgh2",
            "2d10cq6cfeofm",
          )
        ),
      )
      .failWhen((g) => g.scoreAbove(5))
      .onError("warn")
  );

  // A second reviewer gating the same target: a general code-quality review
  // with explicit criteria rather than a security scan. It runs like the
  // security review — the Claude subscription first, OpenAI as the fallback
  // (Gemini proved flaky here — frequent 503s).
  generalReview = genericReviewer((r) =>
    r
      .provider("claude-code")
      .apiKey(this.claudeCodeToken)
      .effort("high")
      .fallback((f) =>
        f.provider("openai").model("gpt-6.1-sol").apiKey(this.openaiKey)
      )
      .budget(this.aiBudget)
      .skipIfKeyMissing()
      // Separate comments from the security review (keyed by reviewer name),
      // appended per run for the same history-keeping reasons, and posted
      // with the same token.
      .comment("append")
      .commentToken(this.reviewToken)
      // The App's credentials reach the review step for `reviewToken` to
      // mint with; the Claude Code CLI is not handed them.
      .withholdEnv(this.zukeBuildAppId, this.zukeBuildAppKey)
      // The built-in rubric already covers clarity, cohesion, tests, and docs;
      // `.criteria(...)` adds just the project-specific conventions on top.
      // These stay inline — read from the head — rather than moving to a
      // `.criteriaFile(...)` the way the security reviewer's accepted designs
      // did. That setting exists for a branch *widening* what its own review
      // overlooks, and every clause below tightens instead: it asks for more
      // findings, never fewer. A branch making its own review stricter is not
      // the risk, so these travel with the build that declares them.
      .criteria(
        "This is a strict, dependency-free TypeScript codebase on Deno: no " +
          "`any`, no `as` or non-null assertions, and the public API is shaped " +
          "as namespaced `*Tasks` objects rather than loose exported functions. " +
          "Flag duplicated logic: a helper retyped instead of imported, or a " +
          "near-copy differing only by a constant, a flag name, or a message. " +
          "Treat a second copy of a guard, an escape, or a credential " +
          "resolution as a defect — those are what drift apart. Prefer an " +
          "unexported module in the same package as the shared home; do not " +
          "propose unifying two wrappers that mirror two different real CLIs, " +
          "and do not propose an abstraction larger than the duplication it " +
          "removes. Flag SOLID breaches in their concrete form here: a file " +
          "fusing unrelated domains, a flag that switches a function between " +
          "two behaviours instead of a settings-lambda extension, a whole " +
          "settings object passed where a narrow type would do, and a direct " +
          "`Deno.*` or global-`fetch` dependency where an injectable seam " +
          "(`StateHost`, `EnvReader`, an injected `fetch`) exists.",
      )
      .diff((d) => d.base(EnvTasks.get("ZUKE_REVIEW_BASE") ?? "origin/master"))
      .maxDiffTokens(60000)
      // Same conventions document and discussion loop as the security review —
      // refuted quality findings stay dismissed instead of looping, too. The
      // verify pass proved itself on the v2 PR: the security reviewer (which
      // had it) refuted speculative findings by citing the actual code, while
      // this reviewer (which lacked it) kept re-asserting a fixed finding and
      // a reworded false positive — so it verifies now as well.
      .conventionsFile("AGENTS.md")
      .discussion((d) => d.threads().commands("@zuke-build"))
      // The panel's decision — see the security review's `.approve(...)`.
      .approve((a) => a.requestChanges())
      .verify()
      // Dismissed false positives from the v2 PR, kept auditable under
      // "Suppressed": `31ce99tz9w4ef` claims the comment upsert trusts any
      // bot comment carrying the marker — fixed in that same PR (the marker
      // must OPEN the body; findOwnComment requires bot/self authorship), with
      // regression tests. `nal6fieqlp45` claims the system prompt's marker
      // names don't match the emitted fences — disproven by
      // prompt_markers_test.ts, which pins the full announced-marker inventory
      // against the actual prompts (its earlier wordings were q4wvfi90ig3c
      // and 3mcvjgd95cj96).
      // `23ldpwpbdzryb` claims `defaultRegistryRunner` drops the child's
      // inherited actor metadata when only a kind/roles are supplied. It does
      // the opposite: the whole three-variable write sits inside the
      // `options.actor` guard, so with no actor nothing is written and the
      // inherited triple reaches the child untouched — pinned by the test
      // "kind and roles without an actor change nothing", which spawns a real
      // child under a different caller's claim. Honouring the supplied values
      // there is the unsafe option, since it would pair one caller's actor with
      // another's entitlements. Its round-2 rewording (`3e30ptl9ksk1y`,
      // "inherited actor metadata can still be dropped") inverts the behaviour
      // rather than describing it, and escalated 4/10 to 5/10 against a JSDoc
      // and a regression test, so it is pinned here.
      // cspell:ignore tz9w4ef nal6fieqlp q4wvfi90ig mcvjgd95cj mzsyzzio
      // cspell:ignore ldpwpbdzryb ptl9ksk1y
      .suppress(
        suppressions((s) =>
          s.add(
            "31ce99tz9w4ef",
            "nal6fieqlp45",
            "23ldpwpbdzryb",
            "3e30ptl9ksk1y",
          )
        ),
      )
      .failWhen((g) => g.scoreAbove(5))
      .onError("warn")
  );

  // The reviewers diff against `origin/master`, which a shallow pull-request
  // checkout does not have — so the base has to be fetched first. This used to
  // be a `git fetch` step in ai-review.yml; as a target it works the same way
  // locally. The refspec updates the remote-tracking ref, so the reviewers'
  // default base resolves and no `ZUKE_REVIEW_BASE` env is needed.
  reviewBase = target()
    .description("Fetch the base branch the AI review diffs against")
    .executes(async () => {
      const { code } = await GitTasks.fetch((s) =>
        s
          .remote("origin")
          // Forced (`+`): with `--depth=1` the fetched commit is not a
          // fast-forward of whatever shallow `origin/master` the checkout
          // already has, and git refuses such an update without it — which
          // would leave the review diffing against a stale base.
          .refspec("+master:refs/remotes/origin/master")
          .noTags()
          .depth(1)
          .noThrow()
          .quiet()
      );
      ConsoleTasks.info(
        code === 0
          ? "Fetched origin/master for the review diff."
          : `Could not fetch origin/master (exit ${code}) — the review will ` +
            "diff against whatever base is already present.",
      );
    });

  review = target()
    .description("AI review of the diff (security + code quality)")
    .dependsOn(this.reviewBase)
    .validateBefore(this.securityReview, this.generalReview)
    .executes(() => {});

  // Generate `.github/workflows/ai-review.yml` from the reviewers above —
  // their key env vars become the workflow's `env:` block, and `.comment()`
  // on either pulls in `pull-requests: write` and `GITHUB_TOKEN`. The
  // committed YAML is regenerated whenever the build runs, and CI verifies
  // it is current.
  aiReviewYaml = aiReviewWorkflow({
    reviewers: [this.securityReview, this.generalReview],
    // No fetch step: the `review` target depends on `reviewBase`, which fetches
    // the base itself — so the same command works locally, where no workflow
    // step exists to do it.
    fetchBase: false,
    // The App's credentials ride on both jobs, so every assessment comes from
    // zuke-build[bot] and `reviewToken` narrows what is minted from them to
    // comments and reactions. Both jobs need them: GitHub refuses the Actions
    // token the mutation that resolves a review thread (#631), so a thread the
    // reviewer answers on a push run stayed open until a run holding the App's
    // token came by. The pull-request job executes the pull request's own
    // build, which is acceptable here because only maintainers can push a
    // branch and the key is already theirs; a fork's run receives no secrets
    // from GitHub at all, and the job's gate skips it besides.
    secrets: [this.zukeBuildAppId, this.zukeBuildAppKey],
    // With a key worth stealing on the job, egress is blocked rather than
    // audited, as on every other job holding one: the launcher's bootstrap and
    // GitHub, plus the reviewers' provider host, which the generator adds.
    egress: "block",
    allowedEndpoints: BOOTSTRAP_ENDPOINTS,
    // The second flow needs no declaring: both reviewers take commands under
    // `@zuke-build`, so the generator adds the job that runs on
    // `@zuke-build review` and `@zuke-build accept` from any pull request — a
    // fork's included, which the `pull_request` job must skip — with master's
    // checkout and that pull request fetched as data. Who may start it is the
    // default: anyone with push access.
    // The same resolver every other workflow uses, so this file names the same
    // commit they do. Without it the prelude falls back to the reference baked
    // into core, which is a release behind the moment the action is released
    // again — and nothing says so but a diff.
    pins: actionPin,
    // Nothing about the prelude: core renders it as the one action that hardens
    // and checks out, and that action's pin resolves through the same `pins`
    // hook as every other. Naming either action here would opt back out to the
    // two separate steps.
    //
    // This file used to name both SHAs to avoid @zuke/ai's own constants, which
    // lived inside a published package — so ai-review.yml's pins came from a
    // release rather than from the file Dependabot edits, and a bump landed in
    // the workflow only for the next regeneration to write the stale constant
    // back. Both constants are now deleted, and the pins live in `action.yml`
    // where nothing overwrites them.
  });

  release = target()
    .description("Maintain release PRs and GitHub releases (release-please)")
    .executes(async () => {
      assertCiOnReleaseBranch(
        "cut releases",
        "it mints the app's release token",
      );
      const token = EnvTasks.get("GITHUB_TOKEN");
      const repo = EnvTasks.get("GITHUB_REPOSITORY");
      if (token === undefined || repo === undefined) {
        throw new Error(
          "release requires GITHUB_TOKEN and GITHUB_REPOSITORY in the env.",
        );
      }
      // The releases are cut with the app's token, not GITHUB_TOKEN: a release
      // creates its tag, and GitHub refuses one whose tree differs from master
      // in workflow files without `workflows: write`, which GITHUB_TOKEN can
      // never hold. A workflow change landing between a release PR's merge and
      // this job is enough to trigger that. The release PRs stay on
      // GITHUB_TOKEN, so opening one still runs no workflows. Minted first,
      // then the key leaves the environment: release-please is third-party
      // code, and Deno hands a child the whole environment. The delete is in
      // a `finally` so a failed mint does not leave the key behind either.
      let releaseToken: string;
      try {
        releaseToken = await mintReleaseToken({
          appId: EnvTasks.get("ZUKE_BUILD_APP_ID"),
          privateKey: EnvTasks.get("ZUKE_BUILD_APP_KEY"),
          repo,
        });
      } finally {
        EnvTasks.delete("ZUKE_BUILD_APP_KEY");
      }
      const bin = await installCli(
        "npm:release-please@16.18.0",
        "release-please",
        (s) => s.allowAll(),
      );
      // Both subcommands take the same connection/config flags. Apply them with
      // a settings object already narrowed to its concrete type at each call.
      const apply = (
        s: ReleasePleaseReleasePrSettings | ReleasePleaseGithubReleaseSettings,
      ) =>
        s
          .toolPath(bin)
          .token(token)
          .repoUrl(repo)
          .targetBranch("master")
          .configFile(".release-please-config.json")
          .manifestFile(".release-please-manifest.json");
      await ReleasePleaseTasks.releasePr((s) => {
        apply(s);
        return s;
      });
      await ReleasePleaseTasks.githubRelease((s) => {
        apply(s);
        return s.token(releaseToken);
      });

      // A CLI draft an earlier run never attached binaries to, because the
      // next CLI release merged before that run was retried, is published
      // here so it gets its tag (see `publishStrandedCliDrafts`). Best-effort,
      // like the steps below: a throw would redden the job after the releases
      // exist and skip the JSR publish that `needs` it; the next run retries.
      try {
        const published = await publishStrandedCliDrafts(
          await localVersion("cli"),
          releaseToken,
        );
        if (published.length === 0) {
          ConsoleTasks.info("No stranded CLI drafts.");
        }
      } catch (error) {
        ConsoleTasks.warn(
          "Publishing stranded CLI drafts failed — the next release run " +
            `retries: ${
              error instanceof Error ? error.message : String(error)
            }`,
        );
      }

      // Keep the repository's "Latest release" pointer on the Marketplace
      // action's own release. GitHub surfaces that pointer well beyond the
      // releases page — the Marketplace listing advertises it as the action's
      // current version, and `gemini extensions install` resolves it — and
      // release-please drags it onto whichever package released last, so each
      // run pins it back. The committed pin is the source of truth for which
      // release that is; in the window between actionRelease cutting a new
      // tag and its chore PR landing the pin update, this re-marks the
      // previous action release, and the PR's merge corrects it. Best-effort
      // like the asset step below: the releases exist either way, and a throw
      // here would redden the job after they do — skipping the JSR publish
      // that `needs` this job.
      let actionReleaseExists = true;
      try {
        const latest = await GhTasks.markReleaseLatest((s) =>
          s.tag(ACTION_PIN.version).repo(repo).token(token)
        );
        actionReleaseExists = latest.state !== "no-release";
        if (actionReleaseExists) {
          ConsoleTasks.info(
            `Latest release pointer: ${ACTION_PIN.version} (${latest.state}).`,
          );
        } else {
          // A warning now, not a note. It used to be an ordinary state — the
          // release was cut by a human, who might not have got to it yet — and
          // it stayed quiet for six days across v1.0.4 and v1.0.5 while the
          // Latest pointer sat on a package release and the Gemini archive
          // went unrefreshed. `actionRelease` publishes the release itself
          // now, so reaching here means either that job has not run since the
          // tag was cut, or it failed.
          ConsoleTasks.warn(
            `${ACTION_PIN.version} is tagged but has no GitHub release. The ` +
              `Latest pointer is unchanged and the Gemini archive is not ` +
              `refreshed. actionRelease reconciles this on the next push to ` +
              `master; if it already ran, read its log.`,
          );
        }
      } catch (error) {
        ConsoleTasks.warn(
          "Re-marking the action release as Latest failed — the releases " +
            "themselves are unaffected and the next release run retries: " +
            `${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (!actionReleaseExists) {
        // Nothing to attach the archive to either: the uploads below are
        // pinned to the same release, and skipping beats three 404 warnings.
        // This job runs before `actionRelease`, which is what publishes the
        // release, so the archive lands one run later — the same one-run lag
        // the asset top-up below already accepts.
        ConsoleTasks.info("Skipping the Gemini archive until it exists.");
        return;
      }

      // Attach the Gemini CLI extension archive to the action's release —
      // named by its tag, never resolved through "latest": the pointer can be
      // elsewhere when the re-mark above failed or lost a race, and a
      // `.refresh()` pointed at whatever release happens to be latest would
      // churn assets on a package release. `.refresh()` replaces an attached
      // archive whose bytes have changed, so the extension `gemini extensions
      // install` resolves tracks the current skills instead of freezing at
      // whatever the long-lived release was first given. Best-effort: the
      // archive is a nice-to-have for Gemini installs, not part of the
      // release contract, and a throw here would redden the job after the
      // releases already exist — skipping the JSR publish that `needs` this
      // job. A warning plus the next run's top-up is the right trade.
      const scratch = await FileTasks.makeTempDirectory();
      try {
        const archive = `${scratch}/zuke.tar.gz`;
        const packed = await buildGeminiArchive(archive);
        ConsoleTasks.info(
          `Built the Gemini extension archive (${packed.length} file(s)).`,
        );
        for (const name of GEMINI_ASSET_NAMES) {
          const result = await GhTasks.uploadReleaseAsset((s) =>
            s.file(archive).name(name).tag(ACTION_PIN.version).repo(repo)
              .token(token).refresh()
          );
          ConsoleTasks.info(
            `${name} on ${result.releaseTag}: ${result.state}.`,
          );
        }
      } catch (error) {
        ConsoleTasks.warn(
          "Attaching the Gemini extension archive failed — the releases " +
            "themselves are unaffected and the next release run tops the " +
            `assets up: ${
              error instanceof Error ? error.message : String(error)
            }`,
        );
      } finally {
        await FileTasks.remove(scratch, { recursive: true });
      }
    });

  actionRelease = target()
    .description("Tag a new version of the Marketplace action when it changed")
    .executes(async () => {
      // On CI the tags are created through the API, which needs the commit and
      // the message together — but the release flow hands them over in two
      // steps, `tag` then `push`, because that is what git needs. Holding the
      // message between the two is the whole of this map.
      const pendingTags = new Map<string, { message: string; sha: string }>();
      const headSha = async () =>
        (await GitTasks.run((s) => s.command("rev-parse", "HEAD"))).text();

      const actionRepo = (): string => {
        const repo = EnvTasks.get("GITHUB_REPOSITORY");
        if (repo === undefined) {
          throw new Error(
            "actionRelease needs GITHUB_REPOSITORY on CI: the tags and the " +
              "pull request are created through the API, so there is no " +
              "credential written to disk for them.",
          );
        }
        return repo;
      };

      // Said once, however many releases the reconciliation walks past.
      let reportedLocalReleases = false;

      // Minted once and reused: each call is a round trip, and this target
      // makes several writes.
      let minted: string | undefined;
      const apiToken = async (): Promise<string> => {
        if (minted !== undefined) return minted;
        const appId = EnvTasks.get("ZUKE_BUILD_APP_ID");
        const privateKey = EnvTasks.get("ZUKE_BUILD_APP_KEY");
        if (!appId || !privateKey) {
          throw new Error(
            "actionRelease needs ZUKE_BUILD_APP_ID and ZUKE_BUILD_APP_KEY on " +
              "CI. GITHUB_TOKEN cannot do this job: there is no `workflows` " +
              "permission to grant it, so it may not write the regenerated " +
              "`.github/workflows/*`, and a pull request it opened would run " +
              "no checks and so could never satisfy the branch ruleset.",
          );
        }
        // Refuse rather than mint for a redirected target, as the website sync
        // does: an environment variable must not decide what the app's
        // credential reaches.
        const [owner, name] = actionRepo().split("/");
        if (`${owner}/${name}` !== ACTION_SLUG) {
          throw new Error(
            `refusing to mint the app token for ${owner}/${name}: it is ` +
              `scoped to ${ACTION_SLUG}, and GITHUB_REPOSITORY naming ` +
              `anything else means this is not the repository it was meant ` +
              `for.`,
          );
        }
        // Exactly what this target performs: the tags and the branch are
        // contents, the proposal is pull_requests, and `workflows` is what
        // makes writing the regenerated workflow files permitted at all.
        minted = await mintAppToken({ appId, privateKey }, `${owner}/${name}`, {
          contents: "write",
          pull_requests: "write",
          workflows: "write",
        });
        return minted;
      };

      const result = await releaseAction({
        state: async () => {
          const branch = await GitTasks.run((s) =>
            s.command("symbolic-ref", "--quiet", "--short", "HEAD").noThrow()
          );
          const status = await GitTasks.run((s) =>
            s.command("status", "--porcelain")
          );
          // `@{u}` is the tracked upstream. `rev-list --count` of the symmetric
          // difference is 0 only when the two are the same commit; a missing
          // upstream exits non-zero, which counts as out of sync rather than
          // in it.
          const divergence = await GitTasks.run((s) =>
            s.command("rev-list", "--count", "HEAD...@{u}").noThrow()
          );
          return {
            branch: branch.code === 0 ? branch.text() : undefined,
            dirty: status.text() !== "",
            syncedWithRemote: divergence.code === 0 &&
              divergence.text() === "0",
          };
        },
        tags: async () => {
          // The tags a shallow CI checkout has are whatever it fetched, which
          // is none — and an empty list reads as "no release yet", which would
          // re-cut v1.0.0 over a tag that exists.
          await GitTasks.fetch((s) => s.remote("origin").tags().quiet());
          const listed = await GitTasks.run((s) => s.command("tag", "--list"));
          // Raw stdout rather than `text()`: on a truncated capture `text()`
          // prefixes a human-readable notice, which would parse as a tag. The
          // cap is 8 MiB against a few kilobytes of tags, so this cannot
          // happen today — but a partial list is the one failure mode with no
          // symptom. `latestVersion` would silently pick an older base and
          // re-cut a version that already exists.
          if (listed.truncated) {
            throw new Error(
              "the tag list was truncated, so the newest action release " +
                "cannot be identified. Releasing from a partial list would " +
                "re-cut a version that already exists.",
            );
          }
          return listed.stdout.split("\n").map((line) => line.trim()).filter(
            Boolean,
          );
        },
        changedSince: async (ref) => {
          // `--quiet` makes the exit code the answer: 0 identical, 1 differ.
          // Anything else is git failing (an unknown ref exits 128), and that
          // must not read as "changed" — failing open here would cut a release
          // on every run whose tag lookup broke.
          const { code } = await GitTasks.run((s) =>
            s
              .command("diff", "--quiet", ref, "HEAD", "--", "action.yml")
              .noThrow()
          );
          if (code === 0) return false;
          if (code === 1) return true;
          throw new Error(
            `could not diff action.yml against ${ref} (git exited ${code}). ` +
              `Refusing to guess: treating this as a change would cut a ` +
              `release, and every run with the same fault would cut another.`,
          );
        },
        headSha,
        // `rev-list -n 1` resolves an annotated tag through its tag object to
        // the commit; `rev-parse <tag>` would hand back the tag object's own
        // SHA, which is not a commit and would be pinned as though it were.
        //
        // A ref that does not resolve is `undefined` rather than a throw: the
        // major tag legitimately does not exist before the first release of a
        // major, and the caller has to tell that apart from it existing and
        // pointing elsewhere.
        shaOf: async (ref) => {
          const resolved = await GitTasks.run((s) =>
            s.command("rev-list", "-n", "1", ref).noThrow()
          );
          return resolved.code === 0 ? resolved.text() : undefined;
        },
        committedPin: () => ACTION_PIN,
        // Locally this writes the tag into the developer's own clone, which is
        // what they want. On CI it is deferred to `push`, which creates the
        // ref through the API — there is no credential on disk to push with,
        // and creating a local tag nobody can push would only be misleading.
        tag: async (name, message, force, sha) => {
          if (isCI()) {
            pendingTags.set(name, { message, sha });
            return;
          }
          // `GitTasks.tag` tags HEAD, and this has to be able to point a major
          // tag at an earlier release — the case that exists because the two
          // tag writes are not atomic. So the commit is named explicitly.
          await GitTasks.run((s) => {
            const argv = ["tag", ...(force ? ["--force"] : [])];
            return s.command(...argv, "-a", "-m", message, name, sha);
          });
        },
        push: async (name, force) => {
          if (isCI()) {
            const pending = pendingTags.get(name);
            const token = await apiToken();
            await GhTasks.tag((s) => {
              const settings = s
                .repo(actionRepo())
                .token(token)
                .name(name)
                .commit(pending?.sha ?? "")
                .message(pending?.message ?? name);
              // Moving `v1` onto a newer release is the whole point of it, and
              // git calls that a non-fast-forward.
              return force ? settings.move() : settings;
            });
            return;
          }
          // `--force-with-lease` is the typed option and the wrong one here: a
          // tag has no remote-tracking ref for git to compare against, so the
          // lease has nothing to check and the push is refused as stale.
          await GitTasks.run((s) =>
            force
              ? s.command("push", "--force", "origin", name)
              : s.command("push", "origin", name)
          );
        },
        actionSource: () => FileTasks.readText(repoRoot("action.yml")),
        // `git show <ref>:action.yml` rather than a checkout: the notes diff
        // two revisions of one file, and swapping the working tree to read
        // each of them would leave a failed run with the wrong tree on disk.
        // A tag that predates the file exits non-zero, which is `undefined`
        // rather than an error — see the dep's own doc.
        sourceAt: async (ref) => {
          const shown = await GitTasks.run((s) =>
            s.command("show", `${ref}:action.yml`).noThrow()
          );
          return shown.code === 0 ? shown.stdout : undefined;
        },
        ensureRelease: async ({ tag, title, notes, latest }) => {
          // Locally there is no credential to publish with — and no way to
          // tell which of these releases already exist, since finding that out
          // is itself an authenticated call. So say once that none of it is
          // happening here, rather than a line per tag claiming a release that
          // has existed for months is about to be cut.
          if (!isCI()) {
            if (!reportedLocalReleases) {
              reportedLocalReleases = true;
              ConsoleTasks.info(
                "Not publishing GitHub releases from a local clone: there is " +
                  "no credential here. CI reconciles them on the next push " +
                  "to master.",
              );
            }
            return false;
          }
          const minted = await apiToken();
          const result = await GhTasks.ensureRelease((s) => {
            const settings = s
              .tag(tag)
              .name(title)
              .body(notes)
              .repo(actionRepo())
              .token(minted);
            return latest ? settings.latest() : settings;
          });
          return result.state === "created";
        },
        writePin: async (pin) => {
          await FileTasks.writeText(
            repoRoot(ACTION_VERSION_FILE),
            `${JSON.stringify(pin, null, 2)}\n`,
          );
        },
        info: ConsoleTasks.info,
      });
      if (result.released === undefined) return;
      // The workflows reference the action at the pin that just changed, so
      // they are now stale — and the gate's `generate-ci --check` would fail on
      // that drift rather than heal it. Regeneration has to happen in a *fresh*
      // process: `build/workflows.ts` reads the pin while this build's fields
      // initialise, so this one is still holding the old value.
      // Without the app key. The child is a fully-privileged `deno run -A`, and
      // Deno merges rather than replaces the environment, so it would inherit
      // a long-lived private key it has no use for — `generate-ci` writes
      // workflow files from the pin and talks to nothing.
      const appKey = EnvTasks.get("ZUKE_BUILD_APP_KEY");
      if (appKey !== undefined) EnvTasks.delete("ZUKE_BUILD_APP_KEY");
      try {
        await DenoTasks.run((s) =>
          s.allowAll().frozen().script("build.ts").scriptArgs("generate-ci")
        );
      } finally {
        if (appKey !== undefined) EnvTasks.set("ZUKE_BUILD_APP_KEY", appKey);
      }
      const version = result.released;

      // Locally the human commits what was just written, after looking at it.
      if (!isCI()) {
        ConsoleTasks.info(
          `Regenerated the workflows against ${version}. Commit ` +
            `${ACTION_VERSION_FILE} and .github/workflows together.`,
        );
        return;
      }

      // On CI nobody is there to do it, and master requires a pull request —
      // so propose one. The tags are already pushed, which is the half that
      // reaches consumers; this half is the repository catching up with its
      // own release, and it can wait for a review without anyone being stuck.
      //
      // Built through the API rather than a checkout that persists a
      // credential and a `git push`. That credential would be written to
      // `.git/config`, where it outlives the step that needed it: every later
      // step in the job could read it, and anything archiving the workspace
      // would carry it out. Here the token is a request header and nothing
      // else. It is still readable by this step, which is unavoidable — this
      // step is what uses it — but it stops existing the moment the step ends.
      const paths = [
        ACTION_VERSION_FILE,
        ...await glob(".github/workflows/*.yml"),
      ];
      const files = await Promise.all(
        paths.map(async (path) => ({
          path,
          content: await FileTasks.readText(repoRoot(path)),
        })),
      );

      const repo = actionRepo();
      const token = await apiToken();
      const branch = pinBranch(version);
      const subject = pinSubject(version);

      // Look before writing. The retry gate fires on *every* push to master
      // while the pin is unmerged, not just once — so a proposal that is
      // already open would otherwise have its branch force-reset by unrelated
      // traffic, discarding any commit a maintainer pushed to make it
      // mergeable and moving the head out from under a review.
      const open = await GhTasks.findPullRequest((s) =>
        s.repo(repo).token(token).base(RELEASE_BRANCH).head(branch)
      );
      if (open !== undefined) {
        ConsoleTasks.info(
          `#${open.number} already proposes the ${version} pin: ${open.url}. ` +
            `Leaving its branch alone — it may carry review commits.`,
        );
        return;
      }

      // `.replace()` because this can still be a retry: if a previous run
      // created the branch and then failed before opening the pull request,
      // there is a branch with no proposal on it, and creating it again would
      // be refused. Reaching here means no pull request is open for it, so
      // resetting it discards nothing under review.
      await GhTasks.commit((s) => {
        let settings = s
          .repo(repo)
          .token(token)
          .from(RELEASE_BRANCH)
          .branch(branch)
          .replace()
          .message(subject);
        for (const file of files) {
          settings = settings.file(file.path, file.content);
        }
        return settings;
      });
      const pull = await GhTasks.pullRequest((s) =>
        s
          .repo(repo)
          .token(token)
          .base(RELEASE_BRANCH)
          .head(branch)
          .title(subject)
          .body(pinBody(version))
      );
      ConsoleTasks.success(
        `${pull.created ? "Opened" : "Updated already-open"} #${pull.number} ` +
          `with the ${version} pin and the workflows regenerated from it: ` +
          `${pull.url}`,
      );
    });

  publishJsr = target()
    .description("Publish new package versions to JSR, core first")
    .executes(async () => {
      // JSR's trusted publishing accepts any branch of this repository, so a
      // dispatch on a feature branch would publish its unreviewed code.
      assertCiOnReleaseBranch(
        "publish to JSR",
        "the publish carries provenance every consumer trusts",
      );
      await publishAll(PACKAGES, PACKAGE_DEPENDENCIES, {
        versionOf: localVersion,
        isPublished,
        publishPackage,
        info: ConsoleTasks.info,
        success: ConsoleTasks.success,
        failed: ConsoleTasks.error,
        wait: waitFor,
      });
    });

  npmBuild = target()
    .description("Compile every package for npm into dist/npm")
    .executes(async () => {
      await buildNpm(NPM_PACKAGES);
      ConsoleTasks.success(
        `Compiled ${NPM_PACKAGES.length} packages into dist/npm.`,
      );
    });

  publishNpm = target()
    .description("Publish new package versions to npm as @zuke-build/*")
    .executes(async () => {
      // First, before anything is installed or compiled: a dispatch on a
      // feature branch would otherwise run its code with the publishing
      // identity (see `publishJsr`).
      assertCiOnReleaseBranch(
        "publish to npm",
        "the publish carries provenance every consumer trusts",
      );
      await buildNpm(NPM_PACKAGES);
      await publishAllTo(NPM_PACKAGES, PACKAGE_DEPENDENCIES, {
        versionOf: localVersion,
        info: ConsoleTasks.info,
        failed: ConsoleTasks.error,
      }, npmRegistry());
    });

  allowNone = parameter(
    "npmVerify: for a checkout whose versions were never published: report " +
      "a version missing from npm and skip it, and succeed if none was compared",
  ).boolean();

  npmVerify = target()
    .description(
      "Verify every published npm package against a rebuild of the commit its provenance names",
    )
    .executes(async () => {
      // A temp dir, as npmSmoke: the repo's dist/npm is left alone.
      const work = absolutePath(
        await FileTasks.makeTempDirectory((s) => s.prefix("zuke-npm-verify-")),
      );
      try {
        // The Sigstore check below runs from the toolchain, before any build.
        await installNpmToolchain();
        // A version publishNpm holds for its package's next release, and not
        // on npm, is skipped as publishNpm skipped it.
        const registry = npmRegistry();
        const versions = new Map<string, string>();
        const held = new Set<string>();
        for (const pkg of NPM_PACKAGES) {
          const version = await localVersion(pkg);
          if (version === "0.0.0") continue;
          const standing = await standingOf(
            pkg,
            version,
            PACKAGE_DEPENDENCIES,
            held,
            registry,
          );
          if (standing.kind === "held") {
            ConsoleTasks.info(
              `@zuke-build/${pkg}@${version} waits: ${standing.reason}`,
            );
            continue;
          }
          versions.set(pkg, version);
        }
        const project = work("consumer");
        const results = await verifyAll(versions, {
          source: {
            ...registrySource(),
            verifyBundle: sigstoreVerifier(NPM_TOOLS, work),
          },
          npm: REAL_NPM,
          project,
          masterProblem: masterCheck(),
          rebuildAt: rebuilder(work, rebuildGit(), rebuildBuild()),
          allowMissing: this.allowNone.value,
          // The registry's caches can lag a publish by several minutes: wait
          // up to ten (twenty pauses of 30s) for what is not there yet.
          attempts: 21,
          wait: () => delay(30_000),
        });
        for (const [pkg, result] of results) {
          const line = `@zuke-build/${pkg}@${result.version}`;
          if (result.status === "match") {
            ConsoleTasks.success(`${line} is what its commit compiles to.`);
          } else if (result.status === "skipped") {
            ConsoleTasks.info(`${line} skipped: ${result.reason}`);
          } else {
            ConsoleTasks.error(`${line} differs:`);
            for (const problem of result.problems) {
              ConsoleTasks.error(`  ${problem}`);
            }
          }
        }
        const failed = failures(results, this.allowNone.value);
        if (failed.length > 0) {
          throw new Error(
            `npm verification failed:\n${
              failed.map((f) => `  ${f}`).join("\n")
            }`,
          );
        }
        const verified =
          [...results.values()].filter((r) => r.status === "match").length;
        if (verified > 0) await auditSignatures(project);
        ConsoleTasks.success(
          `Verified ${verified} npm package(s) against a rebuild of their commits.`,
        );
      } finally {
        await FileTasks.remove(work, { recursive: true });
      }
    });

  npmTrust = target()
    .description(
      "Register release.yml as each package's npm trusted publisher " +
        "(run once, locally, after the first publish; npm 11.15+ and 2FA)",
    )
    .executes(async () => {
      const packages: string[] = [];
      for (const pkg of NPM_PACKAGES) {
        if (await localVersion(pkg) !== "0.0.0") packages.push(pkg);
      }
      // Already trusted, or not yet on npm: npm reports it, and the rest go on.
      const failures = await trustAll(
        packages,
        { trust: trustPublisher, list: listPublishers },
        (m) => ConsoleTasks.error(m),
      );
      if (failures.length > 0) {
        throw new Error(`npm trust failed for: ${failures.join(", ")}.`);
      }
    });

  // The CLI's standalone binaries (#782). Five stages, one CI job each, in
  // the order release.yml runs them: compile on Linux, sign and notarize on
  // macOS, package and upload with an attestation, verify the formula with
  // the real brew, then update the tap. Beside the last two, the Windows
  // binary's Chocolatey package is verified and pushed the same way (#818). `cliBinaries` decides whether any of
  // it is owed for the current version; the rest run only when it says so.
  cliBinaries = target()
    .description(
      "Compile the CLI's standalone binaries when its release lacks them",
    )
    .executes(async () => {
      const version = await localVersion("cli");
      const plan = await planCliRelease(version, httpCliReleaseProbe(version));
      ConsoleTasks.info(plan.reason);
      await writeStepOutputs({
        version,
        build: String(plan.build),
        tap: String(plan.tap),
        chocolatey: String(plan.chocolatey),
      });
      if (plan.build) {
        const entry = await releaseEntry(version);
        // The publish job this follows finishes before JSR lists what it
        // published, and the compile resolves every embedded release.
        for (const [pkg, release] of embeddedReleases(entry, version)) {
          await awaitJsrListing(pkg, release);
        }
        await compileCliBinaries(
          version,
          absolutePath(RuntimeTasks.cwd(), CLI_BIN_DIR),
          binaryEntry(entry),
        );
      }
    });

  cliSign = target()
    .description("Sign and notarize the CLI's macOS binaries (macOS only)")
    .executes(async () => {
      const version = await localVersion("cli");
      await signMacBinaries(
        CLI_BIN_DIR,
        signingCredentials((name) => EnvTasks.get(name)),
      );
      // The runner is Apple silicon: run the signed arm64 binary itself.
      await assertReportsVersion(
        absolutePath(
          RuntimeTasks.cwd(),
          binaryPath(CLI_BIN_DIR, "aarch64-apple-darwin"),
        ),
        version,
      );
    });

  cliPackage = target()
    .description("Pack the CLI's binaries into release archives and SHA256SUMS")
    .executes(async () => {
      const version = await localVersion("cli");
      const sums = await packageCliArchives(
        version,
        CLI_BIN_DIR,
        CLI_RELEASE_DIR,
      );
      for (const sum of sums) ConsoleTasks.info(`${sum.sha256}  ${sum.name}`);
    });

  cliUpload = target()
    .description(
      "Attach the CLI's archives, attestation and SHA256SUMS to its draft " +
        "release, then publish it",
    )
    .executes(async () => {
      const attestation = EnvTasks.get("CLI_ATTESTATION_BUNDLE");
      // gh reads GITHUB_TOKEN itself; checked here to fail with a clear message.
      if (!EnvTasks.get("GITHUB_TOKEN") || !attestation) {
        throw new Error(
          "cliUpload needs GITHUB_TOKEN and CLI_ATTESTATION_BUNDLE (the " +
            "attest-build-provenance step's bundle-path) in the env.",
        );
      }
      await uploadCliRelease({
        version: await localVersion("cli"),
        dir: CLI_RELEASE_DIR,
        attestation,
      });
    });

  cliFormulaVerify = target()
    .description("Install the CLI's formula with the real brew and test it")
    .executes(async () => {
      await FileTasks.createDirectory("dist/cli");
      await verifyCliFormula(await localVersion("cli"), CLI_FORMULA_FILE);
    });

  cliTap = target()
    .description("Publish the CLI's formula to the Homebrew tap")
    .executes(async () => {
      assertCiOnReleaseBranch(
        "publish the formula",
        "it mints a token that writes the tap",
      );
      const credentials = resolveAppCredentials({
        appId: EnvTasks.get("ZUKE_BUILD_APP_ID"),
        privateKey: EnvTasks.get("ZUKE_BUILD_APP_KEY"),
      });
      if (credentials === null) {
        throw new Error(
          "cliTap needs ZUKE_BUILD_APP_ID and ZUKE_BUILD_APP_KEY: the tap is " +
            "written with the app's token, scoped to the tap's contents.",
        );
      }
      const token = await mintAppToken(credentials, CLI_TAP.repo, {
        contents: "write",
      });
      await publishCliFormula(await localVersion("cli"), token);
    });

  // The Python SDK follows the CLI release just published: start its engine
  // sync, which vendors that release and opens or updates its pull request.
  pythonSync = target()
    .description("Start the Python SDK's engine sync for the new CLI release")
    .executes(async () => {
      assertCiOnReleaseBranch(
        "start the Python SDK's sync",
        "it mints a token that runs another repository's workflow",
      );
      const credentials = resolveAppCredentials({
        appId: EnvTasks.get("ZUKE_BUILD_APP_ID"),
        privateKey: EnvTasks.get("ZUKE_BUILD_APP_KEY"),
      });
      if (credentials === null) {
        throw new Error(
          "pythonSync needs ZUKE_BUILD_APP_ID and ZUKE_BUILD_APP_KEY: the " +
            "sync is dispatched with the app's token, scoped to running " +
            `${PYTHON_REPO}'s workflows.`,
        );
      }
      await startPythonSync(
        await mintAppToken(credentials, PYTHON_REPO, { actions: "write" }),
      );
      ConsoleTasks.info(`Started ${PYTHON_REPO}'s engine sync.`);
    });

  cliChocolateyVerify = target()
    .description("Install the CLI's Chocolatey package with choco and run it")
    .executes(async () => {
      await verifyCliChocolatey(await localVersion("cli"));
    });

  cliChocolatey = target()
    .description(
      "Push the CLI's Chocolatey package to the community repository",
    )
    .executes(async () => {
      const apiKey = EnvTasks.get("CHOCOLATEY_API_KEY");
      if (!apiKey) {
        throw new Error(
          "cliChocolatey needs CHOCOLATEY_API_KEY: the community " +
            "repository's API key for the account that owns the package.",
        );
      }
      await publishCliChocolatey(await localVersion("cli"), apiKey);
    });

  // `release` (release-please) needs a GITHUB_TOKEN; `publishJsr` needs JSR
  // OIDC. The release workflow runs them as two least-privilege jobs. This
  // aggregate keeps the single-command `./zuke publish` working locally and
  // runs release first (declared earlier) so versions are current before JSR.
  publish = target()
    .description("Release then publish new versions to JSR")
    .dependsOn(this.release, this.publishJsr)
    .executes(() => {});

  // Convention: the `default` target runs when none is named.
  default = target()
    .description("Default: run the full CI gate")
    .dependsOn(this.ci)
    .executes(() => {});

  /**
   * Every generated GitHub workflow, declared in `build/workflows.ts`.
   *
   * One field, because the entries nest: each is discovered as
   * `workflows.<key>` and writes `.github/workflows/<key>.yml`. It sits last
   * because it references the targets above it — class fields initialise
   * top-to-bottom, the same constraint `dependsOn` has.
   */
  workflows = githubWorkflows(this);
}

await run(ZukeBuild, { renderer: consoleRenderer });
