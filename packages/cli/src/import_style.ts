// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The note `zuke import` prints when the project formats or lints its code
 * with a tool of its own. The generated build file follows Zuke's layout, not
 * the project's, so the project's own `prettier --check .` or `eslint` flags it
 * on the first run. Import does not run the tool itself: that would execute
 * whatever the project installed while scaffolding, so it names the command
 * instead.
 *
 * @module
 */

import { isRecord, joinPath, type SetupHost } from "./setup.ts";

/** A formatter or linter, by the package that installs it, and how it fixes one file. */
const TOOLS: ReadonlyArray<
  { readonly pkg: string; readonly fix: (file: string) => string }
> = [
  { pkg: "prettier", fix: (file) => `npx prettier --write ${file}` },
  { pkg: "@biomejs/biome", fix: (file) => `npx biome check --write ${file}` },
  { pkg: "dprint", fix: (file) => `npx dprint fmt ${file}` },
  { pkg: "eslint", fix: (file) => `npx eslint --fix ${file}` },
  { pkg: "oxlint", fix: (file) => `npx oxlint --fix ${file}` },
];

/**
 * The note for `file`, the build file import just wrote into `dir`, or
 * `undefined` when the project's `package.json` declares none of the tools
 * above (or is missing or unreadable, which leaves nothing to say).
 */
export async function formatterNote(
  dir: string,
  file: string,
  host: SetupHost,
): Promise<string | undefined> {
  const path = joinPath(dir, "package.json");
  if (!(await host.exists(path)) || await host.isSymlink(path)) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await host.readText(path));
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const manifest = parsed;
  const declared = (field: string) => {
    const deps = manifest[field];
    return isRecord(deps) ? Object.keys(deps) : [];
  };
  const names = new Set([
    ...declared("dependencies"),
    ...declared("devDependencies"),
  ]);
  const fixes = TOOLS.filter((t) => names.has(t.pkg)).map((t) => t.fix(file));
  if (fixes.length === 0) return undefined;
  return `${file} is generated in Zuke's layout, not this project's style, ` +
    `so the project's own format and lint checks may flag it. Run ` +
    `${fixes.map((f) => `\`${f}\``).join(", then ")} before committing it ` +
    "(they load the project's own config and plugins, so only in a " +
    "repository you trust).";
}
