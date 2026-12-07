// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { type DownloadFn, FileTasks } from "@zuke/core";
import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertRejects } from "../../../tests/_assert.ts";
import { withTemp } from "../../../tests/_temp.ts";
import { CLAUDE_RELEASES_URL, ClaudeTasks } from "../mod.ts";

/** The bytes the fake download writes, and their SHA-256. */
const BINARY = "fake-claude";
const BINARY_SHA =
  "09f646457a1cc4a3bf50e5eba20c875ebd1047d3a2c1d9d023dca715b5127d4f";

const LINUX = { os: "linux", arch: "x86_64" } as const;

/** A downloader that records its URLs and writes {@link BINARY}. */
function fakeDownload(): {
  urls: string[];
  download: DownloadFn;
} {
  const urls: string[] = [];
  return {
    urls,
    download: async (url, dest) => {
      urls.push(url);
      await FileTasks.writeText(String(dest), BINARY);
    },
  };
}

test("install: a pinned checksum installs without fetching the manifest", async () => {
  await withTemp(async (dir) => {
    const fake = fakeDownload();
    const path = await ClaudeTasks.install((s) =>
      s.version("2.1.337").destDir(dir).platform(LINUX)
        .checksums({ "linux-x64": BINARY_SHA })
        .download(fake.download)
        .fetchManifest(() => Promise.reject(new Error("not fetched")))
    );
    assertEquals(String(path).endsWith("claude"), true);
    assertEquals(await FileTasks.readText(String(path)), BINARY);
    assertEquals(fake.urls, [
      `${CLAUDE_RELEASES_URL}/2.1.337/linux-x64/claude`,
    ]);
    // A second install with the same checksum is the cached one.
    await ClaudeTasks.install((s) =>
      s.version("2.1.337").destDir(dir).platform(LINUX)
        .checksums({ "linux-x64": BINARY_SHA })
        .download(fake.download)
    );
    assertEquals(fake.urls.length, 1);
  });
});

test("install: without a pin, the release manifest's checksum is used", async () => {
  await withTemp(async (dir) => {
    const fake = fakeDownload();
    const manifests: string[] = [];
    await ClaudeTasks.install((s) =>
      s.version("2.1.337").destDir(dir)
        .platform({ os: "macos", arch: "aarch64" })
        .download(fake.download)
        .fetchManifest((url) => {
          manifests.push(url);
          return Promise.resolve({
            platforms: { "darwin-arm64": { checksum: BINARY_SHA } },
          });
        })
    );
    assertEquals(manifests, [`${CLAUDE_RELEASES_URL}/2.1.337/manifest.json`]);
    assertEquals(fake.urls, [
      `${CLAUDE_RELEASES_URL}/2.1.337/darwin-arm64/claude`,
    ]);
  });
});

test("install: Windows gets claude.exe from the win32 build", async () => {
  await withTemp(async (dir) => {
    const fake = fakeDownload();
    const path = await ClaudeTasks.install((s) =>
      s.version("2.1.337").destDir(dir)
        .platform({ os: "windows", arch: "x86_64" })
        .checksums({ "win32-x64": BINARY_SHA })
        .download(fake.download)
    );
    assertEquals(String(path).endsWith("claude.exe"), true);
    assertEquals(fake.urls, [
      `${CLAUDE_RELEASES_URL}/2.1.337/win32-x64/claude.exe`,
    ]);
  });
});

test("install: a download that does not match the checksum is not installed", async () => {
  await withTemp(async (dir) => {
    const fake = fakeDownload();
    await assertRejects(() =>
      ClaudeTasks.install((s) =>
        s.version("2.1.337").destDir(dir).platform(LINUX)
          .checksums({ "linux-x64": "0".repeat(64) })
          .download(fake.download)
      )
    );
    assertEquals(await FileTasks.exists(`${dir}/claude`), false);
  });
});

test("install: no checksum for the platform, no install", async () => {
  const fake = fakeDownload();
  await assertRejects(
    () =>
      ClaudeTasks.install((s) =>
        s.version("2.1.337").platform(LINUX)
          .checksums({ "darwin-arm64": BINARY_SHA })
          .download(fake.download)
      ),
    Error,
    "no pinned SHA-256 for linux-x64",
  );
  await assertRejects(
    () =>
      ClaudeTasks.install((s) =>
        s.version("2.1.337").platform(LINUX)
          .checksums({ "linux-x64": "not-a-sha" })
          .download(fake.download)
      ),
    Error,
    "no pinned SHA-256 for linux-x64",
  );
  for (
    const manifest of [
      null,
      "text",
      {},
      { platforms: null },
      { platforms: {} },
      { platforms: { "linux-x64": null } },
      { platforms: { "linux-x64": {} } },
      { platforms: { "linux-x64": { checksum: "short" } } },
    ]
  ) {
    await assertRejects(
      () =>
        ClaudeTasks.install((s) =>
          s.version("2.1.337").platform(LINUX)
            .download(fake.download)
            .fetchManifest(() => Promise.resolve(manifest))
        ),
      Error,
      "the release manifest has no SHA-256 for linux-x64",
    );
  }
  assertEquals(fake.urls.length, 0);
});

test("install: only an exact version is installed", async () => {
  for (const bad of [undefined, "latest", "stable", "2.1", "2.1.337; rm"]) {
    await assertRejects(
      () => ClaudeTasks.install((s) => bad === undefined ? s : s.version(bad)),
      Error,
      "needs an exact .version(...)",
    );
  }
});
