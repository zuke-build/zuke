// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { FileTasks } from "../mod.ts";
import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertRejects } from "../../../tests/_assert.ts";
import {
  findOutdated,
  formatOutdated,
  isBehind,
  JSR_WORDING,
  lockedJsrSpecifiers,
  minDepAgeCutoff,
} from "../src/outdated.ts";
import { withTemp } from "../../../tests/_temp.ts";

/** A `fetch` that answers `meta.json` from a name → latest-version map. */
function registryFetch(
  latest: Record<string, string>,
  seen: string[] = [],
): typeof fetch {
  return (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    seen.push(url);
    const match = /\/(@[^/]+\/[^/]+)\/meta\.json$/.exec(url);
    const name = match === null ? undefined : match[1];
    const version = name === undefined ? undefined : latest[name];
    if (version === undefined) {
      return Promise.resolve(new Response("not found", { status: 404 }));
    }
    return Promise.resolve(
      new Response(JSON.stringify({ scope: "x", latest: version })),
    );
  };
}

/** Write a lock file carrying `specifiers` and return its path. */
async function lockWith(
  dir: string,
  specifiers: Record<string, unknown>,
): Promise<string> {
  const path = `${dir}/deno.lock`;
  await FileTasks.writeText(
    path,
    JSON.stringify({ version: "5", specifiers }, null, 2),
  );
  return path;
}

test("lockedJsrSpecifiers reads the jsr entries and skips the rest", () => {
  const text = JSON.stringify({
    specifiers: {
      "jsr:@zuke/git@^1": "1.5.0",
      "jsr:@std/yaml@^1.2.0": "1.2.0",
      "npm:typescript@^5": "5.9.2",
    },
  });
  assertEquals(lockedJsrSpecifiers(text), [
    { specifier: "jsr:@zuke/git@^1", name: "@zuke/git", resolved: "1.5.0" },
    { specifier: "jsr:@std/yaml@^1.2.0", name: "@std/yaml", resolved: "1.2.0" },
  ]);
});

test("lockedJsrSpecifiers yields nothing for a lock it cannot read", () => {
  // Every shape that is not "an object with a specifiers object of strings":
  // an unreadable lock reports no packages rather than throwing, and the
  // caller distinguishes that from "all current" by the count.
  assertEquals(lockedJsrSpecifiers("{ not json"), []);
  assertEquals(lockedJsrSpecifiers("null"), []);
  assertEquals(lockedJsrSpecifiers("[]").length, 0);
  assertEquals(lockedJsrSpecifiers(JSON.stringify({})), []);
  assertEquals(
    lockedJsrSpecifiers(JSON.stringify({ specifiers: "nope" })),
    [],
  );
  assertEquals(
    lockedJsrSpecifiers(JSON.stringify({ specifiers: { "jsr:@a/b@^1": 3 } })),
    [],
  );
  // A bare (unscoped) jsr specifier is not a package JSR can be asked about.
  assertEquals(
    lockedJsrSpecifiers(JSON.stringify({ specifiers: { "jsr:nope@^1": "1" } })),
    [],
  );
});

test("lockedJsrSpecifiers keeps a specifier written without a range", () => {
  assertEquals(
    lockedJsrSpecifiers(
      JSON.stringify({ specifiers: { "jsr:@zuke/git": "1.5.0" } }),
    ),
    [{ specifier: "jsr:@zuke/git", name: "@zuke/git", resolved: "1.5.0" }],
  );
});

test("isBehind orders versions numerically, not lexically", () => {
  assertEquals(isBehind("1.9.0", "1.10.0"), true); // the string sort's mistake
  assertEquals(isBehind("1.10.0", "1.9.0"), false);
  assertEquals(isBehind("1.5.0", "1.11.0"), true);
  assertEquals(isBehind("1.2.3", "1.2.3"), false);
  assertEquals(isBehind("1.2.3", "2.0.0"), true);
  assertEquals(isBehind("2.0.0", "1.99.99"), false);
  assertEquals(isBehind("1.2.3", "1.2.4"), true);
});

test("isBehind puts a prerelease behind the release it precedes", () => {
  assertEquals(isBehind("1.2.0-rc.1", "1.2.0"), true);
  assertEquals(isBehind("1.2.0", "1.2.0-rc.1"), false);
  // Two prereleases of the same core cannot be ordered by the numeric core
  // alone, so they are reported as not behind rather than guessed at.
  assertEquals(isBehind("1.2.0-rc.1", "1.2.0-rc.2"), false);
});

test("isBehind reports a version it cannot parse as not behind", () => {
  // Silence beats a wrong "you are behind", which would send someone bumping
  // a pin that is already current.
  assertEquals(isBehind("latest", "1.2.3"), false);
  assertEquals(isBehind("1.2.3", "unknown"), false);
  assertEquals(isBehind("1.2", "1.3"), false);
});

test("findOutdated reports only the packages that are behind", async () => {
  await withTemp(async (dir) => {
    const lockPath = await lockWith(dir, {
      "jsr:@zuke/git@^1": "1.5.0",
      "jsr:@zuke/core@^1": "1.42.1",
      "npm:typescript@^5": "5.9.2",
    });
    const seen: string[] = [];
    const report = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      fetch: registryFetch(
        { "@zuke/git": "1.11.0", "@zuke/core": "1.42.1" },
        seen,
      ),
    });
    assertEquals(report.behind, [{
      name: "@zuke/git",
      specifier: "jsr:@zuke/git@^1",
      resolved: "1.5.0",
      latest: "1.11.0",
    }]);
    assertEquals(report.unchecked, []);
    // The npm specifier is never asked about, and each jsr package once.
    assertEquals(seen, [
      "https://registry.test/@zuke/git/meta.json",
      "https://registry.test/@zuke/core/meta.json",
    ]);
  });
});

test("findOutdated asks the registry once per package name", async () => {
  await withTemp(async (dir) => {
    // Two ranges resolving to different versions of one package: one request,
    // both stale specifiers reported, so the caller sees which pin to move.
    const lockPath = await lockWith(dir, {
      "jsr:@std/yaml@*": "1.1.1",
      "jsr:@std/yaml@^1.2.0": "1.2.0",
    });
    const seen: string[] = [];
    const { behind } = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      fetch: registryFetch({ "@std/yaml": "1.3.0" }, seen),
    });
    assertEquals(seen.length, 1);
    assertEquals(behind.map((p) => p.resolved), ["1.1.1", "1.2.0"]);
    assertEquals(behind.every((p) => p.latest === "1.3.0"), true);
  });
});

test("findOutdated lists a package once however many ranges resolve it to one version", async () => {
  await withTemp(async (dir) => {
    // Every wrapper depends on its own range of core; all of them resolving
    // 1.66.0 is one package to move, reported once and counted once.
    const lockPath = await lockWith(dir, {
      "jsr:@zuke/console@^1": "1.4.0",
      "jsr:@zuke/core@^1.31.0": "1.66.0",
      "jsr:@zuke/core@^1.40.0": "1.66.0",
      "jsr:@zuke/core@^1.60.0": "1.66.0",
    });
    const report = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      fetch: registryFetch({
        "@zuke/console": "1.5.0",
        "@zuke/core": "1.67.0",
      }),
    });
    assertEquals(
      report.behind.map((p) => [p.name, p.specifier, p.resolved]),
      [
        ["@zuke/console", "jsr:@zuke/console@^1", "1.4.0"],
        ["@zuke/core", "jsr:@zuke/core@^1.31.0", "1.66.0"],
      ],
    );
    const text = formatOutdated(report);
    assertEquals(
      text.split("\n").filter((l) => l.startsWith("@zuke/core")).length,
      1,
    );
    assertEquals(text.includes("2 packages are behind"), true);
  });
});

test("findOutdated reports a package it could not check, and still checks the rest", async () => {
  await withTemp(async (dir) => {
    // A private scope, a rename, or an offline runner. The report still speaks
    // for the packages it could reach — and says so about the one it could not,
    // rather than letting it pass as current.
    const lockPath = await lockWith(dir, {
      "jsr:@private/thing@^1": "1.0.0",
      "jsr:@zuke/git@^1": "1.5.0",
    });
    const report = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      fetch: registryFetch({ "@zuke/git": "1.11.0" }),
    });
    assertEquals(report.behind.map((p) => p.name), ["@zuke/git"]);
    assertEquals(report.unchecked.map((p) => p.name), ["@private/thing"]);
    assertEquals(report.unchecked[0].resolved, "1.0.0");
    assertEquals(report.unchecked[0].reason.includes("404"), true);
  });
});

test("a transport failure is reported as unchecked, not as current", async () => {
  await withTemp(async (dir) => {
    // The whole point: a runner with no network must not be told every pin is
    // at its latest release.
    const lockPath = await lockWith(dir, {
      "jsr:@zuke/git@^1": "1.5.0",
      "jsr:@zuke/core@^1": "1.42.1",
    });
    const report = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      fetch: () => Promise.reject(new TypeError("error sending request")),
    });
    assertEquals(report.behind, []);
    assertEquals(report.unchecked.map((p) => p.name), [
      "@zuke/git",
      "@zuke/core",
    ]);
    assertEquals(
      report.unchecked[0].reason.includes("error sending request"),
      true,
    );
  });
});

test("a thrown non-Error still yields a readable reason", async () => {
  await withTemp(async (dir) => {
    const lockPath = await lockWith(dir, { "jsr:@zuke/git@^1": "1.5.0" });
    const report = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      fetch: () => Promise.reject("just a string"),
    });
    assertEquals(report.unchecked[0].reason, "just a string");
  });
});

test("findOutdated reports a meta document with no usable latest", async () => {
  await withTemp(async (dir) => {
    const lockPath = await lockWith(dir, { "jsr:@zuke/git@^1": "1.5.0" });
    const bodies = ["null", "{}", JSON.stringify({ latest: 7 })];
    for (const body of bodies) {
      const report = await findOutdated({
        ecosystem: "jsr",
        lockPath,
        registry: "https://registry.test",
        fetch: () => Promise.resolve(new Response(body)),
      });
      assertEquals(report.behind, [], body);
      assertEquals(report.unchecked.length, 1, body);
      assertEquals(
        report.unchecked[0].reason.includes("no latest version"),
        true,
        body,
      );
    }
  });
});

test("an unreachable package is reported once, not once per specifier", async () => {
  await withTemp(async (dir) => {
    const lockPath = await lockWith(dir, {
      "jsr:@private/thing@*": "1.0.0",
      "jsr:@private/thing@^1.0.0": "1.0.0",
    });
    const report = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      fetch: registryFetch({}),
    });
    assertEquals(report.unchecked.length, 1);
  });
});

test("findOutdated names the missing lock rather than reporting nothing", async () => {
  await withTemp(async (dir) => {
    // "Nothing is behind" and "I never read a lock" must not look the same.
    await assertRejects(
      () => findOutdated({ ecosystem: "jsr", lockPath: `${dir}/absent.lock` }),
      Error,
      "no lock file at",
    );
  });
});

test("formatOutdated aligns the report and says how to refresh", () => {
  assertEquals(
    formatOutdated({ wording: JSR_WORDING, behind: [], unchecked: [] }),
    "Every JSR package the lock resolves is at its latest release.",
  );
  const one = formatOutdated({
    wording: JSR_WORDING,
    behind: [
      {
        name: "@zuke/git",
        specifier: "jsr:@zuke/git@^1",
        resolved: "1.5.0",
        latest: "1.11.0",
      },
    ],
    unchecked: [],
  });
  assertEquals(one.includes("@zuke/git  1.5.0  →  1.11.0"), true);
  assertEquals(one.includes("1 package is behind"), true);
  // The refresh hint is the part users act on, so it is pinned here rather than
  // left to drift. It has twice been wrong: first `deno cache --reload`, which
  // re-downloads sources and leaves the locked version where it was, then an
  // instruction to delete the entries by hand — correct, but work the command
  // can do itself. It now points at `--update`, which does.
  assertEquals(one.includes("outdated --update"), true);
  // It must not send anyone to a command that cannot move a locked version for
  // an inline specifier: neither reload flavour does, and `deno outdated`
  // reads manifests, so it never sees one.
  assertEquals(one.includes("deno cache --reload"), false);
  assertEquals(one.includes("deno outdated"), false);

  const two = formatOutdated({
    wording: JSR_WORDING,
    behind: [
      {
        name: "@zuke/git",
        specifier: "jsr:@zuke/git@^1",
        resolved: "1.5.0",
        latest: "1.11.0",
      },
      {
        name: "@zuke/gcloud",
        specifier: "jsr:@zuke/gcloud@^1",
        resolved: "1.1.0",
        latest: "1.3.0",
      },
    ],
    unchecked: [],
  });
  assertEquals(two.includes("2 packages are behind"), true);
  // Padded to the longest name, so the versions line up.
  assertEquals(two.includes("@zuke/git     1.5.0"), true);
});

test("formatOutdated names what it could not check, however the run went", () => {
  const unchecked = [{
    name: "@private/thing",
    resolved: "1.0.0",
    reason: "error sending request",
  }];
  // Nothing behind, but nothing answered either: the current-everything line
  // must not appear, because it would be a confident wrong answer.
  const offline = formatOutdated({
    wording: JSR_WORDING,
    behind: [],
    unchecked,
  });
  assertEquals(offline.includes("at its latest release"), false);
  assertEquals(offline.includes("1 package could not be checked:"), true);
  assertEquals(
    offline.includes("@private/thing (1.0.0) — error sending request"),
    true,
  );

  // Both sections, in order, separated by a blank line.
  const mixed = formatOutdated({
    wording: JSR_WORDING,
    behind: [{
      name: "@zuke/git",
      specifier: "jsr:@zuke/git@^1",
      resolved: "1.5.0",
      latest: "1.11.0",
    }],
    unchecked,
  });
  assertEquals(mixed.includes("1 package is behind"), true);
  assertEquals(mixed.includes("1 package could not be checked:"), true);
  assertEquals(
    mixed.indexOf("behind.") < mixed.indexOf("could not be checked"),
    true,
  );

  const many = formatOutdated({
    wording: JSR_WORDING,
    behind: [],
    unchecked: [
      ...unchecked,
      { name: "@other/thing", resolved: "2.0.0", reason: "404" },
    ],
  });
  assertEquals(many.includes("2 packages could not be checked:"), true);
});

/** A `fetch` answering every `meta.json` with `meta`. */
function metaFetch(meta: unknown): typeof fetch {
  return () => Promise.resolve(new Response(JSON.stringify(meta)));
}

/** An ISO timestamp `hours` before now. */
function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

test("findOutdated targets the newest release Deno would install", async () => {
  await withTemp(async (dir) => {
    const lockPath = await lockWith(dir, { "jsr:@zuke/core@^1": "1.1.0" });
    // Deno refuses releases younger than 24h by default, so the registry's
    // `latest` (1.3.0, an hour old) is not one a lock can move to — and
    // neither is a yanked release, a prerelease, or one of unknown age.
    const { behind, unchecked } = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      fetch: metaFetch({
        latest: "1.3.0",
        versions: {
          "1.1.0": { createdAt: hoursAgo(100) },
          "1.2.0": { createdAt: hoursAgo(48) },
          "1.3.0": { createdAt: hoursAgo(1) },
          "1.4.0": { createdAt: hoursAgo(72), yanked: true },
          "1.5.0-rc.1": { createdAt: hoursAgo(72) },
          "1.6.0": {},
          "1.7.0": null,
        },
      }),
    });
    assertEquals(unchecked, []);
    assertEquals(behind.map((p) => p.latest), ["1.2.0"]);
  });
});

test("findOutdated is silent when every newer release is too young", async () => {
  await withTemp(async (dir) => {
    const lockPath = await lockWith(dir, { "jsr:@zuke/core@1.66.0": "1.66.0" });
    const report = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      fetch: metaFetch({
        latest: "1.67.0",
        versions: {
          "1.66.0": { createdAt: hoursAgo(10) },
          "1.67.0": { createdAt: hoursAgo(7) },
        },
      }),
    });
    assertEquals(report, { wording: JSR_WORDING, behind: [], unchecked: [] });
  });
});

test("findOutdated still compares a prerelease-only package", async () => {
  await withTemp(async (dir) => {
    const lockPath = await lockWith(dir, { "jsr:@x/alpha@*": "0.1.0-alpha.1" });
    const { behind } = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      fetch: metaFetch({
        latest: "0.2.0-alpha.1",
        versions: {
          "0.1.0-alpha.1": { createdAt: hoursAgo(100) },
          "0.2.0-alpha.1": { createdAt: hoursAgo(48) },
        },
      }),
    });
    assertEquals(behind.map((p) => p.latest), ["0.2.0-alpha.1"]);
  });
});

test("minDepAgeCutoff reads every form Deno's --min-dep-age takes", () => {
  const now = Date.parse("2026-10-07T12:00:00Z");
  const hour = 60 * 60 * 1000;
  assertEquals(minDepAgeCutoff(undefined, now), now - 24 * hour);
  assertEquals(minDepAgeCutoff("0", now), now);
  assertEquals(minDepAgeCutoff("120", now), now - 2 * hour);
  assertEquals(minDepAgeCutoff("P2D", now), now - 48 * hour);
  assertEquals(minDepAgeCutoff("PT12H", now), now - 12 * hour);
  assertEquals(
    minDepAgeCutoff("P1WT30M15S", now),
    now - (168 * hour + 1_815_000),
  );
  assertEquals(
    minDepAgeCutoff("2025-09-16", now),
    Date.parse("2025-09-16"),
  );
  assertEquals(
    minDepAgeCutoff("2025-09-16T12:00:00+00:00", now),
    Date.parse("2025-09-16T12:00:00Z"),
  );
});

test("minDepAgeCutoff refuses what it cannot read as an age", () => {
  for (
    const bad of [
      "",
      "P",
      "PT",
      "P1DT",
      "P1Y",
      "P1M",
      "-5",
      "1.5",
      "soon",
      "2025-13-45",
    ]
  ) {
    let threw = false;
    try {
      minDepAgeCutoff(bad, 0);
    } catch (error) {
      threw = String(error).includes("--min-dep-age");
    }
    assertEquals(threw, true, `should have refused: "${bad}"`);
  }
});

test("findOutdated honours a --min-dep-age of 0", async () => {
  await withTemp(async (dir) => {
    const lockPath = await lockWith(dir, { "jsr:@zuke/core@^1": "1.66.0" });
    const { behind } = await findOutdated({
      ecosystem: "jsr",
      lockPath,
      registry: "https://registry.test",
      minDepAge: "0",
      fetch: metaFetch({
        latest: "1.67.0",
        versions: {
          "1.66.0": { createdAt: hoursAgo(10) },
          "1.67.0": { createdAt: hoursAgo(1) },
        },
      }),
    });
    assertEquals(behind.map((p) => p.latest), ["1.67.0"]);
  });
});

test("minDepAgeCutoff takes only the strict RFC3339 forms Deno honours", () => {
  // Deno silently ignores a looser date, so accepting one would compute the
  // report with a cutoff `deno install` never applies.
  assertEquals(
    minDepAgeCutoff("2025-09-16T12:00:00.5+02:00", 0),
    Date.parse("2025-09-16T10:00:00.5Z"),
  );
  for (const bad of ["2025-09-16T12:00:00", "2025-09-16 10:00", "2025-02-30"]) {
    let threw = false;
    try {
      minDepAgeCutoff(bad, 0);
    } catch {
      threw = true;
    }
    assertEquals(threw, true, `should have refused: "${bad}"`);
  }
});
