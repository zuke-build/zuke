// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The status build the run-output integration tests run as a real process: a
 * `status` target whose body passes a secret parameter, read from
 * `STATUS_KEY`, to a status script it runs with `$`, then prints it through the
 * console too. Each test supplies the script, so one fixture serves the
 * single-build and the registry server alike, in-process ({@link statusBuild})
 * and as a file a process runs ({@link statusBuildSource}).
 *
 * @module
 */

import {
  Build,
  parameter,
  RuntimeTasks,
  target,
} from "../../packages/core/mod.ts";
import { $ } from "../../packages/core/src/shell.ts";
import { EVAL } from "../_eval.ts";

/**
 * The status build, in-process: its secret resolves to `secret`, and its
 * `status` target runs `script` with the secret as its last argument.
 */
export function statusBuild(secret: string, script: string) {
  return class StatusBuild extends Build {
    token = parameter("Status API key").secret().from({
      resolve: () => Promise.resolve(secret),
    });
    status = target().description("Report the service status").readOnly()
      .executes(async () => {
        await $`${RuntimeTasks.execPath()} ${EVAL} ${script} ${
          this.token.value ?? ""
        }`;
        console.log(`console says ${this.token.value}`);
      });
  };
}

/** Resolve `path` against this module, as the fixture imports it. */
function moduleUrl(path: string): string {
  return JSON.stringify(new URL(path, import.meta.url).href);
}

/**
 * The source of a runnable build file whose `status` target runs `script`
 * with the runtime's eval flag and the secret as its last argument. It imports
 * core by URL, so it runs from any directory.
 */
export function statusBuildSource(script: string): string {
  return `
import { Build, parameter, run, RuntimeTasks, target } from ${
  moduleUrl("../../packages/core/mod.ts")
};
import { $ } from ${moduleUrl("../../packages/core/src/shell.ts")};

class StatusBuild extends Build {
  token = parameter("Status API key").secret().env("STATUS_KEY");
  status = target().readOnly().executes(async () => {
    await $\`\${RuntimeTasks.execPath()} ${EVAL} \${${
      JSON.stringify(script)
    }} \${this.token.value ?? ""}\`;
    console.log(\`console says \${this.token.value}\`);
  });
}

await run(StatusBuild);
`;
}
