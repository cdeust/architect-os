# Report: `launcher-root-delivered`

What the step built, how it was checked and who reviewed it, written by the host once the last review was over. Architect OS laid out this page without a model, from the record of the step and the receipts of its reviews. Each text a model wrote is shown as written, in an indented code block.

Each quoted text stands under the session that wrote it: the build for its departures from the plan, each review for its verdict. The host reworded none of them, and a reason of the host that refused a verdict may quote one.

A character a person cannot see shows in a quoted text as its code, `\u{…}`, and a backslash a text holds before `u{` shows as `\u{5c}`: each code stands for one character the host coded.

- Admission receipt (SHA-256): `7dfc47c94d4fc0e2b1e043deb33b3e8caa122719dfad325bc4d746f9dddeebc0`

## Outcome

Whether the step passed and, when it did not, each reason the host recorded.

The step passed: the build completed, every check passed and every review accepted the change, found each acceptance criterion met.

## What was built

Who wrote the change, the plan the operator approved for it, and each departure from that plan the build declared, in its own words.

The change was written by the model `claude-sonnet-5-5` of `anthropic`, with `medium` effort, in 79 seconds; the session completed.

The plan the operator approved is `plan.md`, next to this page, and its specification `spec.md`; the build was given `brief.md`, laid out from the same plan.

The work items of the plan, and how many judgments of their acceptance criteria by the reviews found them met:

| Work item | Size (story points) | Acceptance criteria | Judgments that found them met |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | `AC-004` | 1 of 1 judgment |
| `TICKET-002` | 1 | `AC-003` | 1 of 1 judgment |
| `TICKET-003` | 2 | `AC-001` | 1 of 1 judgment |
| `TICKET-004` | 2 | `AC-002`, `AC-005` and `AC-007` | 3 of 3 judgments |
| `TICKET-005` | 1 | `AC-006` | 1 of 1 judgment |

The departures from the plan the build declared:

The build declared no departure from the plan.

## Acceptance criteria and their proof

For each acceptance criterion of the step, what each review decided and the lines it cites as proof. The host found each cited line, as quoted, in the worktree the build left, or, for a line the page says so of, at the commit the build or the step started from; judging that it proves the criterion is the review's.

The text of each criterion is in `spec.md`, next to this page.

### `AC-001`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      packages/sandbox/src/step-admission.ts:2: import { findPackageJSON } from 'node:module';
      packages/sandbox/src/step-admission.ts:485: export const LAUNCHER_CHECKOUT = resolve(dirname(findPackageJSON(import.meta.url)!), '..', '..');
      packages/sandbox/src/code-tool.ts:35: export const PKG = dirname(findPackageJSON(import.meta.url)!);

  Its reason:

      The constant is two levels above the manifest's directory and uses the same call form as PKG. The fileURLToPath computation that went up three directories is removed, and no guard, fallback or refusal code is added.

### `AC-002`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:9: const EXPECTED = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
      features/steps/launcher-checkout.ts:18:   this.state['launcherCheckout'] = { source: await checkoutOf(SOURCE), compiled: await checkoutOf(COMPILED) };
      features/steps/launcher-checkout.ts:25:   assert.strictEqual(read(this, 'source'), EXPECTED, `LAUNCHER_CHECKOUT of ${SOURCE}`);
      features/steps/launcher-checkout.ts:29:   assert.strictEqual(read(this, 'compiled'), EXPECTED, `LAUNCHER_CHECKOUT of ${COMPILED}`);
      features/repository/launcher-checkout.feature:7:   Scenario: the source file and the compiled file both give the root of the checkout

  Its reason:

      The feature holds one scenario, and the oracle comes only from the step file's own location. Both files are loaded by path and compared strictly, each in its own step. The host's tsc -b exited 0 and the scenario passes. cucumber.mjs is not in the diff.

### `AC-003`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:29:   assert.strictEqual(read(this, 'compiled'), EXPECTED, `LAUNCHER_CHECKOUT of ${COMPILED}`);
      features/repository/launcher-checkout.feature:9:     Then the launcher checkout of the source file is the root of this checkout

  Its reason:

      In the host's witness run on the starting commit, the failure is at line 29, the compiled step. Its message names packages/sandbox/dist/src/step-admission.js and its actual value is '<copy>/packages'. The source step comes first and is not the one that failed.

### `AC-004`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:17:   // No catch and no build: an absent compiled file fails here, at load.
      features/steps/launcher-checkout.ts:14:   ((await import(pathToFileURL(file).href)) as { LAUNCHER_CHECKOUT: unknown }).LAUNCHER_CHECKOUT;

  Its reason:

      The dynamic import of a missing file rejects inside the When step. Nothing catches it, so the scenario fails there and is neither skipped nor passed. The step file imports no build tool and starts no process.

### `AC-005`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      packages/sandbox/src/step-admission.ts:497:   launcherCheckout = LAUNCHER_CHECKOUT,
      packages/sandbox/src/step-admission.ts:485: export const LAUNCHER_CHECKOUT = resolve(dirname(findPackageJSON(import.meta.url)!), '..', '..');

  Its reason:

      The diff touches only the import line and the constant. Name, export, parameters, refusals and messages are unchanged. authority-floor.feature is not among the changed files. The host played the packages/sandbox features and found 0 failing with the change alone. At source depth, the manifest's directory plus two levels up gives the same root as before.

### `AC-006`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      docs/design/journal/485.md:1: ## 485. Ancrer la racine du lanceur sur le manifeste du paquet, pas sur la profondeur du module (30 décembre 2026)
      packages/sandbox/src/step-admission.ts:2: import { findPackageJSON } from 'node:module';

  Its reason:

      Exactly four paths differ: one modified and three added. There is no manifest, lockfile or configuration file among them. The only new import is from node:module. The journal entry is in French and describes this change.

### `AC-007`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:18:   this.state['launcherCheckout'] = { source: await checkoutOf(SOURCE), compiled: await checkoutOf(COMPILED) };

  Its reason:

      The steps only import modules and compare values: they write no file and use no network. The build output under dist/ is ignored by .gitignore, so git status shows nothing beyond the four paths.

## Checks played

Each command the host ran on the changed code after the build, in the order of the plan, and its result.

- `compile`: runs `node '${launcher}/change-check.mjs' compile`, for at most 32 minutes: passed in 18 seconds.
- `scenarios`: runs `node '${launcher}/change-check.mjs' scenarios`, for at most 32 minutes: passed in 370 seconds.
- `witness`: runs `node '${launcher}/change-check.mjs' witness`, for at most 32 minutes: passed in 22 seconds.

## Reviews

Each review of the change: its model, its verdict and each of its findings. Every finding is left open: no session acted on it after the review.

### `acceptance`

Made by the model `claude-opus-5-5` of `anthropic`, with `medium` effort, in 27 seconds, on every dimension. Its verdict: `accept`.

No finding.

What it says it did not check:

- Item 1:

      AC-004 was established by reading the code, not by running it. Running it would mean deleting packages/sandbox/dist/src/step-admission.js in a copy of the tree and playing the scenario there.

- Item 2:

      AC-007's two consecutive runs were not played by this session. Determinism was judged from the step file, which writes nothing, builds nothing and reaches no network, and from .gitignore, which ignores dist/.

- Item 3:

      Behaviour on a Node version without findPackageJSON was not checked. code-tool.ts PKG already carries the same risk.

## What is not proved or left to do

What the reviews left undecided or did not check, then what this page never establishes.

- The review `acceptance` names 3 things it did not check, quoted under its verdict.
- The target description admitted for this step asks the delivery for a gate of the host, green for the delivered commit, and for the jobs `gate / gate-linux` of the workflow `gate-push` of continuous integration, green for the delivered commit before the work branch is pushed. This page, laid out before the delivery, holds none of its results.
- The delivery applies the description it reads when it runs, and its part of the pull request says what it required.
- The host found each line a review cites, as quoted, in the worktree the build left or at the commit the build or the step started from; it did not judge that the line proves what the review says. A line found only at such a commit, a line removed since, may be all a met criterion cites: right for a criterion that asks to remove it, and the host does not tell that case from another.
- This page does not show the text of the files the host kept: their SHA-256 is below. They stay in the private state of the host, and a hosted Build also uploads those of its passes that were not accepted with its run on GitHub. The transcripts of the sessions are not kept: the host writes them under the run, which the first admission after the run has ended removes, and no SHA-256 binds them.

## Receipts this page is bound to

The SHA-256 of each file the host laid out this page from. The record of the step, record.json next to this page, holds the SHA-256 of this page in turn.

- The admission receipt of the step, in the host authority of the operator: `7dfc47c94d4fc0e2b1e043deb33b3e8caa122719dfad325bc4d746f9dddeebc0`.
- `brief.md`, next to this page: `39c982633e84ae5c79f1a7ad84c98581412564d37e8ac28ecc63fdf85d84ff55`.
- `step.json`, next to this page: `b2a721270a1a6e2401d375edf2ab04ce7d09ea962d73d20716763f2c240d1f76`.
- `spec.md`, next to this page: `b69da8834a1a8cb840c5b5a45c0edb23764631b229f3ea58475682e0e5634b5f`.
- `plan.md`, next to this page: `9b04037ed7a93e418048a7a822897f6e596027a7ea5a7c8927e538cfff7159a7`.
- `tools/plan/plan-form.json`, the words of this page, in the launcher: `7847b245261a728661273aabfe4e584adf040b0b9b03f4e91464231b360af29d`.
- `check.compile.json`, kept by the host under the run `rQHkicU`: `38e27104256a666df38654fc87cac6e78eef5eb95dff45a66540e9d7908819de`.
- `check.scenarios.json`, kept by the host under the run `rQHkicU`: `5c10fa9f8c01c3ab7d96ff2f0795b0278d6b53dac2259e05b82c85ec917d1bf4`.
- `check.witness.json`, kept by the host under the run `rQHkicU`: `80b055a07424ff7d24efbe52c9f5e0925e20c769cc461a619d8e4bcd8b7ae22a`.
- `review.acceptance.verdict.json`, kept by the host under the run `rQHkicU`: `c0b03b45c67f1bd8d9a3b1558c404a5ab2587aef9929afcedb4879cf4c838b0f`.

## Words used on this page

- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Build**: The model session that writes the change, inside an isolated copy of the repository.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Review**: A model session, other than the one that built the change, that reads it and judges each acceptance criterion.
- **Effort**: How much reasoning a model session may spend, from low to max.
- **Host**: The Architect OS program that runs on the operator's machine, starts every session and commits the result. No model can change what it does.
- **Verdict**: What a review returns: accept, or request changes, with a status for each acceptance criterion and each declared departure. The host refuses a verdict that cites a line it finds, as quoted, neither in the worktree the build left nor at the commit the build or the step started from.
- **Finding**: A problem a review reports, at a file and a line. A finding of the level proposal never blocks; any other blocks the step.
- **Departure**: A point where the build says it did not follow the brief, and what it did instead. Each review verifies it, refutes it or says it did not check it.
- **Receipt**: A file the host wrote at a moment of the work, named here by its SHA-256, so anyone holding it can check it is the one this page was laid out from.
