// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Shell scripts that stand in for a program in a test. A test that writes one
 * is ignored on Windows, which has no `/bin/sh`.
 *
 * @module
 */

import { FileTasks } from "../packages/core/mod.ts";

/** Write an executable `/bin/sh` script of `body` at `path`. */
export async function writeScript(path: string, body: string): Promise<void> {
  await FileTasks.writeText(path, `#!/bin/sh\n${body}\n`, (s) => s.mode(0o755));
}
