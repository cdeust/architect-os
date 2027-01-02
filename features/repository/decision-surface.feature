Feature: rattle/surface.json lists every file of the repository that has a part in a decision (journal §430)
  A merge is made when what decides there was proved together, or is what main has already, and by files that are still
  those of main (features/descriptive/rattle-surface.feature). A reader or a table that the list leaves out could then change
  on one side while a program changes on the other, and nothing would hold the merge.

  A file has a part in a decision when it names the programs, their tables, a script that opens a table, or the workflow
  that proves them: who asks such a script applies its answer, as the launcher `aos` does. So has a workflow that calls one
  of the list: the entries of the gate choose which one judges, and give its verdict its name. So have the workflows whose
  run is evidence for the merge, that of the review and that of the approval; the workflows that one of the list calls, and
  the files that it names in its steps, whether it starts them or reads them; and each file that one of these loads or
  reads: they say what a decision is told. What describes them has none: the documents, those of a delivery under
  `steps/` included, whose Plan names the checks that the host plays, and the features with their steps.
  The areas of the scan name every folder, so what they name says nothing: they have their part because the scan reads them.
  A rule `Edit(...)` of the settings of Claude Code says who may write a file, and reads none: it gives no part either.

  What reads a table can be a module: who asks it then writes an import, and never the path of a table (journal §453).
  So a file also has a part when it imports a module that names the programs: TypeScript writes `.js` for its `.ts`, and a
  script loads what `dist` has compiled of it. A script that does so is itself asked by its name, as an entry of the
  launcher is. A workflow has one when it starts such a program, or one that comes to a table by what it loads, by an
  import or by the address of a module that it starts. Two kinds of files tell a decision its facts, or follow its answer:
  those that a module that reads a table imports, for their types too, and those that the function or the class that asks
  takes something from. So do a program that a module of the list starts by its file name, as the one that writes a mutant
  in the tree, and the profiles that cucumber-js finds by itself, with what these load: they say what a run plays. So does
  a file of data that the gate names, or a module that asks a table: gate.json says which files are mutated and what a run
  plays, scans.json what a scan reads and when. The one of the gate names two more, the mutants that are accepted alive and
  the canary. The search stops there: it follows neither what these load in turn, nor what the other functions of the same
  file take for the rest of its work. package.json is there for the commands that `npm run` finds in it. The
  search leaves out the versions that the lockfile and .nvmrc pin, and what a tool of the gate reads to say whether it
  may start.

  Where one tool takes decisions as a whole, a path of the list is the folder of its sources. The gate does: its jobs hand
  each other what they found in files, cucumber-js runs from a module that is named by its address, and the verdict is
  read from a report. No import shows any of these, and each gives a fact of `rattle/mutant_finding` or applies its answer.

  The change check and the end of a pass also decide together with their callers (journal §451–452): Step reads the verdict
  and the launcher fact; hosted Build applies the turn, and its workflow sends an accepted pass onward. The tree
  fingerprint is the fact the change check judges; its Git and input adapters are followed transitively, even beyond
  the imports that ask a table directly. The checker entry, its profile and the committed target are also held.

  Scenario: every committed file with a part in a decision is under a path of the list
    Then each committed file that has a part in a decision is under a path of rattle/surface.json

  Scenario Outline: a copy of the list without <path> is refused
    Then a copy of rattle/surface.json without "<path>" leaves out a file that has a part in a decision

    Examples:
      | path                                                        |
      | .github/claude-bands/diagnosis.schema.json                  |
      | .github/claude-bands/managed-settings.json                  |
      | .github/claude-bands/run-view-guard.py                      |
      | .github/claude-review                                       |
      | .github/claude-scan                                         |
      | .github/claude-security-review/false-positive-filtering.txt |
      | .github/claude-security-review/findings.schema.json         |
      | .github/claude-security-review/managed-settings.json        |
      | .github/claude-security-review/publish.py                   |
      | .github/claude-security-review/scan-instructions.txt        |
      | .github/claude/admit.py                                     |
      | .github/claude/answer.py                                    |
      | .github/claude/bot-guard.py                                 |
      | .github/claude/decisions.py                                 |
      | .github/claude/model.py                                     |
      | .github/claude/models.json                                  |
      | .github/workflows/bands.yml                                 |
      | .github/workflows/build-delivery.yml                        |
      | .github/workflows/claude-review-retry.yml                   |
      | .github/workflows/claude-review.yml                         |
      | .github/workflows/claude-security-review.yml                |
      | .github/workflows/codebase-scan-part.yml                    |
      | .github/workflows/codebase-scan-publish.yml                 |
      | .github/workflows/codebase-scan-report.yml                  |
      | .github/workflows/codebase-scan.yml                         |
      | .github/workflows/gate-lane.yml                             |
      | .github/workflows/gate-proof.yml                            |
      | .github/workflows/gate-push.yml                             |
      | .github/workflows/gate-run.yml                              |
      | .github/workflows/gate.yml                                  |
      | .github/workflows/intent-delivery.yml                       |
      | .github/workflows/loop-entry.yml                            |
      | .github/workflows/loop-stage.yml                            |
      | .github/workflows/owner-approval.yml                        |
      | .github/workflows/pipeline-after-merge.yml                  |
      | .github/workflows/pull-request-delivery.yml                 |
      | .github/workflows/stage-delivery.yml                        |
      | .github/workflows/watch.yml                                 |
      | REVIEW.md                                                   |
      | aos                                                         |
      | cucumber-paths.mjs                                          |
      | cucumber.mjs                                                |
      | features/tsconfig.json                                      |
      | package.json                                                |
      | packages/contracts/src/decision-table.ts                    |
      | packages/sandbox/change-check.mjs                           |
      | packages/sandbox/code.json                                  |
      | packages/sandbox/docker/app-server.py                       |
      | packages/sandbox/src/specimen-tool.ts                       |
      | packages/sandbox/src/step-admission.ts                      |
      | packages/sandbox/fresh.json                                 |
      | packages/sandbox/git-closed.json                            |
      | packages/sandbox/profiles/checker.json                      |
      | packages/sandbox/prompts/fresh-inputs.schema.json           |
      | packages/sandbox/require-run.mjs                            |
      | packages/sandbox/review.json                                |
      | packages/sandbox/scenario-suites.json                       |
      | packages/sandbox/scout.json                                 |
      | packages/sandbox/specimens/specimens.json                   |
      | packages/sandbox/src/build-claims.ts                        |
      | packages/sandbox/src/change-check.ts                        |
      | packages/sandbox/src/child-input.ts                         |
      | packages/sandbox/src/cited-trees.ts                         |
      | packages/sandbox/src/code-tool.ts                           |
      | packages/sandbox/src/error-base.ts                          |
      | packages/sandbox/src/frames.ts                              |
      | packages/sandbox/src/git-closed.ts                          |
      | packages/sandbox/src/git-worktree.ts                        |
      | packages/sandbox/src/measure.ts                             |
      | packages/sandbox/src/pass-commit.ts                         |
      | packages/sandbox/src/pass-end.ts                            |
      | packages/sandbox/src/proved-decisions.ts                    |
      | packages/sandbox/src/responses-agent.ts                     |
      | packages/sandbox/src/review-policy.ts                       |
      | packages/sandbox/src/review-verdict.ts                      |
      | packages/sandbox/src/step-change.ts                         |
      | packages/sandbox/src/step-checks.ts                         |
      | packages/sandbox/src/step-file.ts                           |
      | packages/sandbox/src/step-origin.ts                         |
      | packages/sandbox/src/step-record.ts                         |
      | packages/sandbox/src/step-report.ts                         |
      | packages/sandbox/src/step-tool.ts                           |
      | packages/sandbox/src/target-skills.ts                       |
      | packages/sandbox/src/tool-guest-main.mjs                    |
      | packages/sandbox/src/tool.ts                                |
      | packages/sandbox/src/tree-fingerprint.ts                    |
      | rattle                                                      |
      | scripts/build-bundle.mjs                                    |
      | scripts/build-passes.mjs                                    |
      | scripts/check-build-artifact.mjs                            |
      | scripts/check-spec-base.mjs                                 |
      | scripts/ci_review_budget.py                                 |
      | scripts/ci_review_git.py                                    |
      | scripts/ci_review_input.py                                  |
      | scripts/ci_review_parts.py                                  |
      | scripts/ci_review_retry.py                                  |
      | scripts/ci_review_runs.py                                   |
      | scripts/ci_review_shown.py                                  |
      | scripts/hosted-build-result.mjs                             |
      | scripts/hosted-grounding.mjs                                |
      | scripts/hosted-spec.mjs                                     |
      | scripts/local-review-pulls.mjs                              |
      | scripts/prepare-intent.mjs                                  |
      | scripts/prepare-revert.mjs                                  |
      | scripts/prepare-spec.mjs                                    |
      | scripts/provision-spec.mjs                                  |
      | scripts/publish-hosted-build.mjs                            |
      | scripts/refused-build.mjs                                   |
      | scripts/require-run.mjs                                     |
      | scripts/run-hosted-build.mjs                                |
      | scripts/spec-attempt.mjs                                    |
      | scripts/test-files-plugin.mjs                               |
      | scripts/test-files.mjs                                      |
      | stryker.config.mjs                                          |
      | tools/deliver/deliver.json                                  |
      | tools/deliver/targets/architect-os.json                     |
      | tools/loop/src/cli.ts                                       |
      | tools/loop/src/domain/chain.ts                              |
      | tools/runtime/account.sh                                    |
      | tools/runtime/gate-job.mjs                                  |
      | tools/runtime/gate-job.sh                                   |
      | tools/runtime/install-host-packages.sh                      |
      | tools/runtime/provision-codebase.sh                         |
      | tools/runtime/provision-hosted.sh                           |
      | tools/test-gate/canary/canary.ts                            |
      | tools/test-gate/fetch-ci-artifacts.sh                       |
      | tools/test-gate/fetch-gate-base.sh                          |
      | tools/test-gate/first-run.config.mjs                        |
      | tools/test-gate/gate.json                                   |
      | tools/test-gate/gate.sh                                     |
      | tools/test-gate/hosted-work.json                            |
      | tools/test-gate/mutation-debt.json                          |
      | tools/test-gate/report-files.mjs                            |
      | tools/test-gate/src                                         |
      | tools/test-gate/with-tree-lock.py                           |
      | tools/watch/advisory-output.mjs                             |
      | tools/watch/bands.yaml                                      |
      | tools/watch/ci-test-failure-rate.json                       |
      | tools/watch/scans.json                                      |
      | tools/watch/src                                             |
      | tools/watch/triage.json                                     |
      | tools/workflow-programs/package.json                        |
      | tools/workflow-programs/src                                 |

  Scenario Outline: An entry guard may delay imports without hiding a decision's inputs
    When a commit adds "scripts/late-facts.mjs" with the line "export const facts = () => ({});"
    And a commit adds "scripts/other-facts.mjs" with the line "export const other = () => ({});"
    And a commit adds "scripts/late-decision.mjs" with the line "<reader> <facts> const { other } = await import('./other-facts.mjs'); function decide() { return afterPass(facts()); }"
    Then rattle/surface.json leaves out "scripts/late-facts.mjs, scripts/late-decision.mjs"

    Examples:
      | reader                                                                          | facts                                                  |
      | const { afterPass } = await import('../packages/sandbox/dist/src/pass-end.js'); | const { facts } = await import('./late-facts.mjs');    |
      | import { afterPass } from '../packages/sandbox/dist/src/pass-end.js';           | const { facts } = await import('./late-facts.mjs');    |
      | const { afterPass } = await import('../packages/sandbox/dist/src/pass-end.js'); | import { facts } from './late-facts.mjs';              |

  Scenario: the search finds what hands the gate the facts of a mutant and what applies the answer, by their imports
    When rattle/surface.json has no path "tools/test-gate/src"
    Then it leaves out these files, among others:
      | file                                                 | what it does                                               |
      | tools/test-gate/src/domain/finding.ts                | names the facts, and joins what two parts of a mutant say  |
      | tools/test-gate/src/domain/replay.ts                 | says whether a run passes, and which scenario failed in it |
      | tools/test-gate/src/infrastructure/first-run.ts      | says which scenarios run a mutant                          |
      | tools/test-gate/src/infrastructure/hosted-gate.ts    | joins what the jobs found                                  |
      | tools/test-gate/src/infrastructure/mutant-judge.ts   | asks what the runs of a mutant prove                       |
      | tools/test-gate/src/infrastructure/mutant-report.ts  | gives a mutant the status that the verdict reads           |
      | tools/test-gate/src/infrastructure/mutant-work.ts    | asks what is left to run                                   |
      | tools/test-gate/src/infrastructure/mutated-source.ts | writes the mutant                                          |
      | tools/test-gate/src/infrastructure/replay.ts         | plays the runs, and tells a selection from a failure       |
      | tools/test-gate/src/infrastructure/workspace.ts      | puts the mutant in the tree, and the original back         |

  Scenario: a script that asks what reads a table is asked by its name
    When a commit adds "scripts/new.mjs" with the line "import { provedIn } from '@architect-os/sandbox/proved-decisions';"
    And a commit adds "tools/plan/src/new.ts" with the line "const command = ['node', '${launcher}/new.mjs', 'compile'];"
    Then rattle/surface.json leaves out "scripts/new.mjs, tools/plan/src/new.ts"

  Scenario: a table consumer supplies a fact from a separate script
    When a commit adds "scripts/spend-fixture.mjs" with the line "export const spend = () => 1;"
    And a commit adds "scripts/new.mjs" with the line "import { provedIn } from '../packages/sandbox/dist/src/proved-decisions.js'; import { spend } from './spend-fixture.mjs'; const end = () => provedIn('pass')('end', spend());"
    Then rattle/surface.json leaves out "scripts/spend-fixture.mjs, scripts/new.mjs"

  Scenario: the fingerprint's transitive fact adapters are found
    When a commit adds "packages/sandbox/src/git-worktree.ts" with the line "import { hashFacts } from './hash-facts.js';"
    And a commit adds "packages/sandbox/src/hash-facts.ts" with the line "import { bytes } from './fact-bytes.js'; export const hashFacts = bytes;"
    And a commit adds "packages/sandbox/src/fact-bytes.ts" with the line "export const bytes = 'tree';"
    Then rattle/surface.json leaves out "packages/sandbox/src/hash-facts.ts, packages/sandbox/src/fact-bytes.ts"

  Scenario Outline: a file that is added: <file>, with the line <line>
    When a commit adds "<file>" with the line "<line>"
    Then rattle/surface.json leaves out "<left out>"

    Examples: it has a part in a decision
      | file                      | line                                                          | left out                  |
      | scripts/new.py            | TABLE = 'rattle/tables/gate_admission.tsv'                    | scripts/new.py            |
      | .github/workflows/new.yml | run: python3 -I .github/claude/admit.py                       | .github/workflows/new.yml |
      | new                       | case $(/bin/sh tools/runtime/account.sh 0) in                 | new                       |
      | .github/workflows/new.yml | uses: ./.github/workflows/gate-run.yml                        | .github/workflows/new.yml |
      | .github/workflows/new.yml | uses: cdeust/architect-os/.github/workflows/gate-run.yml@main | .github/workflows/new.yml |
      | .github/workflows/new.yml | uses: ./.github/workflows/gate.yml                            | .github/workflows/new.yml |
      | scripts/new.sh            | printf \"Edit(`cat rattle/tables/gate_admission.tsv`)\"       | scripts/new.sh            |

    Examples: it asks what reads a table, or starts a program that does
      | file                            | line                                                                            | left out                        |
      | steps/new/run.mjs               | import { provedIn } from '../../packages/sandbox/dist/src/proved-decisions.js'; | steps/new/run.mjs               |
      | packages/sandbox/src/new.ts     | import { provedIn } from './proved-decisions.js';                               | packages/sandbox/src/new.ts     |
      | packages/sandbox/src/new.ts     | export type { Decide } from '@architect-os/contracts/decision-table';           | packages/sandbox/src/new.ts     |
      | packages/contracts/src/index.ts | export * from './decision-table.js';                                            | packages/contracts/src/index.ts |
      | scripts/new.mjs                 | import { provedIn } from '../packages/sandbox/dist/src/proved-decisions.js';    | scripts/new.mjs                 |
      | scripts/new.mjs                 | import { provedIn } from '@architect-os/sandbox/proved-decisions';              | scripts/new.mjs                 |
      | packages/sandbox/new.mjs        | const { provedIn } = await import('./src/proved-decisions.ts');                 | packages/sandbox/new.mjs        |
      | .github/workflows/new.yml       | run: ./aos -- node --import tsx tools/test-gate/src/hosted.ts plan              | .github/workflows/new.yml       |
      | .github/workflows/new.yml       | run: node tools/workflow-programs/src/cli.ts resolve                            | .github/workflows/new.yml       |
      | .github/workflows/new.yml       | run: node --import tsx tools/watch/src/bands-hosted.ts detect                   | .github/workflows/new.yml       |
      | .github/workflows/new.yml       | run: python3 -I scripts/ci_review_retry.py                                      | .github/workflows/new.yml       |
      | packages/sandbox/src/new.ts     | import { checkOutcome } from './pass-end.js';                                   | packages/sandbox/src/new.ts     |
      | scripts/new.mjs                 | import { afterPass } from '../packages/sandbox/dist/src/pass-end.js';           | scripts/new.mjs                 |
      | packages/sandbox/new.mjs        | const { playCheck } = await import('./src/change-check.ts');                    | packages/sandbox/new.mjs        |
      | .github/workflows/new.yml       | run: ./aos -- node --import tsx scripts/run-hosted-build.mjs                    | .github/workflows/new.yml       |
      | .github/workflows/new.yml       | run: ./aos -- node --import tsx scripts/hosted-grounding.mjs                    | .github/workflows/new.yml       |

    Examples: a program of the list takes it as evidence, or a workflow of the list names it
      | file                                               | line                                                            | left out                                                       |
      | tools/workflow-programs/src/new.ts                 | const RUN = '.github/workflows/delivery-witness.yml';           | .github/workflows/delivery-witness.yml                         |
      | .github/workflows/claude-review.yml                | run: python3 -I .github/claude/mention.py                       | .github/claude/mention.py, .github/claude/proposal.schema.json |
      | .github/workflows/claude-review.yml                | run: python3 -I review-config/.github/claude/mention.py         | .github/claude/mention.py, .github/claude/proposal.schema.json |
      | scripts/ci_review_budget.py                        | MODULE = Path(__file__).with_name('stage-revision.mjs')         | scripts/stage-revision.mjs                                     |
      | .github/claude/admit.py                            | import mention                                                  | .github/claude/mention.py, .github/claude/proposal.schema.json |
      | .github/claude/admit.py                            | GUARD = HERE.parent / 'claude' / 'mention.py'                   | .github/claude/mention.py, .github/claude/proposal.schema.json |
      | scripts/ci_review_input.py                         | POLICY = 'CONTRIBUTING.md'                                      | CONTRIBUTING.md                                                |
      | scripts/__pycache__/ci_review_runs.cpython-312.pyc | compiled                                                        | scripts/__pycache__/ci_review_runs.cpython-312.pyc             |
      | .github/workflows/gate-run.yml                     | uses: ./.github/workflows/preview-bundle.yml                    | .github/workflows/preview-bundle.yml, tools/plan/src/cli.ts    |
      | .github/workflows/gate-run.yml                     | run: python3 -I tools/test-gate/fixtures/checkout-lease.py      | tools/test-gate/fixtures/checkout-lease.py                     |
      | .github/workflows/gate-run.yml                     | run: sh \"$GITHUB_WORKSPACE/tools/runtime/bundled-node.sh\"     | tools/runtime/bundled-node.sh                                  |
      | .github/workflows/gate-run.yml                     | run: sh tools/runtime/gate-job.sh -- npm run step:next          | packages/sandbox/src/step-next.ts                              |
      | .github/workflows/gate-run.yml                     | run: sh tools/runtime/gate-job.sh -- npm run --silent step:next | packages/sandbox/src/step-next.ts                              |
      | .github/workflows/gate-run.yml                     | run: test -f tools/test-gate/fixtures/gate.json                 | tools/test-gate/fixtures/gate.json                             |

    Examples: what reads a table names it, or the function or the class that asks
      | file                                                | line                                                                                                                                                                            | left out                              |
      | packages/sandbox/src/proved-decisions.ts            | import { quoted } from './quoted.js'; // read in rattle/tables/mutant_finding.tsv                                                                                               | packages/sandbox/src/quoted.ts        |
      | packages/sandbox/src/proved-decisions.ts            | import type { Rubric } from './review-rubric.js'; // read in rattle/tables/mutant_finding.tsv                                                                                   | packages/sandbox/src/review-rubric.ts |
      | scripts/new.mjs                                     | import { provedIn } from '../packages/sandbox/dist/src/proved-decisions.js'; import { spend } from './spec-attempt.mjs'; const end = () => provedIn('pass')('end', spend());    | scripts/new.mjs                       |
      | tools/test-gate/src/infrastructure/new.ts           | import { lookAnswer } from '../domain/finding.js'; import { said } from '../../../plan/src/draft.js'; export const next = (run) => lookAnswer(said(run));                       | tools/plan/src/draft.ts               |
      | tools/test-gate/src/infrastructure/mutant-judge.ts  | import { lookAnswer } from '../domain/finding.js'; import { said } from '../../../plan/src/draft.js'; export class MutantJudge { judge(run) { return lookAnswer(said(run)); } } | tools/plan/src/draft.ts               |
      | tools/test-gate/src/infrastructure/mutant-report.ts | import type { Finding } from '../domain/finding.js'; import { told } from '@architect-os/sandbox/quoted'; export const status = (finding: Finding) => told(finding);            | packages/sandbox/src/quoted.ts        |

    Examples: a module of the list starts it, or reads it, by its file name
      | file                                      | line                                                                                                 | left out                                    |
      | tools/test-gate/src/infrastructure/new.ts | const helper = join(folder, 'fixtures/checkout-lease.py');                                           | tools/test-gate/fixtures/checkout-lease.py  |
      | tools/watch/src/infrastructure/new.ts     | const command = ['node', 'scripts/stage-revision.mjs'];                                              | scripts/stage-revision.mjs                  |
      | tools/test-gate/src/infrastructure/new.ts | export const BOUNDS = 'tools/test-gate/fixtures/gate.json';                                          | tools/test-gate/fixtures/gate.json          |
      | tools/test-gate/src/infrastructure/new.ts | export const JOBS = join(ROOT, 'fixtures/base/linux.json');                                          | tools/test-gate/fixtures/base/linux.json    |
      | tools/watch/src/infrastructure/new.ts     | import { decisionsOf } from './decision-table.js'; const text = files.read('topology/catalog.json'); | topology/catalog.json                       |
      | tools/test-gate/gate.json                 | \"canary\": { \"file\": \"tools/test-gate/fixtures/suite/src/math.mjs\" }                            | tools/test-gate/fixtures/suite/src/math.mjs |
      | tools/test-gate/first-run.config.mjs      | import { address } from '../../scripts/stage-revision.mjs';                                          | scripts/stage-revision.mjs                  |

    Examples: it has none
      | file                                               | line                                                                                                                                                                                | left out |
      | steps/_review/new/policy.json                      | \"${launcher}/change-check.mjs\",                                                                                                                                                   | nothing  |
      | docs/new.md                                        | uses: ./.github/workflows/gate-run.yml                                                                                                                                              | nothing  |
      | features/steps/new.ts                              | const TABLE = 'rattle/tables/new.tsv';                                                                                                                                              | nothing  |
      | .github/workflows/new.yml                          | uses: ./.github/workflows/preview-bundle.yml                                                                                                                                        | nothing  |
      | .github/workflows/new.yml                          | # The gate is gate.yml, which calls another                                                                                                                                         | nothing  |
      | tools/test-gate/with-tree-lock.py                  | SCRIPT = 'scripts/stage-revision.mjs'                                                                                                                                               | nothing  |
      | tools/plan/src/new.ts                              | const command = ['node', 'scripts/stage-revision.mjs'];                                                                                                                             | nothing  |
      | tools/plan/src/new.ts                              | import { quoted } from '../../../packages/sandbox/src/quoted.js';                                                                                                                   | nothing  |
      | tools/test-gate/src/infrastructure/mutant-judge.ts | import { lookAnswer } from '../domain/finding.js'; import { said } from '../../../plan/src/draft.js'; export const next = () => lookAnswer({}); export const page = () => said(''); | nothing  |
      | .github/workflows/new.yml                          | run: python3 -I .github/claude/model.py bot                                                                                                                                         | nothing  |
      | tools/watch/src/application/new.ts                 | const REGISTER = 'tools/watch/watch.json';                                                                                                                                          | nothing  |
      | .github/workflows/new.yml                          | run: ./aos -- node --import tsx scripts/prepare-project.mjs                                                                                                                         | nothing  |
      | .github/workflows/gate-run.yml                     | # run: python3 -I tools/test-gate/fixtures/checkout-lease.py                                                                                                                        | nothing  |
      | .github/workflows/new.yml                          | run: python3 -I tools/test-gate/fixtures/checkout-lease.py                                                                                                                          | nothing  |
      | tools/watch/scans.json                             | \"paths\": [\"scripts/stage-revision.mjs\"]                                                                                                                                         | nothing  |
      | tools/runtime/gate-job.mjs                         | import { quoted } from '../../packages/sandbox/src/quoted.ts';                                                                                                                      | nothing  |

  Scenario: a rule of the settings of Claude Code that refuses an edit has no part in a decision
    When a commit replaces ".claude/settings.json" with:
      """
      { "permissions": { "deny": ["Edit(/rattle/tables/**)"] } }
      """
    Then rattle/surface.json leaves out "nothing"

  Scenario Outline: the settings of Claude Code have a part in a decision with <what>
    When a commit replaces ".claude/settings.json" with:
      """
      { "permissions": { "deny": ["Edit(/rattle/tables/**)"], "allow": ["<rule>"] }, "statusLine": { "command": "<command>" } }
      """
    Then rattle/surface.json leaves out ".claude/settings.json"

    Examples:
      | what                                    | rule                         | command                                          |
      | a command that starts a program         | Bash(true)                   | python3 -I rattle/surface.py                     |
      | a command written like a rule of edits  | Bash(true)                   | printf '\\"Edit(' && (cat rattle/tables/new.tsv) |
      | a rule that lets a session read a table | Bash(cat rattle/tables/*)    | true                                             |

  Scenario Outline: after a revision of <file>, what decides is <is>
    When a commit revises "<file>"
    Then what decides is <is>

    Examples:
      | file                                                  | is       |
      | .github/workflows/gate.yml                            | another  |
      | .github/workflows/gate-push.yml                       | another  |
      | rattle/tables/proof_record.tsv                        | another  |
      | tools/runtime/account.sh                              | another  |
      | aos                                                   | another  |
      | cucumber-paths.mjs                                    | another  |
      | cucumber.mjs                                          | another  |
      | features/tsconfig.json                                | another  |
      | packages/sandbox/src/proved-decisions.ts              | another  |
      | stryker.config.mjs                                    | another  |
      | tools/watch/scans.json                                | another  |
      | tools/test-gate/canary/canary.ts                      | another  |
      | tools/test-gate/fetch-ci-artifacts.sh                 | another  |
      | tools/test-gate/fetch-gate-base.sh                    | another  |
      | tools/test-gate/first-run.config.mjs                  | another  |
      | tools/test-gate/gate.json                             | another  |
      | tools/test-gate/gate.sh                               | another  |
      | tools/test-gate/hosted-work.json                      | another  |
      | tools/test-gate/mutation-debt.json                    | another  |
      | tools/test-gate/report-files.mjs                      | another  |
      | tools/test-gate/src/domain/replay.ts                  | another  |
      | tools/test-gate/src/domain/verdict.ts                 | another  |
      | tools/test-gate/src/infrastructure/cucumber-report.ts | another  |
      | tools/test-gate/src/infrastructure/first-run.ts       | another  |
      | tools/test-gate/src/infrastructure/gate.ts            | another  |
      | tools/test-gate/src/infrastructure/mutant-judge.ts    | another  |
      | tools/test-gate/src/infrastructure/mutant-report.ts   | another  |
      | tools/test-gate/src/infrastructure/mutant-work.ts     | another  |
      | tools/test-gate/src/infrastructure/replay-cucumber.ts | another  |
      | tools/test-gate/src/infrastructure/replay.ts          | another  |
      | tools/test-gate/src/infrastructure/workspace.ts       | another  |
      | tools/test-gate/with-tree-lock.py                     | another  |
      | package.json                                          | another  |
      | .github/workflows/loop-stage.yml                      | another  |
      | packages/sandbox/change-check.mjs                     | another  |
      | packages/sandbox/prompts/spec-openai.json             | another  |
      | packages/sandbox/src/change-check.ts                  | another  |
      | packages/sandbox/src/pass-end.ts                      | another  |
      | packages/sandbox/src/step-tool.ts                     | another  |
      | packages/sandbox/src/step-file.ts                     | another  |
      | packages/sandbox/src/tree-fingerprint.ts              | another  |
      | packages/sandbox/src/git-closed.ts                    | another  |
      | packages/sandbox/src/git-worktree.ts                  | another  |
      | packages/sandbox/src/child-input.ts                   | another  |
      | scripts/run-hosted-build.mjs                          | another  |
      | tools/deliver/targets/architect-os.json               | another  |
      | package-lock.json                                     | the same |
      | .nvmrc                                                | the same |
      | tools/test-gate/features/mutant-judge.feature         | the same |
      | docs/engineering.md                                   | the same |
