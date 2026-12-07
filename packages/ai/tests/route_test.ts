// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { resolveRoute, StickyRoute } from "../src/route.ts";

const PRIMARY = { provider: "claude-code", key: "tok", model: "opus" } as const;
const BACKUP = { provider: "openai", key: "sk", model: "gpt" } as const;

test("resolveRoute: the primary, with its fallback", () => {
  assertEquals(resolveRoute(PRIMARY, BACKUP), {
    route: PRIMARY,
    fallback: BACKUP,
  });
  assertEquals(resolveRoute(PRIMARY, undefined), { route: PRIMARY });
});

test("resolveRoute: no primary key, the fallback alone, said why", () => {
  assertEquals(resolveRoute({ ...PRIMARY, key: "" }, BACKUP), {
    route: BACKUP,
    substituted: { route: BACKUP, reason: "no key is set" },
  });
  // No fallback to stand in: the keyless primary, for the caller to refuse.
  assertEquals(resolveRoute({ ...PRIMARY, key: "" }, undefined), {
    route: { ...PRIMARY, key: "" },
  });
});

test("StickyRoute: once the fallback answers, later calls go to it", () => {
  const warned: string[] = [];
  const retry = { attempts: 2 };
  const routes = new StickyRoute(
    "claude-code",
    { ...PRIMARY, retry, fallback: BACKUP },
    (line) => warned.push(line),
  );
  assertEquals(routes.current.provider, "claude-code");
  routes.fellBack({ route: BACKUP, reason: "quota\nmore detail" });
  assertEquals(routes.current, { ...BACKUP, retry });
  // The same reason again is one note, not two.
  routes.fellBack({ route: BACKUP, reason: "quota" });
  assertEquals(routes.notes, [
    "claude-code did not review (quota); openai/gpt reviewed instead.",
  ]);
  assertEquals(warned, routes.notes);
});

test("StickyRoute: a substitution is noted without a switch", () => {
  const routes = new StickyRoute(
    "claude-code",
    { ...BACKUP, retry: {} },
    () => {},
  );
  routes.fellBack({ route: BACKUP, reason: "no key is set" });
  assertEquals(routes.current, { ...BACKUP, retry: {} });
  assertEquals(routes.notes.length, 1);
});
