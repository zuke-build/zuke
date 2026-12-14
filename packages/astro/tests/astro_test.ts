// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertThrows,
} from "../../../tests/_assert.ts";
import { ToolNotFoundError } from "@zuke/core/tooling";
import {
  assertWrapperConformance,
  missingTool,
} from "@zuke/core/tooling/conformance";
import {
  AstroAddSettings,
  AstroBuildSettings,
  AstroCheckSettings,
  AstroDevSettings,
  AstroInfoSettings,
  AstroLogsSettings,
  AstroPreviewSettings,
  AstroStatusSettings,
  AstroStopSettings,
  AstroSyncSettings,
  AstroTasks,
} from "../src/astro.ts";

test("the default binary is astro", () => {
  assertEquals(new AstroDevSettings().argv()[0], "astro");
});

test("dev: bare, and every shared, common and serving flag in order", () => {
  assertEquals(new AstroDevSettings().argv().slice(1), ["dev"]);
  assertEquals(
    new AstroDevSettings()
      .root("site")
      .config("astro.config.mjs")
      .verbose()
      .silent()
      .site("https://example.com")
      .base("/docs")
      .mode("staging")
      .outDir("out")
      .force()
      .host("0.0.0.0")
      .port(4321)
      .open("/about")
      .allowedHosts("a.test", "b.test")
      .background()
      .json()
      .argv()
      .slice(1),
    [
      "dev",
      "--root",
      "site",
      "--config",
      "astro.config.mjs",
      "--verbose",
      "--silent",
      "--json",
      "--site",
      "https://example.com",
      "--base",
      "/docs",
      "--mode",
      "staging",
      "--outDir",
      "out",
      "--force",
      "--host",
      "0.0.0.0",
      "--port",
      "4321",
      "--open",
      "/about",
      "--allowed-hosts",
      "a.test,b.test",
      "--background",
    ],
  );
});

test("host and open take an optional value; allowAnyHost passes true", () => {
  assertEquals(
    new AstroDevSettings().host().open().allowAnyHost().argv().slice(1),
    ["dev", "--host", "--open", "--allowed-hosts", "true"],
  );
});

test("ignoreLock: passed alongside the other serving flags", () => {
  assertEquals(
    new AstroDevSettings().port(4322).ignoreLock().argv().slice(1),
    ["dev", "--port", "4322", "--ignore-lock"],
  );
});

test("ignoreLock: refused with background or force, which need the lock", () => {
  assertThrows(
    () => new AstroDevSettings().ignoreLock().background().argv(),
    Error,
    ".ignoreLock()",
  );
  assertThrows(
    () => new AstroPreviewSettings().force().ignoreLock().argv(),
    Error,
    ".ignoreLock()",
  );
});

test("preview: bare and with serving flags", () => {
  assertEquals(new AstroPreviewSettings().argv().slice(1), ["preview"]);
  assertEquals(
    new AstroPreviewSettings().port(4322).host("localhost").argv().slice(1),
    ["preview", "--host", "localhost", "--port", "4322"],
  );
});

test("build: bare and all options", () => {
  assertEquals(new AstroBuildSettings().argv().slice(1), ["build"]);
  assertEquals(
    new AstroBuildSettings()
      .mode("production")
      .outDir("dist")
      .devOutput()
      .timings()
      .argv()
      .slice(1),
    [
      "build",
      "--mode",
      "production",
      "--outDir",
      "dist",
      "--devOutput",
      "--timings",
    ],
  );
});

test("sync: bare and forced", () => {
  assertEquals(new AstroSyncSettings().argv().slice(1), ["sync"]);
  assertEquals(new AstroSyncSettings().force().argv().slice(1), [
    "sync",
    "--force",
  ]);
});

test("check: bare and all options", () => {
  assertEquals(new AstroCheckSettings().argv().slice(1), ["check"]);
  assertEquals(
    new AstroCheckSettings()
      .root("site")
      .watch()
      .tsconfig("tsconfig.app.json")
      .minimumFailingSeverity("warning")
      .minimumSeverity("error")
      .preserveWatchOutput()
      .noSync()
      .argv()
      .slice(1),
    [
      "check",
      "--root",
      "site",
      "--watch",
      "--tsconfig",
      "tsconfig.app.json",
      "--minimumFailingSeverity",
      "warning",
      "--minimumSeverity",
      "error",
      "--preserveWatchOutput",
      "--noSync",
    ],
  );
});

test("add: integrations accumulate as positionals before the flags", () => {
  assertEquals(
    new AstroAddSettings()
      .integrations("react")
      .integrations("@astrojs/tailwind", "mdx")
      .yes()
      .argv()
      .slice(1),
    ["add", "react", "@astrojs/tailwind", "mdx", "--yes"],
  );
});

test("add: refuses to build an argv with no integration", () => {
  assertThrows(
    () => new AstroAddSettings().yes().argv(),
    Error,
    ".integrations()",
  );
});

test("add: an interpolated integration stays one argv entry", () => {
  assertEquals(
    new AstroAddSettings().integrations("react; rm -rf /").argv().slice(1),
    ["add", "react; rm -rf /"],
  );
});

test("info: bare and copied", () => {
  assertEquals(new AstroInfoSettings().argv().slice(1), ["info"]);
  assertEquals(new AstroInfoSettings().copy().json().argv().slice(1), [
    "info",
    "--json",
    "--copy",
  ]);
});

test("stop, status and logs act on the dev server by default", () => {
  assertEquals(new AstroStopSettings().argv().slice(1), ["dev", "stop"]);
  assertEquals(new AstroStatusSettings().argv().slice(1), ["dev", "status"]);
  assertEquals(new AstroLogsSettings().argv().slice(1), ["dev", "logs"]);
});

test("stop, status and logs reach the preview server, with the shared flags", () => {
  assertEquals(
    new AstroStopSettings().server("preview").root("site").argv().slice(1),
    ["preview", "stop", "--root", "site"],
  );
  assertEquals(
    new AstroStatusSettings().server("preview").json().argv().slice(1),
    ["preview", "status", "--json"],
  );
  assertEquals(
    new AstroLogsSettings().server("preview").follow().argv().slice(1),
    ["preview", "logs", "--follow"],
  );
});

test("astro: resolves its binary from node_modules by default", async () => {
  await assertWrapperConformance(() => new AstroDevSettings(), "astro", {
    resolution: "node_modules",
  });
});

test("every AstroTasks function reaches execution", async () => {
  await assertRejects(() => AstroTasks.dev(missingTool), ToolNotFoundError);
  await assertRejects(() => AstroTasks.build(missingTool), ToolNotFoundError);
  await assertRejects(() => AstroTasks.preview(missingTool), ToolNotFoundError);
  await assertRejects(() => AstroTasks.check(missingTool), ToolNotFoundError);
  await assertRejects(() => AstroTasks.sync(missingTool), ToolNotFoundError);
  await assertRejects(
    () => AstroTasks.add((s) => missingTool(s.integrations("react"))),
    ToolNotFoundError,
  );
  await assertRejects(() => AstroTasks.info(missingTool), ToolNotFoundError);
  await assertRejects(() => AstroTasks.stop(missingTool), ToolNotFoundError);
  await assertRejects(() => AstroTasks.status(missingTool), ToolNotFoundError);
  await assertRejects(() => AstroTasks.logs(missingTool), ToolNotFoundError);
});
