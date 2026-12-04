// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import { FakeHost } from "../../../tests/support/cli/_fakes.ts";
import { formatterNote } from "../src/import_style.ts";

test("formatterNote names each formatter and linter the project declares", async () => {
  const host = new FakeHost({
    "package.json": JSON.stringify({
      dependencies: { eslint: "^9" },
      devDependencies: { prettier: "^3", "@biomejs/biome": "^2" },
    }),
  });
  const note = await formatterNote(".", "build.ts", host) ?? "";
  assertStringIncludes(note, "build.ts is generated in Zuke's layout");
  // In the table's order: formatters first, then the linter's --fix.
  assertStringIncludes(
    note,
    "`npx prettier --write build.ts`, then `npx biome check --write build.ts`, " +
      "then `npx eslint --fix build.ts`",
  );
});

test("formatterNote also knows dprint and oxlint", async () => {
  const host = new FakeHost({
    "package.json": JSON.stringify({
      devDependencies: { dprint: "^0.50", oxlint: "^1" },
    }),
  });
  const note = await formatterNote(".", "zuke.ts", host) ?? "";
  assertStringIncludes(note, "`npx dprint fmt zuke.ts`");
  assertStringIncludes(note, "`npx oxlint --fix zuke.ts`");
});

test("formatterNote says nothing when there is nothing to say", async () => {
  // No package.json, none of the tools, or a package.json it cannot read.
  assertEquals(
    await formatterNote(".", "build.ts", new FakeHost({})),
    undefined,
  );
  for (
    const text of [
      JSON.stringify({ devDependencies: { typescript: "^7" } }),
      JSON.stringify({ devDependencies: ["prettier"] }),
      JSON.stringify(["prettier"]),
      "{ not json",
    ]
  ) {
    const host = new FakeHost({ "package.json": text });
    assertEquals(await formatterNote(".", "build.ts", host), undefined, text);
  }
});

test("formatterNote does not read a package.json that is a link", async () => {
  const host = new FakeHost({
    "package.json": JSON.stringify({ devDependencies: { prettier: "^3" } }),
  });
  host.symlinks.add("package.json");
  assertEquals(await formatterNote(".", "build.ts", host), undefined);
});
