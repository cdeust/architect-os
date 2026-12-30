# Contributing

Thank you for contributing. Read [`CLAUDE.md`](CLAUDE.md) first: on one page, it is the contract the review applies. Look up a command or the detail of a boundary in the [engineering reference](docs/engineering.md), and what the tests need on your machine in [Testing](docs/testing.md).

## Workflow

1. Fork or branch from `main`. Work in a branch; never push to `main` directly.
2. Follow the [quick start](docs/first-plan.md) to install the pinned Node, mark a runtime root and install dependencies.
3. Make the change with its tests (see "Adding a brick" in `CLAUDE.md`).
4. Run `./aos -- npm run check` and make it pass (`./aos -- npm test`: typecheck, prettier, tests and architecture guard are all scenarios). Run `./aos -- npm run format` to fix formatting.
5. Open a pull request. A pull request is mandatory for every change. With write access, push the branch and have the delivery App open it: `gh workflow run pull-request-delivery.yml --ref main -f branch=<branch> -f head_sha=<sha> -f title=<title> -f body="$(cat <file>)"`, dispatched by the repository owner's account. The owner approves every pull request, and GitHub lets nobody approve one they opened. The CI gate (`.github/workflows/gate.yml`, `./aos -- npm run gate`) reports two required checks, `gate-linux` and `gate-macos`. A third, `aos-verdict`, says that the gate and the Claude review passed on this commit; the App `aos-verdict-cdeust` posts it, and it counts from that App alone. The ruleset of `main` requires a pull request, the approval of the code owner (`.github/CODEOWNERS`) and the first two checks, and no account bypasses it; once the file is applied, it requires `aos-verdict` too (`docs/infrastructure.md`, "How a pull request reaches `main`"); the Claude review runs on a pull request whose head is a branch of this repository and applies `CLAUDE.md`, and the merge resolver merges a pull request whose gate is green and whose review and code owner approve the same commit. Push after the approval and it must be given again. A pull request from a fork gets the gate and no Claude review (the job condition of `claude-review.yml`: no runner and no secret for a fork); so it never gets `aos-verdict` and the resolver does not merge it. A maintainer takes its commits on a branch of this repository, and the App opens the pull request that is reviewed and merged.
6. Address review comments with new commits on the same branch.

A change that records what it proved, decided or missed adds one section to the journal of the design, as a file of its own: `docs/design/journal/<number>.md`, the number alone as its name, first line `## <number>. <title>`, a number above every section of `main` and of the other open pull requests you can see. Its title ends with its date. A number missing on `main` belongs to an open or abandoned pull request and is never reused. If another pull request merges the same number first, git reports a conflict on that path: rename your file to the next number and renumber its title. The older files named `<number>-<slug>.md` are a closed list (sections 144 to 167): add none, rename none; the two numbered 167 are cited by their file names. `docs/design/journal.md` is closed at its section 143 and takes no new section, and a section once on `main` is sealed: never rewritten, renamed nor removed (`features/descriptive/journal.feature`, rule 8 of the gate, journal §145 and §168).

When a change alters a process, responsibility or rollout order shown in the README, on [How it works](docs/loop-in-detail.md) or on [the page of the pictures](docs/pictures.md), change the descriptive files of [the generated views](docs/diagrams/architecture/) (a brick, the overview, an explanation, the practices and edges of the playbook view, the words of the view the three repositories share and of the hero, its short form) and regenerate them (`./aos -- npm run diagram:architecture`, never by hand), and the matching reference in the same PR. Keep the existing diagrams and typography, distinguish implemented behavior from what is still to prove, and check the rendered layout as well as running the diagram scenarios.

## The maintainer's line

The steps above are for every change since 26 November 2026, the maintainer's included: the ruleset of `main` takes pull requests only, with no bypass. Before that date the maintainer's work landed on `feat/gate-1a`, a branch that is kept because the journal (`docs/design/journal.md`) is cited from outside by its sections, one commit at a time, and `main` followed by fast-forward to the same commit (design, decision 23). `./aos -- npm run deliver` is still written for that, and can no longer bring a commit to `main`: what it does depends on the commit it is given. With the remote branches where they were on 26 November 2026 (`feat/gate-1a` at `721b1861`, behind `main` at `2b5bd3cd`), a commit made after the tip of `main` stops in the preconditions with `les branches distantes diffèrent`, before any push (`tools/deliver/src/domain/plan.ts`: the branches behind the commit must be at one same parent). The tip of `main` itself passes them: the command then pushes its trial branch and, without `--until ci` and on green checks, `feat/gate-1a`, and never `main`. Any other commit is refused in the preconditions. Its publication phase, the fifth of six, is written to push `feat/gate-1a`, then `main`: that second push, outside a pull request, is what the ruleset refuses. Read in the code (`plan.ts`, `tools/deliver/src/application/deliver.ts`); the command was not played. The command and the ruleset of `feat/gate-1a` are retired or changed by a pull request of `tools/deliver` (`docs/infrastructure.md`, "What stays open").

## Rules that are checked

- Layers and boundaries are enforced by `./aos -- npm run arch`; do not weaken `.dependency-cruiser.cjs` without a documented reason.
- A brick without tests is refused. Each port has a contract test run against every adapter.
- Dependencies are pinned to exact versions (verify with `npm view <pkg> version`) and `package-lock.json` is committed.
- No secret in code, tests, logs or images.
- No branch-to-`main` comparison in CI or scripts.
- Update `docs/` and `CLAUDE.md` when a change alters architecture, boundaries or commands.

## Commits

Imperative subject (`feat: add quota adapter`), body explaining why when it is not obvious.
