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
  condition: () => boolean | Promise<boolean>,
  ms = 5_000,
): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** `work`, or a failure naming `what` once `ms` have passed without it. */
export async function within<T>(
  ms: number,
  what: string,
  work: Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what}: not within ${ms} ms`)),
      ms,
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Whether `work` settles, either way, within `ms`. */
export async function settlesWithin(
  ms: number,
  work: Promise<unknown>,
): Promise<boolean> {
  try {
    await within(ms, "settling", work.then(() => {}, () => {}));
    return true;
  } catch {
    return false;
  }
}
