// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "../../../tests/_assert.ts";
import type { Architecture, OperatingSystem, Platform } from "@zuke/core";
import type { DenoHost } from "../src/deno_path.ts";
import { DENO_PIN, denoReleaseTag, type DenoTarget } from "../src/deno_pin.ts";
import { NODE_PIN } from "../src/node_pin.ts";
import {
  defaultRuntimeSetup,
  denoRelease,
  denoReleaseOptions,
  downloadWithRetries,
  nodeRelease,
  nodeTreeOptions,
  provisionDeno,
  provisionNode,
  provisionUv,
  type RuntimeSetup,
  uvReleaseOptions,
} from "../src/runtime_install.ts";
import { UV_PIN, type UvPlatform } from "../src/uv_pin.ts";
import { absolutePath, RuntimeTasks } from "@zuke/core";

/** A {@link Platform} for `os` and `arch`, as core builds one. */
function platform(os: OperatingSystem, arch: Architecture): Platform {
  return {
    os,
    arch,
    osLabel: (aliases) => aliases?.[os] ?? os,
    archLabel: (aliases) => aliases?.[arch] ?? arch,
  };
}

/** A {@link DenoHost} over `env`, on Windows when `windows`. */
function hostOf(env: Record<string, string>, windows = false): DenoHost {
  return {
    standalone: () => true,
    env: (name) => env[name],
    windows: () => windows,
  };
}

/** What a fake {@link RuntimeSetup} was asked, and how it answers. */
interface FakeSetup extends RuntimeSetup {
  questions: string[];
  notices: string[];
  nodeInstalls: string[];
  denoInstalls: string[];
  uvInstalls: string[];
}

function fakeSetup(interactive: boolean, yes: boolean): FakeSetup {
  const fake: FakeSetup = {
    questions: [],
    notices: [],
    nodeInstalls: [],
    denoInstalls: [],
    uvInstalls: [],
    interactive: () => interactive,
    confirm: (question) => {
      fake.questions.push(question);
      return yes;
    },
    notice: (line) => void fake.notices.push(line),
    installNode: (root) => {
      fake.nodeInstalls.push(root.path);
      return Promise.resolve();
    },
    installDeno: (bin) => {
      fake.denoInstalls.push(bin.path);
      return Promise.resolve();
    },
    installUv: (home) => {
      fake.uvInstalls.push(home.path);
      return Promise.resolve();
    },
  };
  return fake;
}

const NODE_CASES: Array<
  [
    OperatingSystem,
    Architecture,
    keyof typeof NODE_PIN.checksums,
    "tar.gz" | "zip",
  ]
> = [
  ["linux", "x86_64", "linux-x64", "tar.gz"],
  ["macos", "aarch64", "darwin-arm64", "tar.gz"],
  ["windows", "x86_64", "win-x64", "zip"],
];

test("nodeTreeOptions downloads the pinned nodejs.org archive and checks the pin's digest", () => {
  const root = absolutePath("/n/node");
  for (const [os, arch, dist, archive] of NODE_CASES) {
    const p = platform(os, arch);
    const options = nodeTreeOptions(root, p, nodeRelease(hostOf({}), p));
    assertEquals(options.name, `v${NODE_PIN.version}`);
    assertEquals(options.destDir, "/n/node");
    assertEquals(options.archive, archive);
    assertEquals(options.strip, 1);
    assertEquals(options.bins, [os === "windows" ? "node.exe" : "bin/node"]);
    assertEquals(options.checksum, NODE_PIN.checksums[dist]);
    assertEquals(
      options.url(p),
      `https://nodejs.org/dist/v${NODE_PIN.version}/node-v${NODE_PIN.version}-${dist}.${archive}`,
    );
  }
});

const DENO_CASES: Array<[OperatingSystem, Architecture, DenoTarget]> = [
  ["linux", "x86_64", "x86_64-unknown-linux-gnu"],
  ["macos", "aarch64", "aarch64-apple-darwin"],
  ["windows", "x86_64", "x86_64-pc-windows-msvc"],
];

test("denoReleaseOptions downloads the pinned release zip and checks the pin's digest", () => {
  const bin = absolutePath("/d/.deno/bin");
  for (const [os, arch, target] of DENO_CASES) {
    const p = platform(os, arch);
    const options = denoReleaseOptions(bin, p, denoRelease(hostOf({}), p));
    assertEquals(options.name, "deno");
    assertEquals(options.destDir, "/d/.deno/bin");
    assertEquals(options.archive, "zip");
    assertEquals(options.binaryPath, os === "windows" ? "deno.exe" : "deno");
    assertEquals(options.checksum, DENO_PIN.checksums[target]);
    assertEquals(
      options.url(p),
      `https://github.com/denoland/deno/releases/download/${
        denoReleaseTag(DENO_PIN)
      }/deno-${target}.zip`,
    );
  }
});

test("a platform with no pinned release is refused, naming it", () => {
  // @ts-expect-error: an architecture core does not name, to reach the guard
  const odd = platform("linux", "mips64");
  assertThrows(
    () => nodeRelease(hostOf({}), odd),
    Error,
    "no pinned Node release for linux-mips64",
  );
  assertThrows(
    () => denoRelease(hostOf({}), odd),
    Error,
    "no pinned Deno release for linux-mips64",
  );
});

const NOT_FOUND = new Error("not found");

const LINUX = platform("linux", "x86_64");

test("NODE_VERSION and DENO_VERSION name another release only with its checksum", () => {
  const sha = "a".repeat(64);
  assertEquals(
    nodeRelease(hostOf({ NODE_VERSION: "v27.1.2", NODE_SHA256: sha }), LINUX),
    { version: "27.1.2", checksum: sha },
  );
  assertEquals(
    denoRelease(hostOf({ DENO_VERSION: "2.9.0", DENO_SHA256: sha }), LINUX),
    { version: "v2.9.0", checksum: sha },
  );
  assertEquals(
    denoReleaseOptions(absolutePath("/d"), LINUX, {
      version: "v2.9.0",
      checksum: sha,
    }).url(LINUX),
    "https://github.com/denoland/deno/releases/download/v2.9.0/deno-x86_64-unknown-linux-gnu.zip",
  );
  // The pinned release keeps its pinned checksum, whatever else is set.
  assertEquals(
    nodeRelease(
      hostOf({ NODE_VERSION: NODE_PIN.version, NODE_SHA256: sha }),
      LINUX,
    ).checksum,
    NODE_PIN.checksums["linux-x64"],
  );
  assertThrows(
    () => nodeRelease(hostOf({ NODE_VERSION: "27.1.2" }), LINUX),
    Error,
    "Set NODE_SHA256",
  );
  assertThrows(
    () => denoRelease(hostOf({ DENO_VERSION: "2.9.0" }), LINUX),
    Error,
    "Set DENO_SHA256",
  );
  for (const bad of ["latest", "v2", "v2.9.0/../x"]) {
    assertThrows(
      () => denoRelease(hostOf({ DENO_VERSION: bad, DENO_SHA256: sha }), LINUX),
      Error,
      `DENO_VERSION=${bad}`,
    );
  }
});

test("a release override reaches the installer, and one with no checksum stops before asking", async () => {
  const setup = fakeSetup(true, true);
  const env = { ZUKE_NODE_HOME: "/opt/node", NODE_VERSION: "27.1.2" };
  await assertRejects(
    () => provisionNode(setup, hostOf(env))(NOT_FOUND),
    Error,
    "NODE_SHA256",
  );
  assertEquals(setup.questions, []);
  assertEquals(
    await provisionNode(
      setup,
      hostOf({ ...env, NODE_SHA256: "a".repeat(64) }),
    )(NOT_FOUND),
    "/opt/node/v27.1.2/bin/node",
  );
  assertStringIncludes(setup.questions[0], "Install Node 27.1.2 into");
});

test("downloadWithRetries waits 3, 6 and 9 seconds, says so, and throws the last failure", async () => {
  const run = async (failures: number) => {
    const notices: string[] = [];
    const waits: number[] = [];
    let calls = 0;
    const done = await downloadWithRetries(
      "https://x/y",
      "/d",
      (line) => notices.push(line),
      (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      () =>
        ++calls <= failures
          ? Promise.reject(new Error(`HTTP 50${calls}`))
          : Promise.resolve(),
    ).then(() => "ok", String);
    return { done, notices, waits };
  };
  assertEquals(await run(0), { done: "ok", notices: [], waits: [] });
  const twice = await run(2);
  assertEquals(twice.done, "ok");
  assertEquals(twice.waits, [3000, 6000]);
  assertStringIncludes(twice.notices[0], "attempt 1/4: HTTP 501");
  const always = await run(9);
  assertEquals(always.done, "Error: HTTP 504");
  assertEquals(always.waits, [3000, 6000, 9000]);
});

test("provisionNode asks on a terminal, installs on yes and returns the pinned node", async () => {
  const setup = fakeSetup(true, true);
  const path = await provisionNode(
    setup,
    hostOf({ ZUKE_NODE_HOME: "/opt/node" }),
  )(NOT_FOUND);
  assertEquals(path, `/opt/node/v${NODE_PIN.version}/bin/node`);
  assertEquals(setup.nodeInstalls, ["/opt/node"]);
  assertEquals(setup.questions.length, 1);
  assertStringIncludes(setup.questions[0], `Node ${NODE_PIN.version}`);
  assertEquals(setup.notices, []);
  assertStringIncludes(setup.questions[0], "or newer, which was not found");
  // On Windows the file is at the release's root.
  assertEquals(
    await provisionNode(
      setup,
      hostOf({ ZUKE_NODE_HOME: "C:/n" }, true),
    )(NOT_FOUND),
    `C:/n/v${NODE_PIN.version}/node.exe`,
  );
});

test("provisionNode throws the not-found error, installing nothing, when declined", async () => {
  const setup = fakeSetup(true, false);
  const error = await assertRejects(() =>
    provisionNode(setup, hostOf({ HOME: "/home/u" }))(
      NOT_FOUND,
    )
  );
  assertEquals(error, NOT_FOUND);
  assertEquals(setup.nodeInstalls, []);
});

test("provisionNode without a terminal says so on stderr, then installs", async () => {
  const setup = fakeSetup(false, false);
  const path = await provisionNode(
    setup,
    hostOf({ HOME: "/home/u" }),
  )(NOT_FOUND);
  assertEquals(path, `/home/u/.zuke/node/v${NODE_PIN.version}/bin/node`);
  assertEquals(setup.questions, []);
  assertEquals(setup.notices.length, 1);
  assertStringIncludes(setup.notices[0], `Node ${NODE_PIN.version}`);
  assertEquals(setup.nodeInstalls, ["/home/u/.zuke/node"]);
});

test("provisionNode and provisionDeno throw the not-found error when there is no home to install into", async () => {
  const setup = fakeSetup(false, true);
  assertEquals(
    await assertRejects(() => provisionNode(setup, hostOf({}))(NOT_FOUND)),
    NOT_FOUND,
  );
  assertEquals(
    await assertRejects(() => provisionDeno(setup, hostOf({}))(NOT_FOUND)),
    NOT_FOUND,
  );
  assertEquals([...setup.nodeInstalls, ...setup.denoInstalls], []);
});

test("provisionDeno installs into DENO_INSTALL/bin and returns the deno there", async () => {
  const setup = fakeSetup(true, true);
  assertEquals(
    await provisionDeno(setup, hostOf({ HOME: "/home/u" }))(NOT_FOUND),
    "/home/u/.deno/bin/deno",
  );
  assertEquals(setup.denoInstalls, ["/home/u/.deno/bin"]);
  assertStringIncludes(setup.questions[0], `Deno ${DENO_PIN.version}`);
  assertEquals(
    await provisionDeno(setup, hostOf({ DENO_INSTALL: "D:/dn" }, true))(
      NOT_FOUND,
    ),
    "D:/dn/bin/deno.exe",
  );
});

test("provisionDeno throws the not-found error when declined, and announces without a terminal", async () => {
  const declined = fakeSetup(true, false);
  assertEquals(
    await assertRejects(() =>
      provisionDeno(declined, hostOf({ HOME: "/home/u" }))(NOT_FOUND)
    ),
    NOT_FOUND,
  );
  assertEquals(declined.denoInstalls, []);
  const quiet = fakeSetup(false, false);
  await provisionDeno(quiet, hostOf({ HOME: "/home/u" }))(NOT_FOUND);
  assertEquals(quiet.questions, []);
  assertEquals(quiet.notices.length, 1);
  assertEquals(quiet.denoInstalls, ["/home/u/.deno/bin"]);
});

test("uvReleaseOptions takes the pinned PyPI wheel and the uv binary inside it", () => {
  const home = absolutePath("/h/.zuke/uv")(`v${UV_PIN.version}`);
  const linux = uvReleaseOptions(home, platform("linux", "x86_64"));
  assertEquals(linux.name, "uv");
  assertEquals(linux.destDir, home.path);
  assertEquals(linux.archive, "zip");
  assertEquals(
    linux.binaryPath,
    `uv-${UV_PIN.version}.data/scripts/uv`,
  );
  assertEquals(linux.checksum, UV_PIN.wheels["linux-x86_64"].sha256);
  assertEquals(
    linux.url(platform("linux", "x86_64")),
    UV_PIN.wheels["linux-x86_64"].url,
  );
  const windows = uvReleaseOptions(home, platform("windows", "aarch64"));
  assertEquals(
    windows.binaryPath,
    `uv-${UV_PIN.version}.data/scripts/uv.exe`,
  );
  assertEquals(windows.checksum, UV_PIN.wheels["windows-aarch64"].sha256);
  const mac = uvReleaseOptions(home, platform("macos", "aarch64"));
  assertEquals(mac.checksum, UV_PIN.wheels["macos-aarch64"].sha256);
});

test("the Linux uv pins are the wheels whose binary is static, so musl runs them too", () => {
  // musllinux wheels carry uv's static build; manylinux-only ones need glibc.
  const linuxes: UvPlatform[] = ["linux-x86_64", "linux-aarch64"];
  for (const linux of linuxes) {
    assertStringIncludes(UV_PIN.wheels[linux].url, "musllinux_1_1_");
  }
});

test("every pinned uv wheel is a PyPI wheel of the pinned version with a SHA-256", () => {
  for (const [name, wheel] of Object.entries(UV_PIN.wheels)) {
    assertEquals(
      wheel.url.startsWith("https://files.pythonhosted.org/packages/"),
      true,
      name,
    );
    assertStringIncludes(wheel.url, `/uv-${UV_PIN.version}-py3-none-`);
    assertEquals(wheel.url.endsWith(".whl"), true, name);
    assertEquals(/^[0-9a-f]{64}$/.test(wheel.sha256), true, name);
  }
});

test("provisionUv asks, installs into ZUKE_UV_HOME/v<pin> and returns the uv there", async () => {
  const setup = fakeSetup(true, true);
  const notFound = new Error("no uv");
  const installed = await provisionUv(
    setup,
    hostOf({ ZUKE_UV_HOME: "/opt/uv", HOME: "/home/u" }),
  )(notFound);
  assertEquals(installed, `/opt/uv/v${UV_PIN.version}/uv`);
  assertEquals(setup.uvInstalls, [`/opt/uv/v${UV_PIN.version}`]);
  assertEquals(setup.questions.length, 1);
  assertStringIncludes(setup.questions[0], `uv ${UV_PIN.version}`);
  const windows = await provisionUv(
    fakeSetup(false, false),
    hostOf({ USERPROFILE: "C:\\Users\\u" }, true),
  )(notFound);
  assertEquals(windows.endsWith("uv.exe"), true);
});

test("provisionUv throws the not-found error when declined or when there is no home", async () => {
  const notFound = new Error("no uv");
  const declined = fakeSetup(true, false);
  const error = await assertRejects(() =>
    provisionUv(declined, hostOf({ HOME: "/home/u" }))(notFound)
  );
  assertEquals(error, notFound);
  assertEquals(declined.uvInstalls, []);
  const homeless = fakeSetup(false, true);
  assertEquals(
    await assertRejects(() => provisionUv(homeless, hostOf({}))(notFound)),
    notFound,
  );
  assertEquals(homeless.uvInstalls, []);
});

test("the real setup asks through core's prompt, which says no without a terminal", () => {
  // The suite runs with stdin that is not a terminal (piped or closed), so
  // nothing is read and the answer is no, on Node as on Deno.
  if (RuntimeTasks.isTerminal("stdin")) return;
  assertEquals(defaultRuntimeSetup.interactive(), false);
  assertEquals(defaultRuntimeSetup.confirm("Install Node?"), false);
});

test("the real setup asks the terminal check and core's prompt, and returns the answer", () => {
  const realTerminal = RuntimeTasks.isTerminal;
  const realConfirm = RuntimeTasks.confirm;
  const asked: string[] = [];
  try {
    for (const answer of [true, false]) {
      RuntimeTasks.isTerminal = (stream) => stream !== "stderr";
      RuntimeTasks.confirm = (question) => {
        asked.push(question);
        return answer;
      };
      assertEquals(defaultRuntimeSetup.interactive(), true);
      assertEquals(defaultRuntimeSetup.confirm("Install Node 26?"), answer);
    }
    // Asked on stdout, so one sent to a file or a program is not asked on.
    for (const terminal of ["stdin", "stdout", undefined]) {
      RuntimeTasks.isTerminal = (stream) => stream === terminal;
      assertEquals(defaultRuntimeSetup.interactive(), false);
    }
  } finally {
    RuntimeTasks.isTerminal = realTerminal;
    RuntimeTasks.confirm = realConfirm;
  }
  assertEquals(asked, ["Install Node 26?", "Install Node 26?"]);
});
