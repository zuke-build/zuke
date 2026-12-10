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
import {
  Build,
  EnvTasks,
  FileTasks,
  parameter,
  RuntimeTasks,
  target,
} from "../../packages/core/mod.ts";
import { $ } from "../../packages/core/src/shell.ts";
import { withAmbientOutput } from "../../packages/core/src/ambient_output.ts";
import { registerCommand } from "../../packages/core/src/registry/register.ts";
import { FileSystemBuildRegistry } from "../../packages/core/src/registry/fs_registry.ts";
import { RegistryMcpServer } from "../../packages/core/src/mcp/registry_server.ts";
import { EVAL } from "../_eval.ts";
import { recorder } from "../_fakes.ts";
import { silence } from "../_console.ts";
import { withTemp } from "../_temp.ts";
import { withEnv } from "../_env.ts";
import { runCli } from "./_harness.ts";

/** The secret the fixtures resolve, which no masked output may carry. */
const SECRET = "s3cr3t-registry-key-0042";

/** A status script: it prints its last argument on stdout and on stderr. */
const STATUS =
  "console.log('key', process.argv.at(-1)); console.error('warn', process.argv.at(-1))";

class StatusBuild extends Build {
  token = parameter("Status API key").secret().from({
    resolve: () => Promise.resolve(SECRET),
  });
  status = target().readOnly().executes(async () => {
    await $`${RuntimeTasks.execPath()} ${EVAL} ${STATUS} ${
      this.token.value ?? ""
    }`;
    console.log(`console says ${this.token.value}`);
  });
}

/** Run `status` through `main()`, returning what its bodies printed. */
async function bodyOutput(args: string[]): Promise<string> {
  const stdout = recorder();
  const stderr = recorder();
  const result = await withAmbientOutput(
    { stdout, stderr },
    () => runCli(StatusBuild, ["status", ...args]),
  );
  assertEquals(result.code, 0, result.err);
  return stdout.text() + stderr.text();
}

test("--mask-output masks a CLI run's command and console output", async () => {
  const masked = await bodyOutput(["--mask-output"]);
  assertStringIncludes(masked, "key [redacted]");
  assertStringIncludes(masked, "warn [redacted]");
  assertStringIncludes(masked, "console says [redacted]");
  assertEquals(masked.includes(SECRET), false);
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
  const stdout = recorder();
  const stderr = recorder();
  const result = await withAmbientOutput(
    { stdout, stderr },
    () => runCli(FinishBuild, ["status", "--mask-output"]),
  );
  assertEquals(result.code, 1);
  const printed = stdout.text() + stderr.text() + result.out + result.err;
  assertStringIncludes(printed, "finish failed with [redacted]");
  assertEquals(printed.includes(SECRET), false);
});

test("under GitHub Actions --mask-output masks the add-mask directive too", async () => {
  // The output goes to a reader that must not see the secret — an MCP client,
  // for a registry run — so the directive naming it is masked like the rest.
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
  assertStringIncludes(masked, "::add-mask::[redacted]");
  assertEquals(masked.includes(SECRET), false);
});

/** The fixture build, run as a real process; imports core by URL. */
const FIXTURE = `
import { Build, parameter, run, RuntimeTasks, target } from ${
  JSON.stringify(new URL("../../packages/core/mod.ts", import.meta.url).href)
};
import { $ } from ${
  JSON.stringify(
    new URL("../../packages/core/src/shell.ts", import.meta.url).href,
  )
};

class StatusBuild extends Build {
  token = parameter("Status API key").secret().env("STATUS_KEY");
  status = target().readOnly().executes(async () => {
    await $\`\${RuntimeTasks.execPath()} ${EVAL} \${${
      JSON.stringify(STATUS)
    }} \${this.token.value ?? ""}\`;
    console.log(\`console says \${this.token.value}\`);
  });
}

await run(StatusBuild);
`;

/** The text and error flag of a `tools/call` reply. */
function callResult(reply: unknown): { text: string; isError: boolean } {
  const isRec = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const result = isRec(reply) ? reply.result : undefined;
  const content = isRec(result) ? result.content : undefined;
  const first = Array.isArray(content) ? content[0] : undefined;
  const text = isRec(first) && typeof first.text === "string" ? first.text : "";
  return { text, isError: isRec(result) && result.isError === true };
}

test("a registry run tool returns the spawned build's output masked", async () => {
  await withTemp(async (dir) => {
    const module = `${dir}/build.ts`;
    await FileTasks.writeText(module, FIXTURE);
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
    const previous = EnvTasks.get("STATUS_KEY");
    EnvTasks.set("STATUS_KEY", SECRET);
    try {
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
      assertStringIncludes(text, "succeeded");
      assertEquals(text.includes(SECRET), false);
    } finally {
      if (previous === undefined) EnvTasks.delete("STATUS_KEY");
      else EnvTasks.set("STATUS_KEY", previous);
    }
  }, { prefix: "zuke-registry-out-" });
});
