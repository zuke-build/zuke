// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Tests for the CLI's embed record (`build/cli_embed.ts`): the fingerprint of
 * every package the `zuke` binary embeds, which makes a change to one of them
 * a change under `packages/cli/`, so release-please releases the CLI with it.
 *
 * @module
 */

import { FileTasks } from "@zuke/core";
import { test } from "./_testing.ts";
import { assertEquals, assertRejects } from "./_assert.ts";
import { withTemp } from "./_temp.ts";
import {
  checkCliEmbed,
  CLI_EMBED_RECORD,
  EMBEDDED_PACKAGES,
  packageFingerprint,
  syncCliEmbed,
} from "../build/cli_embed.ts";
import { PACKAGES } from "../build/packages.ts";

/** Write `files`, relative to `root`, creating their directories. */
async function write(
  root: string,
  files: Record<string, string>,
): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    const full = `${root}/${path}`;
    await FileTasks.createDirectory(full.slice(0, full.lastIndexOf("/")));
    await FileTasks.writeText(full, text);
  }
}

test("the committed record is current", async () => {
  assertEquals(await checkCliEmbed(), []);
});

test("every package but the CLI is embedded, in publish order", () => {
  assertEquals(EMBEDDED_PACKAGES, PACKAGES.filter((name) => name !== "cli"));
});

test("the fingerprint follows the shipped sources only", async () => {
  await withTemp(async (root) => {
    await write(root, {
      "packages/ai/mod.ts": "export {};\n",
      "packages/ai/src/review.ts": "export const a = 1;\n",
      "packages/ai/src/version.ts": 'export const VERSION = "1.0.0";\n',
      "packages/ai/tests/review_test.ts": "// a test\n",
      "packages/ai/deno.json":
        '{"name":"@zuke/ai","version":"1.0.0","exports":{".":"./mod.ts"}}\n',
      "packages/ai/package.json": "{}\n",
      "packages/ai/README.md": "# ai\n",
      "packages/ai/CHANGELOG.md": "# Changelog\n",
    });
    const before = await packageFingerprint(root, "ai");
    // What a release PR or a test-only change writes leaves it alone.
    await write(root, {
      "packages/ai/src/version.ts": 'export const VERSION = "1.1.0";\n',
      "packages/ai/tests/review_test.ts": "// another test\n",
      "packages/ai/deno.json":
        '{"name":"@zuke/ai","version":"1.1.0","exports":{".":"./mod.ts"}}\n',
      "packages/ai/package.json": '{"version":"1.1.0"}\n',
      "packages/ai/README.md": "# ai, reworded\n",
      "packages/ai/CHANGELOG.md": "# Changelog\n\n## 1.1.0\n",
    });
    assertEquals(await packageFingerprint(root, "ai"), before);
    // Nor does what one machine has and another lacks: a Finder or editor
    // dot-file, or an npm workspace's node_modules.
    await write(root, {
      "packages/ai/.DS_Store": "finder",
      "packages/ai/src/.review.ts.swp": "vim",
      "packages/ai/node_modules/x/index.js": "dep",
    });
    assertEquals(await packageFingerprint(root, "ai"), before);
    // A Windows checkout's line endings fingerprint the same.
    await write(root, {
      "packages/ai/src/review.ts": "export const a = 1;\r\n",
    });
    assertEquals(await packageFingerprint(root, "ai"), before);
    // A source change, a new file or a renamed one changes it.
    await write(root, {
      "packages/ai/src/review.ts": "export const a = 2;\n",
    });
    const edited = await packageFingerprint(root, "ai");
    assertEquals(edited !== before, true);
    await write(root, { "packages/ai/src/more/extra.ts": "export {};\n" });
    const added = await packageFingerprint(root, "ai");
    assertEquals(added !== edited, true);
    // So does a manifest change other than the version: its exports and
    // imports decide what the binary resolves.
    await write(root, {
      "packages/ai/deno.json":
        '{"name":"@zuke/ai","version":"1.1.0","exports":{".":"./mod.ts","./x":"./src/more/extra.ts"}}\n',
    });
    const exported = await packageFingerprint(root, "ai");
    assertEquals(exported !== added, true);
    await write(root, {
      "packages/ai/deno.json":
        '{"name":"@zuke/ai","version":"1.1.0","exports":{".":"./mod.ts","./x":"./src/more/extra.ts"},"imports":{"@zuke/core":"jsr:@zuke/core@^1.90.0"}}\n',
    });
    assertEquals(await packageFingerprint(root, "ai") !== exported, true);
  });
});

test("sync then check round-trips; each kind of drift is named", async () => {
  await withTemp(async (root) => {
    const packages = ["core", "ai"];
    await write(root, {
      "packages/core/mod.ts": "export {};\n",
      "packages/ai/mod.ts": "export {};\n",
    });
    assertEquals(await checkCliEmbed(root, packages), [
      `${CLI_EMBED_RECORD} (missing)`,
    ]);
    await FileTasks.createDirectory(`${root}/packages/cli`);
    assertEquals(
      await syncCliEmbed(root, packages),
      `${root}/${CLI_EMBED_RECORD}`,
    );
    assertEquals(await checkCliEmbed(root, packages), []);
    const record = `${root}/${CLI_EMBED_RECORD}`;
    const written = await FileTasks.readText(record);
    // CRLF from a Windows checkout is not drift.
    await FileTasks.writeText(record, written.replaceAll("\n", "\r\n"));
    assertEquals(await checkCliEmbed(root, packages), []);

    await write(root, { "packages/ai/mod.ts": "export const b = 1;\n" });
    assertEquals(await checkCliEmbed(root, packages), ["ai (changed)"]);
    assertEquals(await checkCliEmbed(root, [...packages, "gh"]), [
      "ai (changed)",
      "gh (not recorded)",
    ]);
    await syncCliEmbed(root, packages);

    // A package the binary no longer embeds, or a reformatted record.
    await FileTasks.writeText(
      record,
      `${await FileTasks.readText(record)}${"0".repeat(64)}  gone\n`,
    );
    assertEquals(await checkCliEmbed(root, packages), [
      `${CLI_EMBED_RECORD} (not as cliEmbedSync writes it)`,
    ]);
    await FileTasks.writeText(record, "not a record");
    assertEquals(await checkCliEmbed(root, packages), [
      "core (not recorded)",
      "ai (not recorded)",
    ]);
  });
});

test("a malformed deno.json is reported with its path", async () => {
  await withTemp(async (root) => {
    await write(root, { "packages/ai/deno.json": "{ not json" });
    const error = await assertRejects(
      () => packageFingerprint(root, "ai"),
      Error,
      `${root}/packages/ai/deno.json is not valid JSON`,
    );
    assertEquals(error.cause instanceof SyntaxError, true);
  });
});

test("a file that is not UTF-8 fails closed, naming it", async () => {
  await withTemp(async (root) => {
    await write(root, { "packages/ai/deno.json": "{}" });
    await FileTasks.writeBytes(
      `${root}/packages/ai/logo.png`,
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]),
    );
    const error = await assertRejects(
      () => packageFingerprint(root, "ai"),
      Error,
      `${root}/packages/ai/logo.png is not UTF-8 text`,
    );
    assertEquals(error.cause instanceof TypeError, true);
  });
});
