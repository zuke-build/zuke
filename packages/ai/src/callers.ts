// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Who may start a review with a comment command — decided in-process, by the
 * default branch's own build, before anything is spent.
 *
 * The generated command job runs for anyone who can comment, and passes the
 * commenter's login, the least role the command admits and the logins it
 * admits whatever their role, as env. The reviewer asks GitHub's
 * collaborators API what the commenter may do, through `GhTasks`, and starts
 * only for a role at or above the minimum or a login the command names.
 *
 * The event's `author_association` is deliberately not consulted: it reports an
 * organisation member whose membership is private as `CONTRIBUTOR` (observed
 * on this repository's own pull requests, where it turned the maintainers
 * away), while `MEMBER` and `COLLABORATOR` both include read-only accounts.
 *
 * Every doubt refuses: a login that is not one, a role the env does not name
 * correctly, an answer GitHub would not give.
 *
 * @module
 */

import { GITHUB_LOGIN } from "@zuke/gh";

/**
 * A repository role a commenter may hold, as GitHub's collaborators API
 * reports it (`role_name`) — see `ReviewCommandSettings.role`.
 */
export type CommandRole = "read" | "triage" | "write" | "maintain" | "admin";

/**
 * The roles least to most capable. A command's minimum role admits it and
 * everything after it.
 */
const ROLES: readonly CommandRole[] = [
  "read",
  "triage",
  "write",
  "maintain",
  "admin",
];

/** The env var the command job sets to the commenter's login. */
export const REVIEW_ACTOR_ENV = "ZUKE_REVIEW_ACTOR";

/** The env var the command job sets to the least role that may start a run. */
export const REVIEW_ROLE_ENV = "ZUKE_REVIEW_ROLE";

/**
 * The env var the command job sets to the logins admitted whatever their
 * role, comma-separated; absent when there are none.
 */
export const REVIEW_USERS_ENV = "ZUKE_REVIEW_USERS";

/**
 * The env var a trusted push review's job sets to the login of the pull
 * request's author. Its presence is what makes a run's approval conditional on
 * the people behind the pull request — see {@link mayApproveOnPush}.
 */
export const REVIEW_AUTHOR_ENV = "ZUKE_REVIEW_AUTHOR";

/**
 * The env var a trusted push review's job sets to the pull request's head
 * branch, whose pushers {@link mayApproveOnPush} checks too.
 */
export const REVIEW_BRANCH_ENV = "ZUKE_REVIEW_BRANCH";

/** A commenter's standing, as the collaborators API reports it. */
export interface Standing {
  /** The base permission level: `admin`, `write`, `read`, `none`. */
  permission: string;
  /** The role's name — a built-in one, or a custom role's own. */
  roleName: string;
}

/** Whether the commenter may start a review, and the line that says why. */
export interface CallerVerdict {
  /** Whether the review may start. */
  allowed: boolean;
  /** Why — for the job log. */
  reason: string;
}

/** Who a command admits: by role, or by name. */
export interface CommandFloor {
  /** The least role that may start a run, or `undefined` when unreadable. */
  role: CommandRole | undefined;
  /** Logins admitted whatever their role. */
  users: readonly string[];
}

/** The command job's description of its caller, as the env carries it. */
export interface CommandCaller extends CommandFloor {
  /** The commenter's login, as the event reports it. */
  actor: string;
}

/** The caller the env describes, held to its {@link commandFloor}. */
export function commandCaller(
  env: (name: string) => string | undefined,
): CommandCaller {
  return { actor: env(REVIEW_ACTOR_ENV) ?? "", ...commandFloor(env) };
}

/**
 * Who the env says the command admits. A role the env names that is not one
 * reads as `undefined`, which {@link mayStartReview} refuses; an absent role
 * is the default, `write`.
 */
export function commandFloor(
  env: (name: string) => string | undefined,
): CommandFloor {
  const declared = env(REVIEW_ROLE_ENV);
  const role = declared === undefined || declared === ""
    ? "write"
    : ROLES.find((r) => r === declared);
  const users = (env(REVIEW_USERS_ENV) ?? "")
    .split(",")
    .map((login) => login.trim())
    .filter((login) => login !== "");
  return { role, users };
}

/**
 * The permission levels a custom role may be built on and still be admitted:
 * a custom repository role reports its own name as the role and its base
 * level as the permission, so the base is admitted when the floor lies at or
 * below it — `admin` always, `write` unless the floor is above it, `read`
 * only for a `read` floor. A triage floor cannot recognise a read-based custom
 * role as triage-like, and refuses it.
 */
function admittedBases(role: CommandRole): readonly string[] {
  if (role === "read") return ["admin", "write", "read"];
  if (role === "triage" || role === "write") return ["admin", "write"];
  return ["admin"];
}

/** How a verdict names the person it is about and what they asked for. */
interface Purpose {
  /** Who the login belongs to. */
  who: string;
  /** What the role is needed for. */
  act: string;
}

/** A comment command: the commenter, starting a review. */
const COMMAND: Purpose = { who: "commenter", act: "starting a review" };

/**
 * Whether `caller` may start a review. `lookup` asks GitHub for the
 * commenter's standing and is called only when the login is neither invalid
 * nor named outright; a lookup that throws refuses — an answer that cannot be
 * read is not a yes.
 */
export function mayStartReview(
  caller: CommandCaller,
  lookup: (login: string) => Promise<Standing>,
): Promise<CallerVerdict> {
  return admit(caller, lookup, COMMAND);
}

/**
 * Why a trusted push review must not approve, or `undefined` when it may. Such
 * a run starts with no command, so the command's role floor and named logins,
 * `floor`, are applied here to the pull request's author and to everyone who
 * pushed to its branch: they chose what the model reads. The event's sender is
 * not asked, since reopening a pull request or marking it ready names someone
 * who pushed nothing. Anyone refused, a bot included, or a listing that throws
 * leaves the approval to a command from someone the floor admits.
 */
export async function mayApproveOnPush(
  author: string,
  pushers: () => Promise<readonly string[]>,
  floor: CommandFloor,
  lookup: (login: string) => Promise<Standing>,
): Promise<string | undefined> {
  const refusal = async (who: string, actor: string) => {
    const act = "an approval on push";
    const verdict = await admit({ ...floor, actor }, lookup, { who, act });
    return verdict.allowed ? undefined : verdict.reason;
  };
  const refused = await refusal("pull request author", author);
  if (refused !== undefined) return refused;
  let logins: readonly string[];
  try {
    logins = await pushers();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `could not read who pushed the branch (${message})`;
  }
  for (const login of new Set(logins)) {
    if (login === author) continue;
    const reason = await refusal("pusher", login);
    if (reason !== undefined) return reason;
  }
  return undefined;
}

/** The check behind both: whether the floor admits `caller`. */
async function admit(
  caller: CommandCaller,
  lookup: (login: string) => Promise<Standing>,
  { who, act }: Purpose,
): Promise<CallerVerdict> {
  const { actor, role, users } = caller;
  if (!GITHUB_LOGIN.test(actor)) {
    return {
      allowed: false,
      reason: `the ${who}'s login is not a GitHub login`,
    };
  }
  if (role === undefined) {
    return {
      allowed: false,
      reason: `${REVIEW_ROLE_ENV} names no role GitHub has; refusing the run`,
    };
  }
  if (users.includes(actor)) {
    return {
      allowed: true,
      reason: `${actor} is named as allowed to start a review`,
    };
  }
  let standing: Standing;
  try {
    standing = await lookup(actor);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      allowed: false,
      reason: `could not read ${actor}'s role; refusing the run (${message})`,
    };
  }
  const admitted = ROLES.slice(ROLES.indexOf(role));
  if (admitted.some((r) => r === standing.roleName)) {
    return {
      allowed: true,
      reason: `${actor} has the ${standing.roleName} role`,
    };
  }
  if (admittedBases(role).includes(standing.permission)) {
    return {
      allowed: true,
      reason: `${actor} has the ${standing.roleName} role, with ` +
        `${standing.permission} access`,
    };
  }
  return {
    allowed: false,
    reason: `${actor} has the ${standing.roleName} role; ${act} ` +
      `needs ${role} or above`,
  };
}
