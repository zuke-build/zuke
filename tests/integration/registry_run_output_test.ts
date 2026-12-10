// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: a registry run's output is masked like a single-build run's.
 *
 * `zuke mcp --registry` spawns a registered build and returns what it printed,
 * but holds none of that build's secrets, so it cannot mask them. It passes
 * `--mask-output`, and the child — which resolved the secrets — masks what its
 * target bodies print before it leaves the process. These drive the flag
 * through the real CLI `main()`, then the whole path: `zuke register` into a
 * real registry, and a run tool spawning the build as a real process.
 */

import { test } from "../_testing.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import { FileTasks, RuntimeTasks } from "../../packages/core/mod.ts";
import { withAmbientOutput } from "../../packages/core/src/ambient_output.ts";
import { registerCommand } from "../../packages/core/src/registry/register.ts";
import { FileSystemBuildRegistry } from "../../packages/core/src/registry/fs_registry.ts";
import { RegistryMcpServer } from "../../packages/core/src/mcp/registry_server.ts";
import { recorder } from "../_fakes.ts";
import { silence } from "../_console.ts";
import { withTemp } from "../_temp.ts";
import { withEnv } from "../_env.ts";
import { isRecord } from "../_workflow.ts";
import { statusBuild, statusBuildSource } from "../_status_build.ts";
import { type CliResult, runCli } from "./_harness.ts";

/** The secret the fixtures resolve, which no masked output may carry. */
const SECRET = "s3cr3t-registry-key-0042";

/**
 * A credential the build never registers: its body reads it straight from the
 * environment, as a tool it runs would.
 */
const DEPLOY_TOKEN = "unregistered-deploy-token-77";

/**
 * A status script: it prints its last argument on stdout and on stderr, and
 * the `DEPLOY_TOKEN` it inherits.
 */
const STATUS = "console.log('key', process.argv.at(-1)); " +
  "console.error('warn', process.argv.at(-1)); " +
  "console.log('env', process.env.DEPLOY_TOKEN)";

const StatusBuild = statusBuild(SECRET, STATUS);

/**
 * Run `build`'s `status` through `main()` off a GitHub Actions runner, where
 * `--mask-output` masks every line, even when the tests run on one; returns
 * its result and what its bodies printed.
 */
async function offRunner(
  build: typeof StatusBuild,
  args: string[],
): Promise<CliResult & { printed: string }> {
  const stdout = recorder();
  const stderr = recorder();
  let result: CliResult = { code: -1, out: "", err: "" };
  await withEnv({ GITHUB_ACTIONS: undefined }, async () => {
    result = await withAmbientOutput(
      { stdout, stderr },
      () => runCli(build, ["status", ...args]),
    );
  });
  return { ...result, printed: stdout.text() + stderr.text() };
}

/** Run `status` through `main()`, returning what its bodies printed. */
async function bodyOutput(args: string[]): Promise<string> {
  const result = await offRunner(StatusBuild, args);
  assertEquals(result.code, 0, result.err);
  return result.printed;
}

test("--mask-output masks a CLI run's command and console output", async () => {
  const masked = await bodyOutput(["--mask-output"]);
  assertStringIncludes(masked, "key [redacted]");
  assertStringIncludes(masked, "warn [redacted]");
  assertStringIncludes(masked, "console says [redacted]");
  assertEquals(masked.includes(SECRET), false);
});

test("--mask-output masks a credential from the environment the build never registered", async () => {
  let masked = "";
  await withEnv({ DEPLOY_TOKEN }, async () => {
    masked = await bodyOutput(["--mask-output"]);
  });
  assertStringIncludes(masked, "env [redacted]");
  assertEquals(masked.includes(DEPLOY_TOKEN), false);
});

test("without --mask-output a CLI run's body output is passed on as printed", async () => {
  // What the flag changes: an ordinary run masks only Zuke's own lines.
  assertStringIncludes(await bodyOutput([]), `key ${SECRET}`);
});

test("--mask-output reports an error that escapes the run masked", async () => {
  class FinishBuild extends StatusBuild {
    override onFinish(): void {
      throw new Error(`finish failed with ${this.token.value}`);
    }
  }
  const result = await offRunner(FinishBuild, ["--mask-output"]);
  assertEquals(result.code, 1);
  const printed = result.printed + result.out + result.err;
  assertStringIncludes(printed, "finish failed with [redacted]");
  assertEquals(printed.includes(SECRET), false);
});

test("--mask-output reports an escaped error through the caller's reporter", async () => {
  class FinishBuild extends StatusBuild {
    override onFinish(): void {
      throw new Error(`finish failed with ${this.token.value}`);
    }
  }
  const errors: string[] = [];
  let result: CliResult = { code: -1, out: "", err: "" };
  await withEnv({ GITHUB_ACTIONS: undefined }, async () => {
    result = await withAmbientOutput(
      { stdout: recorder(), stderr: recorder() },
      () =>
        runCli(FinishBuild, ["status", "--mask-output"], {
          reporter: { info: () => {}, error: (line) => errors.push(line) },
        }),
    );
  });
  assertEquals(result.code, 1);
  assertEquals(errors.includes("finish failed with [redacted]"), true);
  // Not the process console the embedder did not choose.
  assertEquals(result.err.includes("finish failed"), false);
});

test("under GitHub Actions --mask-output leaves the add-mask directive for the runner", async () => {
  // The output is the runner's log: masked, the directive would register the
  // placeholder, and the runner would stop masking the value itself.
  let masked = "";
  await withEnv(
    { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: undefined },
    async () => {
      const stdout = recorder();
      const stderr = recorder();
      const result = await withAmbientOutput(
        { stdout, stderr },
        () => runCli(StatusBuild, ["status", "--mask-output"]),
      );
      assertEquals(result.code, 0, result.err);
      masked = stdout.text() + stderr.text() + result.out + result.err;
    },
  );
  assertStringIncludes(masked, `::add-mask::${SECRET}`);
  assertStringIncludes(masked, "key [redacted]");
  assertStringIncludes(masked, "console says [redacted]");
  // The only clear copy is the directive, which the runner hides.
  assertEquals(masked.split(SECRET).length - 1, 1);
});

/** The text and error flag of a `tools/call` reply. */
function callResult(reply: unknown): { text: string; isError: boolean } {
  const result = isRecord(reply) ? reply.result : undefined;
  const content = isRecord(result) ? result.content : undefined;
  const first = Array.isArray(content) ? content[0] : undefined;
  const text = isRecord(first) && typeof first.text === "string"
    ? first.text
    : "";
  return { text, isError: isRecord(result) && result.isError === true };
}

test("a registry run tool returns the spawned build's output masked", async () => {
  await withTemp(async (dir) => {
    const module = `${dir}/build.ts`;
    await FileTasks.writeText(module, statusBuildSource(STATUS));
    const registry = new FileSystemBuildRegistry(`${dir}/registry`);
    await silence(async () => {
      const code = await registerCommand(new StatusBuild(), {
        registry,
        location: {
          kind: "module",
          module,
          cwd: dir,
          runtime: RuntimeTasks.facts().name === "deno" ? "deno" : "node",
        },
        readEnv: () => undefined,
        now: () => "2026-01-01T00:00:00.000Z",
      });
      assertEquals(code, 0);
    });
    const server = new RegistryMcpServer(registry, {
      allowRun: true,
      // The fixture lives in a temp directory, outside this checkout.
      readEnv: (name) => name === "ZUKE_REGISTRY_LAUNCH_DIRS" ? dir : undefined,
    });
    // The spawned build inherits the server's environment, which is how it
    // resolves its own secret.
    // On a runner too: the spawned build's output is the client's, so it gets
    // no GITHUB_ACTIONS and prints no add-mask directive naming the secret.
    await withEnv({
      STATUS_KEY: SECRET,
      DEPLOY_TOKEN,
      GITHUB_ACTIONS: "true",
      GITHUB_STEP_SUMMARY: undefined,
    }, async () => {
      const { text, isError } = callResult(
        await server.handleMessage({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "run:StatusBuild:status", arguments: {} },
        }),
      );
      assertEquals(isError, false, text);
      assertStringIncludes(text, "key [redacted]");
      assertStringIncludes(text, "warn [redacted]");
      assertStringIncludes(text, "console says [redacted]");
      assertStringIncludes(text, "env [redacted]");
      assertStringIncludes(text, "succeeded");
      assertEquals(text.includes(SECRET), false);
      assertEquals(text.includes(DEPLOY_TOKEN), false);
      assertEquals(text.includes("::add-mask::"), false);
    });
  }, { prefix: "zuke-registry-out-" });
});
