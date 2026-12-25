Feature: rattle/surface.json lists every file of the repository that has a part in a decision (journal §430)
  A merge is made when what decides there was proved together, or is what main has already, and by files that are still
  those of main (features/descriptive/rattle-surface.feature). A reader or a table that the list leaves out could then change
  on one side while a program changes on the other, and nothing would hold the merge.

  A file has a part in a decision when it names the programs, their tables, a script that opens a table, or the workflow
  that proves them: who asks such a script applies its answer, as the launcher `aos` does. So has a workflow that calls one
  of the list: the entries of the gate choose which one judges, and give its verdict its name. So have the workflows whose
  run is evidence for the merge, that of the review and that of the approval; the workflows that one of the list calls, and
  the programs that it starts from main; and each file that one of these loads or reads: they say what a decision is told.
  What describes them has none: the documents, the features with their steps, and the areas of the scan, which name every
  folder.

  What reads a table can be a module: who asks it then writes an import, and never the path of a table (journal §453).
  So a file also has a part when it imports a module that names the programs: TypeScript writes `.js` for its `.ts`, and a
  script loads what `dist` has compiled of it. A script that does so is itself asked by its name, as an entry of the
  launcher is. A workflow has one when it starts such a program, or one that comes to a table by what it loads, by an
  import or by the address of a module that it starts. Two kinds of files tell a decision its facts, or follow its answer:
  those that a module that reads a table imports, for their types too, and those that the function or the class that asks
  takes something from. So do a program that a module of the list starts by its file name, as the one that writes a mutant
  in the tree, and the profiles that cucumber-js finds by itself, with what these load: they say what a run plays. The
  search stops there: it follows neither what these load in turn, nor what the other functions of the same file take for
  the rest of its work.

  Where one tool takes decisions as a whole, a path of the list is the folder of its sources. The gate does: its jobs hand
  each other what they found in files, cucumber-js runs from a module that is named by its address, and the verdict is
  read from a report. No import shows any of these, and each gives a fact of `rattle/mutant_finding` or applies its answer.

  Scenario: every committed file with a part in a decision is under a path of the list
    Then each committed file that has a part in a decision is under a path of rattle/surface.json

  Scenario Outline: a copy of the list without <path> is refused
    Then a copy of rattle/surface.json without "<path>" leaves out a file that has a part in a decision

    Examples:
      | path                                                |
      | .github/claude-review                               |
      | .github/claude-scan                                 |
      | .github/claude-security-review/findings.schema.json |
      | .github/claude-security-review/publish.py           |
      | .github/claude/admit.py                             |
      | .github/claude/answer.py                            |
      | .github/claude/bot-guard.py                         |
      | .github/claude/decisions.py                         |
      | .github/claude/model.py                             |
      | .github/claude/models.json                          |
      | .github/workflows/bands.yml                         |
      | .github/workflows/claude-review-retry.yml           |
      | .github/workflows/claude-review.yml                 |
      | .github/workflows/claude-security-review.yml        |
      | .github/workflows/codebase-scan-part.yml            |
      | .github/workflows/codebase-scan-publish.yml         |
      | .github/workflows/codebase-scan-report.yml          |
      | .github/workflows/codebase-scan.yml                 |
      | .github/workflows/gate-lane.yml                     |
      | .github/workflows/gate-proof.yml                    |
      | .github/workflows/gate-push.yml                     |
      | .github/workflows/gate-run.yml                      |
      | .github/workflows/gate.yml                          |
      | .github/workflows/owner-approval.yml                |
      | .github/workflows/pipeline-after-merge.yml          |
      | .github/workflows/pull-request-delivery.yml         |
      | .github/workflows/watch.yml                         |
      | REVIEW.md                                           |
      | aos                                                 |
      | cucumber-paths.mjs                                  |
      | cucumber.mjs                                        |
      | features/tsconfig.json                              |
      | packages/contracts/src/decision-table.ts            |
      | packages/sandbox/src/proved-decisions.ts            |
      | rattle                                              |
      | scripts/ci_review_budget.py                         |
      | scripts/ci_review_git.py                            |
      | scripts/ci_review_input.py                          |
      | scripts/ci_review_parts.py                          |
      | scripts/ci_review_retry.py                          |
      | scripts/ci_review_runs.py                           |
      | scripts/ci_review_shown.py                          |
      | tools/runtime/account.sh                            |
      | tools/test-gate/src                                 |
      | tools/test-gate/with-tree-lock.py                   |
      | tools/watch/src                                     |
      | tools/workflow-programs/package.json                |
      | tools/workflow-programs/src                         |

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

    Examples: it asks what reads a table, or starts a program that does
      | file                            | line                                                                         | left out                        |
      | packages/sandbox/src/new.ts     | import { provedIn } from './proved-decisions.js';                            | packages/sandbox/src/new.ts     |
      | packages/sandbox/src/new.ts     | export type { Decide } from '@architect-os/contracts/decision-table';        | packages/sandbox/src/new.ts     |
      | packages/contracts/src/index.ts | export * from './decision-table.js';                                         | packages/contracts/src/index.ts |
      | scripts/new.mjs                 | import { provedIn } from '../packages/sandbox/dist/src/proved-decisions.js'; | scripts/new.mjs                 |
      | scripts/new.mjs                 | import { provedIn } from '@architect-os/sandbox/proved-decisions';           | scripts/new.mjs                 |
      | packages/sandbox/new.mjs        | const { provedIn } = await import('./src/proved-decisions.ts');              | packages/sandbox/new.mjs        |
      | .github/workflows/new.yml       | run: ./aos -- node --import tsx tools/test-gate/src/hosted.ts plan           | .github/workflows/new.yml       |
      | .github/workflows/new.yml       | run: node tools/workflow-programs/src/cli.ts resolve                         | .github/workflows/new.yml       |
      | .github/workflows/new.yml       | run: node --import tsx tools/watch/src/bands-hosted.ts detect                | .github/workflows/new.yml       |
      | .github/workflows/new.yml       | run: python3 -I scripts/ci_review_retry.py                                   | .github/workflows/new.yml       |

    Examples: a program of the list takes it as evidence, or a workflow of the list starts it
      | file                                               | line                                                                 | left out                                                       |
      | tools/workflow-programs/src/new.ts                 | const RUN = '.github/workflows/delivery-witness.yml';                | .github/workflows/delivery-witness.yml                         |
      | .github/workflows/claude-review.yml                | run: python3 -I .github/claude-bands/run-view-guard.py               | .github/claude-bands/run-view-guard.py                         |
      | .github/workflows/claude-review.yml                | run: python3 -I review-config/.github/claude-bands/run-view-guard.py | .github/claude-bands/run-view-guard.py                         |
      | scripts/ci_review_budget.py                        | PLUGIN = Path(__file__).with_name('test-files-plugin.mjs')           | scripts/test-files-plugin.mjs                                  |
      | .github/claude/admit.py                            | import mention                                                       | .github/claude/mention.py, .github/claude/proposal.schema.json |
      | .github/claude/admit.py                            | GUARD = HERE.parent / 'claude-bands' / 'run-view-guard.py'           | .github/claude-bands/run-view-guard.py                         |
      | scripts/ci_review_input.py                         | POLICY = 'CONTRIBUTING.md'                                           | CONTRIBUTING.md                                                |
      | scripts/__pycache__/ci_review_runs.cpython-312.pyc | compiled                                                             | scripts/__pycache__/ci_review_runs.cpython-312.pyc             |
      | .github/workflows/gate-run.yml                     | uses: ./.github/workflows/preview-bundle.yml                         | .github/workflows/preview-bundle.yml                           |

    Examples: what reads a table names it, or the function or the class that asks
      | file                                                | line                                                                                                                                                                            | left out                                  |
      | packages/sandbox/src/proved-decisions.ts            | import { quoted } from './quoted.js'; // read in rattle/tables/mutant_finding.tsv                                                                                               | packages/sandbox/src/quoted.ts            |
      | packages/sandbox/src/proved-decisions.ts            | import type { Rubric } from './review-rubric.js'; // read in rattle/tables/mutant_finding.tsv                                                                                   | packages/sandbox/src/review-rubric.ts     |
      | scripts/new.mjs                                     | import { provedIn } from '../packages/sandbox/dist/src/proved-decisions.js'; import { spend } from './spec-attempt.mjs'; const end = () => provedIn('pass')('end', spend());    | scripts/spec-attempt.mjs, scripts/new.mjs |
      | tools/test-gate/src/infrastructure/new.ts           | import { lookAnswer } from '../domain/finding.js'; import { said } from '../../../plan/src/draft.js'; export const next = (run) => lookAnswer(said(run));                       | tools/plan/src/draft.ts                   |
      | tools/test-gate/src/infrastructure/mutant-judge.ts  | import { lookAnswer } from '../domain/finding.js'; import { said } from '../../../plan/src/draft.js'; export class MutantJudge { judge(run) { return lookAnswer(said(run)); } } | tools/plan/src/draft.ts                   |
      | tools/test-gate/src/infrastructure/mutant-report.ts | import type { Finding } from '../domain/finding.js'; import { told } from '@architect-os/sandbox/quoted'; export const status = (finding: Finding) => told(finding);            | packages/sandbox/src/quoted.ts            |

    Examples: a module of the list starts it by its file name
      | file                                      | line                                                                | left out                                   |
      | tools/test-gate/src/infrastructure/new.ts | const helper = join(folder, 'fixtures/checkout-lease.py');          | tools/test-gate/fixtures/checkout-lease.py |
      | tools/watch/src/infrastructure/new.ts     | const command = ['node', 'scripts/test-files.mjs'];                 | scripts/test-files.mjs                     |

    Examples: it has none
      | file                                               | line                                                                                                                                                                                | left out |
      | docs/new.md                                        | uses: ./.github/workflows/gate-run.yml                                                                                                                                              | nothing  |
      | features/steps/new.ts                              | const TABLE = 'rattle/tables/new.tsv';                                                                                                                                              | nothing  |
      | .github/workflows/new.yml                          | uses: ./.github/workflows/preview-bundle.yml                                                                                                                                        | nothing  |
      | .github/workflows/new.yml                          | # The gate is gate.yml, which calls another                                                                                                                                         | nothing  |
      | .github/workflows/gate-run.yml                     | run: python3 -I tools/test-gate/fixtures/checkout-lease.py                                                                                                                          | nothing  |
      | tools/test-gate/with-tree-lock.py                  | GUARD = 'scripts/require-run.mjs'                                                                                                                                                   | nothing  |
      | tools/plan/src/new.ts                              | const command = ['node', 'scripts/test-files.mjs'];                                                                                                                                 | nothing  |
      | tools/plan/src/new.ts                              | import { quoted } from '../../../packages/sandbox/src/quoted.js';                                                                                                                   | nothing  |
      | tools/test-gate/src/infrastructure/mutant-judge.ts | import { lookAnswer } from '../domain/finding.js'; import { said } from '../../../plan/src/draft.js'; export const next = () => lookAnswer({}); export const page = () => said(''); | nothing  |
      | .github/workflows/new.yml                          | run: python3 -I .github/claude/model.py bot                                                                                                                                         | nothing  |
      | .github/workflows/new.yml                          | run: ./aos -- node --import tsx scripts/hosted-grounding.mjs                                                                                                                        | nothing  |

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
      | tools/test-gate/features/mutant-judge.feature         | the same |
      | docs/engineering.md                                   | the same |
