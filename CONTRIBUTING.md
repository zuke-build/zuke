# Contributing to Zuke

Thanks for your interest in improving Zuke! This project is a code-first,
strongly-typed build automation system for TypeScript, on Node or Deno, and
contributions of all kinds — bug reports, docs, tests, and code — are welcome.

By participating, you agree to abide by our
[Code of Conduct](./CODE_OF_CONDUCT.md).

> [!NOTE]
> Every Zuke package is at 1.0 or later on full semver — see
> [Versioning & compatibility](./docs/versioning.md) for the compatibility
> promise, the `@zuke/core` floor, and pinning guidance.

> [!IMPORTANT]
> **Every change starts with an issue.** Before opening a pull request — for a
> feature, a bugfix, documentation, a refactor, or any other work — file an
> issue from
> [the templates](https://github.com/zuke-build/zuke/issues/new/choose) so the
> problem, the proposed shape, and the acceptance criteria are agreed before you
> invest the effort. The pull request then closes it.

## Prerequisites

- [Node](https://nodejs.org/) with npm — the gate runs on Node, with the
  formatter [dprint](https://dprint.dev/), the linter [Oxlint](https://oxc.rs/)
  and `tsc`, all pinned in `package.json`; `npm ci` installs them.
- [Deno](https://deno.com/) 2.x, for the Deno lane (`deno task ...`): the
  built-in `deno` test runner, linter, type-checker and coverage tooling. The
  build fetches the pinned Deno it needs itself.

## Getting started

```sh
git clone https://github.com/zuke-build/zuke.git
cd zuke
npm ci
node build.ts ci   # run the full gate to confirm a clean baseline
```

## Development workflow

| Task                          | Command                                 |
| ----------------------------- | --------------------------------------- |
| Run tests                     | `deno task test`                        |
| Coverage + gate (95%)         | `deno task cov`                         |
| Human-readable coverage table | `deno task cov:report`                  |
| Type-check everything         | `deno task check`                       |
| Format / check formatting     | `deno task fmt` / `deno task fmt:check` |
| Lint                          | `deno task lint`                        |
| Spell-check                   | `deno task spell`                       |
| Full pre-commit / CI gate     | `deno task ci` / `./zuke ci`            |

The `deno task` commands above are the Deno lane. **Run `npm ci` and then `node
build.ts ci` before opening a pull request — it must be green.** That is the
gate CI's `ci` job runs (see
[`MAINTAINING.md`](./MAINTAINING.md#toolchain-and-the-gate) for the full check
list); `deno task ci` / `./zuke ci` runs the same targets on Deno, and CI runs
the suite on Deno too. If you change a public API, regenerate the docs in the
same change (`./zuke apiDocs`) — `ci` includes `apiDocsCheck`, which fails on
stale generated docs.

## Coding standards (non-negotiable)

These mirror [`AGENTS.md`](./AGENTS.md), which is the source of truth for how
code in this repo is written (`CLAUDE.md` is a one-line pointer to it):

1. **Strict, strongly-typed TypeScript.** Never use `any` (the `no-explicit-any`
   lint rule is on). Never use `as` to force a type or the non-null assertion
   `!` to silence the compiler — narrow with control flow and type guards
   instead. The single sanctioned escape is a `// @ts-expect-error` in a test
   that deliberately exercises a runtime guard against type-unsafe input, with a
   comment explaining why. Do not use it in `src/`.
2. **Everything must pass.** Linting, formatting, type-checking, and tests are
   all enforced by `node build.ts ci`.
3. **Keep coverage at 95%+** (lines and branches) at all times. New code needs
   new tests in the same change.
4. **Document the public API.** Every exported symbol carries a JSDoc comment;
   match the existing density and tone.
5. **Tests are hermetic and fast.** No network and no reliance on ambient tools.
   When a test needs a subprocess, invoke `RuntimeTasks.execPath()` (the running
   runtime), which is always present and shell-free.
6. **No dead code.** Remove unreachable branches, unused helpers, and fallbacks
   that can never fire — tighten the types so the impossible state is
   unrepresentable rather than guarding it with an arm that never runs.
   Narrowing the type system itself forces (a `?? fallback` after `Map.get`, an
   `instanceof Error` check in a `catch`) is not dead code; see
   [`AGENTS.md`](./AGENTS.md#coding-guidelines-non-negotiable) for the full
   rule.
7. **Reuse the helper; never paste a second copy.** Look for the existing one
   before writing a new one — `packages/core/src/internal.ts`, `tooling.ts`,
   `shell.ts`, `file.ts` and friends, plus the package's own unexported modules
   (`packages/gh/src/api.ts` and `credentials.ts` are the pattern). A near-copy
   differing by a constant or a message is a copy-paste: parameterise the
   difference and keep one implementation. Copies drift, and the drift is where
   the bugs live — a guard or an escape must have exactly one implementation.
   Prefer an unexported module in the same package; a new `@zuke/core` export is
   for genuinely cross-package needs and brings the API-doc obligations with it.
   Do not unify what merely looks alike: two wrappers mirroring two real CLIs is
   not duplication, and an abstraction bigger than the duplication it removes is
   worse than the duplication.
8. **SOLID, in the shapes this codebase takes.** One domain per file; extend
   through the settings lambda rather than a behaviour-switching flag; keep
   `buildArgs()` pure in every settings subclass; pass the narrow type a
   function needs instead of a whole settings object; and depend on the seam —
   `StateHost`/`StateStore`, an injected `fetch`, `EnvReader` — not on `Deno.*`
   or a global, which is also what keeps the tests hermetic. See
   [`AGENTS.md`](./AGENTS.md#coding-guidelines-non-negotiable) for each
   principle's concrete form.

See the architecture notes in [`AGENTS.md`](./AGENTS.md#architecture-notes) for
how targets, the dependency graph, the shell `$`, and tool wrappers fit
together.

## Commit messages

We follow [Conventional Commits](https://www.conventionalcommits.org/) and the
repository squash-merges pull requests, so the PR title and description become
the squash commit that [release-please](./RELEASING.md) parses.

- Use the imperative mood and explain the _why_, not just the _what_.
- Keep commit bodies to prose. **Do not put code snippets in commit message
  bodies** — release-please uses a strict parser, and a code fragment with
  parentheses can make it silently drop the whole commit from the release. Put
  illustrative code in the PR discussion instead.
- Keep changes small and focused so they stay reviewable.

## Pull requests

1. File the issue that describes the work (feature request, bug report, or
   chore) if one does not exist yet.
2. Fork and create a topic branch from `master`.
3. Make your change, adding tests and docs in the same PR.
4. Run `deno task ci` and make sure it is green.
5. Open a pull request with a clear description of the change and its
   motivation, closing the issue with `Closes #<n>`.
6. Update `README.md`, JSDoc, and the relevant docs in `docs/` whenever
   behaviour changes.

## Code review

Every change reaches `master` through a pull request — there is no direct push
path — and review has documented requirements:

**How review is conducted.** Each PR is reviewed by (1) the required CI gate
(`deno task ci`, the same gate you run locally), (2) the AI reviewers, which
post a security assessment and a code-quality assessment as PR comments, and (3)
a human maintainer, who reads the diff and every reviewer finding. AI findings
are advisory: a maintainer addresses each one or answers it on the thread,
quoting the finding's id — they never merge unexamined.

**What must be checked.** Reviewers verify that the change:

- is correct, and covered by tests per the testing policy above (unit +
  integration in the same PR; e2e for cross-process or cross-OS behaviour);
- introduces no security regression (injection, privilege escalation, secret
  exposure — see the [assurance case](./docs/assurance-case.md) for the
  boundaries to respect);
- meets the coding standards above (strict types, no `any`/`as`/`!`, JSDoc on
  all public symbols) and keeps coverage at 95%+;
- adds no duplicated logic: a helper that already exists is imported rather than
  retyped, and a near-copy that differs by a constant is parameterised into one
  implementation. A second copy of a guard, an escape, or a credential
  resolution is treated as a defect, not a style note;
- respects the SOLID shapes above — one domain per file, extension through the
  settings lambda, narrow parameter types, and dependencies on the injectable
  seam rather than on `Deno.*` or a global;
- updates the affected docs in the same PR, and regenerates the API docs on any
  public-API change;
- carries a Conventional Commit PR title, since the squash subject is what
  release-please parses.

**What is required to be acceptable.** A PR merges only when the required status
checks are green, every AI-reviewer finding has been fixed or answered, and a
maintainer approves. Larger features additionally get an adversarial review pass
before the PR is finalized (see
[`AGENTS.md`](./AGENTS.md#adversarial-review-every-feature)).

## Reporting bugs and requesting features

- Search [existing issues](https://github.com/zuke-build/zuke/issues) first.
- For bugs, include a minimal reproduction, the Deno version, and what you
  expected versus what happened.
- For ideas and open-ended questions, open an
  [issue](https://github.com/zuke-build/zuke/issues) with the relevant label.

## Security

Please **do not** open public issues for security vulnerabilities. Follow the
private reporting process in [`SECURITY.md`](./SECURITY.md) instead.

## Developer Certificate of Origin

Contributions are accepted under the
[Developer Certificate of Origin 1.1](https://developercertificate.org/) (DCO).
By opening a pull request you certify that you wrote the contribution (or
otherwise have the right to submit it) and that you may license it under this
project's [MIT License](./LICENSE). A `Signed-off-by:` trailer (`git commit -s`)
is welcome as an explicit record, but submitting the pull request itself
constitutes your certification.

## License

By contributing, you agree that your contributions will be licensed under the
project's [MIT License](./LICENSE).
