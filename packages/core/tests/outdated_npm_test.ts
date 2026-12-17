// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { FileTasks, RuntimeTasks } from "../mod.ts";
import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "../../../tests/_assert.ts";
import {
  findOutdated,
  formatOutdated,
  runtimeEcosystem,
} from "../src/outdated.ts";
import {
  lockedNpmPackages,
  NPM_WORDING,
  npmLatest,
} from "../src/outdated_npm.ts";
import { updateOutdated } from "../src/outdated_update.ts";
import { withTemp } from "../../../tests/_temp.ts";

/** A `fetch` answering `<name>/latest` from a name → latest-version map. */
function npmFetch(
  latest: Record<string, string>,
  seen: string[] = [],
): typeof fetch {
  return (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    seen.push(url);
    const match = /^https:\/\/registry\.test\/(.+)\/latest$/.exec(url);
    const version = match === null ? undefined : latest[match[1]];
    if (version === undefined) {
      return Promise.resolve(new Response("not found", { status: 404 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ version })));
  };
}

/** A lockfile-version-3 `package-lock.json` for a root and its packages. */
function npmLock(
  root: Record<string, unknown>,
  packages: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    name: "app",
    lockfileVersion: 3,
    packages: { "": { name: "app", ...root }, ...packages },
  });
}

/** The registry the fixtures' `resolved` URLs point at. */
const NPMJS = "https://registry.npmjs.org";

test("lockedNpmPackages reads the dependencies package.json declares", () => {
  const text = npmLock(
    {
      dependencies: { "@zuke-build/core": "^1" },
      devDependencies: { typescript: "~7.0.0", yaml: "npm:@jsr/std__yaml@1" },
      optionalDependencies: { fsevents: "^2" },
      peerDependencies: { react: "^19" },
    },
    {
      "node_modules/@zuke-build/core": {
        version: "1.80.0",
        resolved: `${NPMJS}/@zuke-build/core/-/core-1.80.0.tgz`,
      },
      "node_modules/typescript": {
        version: "7.0.2",
        resolved: `${NPMJS}/typescript/-/typescript-7.0.2.tgz`,
      },
      // An alias is asked about under the package it really is.
      "node_modules/yaml": {
        name: "@jsr/std__yaml",
        version: "1.2.0",
        resolved: `${NPMJS}/@jsr/std__yaml/-/std__yaml-1.2.0.tgz`,
      },
      "node_modules/fsevents": {
        version: "2.3.3",
        resolved: `${NPMJS}/fsevents/-/fsevents-2.3.3.tgz`,
      },
      "node_modules/react": {
        version: "19.0.0",
        resolved: `${NPMJS}/react/-/react-19.0.0.tgz`,
      },
      // Transitive: not the project's own, so not reported.
      "node_modules/semver": { version: "7.0.0" },
    },
  );
  assertEquals(lockedNpmPackages(text, NPMJS), [
    {
      specifier: "@zuke-build/core@^1",
      name: "@zuke-build/core",
      resolved: "1.80.0",
    },
    {
      specifier: "typescript@~7.0.0",
      name: "typescript",
      resolved: "7.0.2",
    },
    {
      specifier: "yaml@npm:@jsr/std__yaml@1",
      name: "@jsr/std__yaml",
      resolved: "1.2.0",
    },
    {
      specifier: "fsevents@^2",
      name: "fsevents",
      resolved: "2.3.3",
    },
    {
      specifier: "react@^19",
      name: "react",
      resolved: "19.0.0",
    },
  ]);
});

test("lockedNpmPackages skips the project's own source and missing installs", () => {
  const text = npmLock(
    {
      dependencies: {
        "@app/lib": "*",
        local: "file:../local",
        missing: "^1",
        ok: "^1",
      },
    },
    {
      // npm records a workspace member or a file: directory with no version.
      "node_modules/@app/lib": { resolved: "packages/lib", link: true },
      "node_modules/local": { resolved: "../local", link: true },
      "node_modules/ok": { version: "1.0.0" },
    },
  );
  assertEquals(lockedNpmPackages(text, NPMJS).map((e) => e.name), ["ok"]);
});

test("lockedNpmPackages marks a dependency installed from elsewhere", () => {
  const text = npmLock(
    {
      dependencies: {
        lodash: "github:me/lodash#v1",
        tarball: "https://example.test/t.tgz",
        "@jsr/std__yaml": "^1",
      },
    },
    {
      "node_modules/lodash": {
        version: "1.0.0",
        resolved: "git+ssh://git@github.com/me/lodash.git#abc",
      },
      "node_modules/tarball": {
        version: "2.0.0",
        resolved: "https://example.test/t.tgz",
      },
      "node_modules/@jsr/std__yaml": {
        version: "1.2.0",
        resolved: "https://npm.jsr.io/~/11/@jsr/std__yaml/1.2.0.tgz",
      },
    },
  );
  assertEquals(
    lockedNpmPackages(text, NPMJS).map((e) => e.unreachable),
    [
      `installed from git+ssh://git@github.com/me/lodash.git#abc, not ${NPMJS}`,
      `installed from https://example.test/t.tgz, not ${NPMJS}`,
      `installed from https://npm.jsr.io/~/11/@jsr/std__yaml/1.2.0.tgz, not ${NPMJS}`,
    ],
  );
});

test("lockedNpmPackages never offers a package with no recorded source", () => {
  // npm omits `resolved` under omit-lockfile-registry-resolved. `.npmrc` may
  // then map the package's scope, or the whole project, to a private
  // registry, so the name must not be sent to the public one, scoped or not.
  const text = npmLock(
    { dependencies: { "@corp/internal": "^1", "corp-billing-sdk": "^1" } },
    {
      "node_modules/@corp/internal": { version: "1.0.0" },
      "node_modules/corp-billing-sdk": { version: "2.0.0" },
    },
  );
  const reason = "the lock records no source for it, so it may come from a " +
    "private registry";
  assertEquals(lockedNpmPackages(text, NPMJS), [
    {
      specifier: "@corp/internal@^1",
      name: "@corp/internal",
      resolved: "1.0.0",
      unreachable: reason,
    },
    {
      specifier: "corp-billing-sdk@^1",
      name: "corp-billing-sdk",
      resolved: "2.0.0",
      unreachable: reason,
    },
  ]);
});

test("lockedNpmPackages refuses a lock it cannot read, rather than reporting none", () => {
  assertThrows(
    () => lockedNpmPackages("{ not json", NPMJS),
    Error,
    "package-lock.json is not valid JSON",
  );
  // Lockfile version 1 (npm 6) has no `packages` map.
  for (
    const text of [
      "null",
      JSON.stringify({ lockfileVersion: 1, dependencies: {} }),
      JSON.stringify({ packages: [] }),
      JSON.stringify({ packages: {} }),
    ]
  ) {
    assertThrows(
      () => lockedNpmPackages(text, NPMJS),
      Error,
      "npm 7 or later",
    );
  }
  // A readable lock whose dependency field is not an object is read as empty.
  assertEquals(lockedNpmPackages(npmLock({ dependencies: "nope" }), NPMJS), []);
});

test("npmLatest reads the latest manifest's version, or says why not", async () => {
  const seen: string[] = [];
  assertEquals(
    await npmLatest(
      "https://registry.test",
      "@zuke-build/git",
      npmFetch({ "@zuke-build/git": "1.9.0" }, seen),
    ),
    "1.9.0",
  );
  // The scoped name keeps its slash.
  assertEquals(seen, ["https://registry.test/@zuke-build/git/latest"]);

  const missing = await npmLatest(
    "https://registry.test",
    "@private/x",
    npmFetch({}),
  );
  assertEquals(missing instanceof Error, true);

  const noVersion = await npmLatest(
    "https://registry.test",
    "x",
    () => Promise.resolve(new Response(JSON.stringify({ name: "x" }))),
  );
  assertEquals(
    noVersion instanceof Error ? noVersion.message : noVersion,
    "the registry's latest manifest carries no version",
  );

  const thrown = await npmLatest(
    "https://registry.test",
    "x",
    () => Promise.reject("offline"),
  );
  assertEquals(thrown instanceof Error ? thrown.message : thrown, "offline");
});

test("findOutdated reads package-lock.json for the npm ecosystem", async () => {
  const seen: string[] = [];
  await withTemp(async (dir) => {
    const lockPath = `${dir}/package-lock.json`;
    await FileTasks.writeText(
      lockPath,
      npmLock(
        {
          dependencies: { "@zuke-build/core": "^1", "@zuke-build/git": "^1" },
          devDependencies: { "@private/x": "^1", forked: "github:me/forked" },
        },
        {
          "node_modules/@zuke-build/core": {
            version: "1.80.0",
            resolved:
              "https://registry.test/@zuke-build/core/-/core-1.80.0.tgz",
          },
          "node_modules/forked": {
            version: "1.0.0",
            resolved: "git+ssh://git@github.com/me/forked.git#abc",
          },
          "node_modules/@zuke-build/git": {
            version: "1.9.0",
            resolved: "https://registry.test/@zuke-build/git/-/git-1.9.0.tgz",
          },
          "node_modules/@private/x": {
            version: "1.0.0",
            resolved: "https://registry.test/@private/x/-/x-1.0.0.tgz",
          },
        },
      ),
    );
    const report = await findOutdated({
      ecosystem: "npm",
      lockPath,
      registry: "https://registry.test",
      fetch: npmFetch(
        {
          "@zuke-build/core": "1.93.0",
          "@zuke-build/git": "1.9.0",
          // Present so a request for it would be answered, and so noticed.
          forked: "9.9.9",
        },
        seen,
      ),
    });
    assertEquals(report.wording, NPM_WORDING);
    assertEquals(report.behind, [{
      name: "@zuke-build/core",
      specifier: "@zuke-build/core@^1",
      resolved: "1.80.0",
      latest: "1.93.0",
    }]);
    assertEquals(report.unchecked.map((p) => [p.name, p.reason]), [
      ["@private/x", "HTTP 404 for https://registry.test/@private/x/latest"],
      [
        "forked",
        "installed from git+ssh://git@github.com/me/forked.git#abc, " +
        "not https://registry.test",
      ],
    ]);
    // A dependency from elsewhere is never compared with npm's namesake.
    assertEquals(seen.some((url) => url.includes("forked")), false);
  });
});

test("findOutdated fails on an npm lock it cannot read", async () => {
  await withTemp(async (dir) => {
    const lockPath = `${dir}/package-lock.json`;
    await FileTasks.writeText(
      lockPath,
      JSON.stringify({ lockfileVersion: 1, dependencies: {} }),
    );
    await assertRejects(
      () => findOutdated({ ecosystem: "npm", lockPath, fetch: npmFetch({}) }),
      Error,
      "npm 7 or later",
    );
  });
});

test("findOutdated names npm's lock and how to write it when it is missing", async () => {
  await withTemp(async (dir) => {
    const error = await assertRejects(() =>
      findOutdated({ ecosystem: "npm", lockPath: `${dir}/package-lock.json` })
    );
    assertStringIncludes(error.message, "package-lock.json");
    assertStringIncludes(error.message, "npm install");
    // A Node user is not sent to a Deno command.
    assertEquals(error.message.includes("deno"), false);
  });
});

test("findOutdated refuses --min-dep-age on npm before reading anything", async () => {
  const error = await assertRejects(() =>
    findOutdated({
      ecosystem: "npm",
      lockPath: "/nonexistent/package-lock.json",
      minDepAge: "0",
    })
  );
  assertStringIncludes(error.message, "--min-dep-age applies to JSR");
});

test("updateOutdated refuses npm and points at relock", async () => {
  const error = await assertRejects(() =>
    updateOutdated({
      ecosystem: "npm",
      lockPath: "/nonexistent/package-lock.json",
    })
  );
  assertStringIncludes(error.message, "zuke relock");
  assertStringIncludes(error.message, "package-lock.json");
});

test("formatOutdated words an npm report for package.json", () => {
  assertEquals(
    formatOutdated({ wording: NPM_WORDING, behind: [], unchecked: [] }),
    "Every dependency package.json declares is at its latest release.",
  );
  const one = formatOutdated({
    wording: NPM_WORDING,
    behind: [{
      name: "@zuke-build/core",
      specifier: "@zuke-build/core@^1",
      resolved: "1.80.0",
      latest: "1.93.0",
    }],
    unchecked: [],
  });
  assertStringIncludes(one, "@zuke-build/core  1.80.0  →  1.93.0");
  assertStringIncludes(one, "zuke relock");
  // `--update` is JSR-only, so an npm report does not offer it.
  assertEquals(one.includes("outdated --update"), false);
});

test("runtimeEcosystem follows the runtime the build runs on", () => {
  const facts = RuntimeTasks.facts();
  assertEquals(runtimeEcosystem(), facts.name === "deno" ? "jsr" : "npm");
});
