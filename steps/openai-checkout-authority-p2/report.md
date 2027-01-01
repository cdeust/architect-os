# Report: `openai-checkout-authority-p2`

What the step built, how it was checked and who reviewed it, written by the host once the last review was over. Architect OS laid out this page without a model, from the record of the step and the receipts of its reviews. Each text a model wrote is shown as written, in an indented code block.

Each quoted text stands under the session that wrote it: the build for its departures from the plan, each review for its verdict. The host reworded none of them, and a reason of the host that refused a verdict may quote one.

A character a person cannot see shows in a quoted text as its code, `\u{…}`, and a backslash a text holds before `u{` shows as `\u{5c}`: each code stands for one character the host coded.

- Admission receipt (SHA-256): `9b33d5ed815b9711b3c46e8c0a3941e2d1847f29c9016d9799d6bdeab2fd8c31`

## Outcome

Whether the step passed and, when it did not, each reason the host recorded.

The step passed: the build completed, every check passed and every review accepted the change, found each acceptance criterion met.

## What was built

Who wrote the change, the plan the operator approved for it, and each departure from that plan the build declared, in its own words.

The change was written by the model `gpt-6.3-astra` of `openai`, with `medium` effort, in 69 seconds; the session completed.

The plan the operator approved is `plan.md`, next to this page, and its specification `spec.md`; the build was given `brief.md`, laid out from the same plan.

The work items of the plan, and how many judgments of their acceptance criteria by the reviews found them met:

| Work item | Size (story points) | Acceptance criteria | Judgments that found them met |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | `AC-001`, `AC-002` and `AC-003` | 3 of 3 judgments |
| `TICKET-002` | 5 | `AC-007` and `AC-008` | 2 of 2 judgments |
| `TICKET-003` | 5 | `AC-004` and `AC-005` | 2 of 2 judgments |
| `TICKET-004` | 3 | `AC-006` | 1 of 1 judgment |
| `TICKET-005` | 2 | `AC-009` | 1 of 1 judgment |
| `TICKET-006` | 2 | `AC-010` | 1 of 1 judgment |
| `TICKET-007` | 1 | `AC-011` and `AC-012` | 2 of 2 judgments |

The departures from the plan the build declared:

The build declared no departure from the plan.

## Acceptance criteria and their proof

For each acceptance criterion of the step, what each review decided and the lines it cites as proof. The host found each cited line, as quoted, in the worktree the build left, or, for a line the page says so of, at the commit the build or the step started from; judging that it proves the criterion is the review's.

The text of each criterion is in `spec.md`, next to this page.

### `AC-001`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:9: const EXPECTED = realpathSync.native(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
      features/steps/launcher-checkout.ts:40:   assert.strictEqual(checkoutOf(source), EXPECTED, `LAUNCHER_CHECKOUT of ${SOURCE}`);
      features/steps/launcher-checkout.ts:45:   assert.strictEqual(checkoutOf(compiled), EXPECTED, `LAUNCHER_CHECKOUT of ${COMPILED}`);

  Its reason:

      Both existing checkoutOf assertions compare independently against the physical checkout derived from the location of the step file.

### `AC-002`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      packages/sandbox/tsconfig.json:3:   "compilerOptions": { "outDir": "dist", "rootDir": "." },
      features/steps/launcher-checkout.ts:10: const SOURCE = join(EXPECTED, 'packages', 'sandbox', 'src', 'step-admission.ts');
      features/steps/launcher-checkout.ts:11: const COMPILED = join(EXPECTED, 'packages', 'sandbox', 'dist', 'src', 'step-admission.js');
      features/steps/launcher-checkout.ts:23:   assert.strictEqual(import.meta.resolve(url), url);
      features/steps/launcher-checkout.ts:32:   assert.notStrictEqual(source.readStepAdmission, compiled.readStepAdmission);
      features/steps/launcher-checkout.ts:91:     for (const reader of [source.readStepAdmission, compiled.readStepAdmission]) {

  Its reason:

      The loader imports the source and build artifact independently by their exact URLs, checks that their reader functions are distinct, and exercises both.

### `AC-003`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:21:   assert.strictEqual(realpathSync.native(file), file);
      features/steps/launcher-checkout.ts:31:   const compiled = await load(COMPILED);

  Its reason:

      The physical path check throws before module resolution can substitute another extension. The step awaits that load without catching the error or skipping.

### `AC-004`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:93:         () => reader(negativeFile, worktree, negativeRoot),
      features/steps/launcher-checkout.ts:96:       assert.deepStrictEqual(reader(positiveFile, worktree, positiveRoot), expectedObject);
      packages/sandbox/src/step-admission.ts:502:   launcherCheckout = LAUNCHER_CHECKOUT,
      packages/sandbox/src/step-admission.ts:506:   const authority = authorityFloor(
      packages/sandbox/src/step-admission.ts:520:   return JSON.parse(readPrivateText(path, authority.uid, 'STEP_ADMISSION_REQUIRED')) as unknown;

  Its reason:

      Both call sites pass exactly the file, separate worktree, and authority directory. Neither replaces the reader or its filesystem checks, and neither supplies the checkout override.

### `AC-005`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:71:       assert.ok((mode & 0o022) === 0 || (mode & 0o1000) !== 0, dir);
      features/steps/launcher-checkout.ts:75:     using inside = mkdtempDisposableSync(join(EXPECTED, '.launcher-authority-'));
      features/steps/launcher-checkout.ts:81:     assert.strictEqual(dirname(negativeRoot), EXPECTED);
      features/steps/launcher-checkout.ts:94:         (error: unknown) => error instanceof Error && error.message === 'STEP_ADMISSION_REQUIRED',

  Its reason:

      The private authority is a direct child of the physical checkout and a sibling of packages. The setup checks ancestor ownership and permissions so an unsafe ancestor cannot mask a wrong checkout root. An accepted read or a different error fails the assertion for either reader.

### `AC-006`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:58:   writeFileSync(file, '{ "fixture": true }\n', { flag: 'wx', mode: 0o600 });
      features/steps/launcher-checkout.ts:82:     assert.strictEqual(dirname(positiveRoot), dirname(worktree));
      features/steps/launcher-checkout.ts:83:     assert.notStrictEqual(positiveRoot, worktree);
      features/steps/launcher-checkout.ts:84:     assert.ok(!positiveRoot.startsWith(EXPECTED + sep));
      features/steps/launcher-checkout.ts:90:     assert.deepStrictEqual(readFileSync(positiveFile), readFileSync(negativeFile));
      features/steps/launcher-checkout.ts:96:       assert.deepStrictEqual(reader(positiveFile, worktree, positiveRoot), expectedObject);

  Its reason:

      The external authority is a distinct sibling of the worktree. The test compares the actual bytes before requiring both readers to return the expected object.

### `AC-007`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:49:   const physical = realpathSync.native(path);
      features/steps/launcher-checkout.ts:51:   assert.strictEqual(stat.uid, process.getuid!());
      features/steps/launcher-checkout.ts:52:   assert.strictEqual(stat.mode & 0o077, 0);
      features/steps/launcher-checkout.ts:76:     using outside = mkdtempDisposableSync(join(tmpdir(), 'launcher-authority-'));
      features/steps/launcher-checkout.ts:77:     using tree = mkdtempDisposableSync(join(tmpdir(), 'launcher-worktree-'));
      features/steps/launcher-checkout.ts:59:   assert.strictEqual(privatePath(file), file);

  Its reason:

      The step uses fresh directories and exclusively created fixture files. It resolves temporary path aliases and checks ownership and privacy before use. The readers receive only fixture paths, not a host authority or delivery receipt.

### `AC-008`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:75:     using inside = mkdtempDisposableSync(join(EXPECTED, '.launcher-authority-'));
      features/steps/launcher-checkout.ts:76:     using outside = mkdtempDisposableSync(join(tmpdir(), 'launcher-authority-'));
      features/steps/launcher-checkout.ts:77:     using tree = mkdtempDisposableSync(join(tmpdir(), 'launcher-worktree-'));
      features/steps/launcher-checkout.ts:57:   const file = join(root, 'fixture.json');

  Its reason:

      Each fresh directory is registered for disposal immediately. An exception in a later initializer or during the step disposes the previously registered directories and any fixture files inside them, without removing their parents or siblings.

### `AC-009`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      package.json:47:     "typecheck": "node scripts/require-run.mjs && tsc -b",
      package.json:50:     "test:files": "node scripts/require-run.mjs && node scripts/test-files.mjs",
      features/repository/launcher-checkout.feature:16:     When the step admission is loaded from its source file and from its compiled file
      features/repository/launcher-checkout.feature:17:     Then both readers refuse the checkout authority but read the identical JSON from a separate authority
      scripts/test-files.mjs:19: // Exit: 0 every planned scenario ran and passed; 1 a scenario failed, or the run was not the plan, or the support code

  Its reason:

      The named scenario reaches the assertions for both real readers, and the unchanged test runner requires the selected scenarios to execute. The final-tree host run under the admitted launcher reported both commands exiting 0, with 444 scenarios and 1,407 steps passing and none skipped.

### `AC-010`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      docs/design/journal/524.md:12: ./aos -- npm run typecheck
      docs/design/journal/524.md:13: ./aos -- npm run test:files -- features/repository/launcher-checkout.feature packages/sandbox/features/authority-floor.feature packages/sandbox/features/step-admission.feature packages/sandbox/features/step-admission-next.feature packages/sandbox/features/step-admission-issuer.feature
      docs/design/journal/524.md:16: Les deux commandes ont renvoyé le code 0. Les 444 scénarios et les 1 407 étapes ont réussi, sans aucun scénario ni aucune étape ignorés. Les deux lecteurs ont refusé l’autorité interne avec `STEP_ADMISSION_REQUIRED` et décodé l’objet attendu à partir des mêmes octets dans l’autorité externe.
      docs/design/journal/524.md:18: Ces résultats concernent uniquement cet arbre. Les commandes n’ont pas été rejouées dans le conteneur de Build, dépourvu de `node_modules`.

  Its reason:

      The French journal now records the complete selection, including the next and issuer features, both exit codes, the pass and skip counts, and both reader outcomes. It distinguishes the admitted-host run from the Build container. The final-tree host results agree with the recorded commands and counts.

### `AC-011`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/repository/launcher-checkout.feature:12:   Scenario: both Step readers enforce the launcher checkout by default
      features/steps/launcher-checkout.ts:91:     for (const reader of [source.readStepAdmission, compiled.readStepAdmission]) {
      docs/design/journal/524.md:1: ## 524. Vérifier le checkout par défaut à la lecture d’une admission Step (1er janvier 2027)

  Its reason:

      The host inventory shows exactly the three approved project files: two regression files and one new journal entry. The six reserved host records are counted separately. No dependency, production, generated output, credentials, permissions, policy, existing journal, or Gate file appears in the patch inventory.

### `AC-012`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      tools/deliver/targets/architect-os.json:5:   "destination": "main",
      tools/deliver/src/infrastructure/hosted-delivery.ts:47:       BUILD_SHA: z.literal(commit),
      rattle/planning_route/specs/Lib.antt:221: draft_publication it = cond it.hosted MustDraft (cond it.draft_requested MustDraft ReadyAllowed)
      tools/deliver/src/infrastructure/gh-forge.ts:399:     if (pull.draft !== (request.draft === true))
      tools/deliver/src/infrastructure/gh-forge.ts:406:     if (pull.head.sha !== request.hash) {
      docs/design/ruleset-main.json:13:   "bypass_actors": [],
      docs/design/ruleset-main.json:43:         "required_approving_review_count": 1,
      docs/design/ruleset-main.json:46:         "require_code_owner_review": true,
      tools/workflow-programs/src/application/reading.ts:93:   demand(approves(decision, head), 'merge held: the owner has not approved this head');

  Its reason:

      The patch leaves the delivery target, hosted publisher, and approval rules unchanged. Hosted delivery requires a draft and binds it to the Build commit; the forge does not accept a ready response or one at a different SHA. The local ruleset requires approval and code-owner review without bypass actors, and the merge resolver requires the owner's approval for the exact head. Live verification remains outstanding for Deliver.

## Checks played

Each command the host ran on the changed code after the build, in the order of the plan, and its result.

- `compile`: runs `node '${launcher}/change-check.mjs' compile`, for at most 32 minutes: passed in 20 seconds.
- `scenarios`: runs `node '${launcher}/change-check.mjs' scenarios`, for at most 32 minutes: passed in 798 seconds.
- `witness`: runs `node '${launcher}/change-check.mjs' witness`, for at most 32 minutes: passed in 37 seconds.

## Reviews

Each review of the change: its model, its verdict and each of its findings. Every finding is left open: no session acted on it after the review.

### `acceptance`

Made by the model `gpt-6.2-sol` of `openai`, with `high` effort, in 177 seconds, on every dimension. Its verdict: `accept`.

No finding.

What it says it did not check:

- Item 1:

      The native path guard threw ENOENT on the missing compiled artifact in the review workspace. The full Cucumber scenario was not replayed without the artifact because installed dependencies were absent.

- Item 2:

      No separate macOS run or fault-injection run was available to observe cleanup after partial setup or reader failure. Cleanup on those paths was reviewed from the scoped disposers.

- Item 3:

      The baseline copies of the two regression files and the six host-generated steps/ records were not available in the workspace. Scope was checked against the host inventory, and the original root assertions were corroborated by journal §485.

- Item 4:

      The earlier tree named in the journal was not independently inspected. The host checks for the final tree confirmed the same commands and results.

- Item 5:

      No live pull request or GitHub approval settings were checked. Deliver must verify the open draft against the expected repository, base, branch, and exact Build commit; maintainers must verify the live approval requirements.

## What is not proved or left to do

What the reviews left undecided or did not check, then what this page never establishes.

- The review `acceptance` names 5 things it did not check, quoted under its verdict.
- The target description admitted for this step asks the delivery for a gate of the host, green for the delivered commit, and for the jobs `gate / gate-linux` of the workflow `gate-push` of continuous integration, green for the delivered commit before the work branch is pushed. This page, laid out before the delivery, holds none of its results.
- The delivery applies the description it reads when it runs, and its part of the pull request says what it required.
- The host found each line a review cites, as quoted, in the worktree the build left or at the commit the build or the step started from; it did not judge that the line proves what the review says. A line found only at such a commit, a line removed since, may be all a met criterion cites: right for a criterion that asks to remove it, and the host does not tell that case from another.
- This page does not show the text of the files the host kept: their SHA-256 is below. They stay in the private state of the host, and a hosted Build also uploads those of its passes that were not accepted with its run on GitHub. The transcripts of the sessions are not kept: the host writes them under the run, which the first admission after the run has ended removes, and no SHA-256 binds them.

## Receipts this page is bound to

The SHA-256 of each file the host laid out this page from. The record of the step, record.json next to this page, holds the SHA-256 of this page in turn.

- The admission receipt of the step, in the host authority of the operator: `9b33d5ed815b9711b3c46e8c0a3941e2d1847f29c9016d9799d6bdeab2fd8c31`.
- `brief.md`, next to this page: `abda88b1990fc9b004804ee654ccc17e09b6dc7dec87a42f672ae3d6204cb927`.
- `step.json`, next to this page: `a314ea48c6487d1960b95b55e0514029256c7689a3ca21f5167afc680829d299`.
- `spec.md`, next to this page: `b987556aae53a84e1a86f6cc302175f563c2c0a0d1121f34980e0b3ba543fe02`.
- `plan.md`, next to this page: `3928a25266b554af622bf8d1b5bc490398bada8f10bb646e1acec3a091746b3a`.
- `tools/plan/plan-form.json`, the words of this page, in the launcher: `7847b245261a728661273aabfe4e584adf040b0b9b03f4e91464231b360af29d`.
- `check.compile.json`, kept by the host under the run `rNjwpTV`: `d16c3bdcb0e4a93aaf14bf8dab0988da5e20c163de3c61273085bf5cef1cb68a`.
- `check.scenarios.json`, kept by the host under the run `rNjwpTV`: `c50f03d436b59793ff2e22aa853e719e72ad6abaacd6d609227bfa6693c89e77`.
- `check.witness.json`, kept by the host under the run `rNjwpTV`: `ff1ff6080b348c604f5f2100808d51d87009c6bf3305b8f07aacca304a6f5f38`.
- `review.acceptance.verdict.json`, kept by the host under the run `rNjwpTV`: `143372afce29e275906d57cdedb71c2e392da3af9c42dd8181cd045f2617a677`.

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
