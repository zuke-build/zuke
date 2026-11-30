// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The engine's host mode, driven through the real CLI `main()`: a build the
 * scripted fake worker describes over the loopback socket runs on the
 * unmodified core engine, with every subprocess spawned by the engine.
 */

import { test } from "../_testing.ts";
import {
  Build,
  cicd,
  EnvTasks,
  FileSystemBuildRegistry,
  FileTasks,
  parameter,
  ProcessTasks,
  RuntimeTasks,
  target,
} from "../../packages/core/mod.ts";
import { McpServer } from "../../packages/core/src/mcp/server.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "../_assert.ts";
import { FakeGraphHost } from "../_fakes.ts";
import { embeddedTools } from "../../packages/engine/src/embedded.ts";
import { WorkerHost } from "../../packages/engine/src/host.ts";
import { hostedBuild } from "../../packages/engine/src/hosted.ts";
import { materialize } from "../../packages/engine/src/materialize.ts";
import { isRecord } from "../../packages/engine/src/protocol.ts";
import type { ToolResolver } from "../../packages/engine/src/tools.ts";
import {
  ambientEcho,
  type EchoSink,
} from "../../packages/core/src/ambient_echo.ts";
import { withEnv as withEnvs } from "../_env.ts";
import { runCli, withoutMaskDirectives, withStateDir } from "./_harness.ts";
import { EVAL } from "../_eval.ts";
import { WORKER_COMMAND } from "../_conformance.ts";

interface PlanTarget {
  name: string;
  description?: string;
  dependsOn?: string[];
  exec?: string[][];
  expectStdout?: string;
  barrier?: string;
  fail?: string;
  execAs?: string;
  condition?: boolean;
  condition_answer?: unknown;
  cacheKey?: boolean;
  cacheKey_answer?: unknown;
  calls?: Array<{ method: string; params: Record<string, unknown> }>;
  validateDuring?: boolean;
  settings?: unknown;
  validate_fail?: string;
  kind?: "target" | "service";
  ready?: boolean;
  readyTimeoutMs?: number;
  ready_answers?: boolean[];
  onCancel?: string;
  onFailure?: string;
  crash_exit?: number;
  hangup?: boolean;
  dryRunnable?: boolean;
}

/** Start the fake worker on `plan` and materialise its build. */
async function fake(
  targets: PlanTarget[],
  options: {
    badToken?: string;
    connectTimeoutMs?: number;
    manifest?: Record<string, unknown>;
    prewarm?: boolean;
    tools?: ToolResolver;
  } = {},
): Promise<{ host: WorkerHost; Remote: new () => Build }> {
  EnvTasks.set(
    "ZUKE_FAKE_PLAN",
    JSON.stringify({ name: "Fake", targets, ...options.manifest }),
  );
  if (options.badToken !== undefined) {
    EnvTasks.set("ZUKE_FAKE_BAD_TOKEN", options.badToken);
  } else EnvTasks.delete("ZUKE_FAKE_BAD_TOKEN");
  const host = await WorkerHost.start({
    command: WORKER_COMMAND,
    cwd: RuntimeTasks.cwd(),
    connectTimeoutMs: options.connectTimeoutMs,
    graceMs: 1_000,
    prewarm: options.prewarm,
    tools: options.tools,
  });
  return { host, Remote: materialize(await host.describe(), host) };
}

/** The fs module, as a child script reaches it on either runtime. */
const FS = 'process.getBuiltinModule("node:fs")';

/** An argv that runs `source` in a fresh process of the running runtime. */
function evalArgv(source: string): string[] {
  return [RuntimeTasks.execPath(), EVAL, source];
}

test("--list --json for a worker-described build matches its zuke.ts twin", async () => {
  class Twin extends Build {
    lint = target().description("lint it");
    test = target().description("test it").dependsOn(this.lint);
    default = target().description("all").dependsOn(this.test);
  }
  const { host, Remote } = await fake([
    { name: "lint", description: "lint it" },
    { name: "test", description: "test it", dependsOn: ["lint"] },
    { name: "default", description: "all", dependsOn: ["test"] },
  ]);
  try {
    const remote = await runCli(Remote, ["--list", "--json"]);
    const twin = await runCli(Twin, ["--list", "--json"]);
    assertEquals(remote.code, 0);
    assertEquals(remote.out, twin.out);
  } finally {
    await host.finish(0);
  }
});

test("the engine runs the graph, spawns each exec itself with the worker's env, and logs the worker's prints to stderr", async () => {
  await withStateDir(async (dir) => {
    const marker = `${dir}/marker`;
    const { host, Remote } = await fake([
      {
        name: "a",
        barrier: "pair",
        exec: [evalArgv("console.log(process.env.ZUKE_FAKE_ENV_MARK)")],
        expectStdout: "from-worker",
      },
      {
        name: "b",
        barrier: "pair",
        exec: [
          evalArgv(`${FS}.writeFileSync(${JSON.stringify(marker)}, "1")`),
        ],
      },
      { name: "all", dependsOn: ["a", "b"] },
    ]);
    try {
      const result = await runCli(Remote, ["all", "--parallel"]);
      assertEquals(result.code, 0, result.out + result.err);
      assertEquals(await FileTasks.readText(marker), "1");
      assertStringIncludes(result.err, "worker: call: target.run a");
      assertStringIncludes(result.out, "all succeeded");
    } finally {
      await host.finish(0);
    }
  });
});

test("a body that fails marks its target failed with the worker's message", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([
      { name: "boom", fail: "the worker said no" },
      { name: "after", dependsOn: ["boom"] },
    ]);
    try {
      const result = await runCli(Remote, ["after"]);
      assertEquals(result.code, 1);
      assertStringIncludes(result.out + result.err, "the worker said no");
    } finally {
      await host.finish(1);
    }
  });
});

test("a worker hook that throws fails the run with its message", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake(
      [{ name: "a" }],
      {
        manifest: { hooks: { onTargetStart: true }, failHook: "onTargetStart" },
      },
    );
    try {
      const result = await runCli(Remote, ["a"]);
      assertEquals(result.code, 1);
      assertStringIncludes(
        result.out + result.err,
        "the worker's onTargetStart threw",
      );
      assertEquals(result.err.includes("worker: call: target.run a"), false);
    } finally {
      await host.finish(1);
    }
  });
});

test("a condition answered with the wrong type is refused, naming the target", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([
      { name: "gated", condition: true, condition_answer: "yes" },
    ]);
    try {
      const gated = await runCli(Remote, ["gated"]);
      assertEquals(gated.code, 1);
      assertStringIncludes(
        gated.out + gated.err,
        'target.condition: "gated" must answer a boolean',
      );
      assertEquals(gated.err.includes("worker: call: target.run"), false);
    } finally {
      await host.finish(1);
    }
  });
});

test("a cache key answered with the wrong type is refused, naming the target", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([
      { name: "keyed", cacheKey: true, cacheKey_answer: 1 },
    ]);
    try {
      const keyed = await runCli(Remote, ["keyed"]);
      assertEquals(keyed.code, 1);
      assertStringIncludes(
        keyed.out + keyed.err,
        'target.cacheKey: "keyed" must answer a string',
      );
    } finally {
      await host.finish(1);
    }
  });
});

test("a registered secret is redacted from the summary the engine renders", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([{
      name: "leaky",
      calls: [
        { method: "secret.register", params: { value: "hunter2-secret" } },
        { method: "log", params: { line: "token is hunter2-secret" } },
        {
          method: "summary.report",
          params: { pairs: { Token: "hunter2-secret" } },
        },
      ],
    }]);
    try {
      const result = await runCli(Remote, ["leaky"]);
      assertEquals(result.code, 0, result.out + result.err);
      assertStringIncludes(result.out, "Token: [redacted]");
      // A log line goes through the run's redactor before the engine prints it.
      assertStringIncludes(result.out, "token is [redacted]");
      assertEquals(
        withoutMaskDirectives(result.out + result.err).includes(
          "hunter2-secret",
        ),
        false,
      );
    } finally {
      await host.finish(0);
    }
  });
});

test("a secret parameter and a registered secret never reach the log through a worker's log call or its own stdout", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([{
      name: "leaky",
      calls: [
        {
          method: "log",
          params: { line: "deploying with param-s3cr3t-value" },
        },
        { method: "secret.register", params: { value: "registered-s3cr3t" } },
        // The worker prints every answer on its own stdout: the state read
        // hands the registered value back for it to print.
        { method: "state.set", params: { patch: { k: "registered-s3cr3t" } } },
        { method: "state.get", params: {} },
      ],
    }], {
      manifest: {
        parameters: [{ name: "token", description: "token", secret: true }],
      },
    });
    try {
      const result = await runCli(Remote, [
        "leaky",
        "--token",
        "param-s3cr3t-value",
      ]);
      // Under Actions the raw values are add-masked on purpose; nowhere else.
      const all = withoutMaskDirectives(result.out + result.err);
      assertEquals(result.code, 0, all);
      // The worker printed the configure payload, carrying the parameter, and
      // the state it read back, carrying the registered value — both redacted.
      assertStringIncludes(result.err, "worker: configure:");
      assertStringIncludes(
        result.err,
        'worker: answer: state.get {"k":"[redacted]"}',
      );
      assertStringIncludes(result.out, "deploying with [redacted]");
      assertEquals(all.includes("param-s3cr3t-value"), false, all);
      assertEquals(all.includes("registered-s3cr3t"), false, all);
    } finally {
      await host.finish(0);
    }
  });
});

test("under GitHub Actions a secret a worker registers is add-masked once", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([{
      name: "leaky",
      calls: [
        { method: "secret.register", params: { value: "registered-s3cr3t" } },
        { method: "secret.register", params: { value: "registered-s3cr3t" } },
      ],
    }]);
    try {
      await withEnvs(
        { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: undefined },
        async () => {
          const result = await runCli(Remote, ["leaky"]);
          assertEquals(result.code, 0, result.out + result.err);
          const masks = result.out.split("\n").filter((l) =>
            l === "::add-mask::registered-s3cr3t"
          );
          assertEquals(masks.length, 1, result.out);
        },
      );
    } finally {
      await host.finish(0);
    }
  });
});

test("a body reads a settled dependency's outcome, null for an unknown target, and the outcomes map", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([
      { name: "dep" },
      {
        name: "asker",
        dependsOn: ["dep"],
        calls: [
          { method: "outcome.of", params: { of: "dep" } },
          { method: "outcome.of", params: { of: "ghost" } },
          { method: "outcomes", params: {} },
        ],
      },
    ]);
    try {
      const result = await runCli(Remote, ["asker"]);
      assertEquals(result.code, 0, result.out + result.err);
      const answers = result.err.split("\n").filter((l) =>
        l.includes("answer: outcome")
      );
      assertStringIncludes(answers[0] ?? "", '"status":"succeeded"');
      assertStringIncludes(answers[1] ?? "", "outcome.of null");
      assertStringIncludes(answers[2] ?? "", '"dep":{"status":"succeeded"');
    } finally {
      await host.finish(0);
    }
  });
});

test("a malformed context call is refused naming the field, and the body goes on", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([{
      name: "sloppy",
      calls: [
        { method: "state.set", params: { patch: "nope" } },
        { method: "summary.report", params: { pairs: { Count: true } } },
        { method: "secret.register", params: { value: "" } },
        { method: "outcome.of", params: {} },
      ],
    }]);
    try {
      const result = await runCli(Remote, ["sloppy"]);
      assertEquals(result.code, 0, result.out + result.err);
      assertStringIncludes(
        result.err,
        'answer: state.set error -32602 state.set: field "patch" must be an object',
      );
      assertStringIncludes(
        result.err,
        'field "pairs.Count" must be a string or a number',
      );
      assertStringIncludes(result.err, "value must not be empty");
      assertStringIncludes(result.err, 'outcome.of: missing field "of"');
    } finally {
      await host.finish(0);
    }
  });
});

test("a validateDuring check the worker fails ends the target with its message", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([{
      name: "slow",
      validateDuring: true,
      settings: { validateDuring: { every: "50ms", checks: ["disk", "mem"] } },
      validate_fail: "mem",
      exec: [evalArgv("await new Promise((r) => setTimeout(r, 5_000))")],
    }]);
    try {
      const result = await runCli(Remote, ["slow"]);
      assertEquals(result.code, 1);
      assertStringIncludes(
        result.out + result.err,
        "check mem found a problem",
      );
      assertStringIncludes(
        result.err,
        "worker: call: target.validate slow disk",
      );
    } finally {
      await host.finish(1);
    }
  });
});

test("a service's start phase execs through the engine, and a body-only call is refused by name", async () => {
  await withStateDir(async (dir) => {
    const marker = `${dir}/service-marker`;
    const { host, Remote } = await fake([
      {
        name: "db",
        kind: "service",
        exec: [
          evalArgv(`${FS}.writeFileSync(${JSON.stringify(marker)}, "up")`),
        ],
        calls: [{ method: "state.get", params: {} }],
      },
      { name: "test", dependsOn: ["db"] },
    ]);
    try {
      const result = await runCli(Remote, ["test"]);
      assertEquals(result.code, 0, result.out + result.err);
      assertEquals(await FileTasks.readText(marker), "up");
      assertStringIncludes(
        result.err,
        "answer: state.get error -32000 state.get: a service phase has no body",
      );
      assertStringIncludes(result.err, "worker: call: service.stop db h1");
    } finally {
      await host.finish(0);
    }
  });
});

test("a service whose probe never turns true fails the run with core's timeout", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([
      {
        name: "db",
        kind: "service",
        ready: true,
        readyTimeoutMs: 300,
        ready_answers: [false],
      },
      { name: "test", dependsOn: ["db"] },
    ]);
    try {
      const result = await runCli(Remote, ["test"]);
      assertEquals(result.code, 1);
      assertStringIncludes(
        result.out + result.err,
        'Service "db" was not ready within 300ms',
      );
      assertEquals(result.err.includes("worker: call: target.run test"), false);
    } finally {
      await host.finish(1);
    }
  });
});

test("a worker that dies mid-body fails the target with its exit code, and the compensation runs in a fresh worker", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([
      { name: "deploy", onCancel: "rollback" },
      {
        name: "verify",
        dependsOn: ["deploy"],
        onFailure: "cancel-run",
        crash_exit: 7,
      },
      { name: "rollback" },
    ]);
    try {
      const result = await runCli(Remote, ["verify"]);
      assertEquals(result.code, 1);
      assertStringIncludes(result.out + result.err, "exited with code 7");
      assertStringIncludes(result.err, "worker: call: target.run rollback");
      // The replacement greets and is configured again; the first worker's
      // greeting predates the run's capture.
      assertStringIncludes(result.err, "worker: fake worker started");
      assertEquals(
        result.err.split("worker: call: build.configure").length - 1,
        2,
      );
    } finally {
      await host.finish(1);
    }
  });
});

test("a replacement worker that describes a different build is refused", async () => {
  await withStateDir(async (dir) => {
    EnvTasks.set("ZUKE_FAKE_GENERATION_FILE", `${dir}/generation`);
    EnvTasks.set(
      "ZUKE_FAKE_RESPAWN_PLAN",
      JSON.stringify({
        name: "Fake",
        targets: [
          { name: "deploy" },
          { name: "verify" },
          { name: "rollback" },
          {
            name: "extra",
          },
        ],
      }),
    );
    try {
      const { host, Remote } = await fake([
        { name: "deploy", onCancel: "rollback" },
        {
          name: "verify",
          dependsOn: ["deploy"],
          onFailure: "cancel-run",
          crash_exit: 3,
        },
        { name: "rollback" },
      ]);
      try {
        const result = await runCli(Remote, ["verify"]);
        assertEquals(result.code, 1);
        assertStringIncludes(
          result.out + result.err,
          "described a different build",
        );
        assertEquals(result.err.includes("call: target.run rollback"), false);
      } finally {
        await host.finish(1);
      }
    } finally {
      EnvTasks.delete("ZUKE_FAKE_GENERATION_FILE");
      EnvTasks.delete("ZUKE_FAKE_RESPAWN_PLAN");
    }
  });
});

test("--dry-run never calls a body, so nothing is spawned", async () => {
  await withStateDir(async (dir) => {
    const marker = `${dir}/dry-marker`;
    const { host, Remote } = await fake([
      {
        name: "write",
        exec: [
          evalArgv(`${FS}.writeFileSync(${JSON.stringify(marker)}, "1")`),
        ],
      },
    ]);
    try {
      const result = await runCli(Remote, ["write", "--dry-run"]);
      assertEquals(result.code, 0, result.out + result.err);
      assertStringIncludes(result.out, "dry run");
      assertEquals(await FileTasks.exists(marker), false);
    } finally {
      await host.finish(0);
    }
  });
});

test("a cancel mid-exec kills the child, fails the body as cancelled, and ends the run", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([
      {
        name: "slow",
        exec: [evalArgv("await new Promise((r) => setTimeout(r, 30_000))")],
      },
    ]);
    const controller = new AbortController();
    const started = Date.now();
    try {
      setTimeout(() => controller.abort(), 500);
      const result = await runCli(Remote, ["slow"], {
        signal: controller.signal,
      });
      assertEquals(result.code !== 0, true, result.out + result.err);
      assertStringIncludes((result.out + result.err).toLowerCase(), "cancel");
      assertEquals(Date.now() - started < 20_000, true);
    } finally {
      await host.finish(1);
    }
  });
});

test("an exec attributed to a target with no running body is refused", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([
      { name: "x", execAs: "ghost", exec: [evalArgv("1")] },
    ]);
    try {
      assertEquals(host.sdk, "zuke-fake");
      const result = await runCli(Remote, ["x"]);
      assertEquals(result.code, 1);
      assertStringIncludes(
        result.out + result.err,
        'target "ghost" has no body running',
      );
    } finally {
      await host.finish(1);
    }
  });
});

test({
  name:
    "a worker that ignores SIGTERM is killed within the grace period on a failed start",
  ignore: RuntimeTasks.os() === "windows", // No SIGTERM listener there; kill is final.
  async fn() {
    const started = Date.now();
    await assertRejects(
      () =>
        WorkerHost.start({
          command: evalArgv(
            "process.on('SIGTERM', () => {}); " +
              "await new Promise((r) => setTimeout(r, 60_000))",
          ),
          cwd: RuntimeTasks.cwd(),
          connectTimeoutMs: 300,
          graceMs: 300,
        }),
      Error,
      "did not connect within 300ms",
    );
    assertEquals(Date.now() - started < 10_000, true);
  },
});

test("resolveProgram picks the executable for sdk.command's first word before the spawn", async () => {
  EnvTasks.set(
    "ZUKE_FAKE_PLAN",
    JSON.stringify({ name: "Fake", targets: [{ name: "x" }] }),
  );
  EnvTasks.delete("ZUKE_FAKE_BAD_TOKEN");
  const [program, ...rest] = WORKER_COMMAND;
  const asked: string[] = [];
  const host = await WorkerHost.start({
    // A word no machine has: only the resolver makes it one that can start.
    command: ["zuke-worker-word", ...rest],
    cwd: RuntimeTasks.cwd(),
    resolveProgram: (word) => {
      asked.push(word);
      return Promise.resolve(program);
    },
  });
  try {
    const manifest = await host.describe();
    assertEquals(manifest.name, "Fake");
    assertEquals(asked, ["zuke-worker-word"]);
  } finally {
    await host.finish(0);
  }
});

test("a resolveProgram that cannot find the program fails the start with its error", async () => {
  await assertRejects(
    () =>
      WorkerHost.start({
        command: ["uv", "run", "build.py"],
        cwd: RuntimeTasks.cwd(),
        resolveProgram: () => Promise.reject(new Error("no uv for this test")),
      }),
    Error,
    "no uv for this test",
  );
});

test("a worker that never connects, exits early, or greets with the wrong token, is reported and killed", async () => {
  await assertRejects(
    () =>
      WorkerHost.start({
        command: evalArgv("process.exit(3)"),
        cwd: RuntimeTasks.cwd(),
      }),
    Error,
    "exited with code 3 before connecting",
  );
  await assertRejects(
    () =>
      WorkerHost.start({
        command: evalArgv("await new Promise((r) => setTimeout(r, 60_000))"),
        cwd: RuntimeTasks.cwd(),
        connectTimeoutMs: 500,
      }),
    Error,
    "did not connect within 500ms",
  );
  await assertRejects(
    () => fake([{ name: "x" }], { badToken: "wrong" }),
    Error,
    "token mismatch",
  );
});

/** Run `fn` with the process cwd in a fresh temp dir, removed afterwards. */
async function inTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-engine-")
  );
  const prev = RuntimeTasks.cwd();
  RuntimeTasks.chdir(dir);
  try {
    return await fn(dir);
  } finally {
    RuntimeTasks.chdir(prev);
    await FileTasks.remove(dir, { recursive: true });
  }
}

/** Run `fn` with `name` set in the environment, restoring it afterwards. */
async function withEnv<T>(
  name: string,
  value: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = EnvTasks.get(name);
  EnvTasks.set(name, value);
  try {
    return await fn();
  } finally {
    if (prev === undefined) EnvTasks.delete(name);
    else EnvTasks.set(name, prev);
  }
}

test("graph, its HTML page and the completion script for a worker-described build match the twin's", async () => {
  class Twin extends Build {
    lint = target().description("lint it");
    test = target().description("test it").dependsOn(this.lint);
    default = target().description("all").dependsOn(this.test);
  }
  const { host, Remote } = await fake([
    { name: "lint", description: "lint it" },
    { name: "test", description: "test it", dependsOn: ["lint"] },
    { name: "default", description: "all", dependsOn: ["test"] },
  ], { manifest: { name: "Twin" } });
  try {
    for (
      const argv of [["graph"], ["completions", "print", "bash"], ["--help"]]
    ) {
      const remote = await runCli(Remote, argv);
      const twin = await runCli(Twin, argv);
      assertEquals(remote.code, 0, remote.err);
      assertEquals(remote.out, twin.out, argv.join(" "));
    }
    const page = async (B: new () => Build) => {
      const graphHost = new FakeGraphHost("/repo", ["/repo/zuke.json"]);
      const result = await runCli(B, ["graph", "--output=html", "--no-open"], {
        graphHost,
      });
      assertEquals(result.code, 0, result.err);
      return graphHost.files.get("/repo/.zuke/graph.html") ?? "";
    };
    const html = await page(Remote);
    assertStringIncludes(html, "<html");
    assertEquals(html, await page(Twin));
  } finally {
    await host.finish(0);
  }
});

test("generate-ci writes for a worker-described build the files its twin declares, byte for byte", async () => {
  const pin = (action: string) =>
    `${action}@0000000000000000000000000000000000000000`;
  const gate = {
    name: "Gate",
    triggers: { push: ["main"], pullRequest: ["main"] },
    permissions: { contents: "read", "pull-requests": "write" },
  };
  const matrix = { os: ["ubuntu-latest", "windows-latest"] };
  const publish = {
    jobs: [{ id: "publish", steps: [{ run: "./zuke publish" }] }],
  };
  class Twin extends Build {
    lint = target().description("lint it");
    test = target().description("test it").dependsOn(this.lint);
    gateWorkflow = cicd({
      pipeline: gate,
      invokes: [this.lint, {
        target: this.test,
        after: [this.lint],
        matrix,
        env: { CI: "1" },
      }],
      pins: pin,
    });
    release = cicd({ provider: "gitlab", pipeline: publish });
  }
  const paths = [".github/workflows/gate.yml", ".gitlab-ci.yml"];
  const generated = (B: new () => Build) =>
    inTempDir(async (dir) => {
      const result = await runCli(B, ["generate-ci"]);
      assertEquals(result.code, 0, result.out + result.err);
      return await Promise.all(
        paths.map((path) => FileTasks.readText(`${dir}/${path}`)),
      );
    });
  const { host, Remote } = await fake([
    { name: "lint", description: "lint it" },
    { name: "test", description: "test it", dependsOn: ["lint"] },
  ], {
    manifest: {
      ci: [
        {
          name: "gateWorkflow",
          pipeline: gate,
          invokes: ["lint", {
            target: "test",
            after: ["lint"],
            matrix,
            env: { CI: "1" },
          }],
          pins: Object.fromEntries(
            [
              "zuke-build/zuke",
              "step-security/harden-runner",
              "actions/checkout",
            ]
              .map((action) => [action, pin(action)]),
          ),
        },
        { name: "release", provider: "gitlab", pipeline: publish },
      ],
    },
  });
  try {
    const [workflow, pipeline] = await generated(Remote);
    assertStringIncludes(workflow, "windows-latest");
    assertStringIncludes(workflow, "./zuke test");
    assertStringIncludes(pipeline, "./zuke publish");
    assertEquals([workflow, pipeline], await generated(Twin));
  } finally {
    await host.finish(0);
  }
});

test("register writes for a worker-described build the descriptor its twin writes", async () => {
  class Twin extends Build {
    apiToken = parameter("api token").secret();
    lint = target().description("lint it");
    build = target().description("build it").dependsOn(this.lint);
  }
  const { host, Remote } = await fake([
    { name: "lint", description: "lint it" },
    { name: "build", description: "build it", dependsOn: ["lint"] },
  ], {
    manifest: {
      name: "Twin",
      parameters: [{
        name: "apiToken",
        description: "api token",
        secret: true,
      }],
    },
  });
  const registered = (B: new () => Build) =>
    inTempDir((dir) =>
      withEnv("ZUKE_REGISTRY_DIR", dir, async () => {
        const result = await runCli(B, ["register"]);
        assertEquals(result.code, 0, result.out + result.err);
        assertStringIncludes(result.out, 'Registered build "Twin"');
        const loaded = await new FileSystemBuildRegistry(dir).getBuild("Twin");
        if (loaded === null) throw new Error("not registered");
        // The timestamps and the temp cwd are the run's; the rest is the build's.
        const { createdAt: _c, updatedAt: _u, location, ...descriptor } =
          loaded.descriptor;
        assertEquals(location.kind, "module");
        return descriptor;
      })
    );
  try {
    const remote = await registered(Remote);
    assertEquals(remote.surface.targets.map((t) => t.name), ["lint", "build"]);
    assertEquals(remote.surface.parameters, []); // the secret stays out
    assertEquals(remote, await registered(Twin));
  } finally {
    await host.finish(0);
  }
});

test("an MCP server lists the twin's tools for a worker-described build, and every run it serves gets a worker", async () => {
  await withStateDir(async () => {
    class Twin extends Build {
      a = target().description("A").executes(() => {});
      b = target().description("B").dependsOn(this.a).executes(() => {});
    }
    const { Remote } = await fake([
      { name: "a", description: "A" },
      { name: "b", description: "B", dependsOn: ["a"] },
    ], { manifest: { name: "Twin" } });
    const tools = (B: new () => Build) =>
      new McpServer(new B(), { allowRun: true }).handleMessage({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      });
    assertEquals(
      JSON.stringify(await tools(Remote)),
      JSON.stringify(await tools(Twin)),
    );
    // The first run's `run.exit` ends the worker; the second run is served by
    // a fresh one, described and configured again, in the same server.
    const server = new McpServer(new Remote(), { allowRun: true });
    for (const id of [1, 2]) {
      const response = await server.handleMessage({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "run:b", arguments: {} },
      });
      const result = isRecord(response) ? response.result : undefined;
      const text = JSON.stringify(result);
      assertEquals(isRecord(result) && result.isError === true, false, text);
      assertStringIncludes(text, "b succeeded");
    }
  });
});

test("a replacement worker that cannot describe the build ends the run, naming why, and serves nothing", async () => {
  await withStateDir(async (dir) => {
    EnvTasks.set("ZUKE_FAKE_GENERATION_FILE", `${dir}/generation`);
    EnvTasks.set("ZUKE_FAKE_RESPAWN_PLAN", JSON.stringify({ name: 5 }));
    try {
      const { host, Remote } = await fake([
        { name: "deploy", onCancel: "rollback" },
        {
          name: "verify",
          dependsOn: ["deploy"],
          onFailure: "cancel-run",
          crash_exit: 3,
        },
        { name: "rollback" },
      ]);
      try {
        const result = await runCli(Remote, ["verify"]);
        assertEquals(result.code, 1);
        assertStringIncludes(
          result.out + result.err,
          'could not describe the build: manifest: field "name" must be a string',
        );
        assertEquals(result.err.includes("call: target.run rollback"), false);
      } finally {
        await host.finish(1);
      }
    } finally {
      EnvTasks.delete("ZUKE_FAKE_GENERATION_FILE");
      EnvTasks.delete("ZUKE_FAKE_RESPAWN_PLAN");
    }
  });
});

test("kill() ends one run's phases without poisoning the next run's service phases", async () => {
  await withStateDir(async (dir) => {
    const marker = `${dir}/service-marker`;
    const { host, Remote } = await fake([
      {
        name: "db",
        kind: "service",
        exec: [
          evalArgv(`${FS}.writeFileSync(${JSON.stringify(marker)}, "up")`),
        ],
      },
      { name: "test", dependsOn: ["db"] },
    ]);
    // The host outlives a kill, as it does in an MCP server: the next run gets
    // a fresh worker, and its service's exec a live signal.
    host.kill();
    const result = await runCli(Remote, ["test"]);
    assertEquals(result.code, 0, result.out + result.err);
    assertEquals(await FileTasks.readText(marker), "up");
    assertStringIncludes(result.err, "worker: call: service.stop db h1");
  });
});

test({
  name:
    "a worker that hangs up but keeps running is stopped before its replacement serves the compensation",
  ignore: RuntimeTasks.os() === "windows", // the fake records SIGTERM, which Windows has no listener for
  fn: async () => {
    await withStateDir(async (dir) => {
      const hangup = `${dir}/hangup`;
      EnvTasks.set("ZUKE_FAKE_HANGUP_FILE", hangup);
      try {
        const { host, Remote } = await fake([
          { name: "deploy", onCancel: "rollback" },
          {
            name: "verify",
            dependsOn: ["deploy"],
            onFailure: "cancel-run",
            hangup: true,
          },
          { name: "rollback" },
        ]);
        try {
          const result = await runCli(Remote, ["verify"]);
          assertEquals(result.code, 1);
          assertStringIncludes(result.err, "worker: call: target.run rollback");
          // The first worker was told to stop before the second one started.
          assertEquals(await FileTasks.readText(hangup), "terminated");
        } finally {
          await host.finish(1);
        }
      } finally {
        EnvTasks.delete("ZUKE_FAKE_HANGUP_FILE");
      }
    });
  },
});

/** How many workers `file` records as started, zero before the first. */
async function workersStarted(file: string): Promise<number> {
  return await FileTasks.readText(file).then(
    (t) => t.split("\n").filter((l) => l !== "").length,
    () => 0,
  );
}

test("a pre-warming host has the next worker up before the next run asks", async () => {
  await withStateDir(async (dir) => {
    const started = `${dir}/started`;
    EnvTasks.set("ZUKE_FAKE_STARTED_FILE", started);
    try {
      // `count` runs in the engine, inside the second run's body: at that
      // moment the only workers ever started must be the first and the
      // pre-warmed one, so a lazy spawn for the second run would show as a
      // third line and fail the body's expectation.
      const { host, Remote } = await fake([
        { name: "work" },
        {
          name: "count",
          exec: [
            evalArgv(
              `console.log(${FS}.readFileSync(${
                JSON.stringify(started)
              }, "utf8").trim().split("\\n").length)`,
            ),
          ],
          expectStdout: "2",
        },
      ], { prewarm: true });
      const first = await runCli(Remote, ["work"]);
      assertEquals(first.code, 0, first.err);
      const deadline = Date.now() + 10_000;
      while (await workersStarted(started) < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
      assertEquals(await workersStarted(started), 2);
      const second = await runCli(Remote, ["count"]);
      assertEquals(second.code, 0, second.err);
      await host.close();
    } finally {
      EnvTasks.delete("ZUKE_FAKE_STARTED_FILE");
    }
  });
});

test("a pre-warm that fails is the next run's to meet, not the finished run's", async () => {
  await withStateDir(async (dir) => {
    EnvTasks.set("ZUKE_FAKE_GENERATION_FILE", `${dir}/generation`);
    EnvTasks.set(
      "ZUKE_FAKE_RESPAWN_PLAN",
      JSON.stringify({ name: "Fake", targets: [{ name: "other" }] }),
    );
    try {
      const { host, Remote } = await fake([{ name: "work" }], {
        prewarm: true,
      });
      try {
        const first = await runCli(Remote, ["work"]);
        assertEquals(first.code, 0, first.err);
        // The next run spawns its own replacement and meets the refusal where
        // a run without pre-warming would: configuring its worker.
        await assertRejects(
          () => runCli(Remote, ["work"]),
          Error,
          "described a different build",
        );
      } finally {
        await host.close();
      }
    } finally {
      EnvTasks.delete("ZUKE_FAKE_GENERATION_FILE");
      EnvTasks.delete("ZUKE_FAKE_RESPAWN_PLAN");
    }
  });
});

const FAKE_TOOL =
  new URL("../support/engine/_fake_tool.ts", import.meta.url).href;

/** A worker call of the fake wrapper's task with `args`. */
function toolCall(
  task: string,
  args: unknown,
  overrides: Record<string, unknown> = {},
): { method: string; params: Record<string, unknown> } {
  return {
    method: "tool.call",
    params: {
      package: "fake",
      version: "1.0.0",
      tasks: "FakeTasks",
      task,
      args,
      ...overrides,
    },
  };
}

/** The fake wrapper, for any release asked. */
const fakeTools = (pkg: string, version: string) => {
  assertEquals([pkg, version], ["fake", "1.0.0"]);
  return import(FAKE_TOOL);
};

/** The `answer: tool.call` lines of a run, in order. */
function toolAnswers(err: string): string[] {
  return err.split("\n").filter((l) => l.includes("answer: tool.call"));
}

test("tool.call runs a wrapper's task with the worker's environment and directory under its settings", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([{
      name: "caller",
      calls: [
        toolCall("echo", [{
          configure: [
            ["prints", ["hi"]],
            ["printsEnv", [
              "ZUKE_FAKE_ENV_MARK",
            ]],
          ],
        }]),
        toolCall("echo", [{
          configure: [["printsEnv", ["ZUKE_ENGINE_TOKEN"]], ["printsCwd", []]],
        }]),
        toolCall("add", [2, 3]),
        toolCall("nothing", []),
        toolCall("tune", [{
          configure: [["level", [3]], ["reset", []], ["level", [5]]],
        }]),
        // A setter's argument of the configure form is a nested lambda.
        toolCall("echo", [{
          configure: [["tuned", [{ configure: [["level", [7]]] }]]],
        }]),
      ],
    }], { tools: fakeTools });
    try {
      const result = await runCli(Remote, ["caller"]);
      assertEquals(result.code, 0, result.out + result.err);
      const answers = toolAnswers(result.err);
      assertStringIncludes(answers[0] ?? "", '"stdout":"hi\\nfrom-worker\\n"');
      assertStringIncludes(
        answers[1] ?? "",
        `"stdout":"undefined\\n${
          JSON.stringify(RuntimeTasks.cwd()).slice(1, -1)
        }\\n"`,
      );
      assertStringIncludes(answers[2] ?? "", "answer: tool.call 5");
      assertStringIncludes(answers[3] ?? "", "answer: tool.call {}");
      assertStringIncludes(answers[4] ?? "", "answer: tool.call 5");
      assertStringIncludes(answers[5] ?? "", '"stdout":"7\\n"');
    } finally {
      await host.finish(0);
    }
  });
});

test("exec no longer hands a command the engine's own variables", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([{
      name: "peek",
      exec: [
        evalArgv(`console.log(String(process.env.ZUKE_ENGINE_TOKEN))`),
      ],
      expectStdout: "undefined",
    }], { tools: fakeTools });
    try {
      const result = await runCli(Remote, ["peek"]);
      assertEquals(result.code, 0, result.out + result.err);
    } finally {
      await host.finish(0);
    }
  });
});

test("a malformed or unknown tool.call is refused by name, and the body goes on", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([{
      name: "sloppy",
      calls: [
        toolCall("echo", [], { package: "Docker!" }),
        toolCall("echo", [], { version: "latest" }),
        toolCall("echo", [], { package: "nope" }),
        toolCall("echo", [], { tasks: "NotTasks" }),
        toolCall("missing", []),
        toolCall("echo", [{ configure: [["nope", []]] }]),
        toolCall("echo", [{ configure: [["run", []]] }]),
        toolCall("echo", [{ configure: ["prints"] }]),
        toolCall("echo", "not a list"),
        toolCall("echo", [{ configure: [["exits", [2]]] }]),
        toolCall("huge", []),
        toolCall("vast", []),
      ],
    }], {
      tools: (pkg, version) => {
        if (pkg !== "fake") {
          throw new Error(`no such release ${pkg}@${version}`);
        }
        return import(FAKE_TOOL);
      },
    });
    try {
      const result = await runCli(Remote, ["sloppy"]);
      assertEquals(result.code, 0, result.out + result.err);
      const answers = toolAnswers(result.err);
      const expected = [
        'field "package" must be a wrapper\'s name after @zuke/',
        'field "version" must be an exact release such as 1.4.0',
        "no @zuke/nope@1.0.0: no such release nope@1.0.0",
        '@zuke/fake@1.0.0 exports no "NotTasks"',
        '"FakeTasks" has no task "missing"',
        '"nope" is not a setter of the task\'s settings',
        '"run" is not a setter of the task\'s settings',
        "each configure entry must be a [setter, [arguments]] pair",
        'field "args" must be a list',
        "FakeTasks.echo: ",
        "the task's result is not JSON",
        "over the 16777216 one answer carries",
      ];
      assertEquals(answers.length, expected.length, result.err);
      expected.forEach((text, i) => {
        assertStringIncludes(answers[i] ?? "", "error");
        assertStringIncludes(answers[i] ?? "", text);
      });
      assertStringIncludes(answers[9] ?? "", "exit");
    } finally {
      await host.finish(0);
    }
  });
});

test("under --dry-run a dryRunnable body's tool.call echoes the command and spawns nothing", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([{
      name: "echoing",
      dryRunnable: true,
      calls: [
        toolCall("echo", [{ configure: [["prints", ["never printed"]]] }]),
      ],
    }], { tools: fakeTools });
    try {
      const result = await runCli(Remote, ["echoing", "--dry-run"]);
      assertEquals(result.code, 0, result.out + result.err);
      assertStringIncludes(toolAnswers(result.err)[0] ?? "", '"stdout":""');
      assertStringIncludes(result.out + result.err, "never printed");
    } finally {
      await host.finish(0);
    }
  });
});

test("a wrapper's module is imported outside the body's scope, so a dry run's echo cannot outlive it", async () => {
  await withStateDir(async () => {
    // Deno keeps the context a module was first imported in alive past the
    // import: resolved inside the body, a dry run's echo sink would reach every
    // later run in this process. The resolver must see no sink.
    const seen: Array<EchoSink | undefined> = [];
    const { host, Remote } = await fake([{
      name: "echoing",
      dryRunnable: true,
      calls: [toolCall("nothing", [])],
    }], {
      tools: () => {
        seen.push(ambientEcho());
        return import(FAKE_TOOL);
      },
    });
    try {
      const result = await runCli(Remote, ["echoing", "--dry-run"]);
      assertEquals(result.code, 0, result.out + result.err);
      assertEquals(seen, [undefined]);
    } finally {
      await host.finish(0);
    }
  });
});

test("a cancel mid-tool.call ends the wrapper's command, and the body as cancelled", async () => {
  await withStateDir(async () => {
    const { host, Remote } = await fake([{
      name: "slow",
      calls: [toolCall("echo", [{ configure: [["sleeps", [30_000]]] }])],
    }], { tools: fakeTools });
    const controller = new AbortController();
    const started = Date.now();
    try {
      setTimeout(() => controller.abort(), 500);
      const result = await runCli(Remote, ["slow"], {
        signal: controller.signal,
      });
      assertEquals(result.code !== 0, true, result.out + result.err);
      assertStringIncludes((result.out + result.err).toLowerCase(), "cancel");
      assertStringIncludes(
        result.err,
        "answer: tool.call error -32001 cancelled",
      );
      assertEquals(Date.now() - started < 20_000, true);
    } finally {
      await host.finish(1);
    }
  });
});

test({
  name: "the default resolver finds a workspace wrapper at its own version",
  denoOnly: "runs deno as a tool, through DenoTasks",
  fn: async () => {
    await withStateDir(async () => {
      const version: unknown = JSON.parse(
        await FileTasks.readText("packages/deno/deno.json"),
      );
      const denoVersion =
        isRecord(version) && typeof version.version === "string"
          ? version.version
          : "";
      const { host, Remote } = await fake([{
        name: "real",
        calls: [{
          method: "tool.call",
          params: {
            package: "deno",
            version: denoVersion,
            tasks: "DenoTasks",
            task: "eval",
            args: [{
              configure: [
                ["code", ["console.log(40 + 2)"]],
                ["toolPath", [RuntimeTasks.execPath()]],
              ],
            }],
          },
        }],
      }]);
      try {
        const result = await runCli(Remote, ["real"]);
        assertEquals(result.code, 0, result.out + result.err);
        assertStringIncludes(
          toolAnswers(result.err)[0] ?? "",
          '"stdout":"42\\n"',
        );
      } finally {
        await host.finish(0);
      }
    });
  },
});

test("hostedBuild runs the worker zuke.json names, serving tool.call from the releases a binary carries", async () => {
  await withStateDir(() =>
    inTempDir(async (dir) => {
      await FileTasks.writeText(
        `${dir}/zuke.json`,
        JSON.stringify({
          name: "Hosted",
          sdk: { command: WORKER_COMMAND },
          engine: "1.0.0",
        }),
      );
      EnvTasks.set(
        "ZUKE_FAKE_PLAN",
        JSON.stringify({
          name: "Hosted",
          targets: [{
            name: "caller",
            calls: [
              toolCall("add", [2, 3]),
              // Newer than the binary's release: refused, naming the fix.
              toolCall("add", [1, 1], { version: "1.1.0" }),
            ],
          }],
        }),
      );
      const Remote = await hostedBuild(
        embeddedTools({
          fake: { version: "1.0.0", load: () => import(FAKE_TOOL) },
        }),
      );
      const result = await runCli(Remote, ["caller"]);
      assertEquals(result.code, 0, result.out + result.err);
      assertStringIncludes(toolAnswers(result.err)[0] ?? "", "tool.call 5");
      assertStringIncludes(
        result.err,
        "this zuke carries @zuke/fake 1.0.0, which cannot serve 1.1.0",
      );
    })
  );
});

test("a worker program that does not exist rejects the start and leaves no listener open", async () => {
  // A listener left open keeps the event loop alive, so the leak shows as a
  // process that never exits after the error is caught.
  const script = `
    import { WorkerHost } from ${
      JSON.stringify(
        new URL("../../packages/engine/src/host.ts", import.meta.url).href,
      )
    };
    try {
      await WorkerHost.start({ command: ["zuke-no-such-program-xyz"], cwd: process.cwd() });
    } catch (error) {
      console.log("rejected:", error instanceof Error);
    }
  `;
  // A child that never exits is killed, and fails the test below.
  const { code, stdout } = await ProcessTasks.run(
    RuntimeTasks.execPath(),
    (s) =>
      s.args(EVAL, script).stdout("piped").stderr("piped")
        .signal(AbortSignal.timeout(15_000)),
  );
  assertEquals(new TextDecoder().decode(stdout).trim(), "rejected: true");
  assertEquals(code, 0);
});
