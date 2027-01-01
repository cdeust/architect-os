# Report: `openai-checkout-authority-p3`

What the step built, how it was checked and who reviewed it, written by the host once the last review was over. Architect OS laid out this page without a model, from the record of the step and the receipts of its reviews. Each text a model wrote is shown as written, in an indented code block.

Each quoted text stands under the session that wrote it: the build for its departures from the plan, each review for its verdict. The host reworded none of them, and a reason of the host that refused a verdict may quote one.

A character a person cannot see shows in a quoted text as its code, `\u{…}`, and a backslash a text holds before `u{` shows as `\u{5c}`: each code stands for one character the host coded.

- Admission receipt (SHA-256): `2ad589232f678bf85a8a61c42bbf6b73ff4291c3395bc5ab09b3e7011b8baa58`

## Outcome

Whether the step passed and, when it did not, each reason the host recorded.

The step passed: the build completed, every check passed and every review accepted the change, found each acceptance criterion met.

## What was built

Who wrote the change, the plan the operator approved for it, and each departure from that plan the build declared, in its own words.

The change was written by the model `gpt-6.3-astra` of `openai`, with `medium` effort, in 59 seconds; the session completed.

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

      features/steps/launcher-checkout.ts:11: const EXPECTED = realpathSync.native(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
      features/steps/launcher-checkout.ts:29:   this.state['launcherCheckout'] = { source: await checkoutOf(SOURCE), compiled: await checkoutOf(COMPILED) };
      features/steps/launcher-checkout.ts:36:   assert.strictEqual(read(this, 'source'), EXPECTED, `LAUNCHER_CHECKOUT of ${SOURCE}`);
      features/steps/launcher-checkout.ts:40:   assert.strictEqual(read(this, 'compiled'), EXPECTED, `LAUNCHER_CHECKOUT of ${COMPILED}`);

  Its reason:

      The original scenario still reads both exports through checkoutOf and compares each separately with the physical root derived from the step file.

### `AC-002`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:12: const SOURCE = join(EXPECTED, 'packages', 'sandbox', 'src', 'step-admission.ts');
      features/steps/launcher-checkout.ts:13: const COMPILED = join(EXPECTED, 'packages', 'sandbox', 'dist', 'src', 'step-admission.js');
      features/steps/launcher-checkout.ts:19:   assert.strictEqual(realpathSync.native(file), file);
      features/steps/launcher-checkout.ts:21:   assert.strictEqual(import.meta.resolve(url), url);
      features/steps/launcher-checkout.ts:22:   return import(url);
      features/steps/launcher-checkout.ts:71:     const { readStepAdmission: reader } = await loadAdmission(which === 'source' ? SOURCE : COMPILED);

  Its reason:

      The examples load their readers independently by absolute file URL. The loader requires the physical file and checks that resolution returns the same URL before importing it.

### `AC-003`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:19:   assert.strictEqual(realpathSync.native(file), file);
      features/steps/launcher-checkout.ts:71:     const { readStepAdmission: reader } = await loadAdmission(which === 'source' ? SOURCE : COMPILED);
      features/repository/launcher-checkout.feature:20:       | compiled |

  Its reason:

      The compiled example awaits the loader with no recovery or skip path. A read-only probe of the exact loader body in Docker confirmed that the absent artifact raises ENOENT at realpath, before import.

### `AC-004`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:89:       () => reader(negativeFile, worktree, negativeRoot),
      features/steps/launcher-checkout.ts:92:     assert.deepStrictEqual(reader(positiveFile, worktree, positiveRoot), { fixture: true });
      packages/sandbox/src/step-admission.ts:502:   launcherCheckout = LAUNCHER_CHECKOUT,
      packages/sandbox/src/step-admission.ts:506:   const authority = authorityFloor(
      packages/sandbox/src/step-admission.ts:520:   return JSON.parse(readPrivateText(path, authority.uid, 'STEP_ADMISSION_REQUIRED')) as unknown;

  Its reason:

      Both invocations pass exactly the file, the separate worktree, and the authority directory. Neither replaces authorityFloor or supplies a fourth argument; the real reader checks the authority and reads the file on the success path.

### `AC-005`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:72:     checkAncestors(EXPECTED);
      features/steps/launcher-checkout.ts:74:     using negative = mkdtempDisposableSync(join(EXPECTED, '.launcher-authority-'));
      features/steps/launcher-checkout.ts:77:     const negativeRoot = privatePath(negative.path);
      features/steps/launcher-checkout.ts:80:     assert.strictEqual(dirname(negativeRoot), EXPECTED);
      features/steps/launcher-checkout.ts:90:       (error: unknown) => error instanceof Error && error.message === 'STEP_ADMISSION_REQUIRED',

  Its reason:

      The private authority is a direct child of the physical checkout and a sibling of packages. Ownership, modes, and checkout ancestors are checked so that an unsafe fixture does not mask the wrong root. The assertion fails on success or any other error.

### `AC-006`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:53:   writeFileSync(file, '{ "fixture": true }\n', { flag: 'wx', mode: 0o600 });
      features/steps/launcher-checkout.ts:75:     using positive = mkdtempDisposableSync(join(temp, 'launcher-authority-'));
      features/steps/launcher-checkout.ts:76:     using work = mkdtempDisposableSync(join(temp, 'launcher-worktree-'));
      features/steps/launcher-checkout.ts:82:     assert.ok(!positiveRoot.startsWith(EXPECTED + sep));
      features/steps/launcher-checkout.ts:87:     assert.deepStrictEqual(readFileSync(positiveFile), readFileSync(negativeFile));
      features/steps/launcher-checkout.ts:92:     assert.deepStrictEqual(reader(positiveFile, worktree, positiveRoot), { fixture: true });

  Its reason:

      The control authority and worktree are distinct temporary siblings outside the checkout. The test compares the file bytes and requires each reader to return the expected object, so unconditional refusal fails.

### `AC-007`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:44:   const physical = realpathSync.native(path);
      features/steps/launcher-checkout.ts:46:   assert.strictEqual(uid, process.getuid?.());
      features/steps/launcher-checkout.ts:47:   assert.strictEqual(mode & 0o077, 0);
      features/steps/launcher-checkout.ts:73:     const temp = realpathSync.native(tmpdir());
      features/steps/launcher-checkout.ts:85:     const negativeFile = fixture(negativeRoot);
      features/steps/launcher-checkout.ts:86:     const positiveFile = fixture(positiveRoot);

  Its reason:

      The test resolves temporary-directory aliases, creates unique fixtures, and checks their ownership and privacy. It supplies both the authority and file explicitly, so it does not resolve a real host authority or delivery receipt.

### `AC-008`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/steps/launcher-checkout.ts:74:     using negative = mkdtempDisposableSync(join(EXPECTED, '.launcher-authority-'));
      features/steps/launcher-checkout.ts:75:     using positive = mkdtempDisposableSync(join(temp, 'launcher-authority-'));
      features/steps/launcher-checkout.ts:76:     using work = mkdtempDisposableSync(join(temp, 'launcher-worktree-'));
      features/steps/launcher-checkout.ts:52:   const file = join(root, 'fixture.json');

  Its reason:

      Each directory is registered for disposal as soon as creation succeeds. Scope exit disposes registered directories on normal completion, partial setup failure, or assertion failure. Files are created only within those directories; no parent or neighboring directory is a cleanup target.

### `AC-009`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      docs/design/journal/524.md:18: ./aos -- npm run typecheck
      docs/design/journal/524.md:19: ./aos -- npm run test:files -- features/repository/launcher-checkout.feature packages/sandbox/features/authority-floor.feature packages/sandbox/features/step-admission.feature packages/sandbox/features/step-admission-next.feature packages/sandbox/features/step-admission-issuer.feature
      features/repository/launcher-checkout.feature:19:       | source   |
      features/repository/launcher-checkout.feature:20:       | compiled |

  Its reason:

      The selected files include the existing launcher checkout, authority floor, and Step admission suites. Both new rows reach the refusal and control assertions. The host ran the admitted commands in order on the delivered tree: both exited 0, with 445 scenarios and 1,407 steps passed and none skipped.

### `AC-010`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      docs/design/journal/524.md:1: ## 524. Vérifier le refus d’une autorité dans le checkout du lanceur (1er janvier 2027)
      docs/design/journal/524.md:18: ./aos -- npm run typecheck
      docs/design/journal/524.md:19: ./aos -- npm run test:files -- features/repository/launcher-checkout.feature packages/sandbox/features/authority-floor.feature packages/sandbox/features/step-admission.feature packages/sandbox/features/step-admission-next.feature packages/sandbox/features/step-admission-issuer.feature
      docs/design/journal/524.md:22: Compilation : code de sortie 0. Tests : code de sortie 0 ; 445 scénarios réussis et 1 407 étapes réussies, aucun scénario ni aucune étape ignorés.

  Its reason:

      The new French entry fills the previous pass’s gap. It names both readers and describes the exact refusal, byte comparison, and successful decoded control. The commands and totals match the final host run.

### `AC-011`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      features/repository/launcher-checkout.feature:14:   Scenario Outline: the default launcher checkout protects the admission reader
      features/steps/launcher-checkout.ts:69:   /^the (source|compiled) reader refuses the checkout authority but decodes the identical external JSON$/,
      docs/design/journal/524.md:1: ## 524. Vérifier le refus d’une autorité dans le checkout du lanceur (1er janvier 2027)

  Its reason:

      The cumulative baseline comparison lists exactly the three approved project files. The added journal resolves the previous scope finding. The twelve additional paths are host traceability records, not project changes.

### `AC-012`

- The review `acceptance` found it met.

  It cites these lines, each found as quoted by the host:

      tools/deliver/targets/architect-os.json:5:   "destination": "main",
      rattle/planning_route/specs/Lib.antt:221: draft_publication it = cond it.hosted MustDraft (cond it.draft_requested MustDraft ReadyAllowed)
      scripts/restore-hosted-build.mjs:17:   if (result?.commit !== candidate.commit) throw Error('BUILD_RESULT_INVALID');
      tools/deliver/src/application/deliver.ts:536:     hash: entry.hash,
      tools/deliver/src/infrastructure/gh-forge.ts:399:     if (pull.draft !== (request.draft === true))
      tools/deliver/src/infrastructure/gh-forge.ts:406:     if (pull.head.sha !== request.hash) {
      docs/design/ruleset-main.json:13:   "bypass_actors": [],
      docs/design/ruleset-main.json:43:         "required_approving_review_count": 1,
      docs/design/ruleset-main.json:46:         "require_code_owner_review": true,
      .github/CODEOWNERS:4: * @cdeust

  Its reason:

      None of the delivery or approval files changed. The hosted path requires a draft, binds it to the Build commit, and does not accept a ready response or a different head SHA. Local policy still requires code-owner approval with no bypass actors. This establishes only the pre-publication criterion.

## Checks played

Each command the host ran on the changed code after the build, in the order of the plan, and its result.

- `compile`: runs `node '${launcher}/change-check.mjs' compile`, for at most 32 minutes: passed in 20 seconds.
- `scenarios`: runs `node '${launcher}/change-check.mjs' scenarios`, for at most 32 minutes: passed in 685 seconds.
- `witness`: runs `node '${launcher}/change-check.mjs' witness`, for at most 32 minutes: passed in 35 seconds.

## Reviews

Each review of the change: its model, its verdict and each of its findings. Every finding is left open: no session acted on it after the review.

### `acceptance`

Made by the model `gpt-6.2-sol` of `openai`, with `high` effort, in 181 seconds, on every dimension. Its verdict: `accept`.

No finding.

What it says it did not check:

- Item 1:

      No macOS run or fault-injection run for partial setup and execution failures was available. Fixture isolation and disposal on those paths were reviewed from the code.

- Item 2:

      The host witness used unchanged production code, not a reader deliberately changed to use packages as its checkout. Detection of that wrong root was checked from the fixture placement and assertions.

- Item 3:

      The final host run corroborates the journal’s commands and totals. The separate pre-journal run and tree named in the entry were not independently verified.

- Item 4:

      The host listed twelve reserved traceability records across the two previous passes. Their paths were in scope for host records, but their contents and the prior file revisions were not available in the Docker workspace.

- Item 5:

      Live verification of the open draft, repository, base, branch, exact Build commit, and enforced human approval requirements remains for Deliver and the maintainers. GitHub was not queried.

## What is not proved or left to do

What the reviews left undecided or did not check, then what this page never establishes.

- The review `acceptance` names 5 things it did not check, quoted under its verdict.
- The target description admitted for this step asks the delivery for a gate of the host, green for the delivered commit, and for the jobs `gate / gate-linux` of the workflow `gate-push` of continuous integration, green for the delivered commit before the work branch is pushed. This page, laid out before the delivery, holds none of its results.
- The delivery applies the description it reads when it runs, and its part of the pull request says what it required.
- The host found each line a review cites, as quoted, in the worktree the build left or at the commit the build or the step started from; it did not judge that the line proves what the review says. A line found only at such a commit, a line removed since, may be all a met criterion cites: right for a criterion that asks to remove it, and the host does not tell that case from another.
- This page does not show the text of the files the host kept: their SHA-256 is below. They stay in the private state of the host, and a hosted Build also uploads those of its passes that were not accepted with its run on GitHub. The transcripts of the sessions are not kept: the host writes them under the run, which the first admission after the run has ended removes, and no SHA-256 binds them.

## Receipts this page is bound to

The SHA-256 of each file the host laid out this page from. The record of the step, record.json next to this page, holds the SHA-256 of this page in turn.

- The admission receipt of the step, in the host authority of the operator: `2ad589232f678bf85a8a61c42bbf6b73ff4291c3395bc5ab09b3e7011b8baa58`.
- `brief.md`, next to this page: `e77083e97e110eaf73fc528a92828fa149587506c90536e288d865acab4256af`.
- `step.json`, next to this page: `ce32858980af0476f483c2ad9e34e463ead8de9ef44fd497c5c3f5836bbb88c4`.
- `spec.md`, next to this page: `b987556aae53a84e1a86f6cc302175f563c2c0a0d1121f34980e0b3ba543fe02`.
- `plan.md`, next to this page: `3928a25266b554af622bf8d1b5bc490398bada8f10bb646e1acec3a091746b3a`.
- `tools/plan/plan-form.json`, the words of this page, in the launcher: `7847b245261a728661273aabfe4e584adf040b0b9b03f4e91464231b360af29d`.
- `check.compile.json`, kept by the host under the run `rZhNKO4`: `d2ec832dda16ffa3b13d9aea7211edbde6c1be150d3dd731e6f2bd506c1694b5`.
- `check.scenarios.json`, kept by the host under the run `rZhNKO4`: `39ce07955607c25c95de14d8e7e1be3608311804c557e971371e8d22923f1db1`.
- `check.witness.json`, kept by the host under the run `rZhNKO4`: `f654a6f52cf0648e41284b00cb9c9605cc3827e616a946e0c9ca4185061976b2`.
- `review.acceptance.verdict.json`, kept by the host under the run `rZhNKO4`: `f2ece0036ad465afadcaf2886d580078546abe363012418ec9f438fe6958610e`.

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
