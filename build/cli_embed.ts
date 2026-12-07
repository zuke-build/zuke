// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The record that ties every package the `zuke` binary embeds to a CLI
 * release.
 *
 * The binary embeds `@zuke/core`, `@zuke/engine` and every wrapper at the
 * versions of the commit it is built from (`build/cli_binary.ts`), but it is
 * only rebuilt when `@zuke/cli` is released, and release-please releases
 * `@zuke/cli` only for a commit that changes a file under `packages/cli/`.
 * So `packages/cli/embedded.sha256` holds a fingerprint of each embedded
 * package's shipped sources, and `cliEmbedCheck` fails the gate when one is
 * stale. A change to an embedded package therefore also changes a file of the
 * CLI, and the release PR that releases the package releases the CLI with it.
 *
 * The fingerprint leaves out what release-please would not release a package
 * for, or writes itself on a release PR: tests, the changelog, the README,
 * the npm manifest, the version module and `deno.json`'s `version`. A release
 * PR never makes it stale. The rest of `deno.json` is in it: its imports and
 * exports decide what the binary resolves. So are only the files a checkout
 * holds, never a dot-file or `node_modules`, so a stray `.DS_Store` or an
 * editor's swap file does not make it differ between machines.
 *
 * @module
 */

import { FileTasks, glob, sha256Hex } from "@zuke/core";
import { PACKAGES } from "./packages.ts";

/** The record, relative to the repository root. */
export const CLI_EMBED_RECORD = "packages/cli/embedded.sha256";

/** Every package the binary embeds: all of them but the CLI itself. */
export const EMBEDDED_PACKAGES: readonly string[] = PACKAGES.filter(
  (name) => name !== "cli",
);

/**
 * A package's files the fingerprint leaves out, relative to the package:
 * none of them is in the binary, or release-please rewrites it itself.
 */
const UNSHIPPED = new Set([
  "CHANGELOG.md",
  "README.md",
  "package.json",
  "src/version.ts",
]);

/** Whether a package-relative path is part of what the package ships. */
function shipped(path: string): boolean {
  const segments = path.split("/");
  return !UNSHIPPED.has(path) && segments[0] !== "tests" &&
    !segments.some((part) => part.startsWith(".") || part === "node_modules");
}

/** A decoder that refuses bytes that are not UTF-8, so nothing is hashed with loss. */
const UTF8 = new TextDecoder("utf-8", { fatal: true });

/**
 * What the fingerprint reads of a file: its text with LF line endings, and
 * for `deno.json` everything but the `version` a release PR rewrites. A file
 * that is not UTF-8 throws, naming it.
 */
async function fingerprinted(dir: string, relative: string): Promise<string> {
  const file = `${dir}/${relative}`;
  const bytes = await FileTasks.readBytes(file);
  let decoded: string;
  try {
    decoded = UTF8.decode(bytes);
  } catch (error) {
    throw new Error(
      `${file} is not UTF-8 text: the CLI embed fingerprint hashes text, ` +
        "so a binary file in a package would go unnoticed",
      { cause: error },
    );
  }
  const text = decoded.replaceAll("\r\n", "\n");
  if (relative !== "deno.json") return text;
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${file} is not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  }
  if (typeof manifest !== "object" || manifest === null) return text;
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(manifest).filter(([key]) => key !== "version"),
    ),
  );
}

/**
 * The fingerprint of one package under `root`: a SHA-256 over each shipped
 * file's path and content, in sorted order. Line endings are normalised, so
 * a Windows checkout that converted them fingerprints the same.
 */
export async function packageFingerprint(
  root: string,
  name: string,
): Promise<string> {
  const dir = `${root}/packages/${name}`;
  const files = (await glob("**/*", { cwd: dir }))
    .map((path) => path.replaceAll("\\", "/"))
    .filter(shipped)
    .sort();
  const lines: string[] = [];
  for (const path of files) {
    if (!(await FileTasks.stat(`${dir}/${path}`)).isFile) continue;
    const text = await fingerprinted(dir, path);
    lines.push(`${path} ${await sha256Hex(text)}`);
  }
  return await sha256Hex(lines.join("\n"));
}

/** Each package's fingerprint under `root`, in `packages` order. */
async function fingerprints(
  root: string,
  packages: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const name of packages) {
    out.set(name, await packageFingerprint(root, name));
  }
  return out;
}

/**
 * The record's text for these fingerprints, as {@link syncCliEmbed} writes
 * it: a `<fingerprint>  <package>` line each, the shape of a `SHA256SUMS`
 * file. A key-then-hash shape would read as a credential to a secret
 * scanner: `"openapi-ts": "<hex>"` is gitleaks' generic API key.
 */
function render(prints: ReadonlyMap<string, string>): string {
  return [...prints].map(([name, print]) => `${print}  ${name}\n`).join("");
}

/** The record's fingerprints by package, from its lines. */
function parseRecord(text: string): Map<string, string> {
  const held = new Map<string, string>();
  for (const line of text.split("\n")) {
    const at = line.indexOf("  ");
    if (at > 0) held.set(line.slice(at + 2), line.slice(0, at));
  }
  return held;
}

/** Write the record under `root`, returning its path. */
export async function syncCliEmbed(
  root = ".",
  packages: readonly string[] = EMBEDDED_PACKAGES,
): Promise<string> {
  const path = `${root}/${CLI_EMBED_RECORD}`;
  await FileTasks.writeText(path, render(await fingerprints(root, packages)));
  return path;
}

/**
 * What is stale in the record under `root`, as `<what> (<reason>)` lines;
 * empty when it is exactly what {@link syncCliEmbed} would write.
 */
export async function checkCliEmbed(
  root = ".",
  packages: readonly string[] = EMBEDDED_PACKAGES,
): Promise<string[]> {
  const path = `${root}/${CLI_EMBED_RECORD}`;
  if (!(await FileTasks.exists(path))) {
    return [`${CLI_EMBED_RECORD} (missing)`];
  }
  const text = (await FileTasks.readText(path)).replaceAll("\r\n", "\n");
  const prints = await fingerprints(root, packages);
  if (text === render(prints)) return [];
  const record = parseRecord(text);
  const stale: string[] = [];
  for (const [name, print] of prints) {
    const held = record.get(name);
    if (held === undefined) stale.push(`${name} (not recorded)`);
    else if (held !== print) stale.push(`${name} (changed)`);
  }
  return stale.length > 0
    ? stale
    : [`${CLI_EMBED_RECORD} (not as cliEmbedSync writes it)`];
}
