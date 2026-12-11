// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { EnvTasks } from "../src/env.ts";
import {
  confirmWith,
  isYes,
  promptWith,
  RuntimeTasks,
} from "../src/runtime_tasks.ts";
import { FileTasks, ProcessTasks } from "../mod.ts";
import { withTempCwd } from "../../../tests/_temp.ts";
import { EVAL } from "../../../tests/_eval.ts";

test({
  name: "RuntimeTasks reports this Deno process",
  denoOnly: "compares the answers with Deno's own",
  fn: () => {
    assertEquals(RuntimeTasks.facts().name, "deno");
    assertEquals(RuntimeTasks.facts().version, Deno.version.deno);
    assertEquals(RuntimeTasks.os(), Deno.build.os);
    assertEquals(RuntimeTasks.execPath(), Deno.execPath());
    assertEquals(RuntimeTasks.mainModule(), Deno.mainModule);
    assertEquals(RuntimeTasks.args(), Deno.args);
    assertEquals(
      RuntimeTasks.userId(),
      Deno.build.os === "windows" ? null : Deno.uid(),
    );
    assertEquals(RuntimeTasks.arch(), Deno.build.arch);
    assertEquals(RuntimeTasks.cwd(), Deno.cwd());
    assertEquals(RuntimeTasks.isTerminal("stdin"), Deno.stdin.isTerminal());
    assertEquals(RuntimeTasks.isTerminal("stdout"), Deno.stdout.isTerminal());
    assertEquals(RuntimeTasks.isTerminal("stderr"), Deno.stderr.isTerminal());
  },
});

test("RuntimeTasks.cwd follows a change of directory", async () => {
  await withTempCwd(async (dir) => {
    assertEquals(
      await FileTasks.realPath(RuntimeTasks.cwd()),
      await FileTasks.realPath(dir),
    );
  });
});

test("RuntimeTasks.exit ends the process with the code", async () => {
  const runtimeTasks = new URL("../src/runtime_tasks.ts", import.meta.url).href;
  const { code, stdout } = await ProcessTasks.run(
    RuntimeTasks.execPath(),
    (s) =>
      s.args(
        EVAL,
        `import { RuntimeTasks } from ${JSON.stringify(runtimeTasks)};
         RuntimeTasks.exit(7);
         console.log("not reached");`,
      ).stdout("piped").stderr("null"),
  );
  assertEquals(code, 7);
  assertEquals(new TextDecoder().decode(stdout), "");
});

test("EnvTasks reads a variable, and an unset one as undefined", () => {
  const name = `ZUKE_ENV_TASKS_${crypto.randomUUID().replaceAll("-", "_")}`;
  assertEquals(EnvTasks.get(name), undefined);
  EnvTasks.set(name, "value");
  try {
    assertEquals(EnvTasks.get(name), "value");
  } finally {
    EnvTasks.delete(name);
  }
});

test({
  name: "EnvTasks reads a denied environment as unset",
  permissions: { env: false },
  fn: () => {
    assertEquals(EnvTasks.get("PATH"), undefined);
  },
});

test("isYes accepts y and yes in any case, trimmed, and nothing else", () => {
  for (const yes of ["y", "Y", "yes", " YES \n"]) {
    assertEquals(isYes(yes), true);
  }
  for (const no of ["", "n", "no", "yep", "ye", null]) {
    assertEquals(isYes(no), false);
  }
});

test("confirmWith asks the question with a [y/N] hint and parses the answer", () => {
  const asked: string[] = [];
  const answering = (answer: string | null) => (message: string) => {
    asked.push(message);
    return answer;
  };
  assertEquals(confirmWith(true, answering("y"), "Install?"), true);
  assertEquals(confirmWith(true, answering(""), "Install?"), false);
  assertEquals(confirmWith(true, answering(null), "Install?"), false);
  assertEquals(asked, ["Install? [y/N]", "Install? [y/N]", "Install? [y/N]"]);
});

test("confirmWith says no without asking when stdin is not a terminal", () => {
  let asked = 0;
  // A piped "y" would be read as consent on Node; without a terminal it never is.
  assertEquals(
    confirmWith(false, () => {
      asked++;
      return "y";
    }, "Install?"),
    false,
  );
  assertEquals(asked, 0);
});

test("RuntimeTasks.confirm says no when stdin is not a terminal", () => {
  // The suite runs with stdin that is not a terminal (piped or closed), so
  // this neither blocks nor reads anything.
  if (RuntimeTasks.isTerminal("stdin")) return;
  assertEquals(RuntimeTasks.confirm("Install?"), false);
});

test("promptWith shows the message as given and returns the line typed", () => {
  const asked: string[] = [];
  const answering = (answer: string | null) => (message: string) => {
    asked.push(message);
    return answer;
  };
  assertEquals(promptWith(true, answering("typed"), "Name [Acme]"), "typed");
  assertEquals(promptWith(true, answering(null), "Name [Acme]"), null);
  assertEquals(asked, ["Name [Acme]", "Name [Acme]"]);
});

test("promptWith answers nothing without asking when stdin is not a terminal", () => {
  let asked = 0;
  assertEquals(
    promptWith(false, () => {
      asked++;
      return "piped";
    }, "Name [Acme]"),
    null,
  );
  assertEquals(asked, 0);
});

test("RuntimeTasks.prompt answers nothing when stdin is not a terminal", () => {
  // On Node there is no global `prompt`: this ran it and threw before core
  // had its own. The suite's stdin is not a terminal, so nothing blocks.
  if (RuntimeTasks.isTerminal("stdin")) return;
  assertEquals(RuntimeTasks.prompt("Name [Acme]"), null);
});
