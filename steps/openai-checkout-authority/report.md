# Report: `openai-checkout-authority`

What the step built, how it was checked and who reviewed it, written by the host once the last review was over. Architect OS laid out this page without a model, from the record of the step and the receipts of its reviews. Each text a model wrote is shown as written, in an indented code block.

Each quoted text stands under the session that wrote it: the build for its departures from the plan, each review for its verdict. The host reworded none of them, and a reason of the host that refused a verdict may quote one.

A character a person cannot see shows in a quoted text as its code, `\u{…}`, and a backslash a text holds before `u{` shows as `\u{5c}`: each code stands for one character the host coded.

- Admission receipt (SHA-256): `7576b28db5098cf2ccc29aa2cd4ceb3f142820d4d64c97f1068fa2f46db51b2b`

## Outcome

Whether the step passed and, when it did not, each reason the host recorded.

The step was refused, for these reasons:

- The review `acceptance` requested changes.

## What was built

Who wrote the change, the plan the operator approved for it, and each departure from that plan the build declared, in its own words.

The change was written by the model `gpt-6.3-astra` of `openai`, with `medium` effort, in 143 seconds; the session completed.

The plan the operator approved is `plan.md`, next to this page, and its specification `spec.md`; the build was given `brief.md`, laid out from the same plan.

The work items of the plan, and how many judgments of their acceptance criteria by the reviews found them met:

| Work item | Size (story points) | Acceptance criteria | Judgments that found them met |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | `AC-001`, `AC-002` and `AC-003` | 3 of 3 judgments |
| `TICKET-002` | 5 | `AC-007` and `AC-008` | 2 of 2 judgments |
| `TICKET-003` | 5 | `AC-004` and `AC-005` | 2 of 2 judgments |
| `TICKET-004` | 3 | `AC-006` | 1 of 1 judgment |
| `TICKET-005` | 2 | `AC-009` | 1 of 1 judgment |
| `TICKET-006` | 2 | `AC-010` | 0 of 1 judgment |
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

      Both preserved assertions use checkoutOf and compare each export independently against the physical checkout derived from the step file.

### `AC-002`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:10: const SOURCE = join(EXPECTED, 'packages', 'sandbox', 'src', 'step-admission.ts');
      features/steps/launcher-checkout.ts:11: const COMPILED = join(EXPECTED, 'packages', 'sandbox', 'dist', 'src', 'step-admission.js');
      features/steps/launcher-checkout.ts:21:   assert.strictEqual(realpathSync.native(file), file);
      features/steps/launcher-checkout.ts:23:   assert.strictEqual(import.meta.resolve(url), url);
      features/steps/launcher-checkout.ts:32:   assert.notStrictEqual(source.readStepAdmission, compiled.readStepAdmission);
      features/steps/launcher-checkout.ts:91:     for (const reader of [source.readStepAdmission, compiled.readStepAdmission]) {

  Its reason:

      The loader checks the physical paths and resolved URLs before import, rejects a shared reader function, and invokes both distinct exports.

### `AC-003`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:21:   assert.strictEqual(realpathSync.native(file), file);
      features/steps/launcher-checkout.ts:31:   const compiled = await load(COMPILED);

  Its reason:

      The compiled load is awaited without a catch or skip. The loader, exercised in isolation in the read-only workspace, rejected with ENOENT on the missing JavaScript file before reaching module resolution.

### `AC-004`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:93:         () => reader(negativeFile, worktree, negativeRoot),
      features/steps/launcher-checkout.ts:96:       assert.deepStrictEqual(reader(positiveFile, worktree, positiveRoot), expectedObject);
      packages/sandbox/src/step-admission.ts:502:   launcherCheckout = LAUNCHER_CHECKOUT,
      packages/sandbox/src/step-admission.ts:506:   const authority = authorityFloor(

  Its reason:

      Both calls pass exactly the real fixture file, separate worktree, and authority directory. Neither overrides the launcher checkout nor mocks the reader or authority floor.

### `AC-005`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:71:       assert.ok((mode & 0o022) === 0 || (mode & 0o1000) !== 0, dir);
      features/steps/launcher-checkout.ts:75:     using inside = mkdtempDisposableSync(join(EXPECTED, '.launcher-authority-'));
      features/steps/launcher-checkout.ts:81:     assert.strictEqual(dirname(negativeRoot), EXPECTED);
      features/steps/launcher-checkout.ts:94:         (error: unknown) => error instanceof Error && error.message === 'STEP_ADMISSION_REQUIRED',

  Its reason:

      The private negative authority is a direct child of the physical checkout and a sibling of packages. The ancestor and fixture checks guard against unrelated refusals. Acceptance under the incorrect packages root, or any error other than the exact refusal, fails the assertion.

### `AC-006`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:82:     assert.strictEqual(dirname(positiveRoot), dirname(worktree));
      features/steps/launcher-checkout.ts:83:     assert.notStrictEqual(positiveRoot, worktree);
      features/steps/launcher-checkout.ts:84:     assert.ok(!positiveRoot.startsWith(EXPECTED + sep));
      features/steps/launcher-checkout.ts:90:     assert.deepStrictEqual(readFileSync(positiveFile), readFileSync(negativeFile));
      features/steps/launcher-checkout.ts:96:       assert.deepStrictEqual(reader(positiveFile, worktree, positiveRoot), expectedObject);

  Its reason:

      The test checks physical paths and identical bytes before requiring both readers to return the decoded object. An unconditional refusal cannot pass.

### `AC-007`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:49:   const physical = realpathSync.native(path);
      features/steps/launcher-checkout.ts:51:   assert.strictEqual(stat.uid, process.getuid!());
      features/steps/launcher-checkout.ts:52:   assert.strictEqual(stat.mode & 0o077, 0);
      features/steps/launcher-checkout.ts:58:   writeFileSync(file, '{ "fixture": true }\n', { flag: 'wx', mode: 0o600 });
      features/steps/launcher-checkout.ts:76:     using outside = mkdtempDisposableSync(join(tmpdir(), 'launcher-authority-'));
      features/steps/launcher-checkout.ts:77:     using tree = mkdtempDisposableSync(join(tmpdir(), 'launcher-worktree-'));

  Its reason:

      The step uses only uniquely created directories and exclusive fixture files. It resolves paths and checks ownership and privacy before use, and passes explicit fixture authorities rather than reading a host receipt.

### `AC-008`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:75:     using inside = mkdtempDisposableSync(join(EXPECTED, '.launcher-authority-'));
      features/steps/launcher-checkout.ts:76:     using outside = mkdtempDisposableSync(join(tmpdir(), 'launcher-authority-'));
      features/steps/launcher-checkout.ts:77:     using tree = mkdtempDisposableSync(join(tmpdir(), 'launcher-worktree-'));
      features/steps/launcher-checkout.ts:87:     const negativeFile = fixture(negativeRoot);
      features/steps/launcher-checkout.ts:88:     const positiveFile = fixture(positiveRoot);

  Its reason:

      Each creation is immediately registered for disposal on normal or exceptional scope exit. Files are created only within already registered directories, so cleanup does not target their parents or siblings.

### `AC-009`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      package.json:47:     "typecheck": "node scripts/require-run.mjs && tsc -b",
      package.json:50:     "test:files": "node scripts/require-run.mjs && node scripts/test-files.mjs",
      scripts/test-files.mjs:291:   const ran = difference(plan.planned, executed);
      features/repository/launcher-checkout.feature:16:     When the step admission is loaded from its source file and from its compiled file
      features/repository/launcher-checkout.feature:17:     Then both readers refuse the checkout authority but read the identical JSON from a separate authority

  Its reason:

      The runner checks that the executed scenarios match the selection, and the step contains both actual calls for each reader. The supplied admitted-host transcript confirms typecheck and the requested test selection both exited 0, with 444 scenarios and 1,407 steps passed and none skipped.

### `AC-010`

- The review `acceptance` found it not met.

  It cites these lines, each found as quoted by the host:

      docs/design/journal/524.md:16: Non exécutées dans le conteneur de Build : Node 26.13.1 au lieu de 26.11.1, sans `node_modules` ni lecteur compilé. La vérification locale se limite à la lecture du code et aux contrôles statiques. Le refus et la réussite du témoin restent à confirmer à l’exécution.

  Its reason:

      The journal describes both cases in French, but omits the successful admitted-host verification and does not record the complete selection that ran. Record the full commands, exit statuses, and pass and skip counts in French.

### `AC-011`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/repository/launcher-checkout.feature:12:   Scenario: both Step readers enforce the launcher checkout by default
      features/steps/launcher-checkout.ts:91:     for (const reader of [source.readStepAdmission, compiled.readStepAdmission]) {
      docs/design/journal/524.md:1: ## 524. Vérifier le checkout par défaut à la lecture d’une admission Step (1er janvier 2027)

  Its reason:

      The approved file list matches the host's complete baseline comparison. Only the two regression files and the new numbered journal entry changed.

### `AC-012`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      rattle/planning_route/src/main.rt:438:     if it.hosted || it.draft_requested { PublicationMode::MustDraft } else { PublicationMode::ReadyAllowed }
      tools/deliver/src/infrastructure/hosted-delivery.ts:47:       BUILD_SHA: z.literal(commit),
      tools/deliver/src/infrastructure/gh-forge.ts:399:     if (pull.draft !== (request.draft === true))
      tools/deliver/src/infrastructure/gh-forge.ts:406:     if (pull.head.sha !== request.hash) {
      docs/design/ruleset-main.json:43:         "required_approving_review_count": 1,
      docs/design/ruleset-main.json:46:         "require_code_owner_review": true,
      .github/CODEOWNERS:4: * @cdeust

  Its reason:

      The baseline comparison leaves delivery code and approval configuration unchanged. Hosted delivery still requires a draft, binds it to the Build commit, and rejects a ready PR or wrong head. The local ruleset still requires approval and code-owner review. Live verification remains outstanding for Deliver.

## Checks played

Each command the host ran on the changed code after the build, in the order of the plan, and its result.

- `compile`: runs `node '${launcher}/change-check.mjs' compile`, for at most 32 minutes: passed in 23 seconds.
- `scenarios`: runs `node '${launcher}/change-check.mjs' scenarios`, for at most 32 minutes: passed in 679 seconds.
- `witness`: runs `node '${launcher}/change-check.mjs' witness`, for at most 32 minutes: passed in 34 seconds.

## Reviews

Each review of the change: its model, its verdict and each of its findings. Every finding is left open: no session acted on it after the review.

### `acceptance`

Made by the model `gpt-6.2-sol` of `openai`, with `high` effort, in 194 seconds, on every dimension. Its verdict: `request_changes`.

Its findings (1):

- a breach of a rule of the repository, which blocks the step, at this line:

      docs/design/journal/524.md:16
      Non exécutées dans le conteneur de Build : Node 26.13.1 au lieu de 26.11.1, sans `node_modules` ni lecteur compilé. La vérification locale se limite à la lecture du code et aux contrôles statiques. Le refus et la réussite du témoin restent à confirmer à l’exécution.

  Its reason:

      Compliance: the journal describes the regression but does not log the observed verification. Keep the distinction between the Build container and the admitted host, and record the actual host commands and results in French: both exited 0, with 444 scenarios and 1,407 steps passed and none skipped. The recorded test command also omits the Step admission next and issuer features that the host ran.

What it says it did not check:

- Item 1:

      No macOS execution was observed. Fixture isolation was inspected in code; the supplied host run established the successful scenario path.

- Item 2:

      Cleanup registration and scope were verified by inspection. No setup or execution failure was injected to observe disposal or confirm that neighboring paths were unchanged.

- Item 3:

      The missing-artifact loader was checked in isolation, not through a full Cucumber run. No generated output was removed or modified.

- Item 4:

      Publication and live GitHub settings were not checked. Deliver still must verify the open draft against the expected repository, base, branch, and exact Build commit; maintainers must verify the live approval requirements.

## What is not proved or left to do

What the reviews left undecided or did not check, then what this page never establishes.

- `AC-010`: the review `acceptance` found it not met.
- The review `acceptance` names 4 things it did not check, quoted under its verdict.
- The target description admitted for this step asks the delivery for a gate of the host, green for the delivered commit, and for the jobs `gate / gate-linux` of the workflow `gate-push` of continuous integration, green for the delivered commit before the work branch is pushed. This page, laid out before the delivery, holds none of its results.
- The delivery applies the description it reads when it runs, and its part of the pull request says what it required.
- The host found each line a review cites, as quoted, in the worktree the build left or at the commit the build or the step started from; it did not judge that the line proves what the review says. A line found only at such a commit, a line removed since, may be all a met criterion cites: right for a criterion that asks to remove it, and the host does not tell that case from another.
- This page does not show the text of the files the host kept: their SHA-256 is below. They stay in the private state of the host, and a hosted Build also uploads those of its passes that were not accepted with its run on GitHub. The transcripts of the sessions are not kept: the host writes them under the run, which the first admission after the run has ended removes, and no SHA-256 binds them.

## Receipts this page is bound to

The SHA-256 of each file the host laid out this page from. The record of the step, record.json next to this page, holds the SHA-256 of this page in turn.

- The admission receipt of the step, in the host authority of the operator: `7576b28db5098cf2ccc29aa2cd4ceb3f142820d4d64c97f1068fa2f46db51b2b`.
- `brief.md`, next to this page: `08398cd8758067a924b5e1cc90b4bda3b1b685837299f0da6f233412d4770e12`.
- `step.json`, next to this page: `31fae00900938eb50f564ff600e09c1266f63a59b40ba853ec10b0591cd95290`.
- `spec.md`, next to this page: `b987556aae53a84e1a86f6cc302175f563c2c0a0d1121f34980e0b3ba543fe02`.
- `plan.md`, next to this page: `3928a25266b554af622bf8d1b5bc490398bada8f10bb646e1acec3a091746b3a`.
- `tools/plan/plan-form.json`, the words of this page, in the launcher: `7847b245261a728661273aabfe4e584adf040b0b9b03f4e91464231b360af29d`.
- `check.compile.json`, kept by the host under the run `rX9CrQ3`: `87926dbfa12573f540c7fd3bb3c711dfbd0541e632b73af4a492b52112d38d40`.
- `check.scenarios.json`, kept by the host under the run `rX9CrQ3`: `01bd86127f14227b0f9555e5b6abeb4ded4f58d87861cb13de7bb015b0088164`.
- `check.witness.json`, kept by the host under the run `rX9CrQ3`: `2bfe5c0838d93359d0cf586ec78ba3f73ab940f949456c465f5e02c81e7f482a`.
- `review.acceptance.verdict.json`, kept by the host under the run `rX9CrQ3`: `94f612508d3fbbc934e88dd10935782eda6ebcb087bdfcaf00a31b132f39b475`.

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
