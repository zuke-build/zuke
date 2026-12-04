// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { stdoutRedirect } from "../src/redirect.ts";

test("stdoutRedirect reads a command whose stdout goes to a file", () => {
  assertEquals(stdoutRedirect("marked-man man/marked.1.md > man/marked.1"), {
    argv: ["marked-man", "man/marked.1.md"],
    path: "man/marked.1",
    append: false,
  });
  // No spaces around the operator, and a quoted target with a space in it.
  assertEquals(stdoutRedirect(`gen>"out dir/a.txt"`), {
    argv: ["gen"],
    path: "out dir/a.txt",
    append: false,
  });
});

test("stdoutRedirect reads >> as an append", () => {
  assertEquals(stdoutRedirect("date-tool >> log.txt"), {
    argv: ["date-tool"],
    path: "log.txt",
    append: true,
  });
});

test("stdoutRedirect holds the command half to the rule for any command", () => {
  // A quoted `>` is not a redirect at all, and the command half goes through
  // the same conservative check as a command without one, which keeps any `>`.
  assertEquals(stdoutRedirect(`echo "a > b"`), undefined);
  assertEquals(stdoutRedirect(`echo "a > b" > out`), undefined);
  // The file half too: a `>` quoted in the file name is refused by that check.
  assertEquals(stdoutRedirect(`echo hi > "a>b"`), undefined);
});

test("stdoutRedirect leaves every other redirect to a human", () => {
  for (
    const segment of [
      "cmd 2> err.log", // a descriptor, not stdout
      "cmd 1> out.log", // a descriptor named explicitly
      "cmd &> all.log", // stdout and stderr together
      "cmd > out.log 2>&1", // a second redirect
      "cmd >&2", // to a descriptor
      "cmd >| out.log", // a forced clobber
      "cmd >>> out.log", // not an operator
      "cmd > > out.log", // two operators
      "cmd > a b", // two words after it
      "cmd > *.log", // a glob the shell would expand
      "cmd > ~/out.log", // a tilde the shell would expand
      "cmd > $OUT", // a variable
      "cmd | tee x > out", // a pipe in the command
      "> out", // no command at all
      "cmd >", // no file
      `cmd "x > out`, // unbalanced quoting
      `cmd 'x > out`, // unbalanced in the command half
      `cmd > "out`, // unbalanced in the file half
    ]
  ) {
    assertEquals(stdoutRedirect(segment), undefined, segment);
  }
});
