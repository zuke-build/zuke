// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Waiting in a test for something no one awaits, such as a pump forwarding a
 * child's output, without hanging when it never comes.
 *
 * @module
 */

/**
 * Poll until `condition` holds, or throw naming `what` once `ms` have passed,
 * so a wedged test fails with a reason instead of hanging.
 */
export async function until(
  what: string,
  condition: () => boolean,
  ms = 5_000,
): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
