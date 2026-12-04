// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The global CLI's help: `zuke --help`, which lists every command, and
 * `zuke <command> --help`, which shows one of them.
 *
 * Both are rendered from one table, so a command's row and its options read
 * the same wherever they are shown. A per-command help used to be missing
 * altogether: `--help` after a command the CLI keeps for itself was read as
 * one of that command's flags, and `setup` and `import` skipped what they did
 * not recognise and went on to scaffold — so `zuke import --help`, typed to
 * read the flags, wrote a build into whatever directory it was typed in.
 *
 * @module
 */

import type { CliPaint } from "./paint.ts";
import { VERSION } from "./version.ts";

/** The one-line identity printed under the logo and atop `--help`. */
export const TAGLINE = `zuke ${VERSION} — code-first build automation`;

/** A command the global CLI answers itself, rather than forwarding to the build. */
export type OwnCommand =
  | "setup"
  | "import"
  | "doc"
  | "upgrade"
  | "add"
  | "remove"
  | "cache"
  | "relock";

/**
 * One help row: what is typed, then its description, whose further lines
 * continue under the first.
 */
type Row = readonly [label: string, description: string, ...more: string[]];

/** A titled block of rows. */
interface Section {
  readonly title: string;
  readonly rows: readonly Row[];
}

const BOOTSTRAP_ROWS: readonly Row[] = [
  [
    "--bootstrap",
    "Launchers download their pinned, checksum-verified runtime when missing (default):",
    "Node or Deno for a TypeScript build, the zuke binary for a Python one",
  ],
  [
    "--no-bootstrap",
    "Launchers require that runtime on PATH and fail closed without it",
  ],
];

const MCP_ROWS: readonly Row[] = [
  ["--mcp", "Also write .mcp.json registering the build's MCP server"],
  [
    "--allow-run",
    "…with --allow-run, so an agent may execute targets (implies --mcp)",
  ],
];

const OVERWRITE_ROWS: readonly Row[] = [
  ["--force, -f", "Overwrite existing files"],
  ["--yes, -y", "Accept defaults without prompting"],
];

const SETUP_OPTIONS: Section = {
  title: "Setup options",
  rows: [
    ["--dir <path>", "Directory to scaffold into (default: .)"],
    ["--name <Class>", "Build class name (default: MyBuild)"],
    [
      "--build-file <name>",
      "TypeScript build file name (default: build.ts, or the project's own)",
    ],
    [
      "--launcher-name <name>",
      "Launcher base name when a zuke/ directory is in the way",
    ],
    [
      "--runtime deno|node",
      "Runtime of a TypeScript build (default: node, or the project's own); node scaffolds a",
      "package.json and Node launchers, and converts a Deno project in place",
    ],
    [
      "--sdk python",
      "Scaffold a build.py and launchers that run the zuke binary (no Deno)",
    ],
    [
      "--zuke <version>",
      "The zuke release those launchers run (default: this one)",
    ],
    ...MCP_ROWS,
    ...BOOTSTRAP_ROWS,
    ...OVERWRITE_ROWS,
  ],
};

const IMPORT_OPTIONS: Section = {
  title: "Import options",
  rows: [
    [
      "--dir <path>",
      "Directory to read from and scaffold into (default: .)",
    ],
    ["--name <Class>", "Build class name (default: MyBuild)"],
    [
      "--build-file <name>",
      "TypeScript build file name (default: build.ts, or the project's own)",
    ],
    [
      "--from <source>",
      "Force a source: package.json, makefile or pyproject (default: auto-detect)",
    ],
    [
      "--zuke <version>",
      "The zuke release a pyproject.toml import's launchers run (default: this one)",
    ],
    [
      "--runtime deno|node",
      "Runtime of a generated build file (default: node, or the project's own)",
    ],
    ...MCP_ROWS,
    ...BOOTSTRAP_ROWS,
    ...OVERWRITE_ROWS,
  ],
};

const UPGRADE_OPTIONS: Section = {
  title: "Upgrade options",
  rows: [
    ["--dry-run", "Say what would be installed, and install nothing"],
    ["--force, -f", "Reinstall even when already on that version"],
    [
      "--engine",
      "Move a Python project's launchers and engine pin instead (takes --dry-run)",
    ],
  ],
};

const DEPENDENCY_OPTIONS: Section = {
  title: "Add and remove options",
  rows: [["--dry-run", "Say what would run, and change nothing"]],
};

const INSTALL_OPTIONS: Section = {
  title: "Cache and relock options",
  rows: [
    [
      "--min-dep-age <age>",
      "Only resolve releases at least this old (0 for the newest)",
    ],
    ["--dry-run", "Say what would run, and change nothing"],
  ],
};

const DOC_EXAMPLES: Section = {
  title: "Doc",
  rows: [
    ["zuke doc core", "API of @zuke/core"],
    [
      "zuke doc @scope/pkg",
      "API of a scoped package (or pass jsr:/npm:/https: as-is)",
    ],
  ],
};

/** What each command is typed as and does, and the options it takes. */
const COMMANDS: Readonly<
  Record<OwnCommand, { rows: readonly Row[]; sections: readonly Section[] }>
> = {
  setup: {
    rows: [["setup [options]", "Scaffold Zuke into a directory"]],
    sections: [SETUP_OPTIONS],
  },
  import: {
    rows: [[
      "import [options]",
      "Generate a build from package.json scripts, a Makefile or pyproject.toml tasks",
    ]],
    sections: [IMPORT_OPTIONS],
  },
  doc: {
    rows: [[
      "doc <package>",
      "Show a @zuke/* package's API docs (runs deno doc, so needs Deno)",
    ]],
    sections: [DOC_EXAMPLES],
  },
  upgrade: {
    rows: [
      [
        "upgrade [<version>]",
        "Reinstall a JSR-installed CLI at the latest (or given) release",
        "(npm: npm install -g @zuke-build/cli; Homebrew: brew upgrade zuke)",
      ],
      [
        "upgrade --engine [<v>]",
        "Move a Python project's launchers to the latest (or given) zuke release",
      ],
    ],
    sections: [UPGRADE_OPTIONS],
  },
  add: {
    rows: [[
      "add <package...>",
      "Add packages to this project's package.json, or deno.json on Deno",
      "(docker = @zuke/docker)",
    ]],
    sections: [DEPENDENCY_OPTIONS],
  },
  remove: {
    rows: [[
      "remove <package...>",
      "Remove packages from this project's package.json, or deno.json on Deno",
    ]],
    sections: [DEPENDENCY_OPTIONS],
  },
  cache: {
    rows: [[
      "cache [<entry>...]",
      "Fetch everything the build imports, keeping the lock",
    ]],
    sections: [INSTALL_OPTIONS],
  },
  relock: {
    rows: [[
      "relock [<entry>...]",
      "Regenerate this project's lock from scratch",
    ]],
    sections: [INSTALL_OPTIONS],
  },
};

/** The column a row's description starts in, past the two-space indent. */
const LABEL_WIDTH = 22;

/** `rows` as indented, aligned lines: each label, then its description. */
function renderRows(rows: readonly Row[]): string[] {
  const width = Math.max(LABEL_WIDTH, ...rows.map(([label]) => label.length));
  return rows.flatMap(([label, description, ...more]) => [
    `  ${label.padEnd(width)}  ${description}`,
    ...more.map((line) => `  ${"".padEnd(width)}  ${line}`),
  ]);
}

/** `section` under its title. */
function renderSection(section: Section): string {
  return [`${section.title}:`, ...renderRows(section.rows)].join("\n");
}

/** The option sections `zuke --help` shows, every command's among them. */
const HELP_SECTIONS: readonly Section[] = [
  SETUP_OPTIONS,
  IMPORT_OPTIONS,
  UPGRADE_OPTIONS,
  DEPENDENCY_OPTIONS,
  INSTALL_OPTIONS,
  DOC_EXAMPLES,
];

/**
 * The CLI's own half of the help: the commands that work anywhere, with no
 * project needed.
 *
 * Headed so a reader can tell it apart from the build's half, which is printed
 * after it when there is a project here. The two are different surfaces — this
 * one is the installed `zuke`, that one is whatever the build file declares — and
 * showing them unlabelled under one heading was what made them look like one
 * inconsistent command.
 */
export const HELP = [
  TAGLINE,
  "",
  "Usage:",
  ...renderRows([
    ["zuke <command> [options]", "A zuke command, anywhere (below)"],
    ["zuke <target>", "A target of the build in this directory"],
    ["zuke -- <args>", "Pass args straight to the build, unread"],
  ]),
  "",
  "Zuke commands (available anywhere):",
  ...renderRows([
    ...Object.values(COMMANDS).flatMap(({ rows }) => rows),
    ["--help", "Show this help (after a command: that command's help)"],
    ["--version", "Show the CLI's version, and this project's build's"],
  ]),
  ...HELP_SECTIONS.flatMap((section) => ["", renderSection(section)]),
].join("\n");

/**
 * `zuke <command> --help`: the command's usage, then the options it takes.
 */
export function commandUsage(command: OwnCommand): string {
  const { rows, sections } = COMMANDS[command];
  return [
    TAGLINE,
    "",
    "Usage:",
    ...renderRows(rows.map(([label, ...rest]) => [`zuke ${label}`, ...rest])),
    ...sections.flatMap((section) => ["", renderSection(section)]),
  ].join("\n");
}

/** Whether `value` names a command the CLI answers itself. */
export function isOwnCommand(value: string | undefined): value is OwnCommand {
  return value !== undefined && Object.hasOwn(COMMANDS, value);
}

/**
 * Whether a command's arguments ask for its help. Anywhere in them, not only
 * first: `zuke import --dir app --help` is someone reading the flags as they
 * type them, and must not run the import.
 */
export function asksForHelp(args: readonly string[]): boolean {
  return args.some((arg) => arg === "--help" || arg === "-h");
}

/**
 * `text` — {@link HELP} or a {@link commandUsage} — as `paint` renders it:
 * headings marked, each row's command or flag painted, every word in place.
 * Plain paint returns it unchanged.
 */
export function paintHelp(text: string, paint: CliPaint): string {
  if (!paint.rich) return text;
  return text.split("\n").map((line) => {
    if (line === TAGLINE) return paint.target(line);
    if (/^\S.*:$/.test(line)) return paint.heading(line);
    const row = /^( {2})(\S.*?)( {2,})(.*)$/.exec(line);
    if (row === null) return line;
    const [, indent, label, gap, description] = row;
    return `${indent}${paint.command(label)}${gap}${description}`;
  }).join("\n");
}
