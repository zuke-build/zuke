// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { FileTasks, RuntimeTasks } from "../mod.ts";
import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertRejects } from "../../../tests/_assert.ts";
import {
  type DownloadFn,
  hostPlatform,
  type InstallPlatform,
  installRelease,
  type Platform,
} from "../src/install.ts";
import { operatingSystem } from "../src/host.ts";
import { sha256Hex } from "../src/internal.ts";
import { createTarGzip } from "../src/compression.ts";
import { makeZip, STORED } from "../../../tests/_zip.ts";
import { withTemp } from "../../../tests/_temp.ts";
import { fixture, FLUTTER_TAR_XZ } from "../../../tests/_xz.ts";

/**
 * The suffix `installRelease` adds to the installed filename for the host
 * platform. Tests that install for the default (host) platform must expect it,
 * since the Windows runner names the binary `<tool>.exe`.
 */
const EXE = RuntimeTasks.os() === "windows" ? ".exe" : "";

/** A download seam that writes fixed bytes to `dest`, recording the URL it saw. */
function fakeDownload(
  body: Uint8Array | string,
  seen: { url?: string } = {},
): DownloadFn {
  const bytes = typeof body === "string"
    ? new TextEncoder().encode(body)
    : body;
  return async (url, dest) => {
    seen.url = url;
    await FileTasks.writeBytes(String(dest), bytes);
  };
}

test("hostPlatform reports a normalised os and labels the os/arch", () => {
  const p = hostPlatform();
  assertEquals(p.os, operatingSystem()); // "macos", not "darwin"
  assertEquals(p.arch, RuntimeTasks.arch());
  // A label with no alias falls back to the value itself…
  assertEquals(p.osLabel(), operatingSystem());
  assertEquals(p.archLabel(), RuntimeTasks.arch());
  // …and an alias for the current os/arch is applied.
  assertEquals(p.osLabel({ [operatingSystem()]: "mapped" }), "mapped");
  assertEquals(p.archLabel({ [RuntimeTasks.arch()]: "mapped" }), "mapped");
});

test("the url callback receives a normalised, labelled Platform", async () => {
  const dir = await FileTasks.makeTempDirectory();
  const seen: { url?: string } = {};
  try {
    // A foreign platform so the labels are deterministic regardless of host.
    const bin = await installRelease({
      name: "labelled",
      destDir: dir,
      platform: { os: "macos", arch: "aarch64" },
      // macOS-as-"darwin" is a common tool convention; arch remaps too.
      url: (p) =>
        `https://example.com/${p.osLabel({ macos: "darwin" })}-${
          p.archLabel({ aarch64: "arm64" })
        }`,
      download: fakeDownload("x", seen),
    });
    assertEquals(seen.url, "https://example.com/darwin-arm64");
    assertEquals(bin.name, "labelled"); // macos → no .exe
  } finally {
    await FileTasks.remove(dir, { recursive: true });
  }
});

test("installRelease (raw) downloads the binary and returns its path", async () => {
  await withTemp(async (dir) => {
    const seen: { url?: string } = {};
    const bin = await installRelease({
      name: "mytool",
      destDir: dir,
      url: ({ os, arch }) => `https://example.com/mytool-${os}-${arch}`,
      download: fakeDownload("#!/bin/sh\necho hi\n", seen),
    });
    assertEquals(bin.name, `mytool${EXE}`);
    // `bin.path` is normalised to forward slashes; the raw temp dir is not on
    // Windows, so assert the suffix rather than the full string.
    assertEquals(bin.path.endsWith(`/mytool${EXE}`), true);
    // The callback receives the normalised os (macos, not darwin).
    assertEquals(
      seen.url,
      `https://example.com/mytool-${operatingSystem()}-${RuntimeTasks.arch()}`,
    );
    const contents = new TextDecoder().decode(
      await FileTasks.readBytes(String(bin)),
    );
    assertEquals(contents.includes("echo hi"), true);
    if (RuntimeTasks.os() !== "windows") {
      const mode = (await FileTasks.stat(String(bin))).mode ?? 0;
      assertEquals(mode & 0o111, 0o111); // executable bits set
    }
  });
});

test("installRelease (raw) creates a missing destination directory", async () => {
  await withTemp(async (root) => {
    const dest = `${root}/nested/bin`;
    const bin = await installRelease({
      name: "tool",
      destDir: dest,
      url: () => "https://example.com/tool",
      download: fakeDownload("binary"),
    });
    assertEquals(bin.path.endsWith(`/nested/bin/tool${EXE}`), true);
    assertEquals((await FileTasks.stat(String(bin))).isFile, true);
  });
});

test("installRelease (raw) resolves a relative destDir against cwd", async () => {
  const root = await FileTasks.makeTempDirectory();
  const prev = RuntimeTasks.cwd();
  RuntimeTasks.chdir(root);
  try {
    const bin = await installRelease({
      name: "rel",
      destDir: "out/bin",
      url: () => "https://example.com/rel",
      download: fakeDownload("x"),
    });
    // The returned path is absolute (resolved against cwd) and the file is
    // really there. `bin.path` uses forward slashes on every platform.
    assertEquals(bin.path.endsWith(`/out/bin/rel${EXE}`), true);
    assertEquals(bin.path === "out/bin/rel", false); // not left relative
    assertEquals((await FileTasks.stat(String(bin))).isFile, true);
  } finally {
    RuntimeTasks.chdir(prev);
    await FileTasks.remove(root, { recursive: true });
  }
});

test("installRelease (tar.gz) unpacks and installs the inner binary", async () => {
  await withTemp(async (root) => {
    // Build a real .tar.gz containing bin/mytool, then serve it via the seam.
    await FileTasks.createDirectory(`${root}/pkg/bin`);
    await FileTasks.writeBytes(
      `${root}/pkg/bin/mytool`,
      new TextEncoder().encode("tarred-binary"),
    );
    const archive = `${root}/mytool.tar.gz`;
    await createTarGzip(["bin/mytool"], archive, { cwd: `${root}/pkg` });
    const bytes = await FileTasks.readBytes(archive);

    const dest = `${root}/install`;
    const bin = await installRelease({
      name: "mytool",
      destDir: dest,
      archive: "tar.gz",
      binaryPath: "bin/mytool",
      url: () => "https://example.com/mytool.tar.gz",
      download: fakeDownload(bytes),
    });
    assertEquals(bin.path.endsWith(`/mytool${EXE}`), true);
    const contents = new TextDecoder().decode(
      await FileTasks.readBytes(String(bin)),
    );
    assertEquals(contents, "tarred-binary");
  });
});

test("installRelease (tar.xz) unpacks and installs the inner binary", async () => {
  await withTemp(async (root) => {
    const bin = await installRelease({
      name: "flutter",
      destDir: `${root}/install`,
      archive: "tar.xz",
      binaryPath: "flutter/bin/flutter",
      url: () => "https://example.com/flutter.tar.xz",
      download: fakeDownload(fixture(FLUTTER_TAR_XZ)),
    });
    assertEquals(bin.path.endsWith(`/flutter${EXE}`), true);
    assertEquals(
      new TextDecoder().decode(await FileTasks.readBytes(String(bin))),
      "#!/bin/sh\necho flutter\n",
    );
  });
});

test("installRelease (tar.gz) defaults binaryPath to the tool name", async () => {
  await withTemp(async (root) => {
    await FileTasks.writeBytes(
      `${root}/flat`,
      new TextEncoder().encode("flat-binary"),
    );
    const archive = `${root}/flat.tar.gz`;
    await createTarGzip(["flat"], archive, { cwd: root });
    const bytes = await FileTasks.readBytes(archive);

    const dest = `${root}/install`;
    const bin = await installRelease({
      name: "flat",
      destDir: dest,
      archive: "tar.gz",
      url: () => "https://example.com/flat.tar.gz",
      download: fakeDownload(bytes),
    });
    const contents = new TextDecoder().decode(
      await FileTasks.readBytes(String(bin)),
    );
    assertEquals(contents, "flat-binary");
  });
});

test("installRelease resolves a per-platform archive and binaryPath", async () => {
  await withTemp(async (root) => {
    // The shape almost every Go/Rust release has: .zip on Windows carrying
    // `tool.exe`, .tar.gz elsewhere carrying `tool`. One declaration, both.
    const zipped = await makeZip([
      { name: "mytool.exe", data: new TextEncoder().encode("windows-binary") },
    ]);
    await FileTasks.writeBytes(
      `${root}/mytool`,
      new TextEncoder().encode("unix-binary"),
    );
    await createTarGzip(["mytool"], `${root}/mytool.tar.gz`, { cwd: root });
    const tarred = await FileTasks.readBytes(`${root}/mytool.tar.gz`);

    const seen: { url?: string } = {};
    const declare = (platform: InstallPlatform, body: Uint8Array) => ({
      name: "mytool",
      destDir: `${root}/install-${platform.os}`,
      platform,
      archive: (p: Platform) =>
        p.os === "windows" ? "zip" as const : "tar.gz" as const,
      binaryPath: (p: Platform) => p.os === "windows" ? "mytool.exe" : "mytool",
      url: (p: Platform) =>
        `https://example.com/mytool.${p.os === "windows" ? "zip" : "tar.gz"}`,
      download: fakeDownload(body, seen),
    });

    const win = await installRelease(
      declare({ os: "windows", arch: "x86_64" }, zipped),
    );
    assertEquals(seen.url, "https://example.com/mytool.zip");
    assertEquals(win.path.endsWith("/mytool.exe"), true);
    assertEquals(
      new TextDecoder().decode(await FileTasks.readBytes(String(win))),
      "windows-binary",
    );

    const nix = await installRelease(
      declare({ os: "linux", arch: "x86_64" }, tarred),
    );
    assertEquals(seen.url, "https://example.com/mytool.tar.gz");
    assertEquals(nix.path.endsWith("/mytool"), true);
    assertEquals(
      new TextDecoder().decode(await FileTasks.readBytes(String(nix))),
      "unix-binary",
    );
  });
});

test("installRelease (zip) unpacks and installs the inner binary", async () => {
  await withTemp(async (root) => {
    // A zip carrying bin/dprint (dprint et al. ship zip-only), served via the seam.
    const bytes = await makeZip([
      { name: "bin/dprint", data: new TextEncoder().encode("zipped-binary") },
    ]);
    const dest = `${root}/install`;
    const bin = await installRelease({
      name: "dprint",
      destDir: dest,
      archive: "zip",
      binaryPath: "bin/dprint",
      url: () => "https://example.com/dprint.zip",
      download: fakeDownload(bytes),
    });
    assertEquals(bin.path.endsWith(`/dprint${EXE}`), true);
    const contents = new TextDecoder().decode(
      await FileTasks.readBytes(String(bin)),
    );
    assertEquals(contents, "zipped-binary");
  });
});

test("installRelease (zip) defaults binaryPath to the tool name and verifies a checksum", async () => {
  await withTemp(async (root) => {
    const bytes = await makeZip([
      {
        name: "flat",
        data: new TextEncoder().encode("flat-zip"),
        method: STORED,
      },
    ]);
    const sha = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
    const checksum = Array.from(
      new Uint8Array(sha),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");

    const dest = `${root}/install`;
    const bin = await installRelease({
      name: "flat",
      destDir: dest,
      archive: "zip",
      checksum,
      url: () => "https://example.com/flat.zip",
      download: fakeDownload(bytes),
    });
    const contents = new TextDecoder().decode(
      await FileTasks.readBytes(String(bin)),
    );
    assertEquals(contents, "flat-zip");

    // A wrong checksum on the same archive fails, installing nothing new.
    await assertRejects(
      () =>
        installRelease({
          name: "flat",
          destDir: `${root}/install2`,
          archive: "zip",
          checksum: "0".repeat(64),
          url: () => "https://example.com/flat.zip",
          download: fakeDownload(bytes),
        }),
      Error,
      "checksum mismatch",
    );
  });
});

test("installRelease (windows) appends .exe and skips chmod", async () => {
  await withTemp(async (dir) => {
    const windows: InstallPlatform = { os: "windows", arch: "x86_64" };
    const seen: { url?: string } = {};
    const bin = await installRelease({
      name: "myTool",
      destDir: dir,
      platform: windows,
      url: ({ os }) => `https://example.com/${os}/myTool.exe`,
      download: fakeDownload("MZ", seen),
    });
    assertEquals(bin.name, "myTool.exe");
    assertEquals(seen.url, "https://example.com/windows/myTool.exe");
  });
});

test("installRelease (windows) does not double a .exe suffix", async () => {
  await withTemp(async (dir) => {
    const bin = await installRelease({
      name: "already.exe",
      destDir: dir,
      platform: { os: "windows", arch: "aarch64" },
      url: () => "https://example.com/already.exe",
      download: fakeDownload("MZ"),
    });
    assertEquals(bin.name, "already.exe");
  });
});

test("installRelease cleans up its scratch dir even when extraction fails", async () => {
  await withTemp(async (root) => {
    const dest = `${root}/install`;
    // Serve non-tar bytes so gunzip/untar throws; the scratch dir must still go.
    await assertRejects(() =>
      installRelease({
        name: "broken",
        destDir: dest,
        archive: "tar.gz",
        url: () => "https://example.com/broken.tar.gz",
        download: fakeDownload("not a gzip stream"),
      })
    );
  });
});

/** Whether a path exists on disk. */
async function exists(path: string): Promise<boolean> {
  try {
    await FileTasks.lstat(path);
    return true;
  } catch (error) {
    if (FileTasks.isNotFound(error)) return false;
    throw error;
  }
}

test("installRelease verifies a matching checksum and records a marker", async () => {
  await withTemp(async (dir) => {
    const body = "#!/bin/sh\necho hi\n";
    const bin = await installRelease({
      name: "verified",
      destDir: dir,
      url: () => "https://example.com/verified",
      download: fakeDownload(body),
      checksum: await sha256Hex(body),
    });
    assertEquals(await exists(String(bin)), true);
    assertEquals(await exists(`${String(bin)}.install.json`), true); // marker written
  });
});

test("installRelease rejects a checksum mismatch and installs nothing", async () => {
  await withTemp(async (dir) => {
    const error = await assertRejects(() =>
      installRelease({
        name: "tampered",
        destDir: dir,
        url: () => "https://example.com/tampered",
        download: fakeDownload("real bytes"),
        checksum: "0".repeat(64), // definitely wrong
      })
    );
    assertEquals(error.message.includes("checksum mismatch"), true);
    assertEquals(await exists(`${dir}/tampered${EXE}`), false); // no unverified binary left behind
  });
});

test("installRelease reuses a cached install without downloading again", async () => {
  await withTemp(async (dir) => {
    const body = "binary";
    let calls = 0;
    const counting: DownloadFn = async (_url, dest) => {
      calls++;
      await FileTasks.writeBytes(String(dest), new TextEncoder().encode(body));
    };
    const spec = {
      name: "cached",
      destDir: dir,
      url: () => "https://example.com/cached",
      download: counting,
      checksum: await sha256Hex(body),
    };
    const first = await installRelease(spec);
    const second = await installRelease(spec);
    assertEquals(calls, 1); // second call is a cache hit
    assertEquals(String(first), String(second));
  });
});

test("installRelease re-downloads when the cached binary was tampered with", async () => {
  await withTemp(async (dir) => {
    const body = "trusted-binary";
    let calls = 0;
    const counting: DownloadFn = async (_url, dest) => {
      calls++;
      await FileTasks.writeBytes(String(dest), new TextEncoder().encode(body));
    };
    const spec = {
      name: "guarded",
      destDir: dir,
      url: () => "https://example.com/guarded",
      download: counting,
      checksum: await sha256Hex(body),
    };
    const bin = await installRelease(spec);
    // Swap the installed binary while leaving the marker intact.
    await FileTasks.writeText(String(bin), "evil-binary");
    await installRelease(spec);
    assertEquals(calls, 2); // the on-disk binary no longer matches → re-fetched
    assertEquals(
      new TextDecoder().decode(await FileTasks.readBytes(String(bin))),
      body, // the trusted binary was restored
    );
  });
});

test("installRelease re-downloads a raw binary whose marker was swapped with it", async () => {
  await withTemp(async (dir) => {
    const body = "trusted-binary";
    let calls = 0;
    const counting: DownloadFn = async (_url, dest) => {
      calls++;
      await FileTasks.writeBytes(String(dest), new TextEncoder().encode(body));
    };
    const checksum = await sha256Hex(body);
    const spec = {
      name: "swapped",
      destDir: dir,
      url: () => "https://example.com/swapped",
      download: counting,
      checksum,
    };
    const bin = await installRelease(spec);
    // Whoever swaps the binary rewrites the marker to vouch for it too.
    await FileTasks.writeText(String(bin), "evil-binary");
    await FileTasks.writeText(
      `${bin}.install.json`,
      JSON.stringify({ checksum, binary: await sha256Hex("evil-binary") }),
    );
    await installRelease(spec);
    assertEquals(calls, 2); // the pinned checksum, not the marker, decides
    assertEquals(
      new TextDecoder().decode(await FileTasks.readBytes(String(bin))),
      body,
    );
  });
});

test("installRelease re-downloads when the cache marker is corrupt", async () => {
  await withTemp(async (dir) => {
    const body = "payload";
    let calls = 0;
    const counting: DownloadFn = async (_url, dest) => {
      calls++;
      await FileTasks.writeBytes(String(dest), new TextEncoder().encode(body));
    };
    const spec = {
      name: "corrupt",
      destDir: dir,
      url: () => "https://example.com/corrupt",
      download: counting,
      checksum: await sha256Hex(body),
    };
    const bin = await installRelease(spec);
    await FileTasks.writeText(`${String(bin)}.install.json`, "not json{"); // corrupt marker
    await installRelease(spec);
    assertEquals(calls, 2); // an unreadable marker is treated as a miss
  });
});

test("installRelease re-downloads when the pinned checksum changes", async () => {
  await withTemp(async (dir) => {
    let calls = 0;
    const versioned = (body: string): DownloadFn => async (_url, dest) => {
      calls++;
      await FileTasks.writeBytes(String(dest), new TextEncoder().encode(body));
    };
    await installRelease({
      name: "bump",
      destDir: dir,
      url: () => "u",
      download: versioned("v1"),
      checksum: await sha256Hex("v1"),
    });
    await installRelease({
      name: "bump",
      destDir: dir,
      url: () => "u",
      download: versioned("v2"),
      checksum: await sha256Hex("v2"), // different pin → not a cache hit
    });
    assertEquals(calls, 2);
    assertEquals(
      new TextDecoder().decode(await FileTasks.readBytes(`${dir}/bump${EXE}`)),
      "v2",
    );
  });
});

test("installRelease (tar.gz) verifies the archive checksum", async () => {
  const dir = await FileTasks.makeTempDirectory();
  const src = await FileTasks.makeTempDirectory();
  try {
    await FileTasks.writeText(`${src}/tool`, "#!/bin/sh\n");
    await createTarGzip(["tool"], `${src}/archive.tar.gz`, { cwd: src });
    const archive = await FileTasks.readBytes(`${src}/archive.tar.gz`);
    const download: DownloadFn = async (_url, dest) => {
      await FileTasks.writeBytes(String(dest), archive);
    };

    const bin = await installRelease({
      name: "tool",
      destDir: dir,
      archive: "tar.gz",
      url: () => "https://example.com/archive.tar.gz",
      download,
      checksum: await sha256Hex(archive),
    });
    assertEquals(await exists(String(bin)), true);

    const bad = await assertRejects(() =>
      installRelease({
        name: "tool2",
        destDir: dir,
        archive: "tar.gz",
        url: () => "https://example.com/archive.tar.gz",
        download,
        checksum: "1".repeat(64),
      })
    );
    assertEquals(bad.message.includes("checksum mismatch"), true);
  } finally {
    await FileTasks.remove(dir, { recursive: true });
    await FileTasks.remove(src, { recursive: true });
  }
});

test("installRelease resolves a per-platform checksum from the platform", async () => {
  await withTemp(async (dir) => {
    const body = "arm64-binary";
    const sum = await sha256Hex(body);
    let seen: Platform | undefined;
    const bin = await installRelease({
      name: "pinned",
      destDir: dir,
      platform: { os: "linux", arch: "aarch64" },
      url: ({ arch }) => `https://example.com/${arch}`,
      download: fakeDownload(body),
      checksum: (platform) => {
        seen = platform;
        return sum; // pinned for this platform
      },
    });
    assertEquals(seen?.os, "linux"); // resolver saw the platform
    assertEquals(seen?.arch, "aarch64");
    assertEquals(await exists(String(bin)), true); // resolved checksum verified + installed
  });
});

test("installRelease rejects a malformed checksum before downloading", async () => {
  await withTemp(async (dir) => {
    let downloaded = false;
    const err = await assertRejects(() =>
      installRelease({
        name: "bad",
        destDir: dir,
        url: () => "https://example.com/bad",
        download: async (_url, dest) => {
          downloaded = true;
          await FileTasks.writeBytes(String(dest), new Uint8Array());
        },
        checksum: "not-a-valid-sha256", // wrong length / non-hex
      })
    );
    assertEquals(err.message.includes("invalid checksum"), true);
    assertEquals(downloaded, false); // rejected before any network access
  });
});

test("installRelease reports a clear error when a resolver has no checksum for the platform", async () => {
  await withTemp(async (dir) => {
    const sums: Record<string, string> = {}; // this platform isn't mapped
    const err = await assertRejects(() =>
      installRelease({
        name: "unmapped",
        destDir: dir,
        platform: { os: "linux", arch: "x86_64" },
        url: () => "https://example.com/unmapped",
        download: fakeDownload("x"),
        checksum: ({ os, arch }) => sums[`${os}-${arch}`],
      })
    );
    assertEquals(err.message.includes("invalid checksum"), true);
    assertEquals(err.message.includes("linux/x86_64"), true); // names the platform
  });
});

/** The names in a directory, sorted. */
async function names(dir: string): Promise<string[]> {
  return (await FileTasks.readDirectory(dir)).map((e) => e.name).sort();
}

test("installRelease (raw) leaves nothing behind when the download is interrupted", async () => {
  await withTemp(async (dir) => {
    await assertRejects(() =>
      installRelease({
        name: "cut",
        destDir: dir,
        url: () => "https://example.com/cut",
        download: async (_url, dest) => {
          await FileTasks.writeBytes(String(dest), new Uint8Array(3));
          throw new Error("connection reset");
        },
      })
    );
    assertEquals(await names(dir), []);
  });
});

test("installRelease (tar.gz) leaves nothing behind when extraction is interrupted", async () => {
  await withTemp(async (dir) => {
    await assertRejects(() =>
      installRelease({
        name: "cut",
        destDir: dir,
        archive: "tar.gz",
        url: () => "https://example.com/cut.tar.gz",
        download: fakeDownload("not a gzip stream"),
      })
    );
    assertEquals(await names(dir), []);
  });
});

test("installRelease keeps a valid install that appears before the rename", async () => {
  await withTemp(async (dir) => {
    const body = "#!/bin/sh\necho hi\n";
    const checksum = await sha256Hex(body);
    const bin = await installRelease({
      name: "raced",
      destDir: dir,
      url: () => "https://example.com/raced",
      checksum,
      download: async (_url, dest) => {
        await FileTasks.writeText(String(dest), body);
        // Another process finishes the same install while this one downloads.
        await FileTasks.writeText(`${dir}/raced${EXE}`, body);
        await FileTasks.writeText(
          `${dir}/raced${EXE}.install.json`,
          JSON.stringify({ checksum, binary: checksum }),
        );
      },
    });
    assertEquals(await FileTasks.readText(String(bin)), body);
    assertEquals(await names(dir), [
      `raced${EXE}`,
      `raced${EXE}.install.json`,
    ]);
  });
});
