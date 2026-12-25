Feature: rattle/surface.json lists every file of the repository that has a part in a decision (journal §430)
  A merge is made when what decides there was proved together, or is what main has already, and by files that are still
  those of main (features/descriptive/rattle-surface.feature). A reader or a table that the list leaves out could then change
  on one side while a program changes on the other, and nothing would hold the merge.

  A file has a part in a decision when it names the programs, their tables, one of the scripts that read or ask them, or the
  workflow that proves them. So has a workflow that calls one of the list: the entries of the gate choose which one judges,
  and give its verdict its name. So have the workflows whose run is evidence for the merge, that of the review and that of
  the approval; the workflows that one of the list calls, and the programs that it starts from main; and each file that one
  of these loads or reads: they say what a decision is told. What describes them has none: the documents, the features
  with their steps, and the areas of the scan, which name every folder.

  Scenario: every committed file with a part in a decision is under a path of the list
    Then each committed file that has a part in a decision is under a path of rattle/surface.json

  Scenario Outline: a copy of the list without <path> is refused
    Then a copy of rattle/surface.json without "<path>" leaves out a file that has a part in a decision

    Examples:
      | path                                                |
      | .github/claude-bands/diagnosis.schema.json          |
      | .github/claude-oncall                               |
      | .github/claude-review                               |
      | .github/claude-scan                                 |
      | .github/claude-security-review/findings.schema.json |
      | .github/claude-security-review/publish.py           |
      | .github/claude/admit.py                             |
      | .github/claude/answer.py                            |
      | .github/claude/bot-guard.py                         |
      | .github/claude/decisions.py                         |
      | .github/claude/failure.py                           |
      | .github/claude/mention.py                           |
      | .github/claude/model.py                             |
      | .github/claude/models.json                          |
      | .github/claude/proposal.schema.json                 |
      | .github/claude/silence.py                           |
      | .github/claude/subprocess-witness.py                |
      | .github/workflows/bands.yml                         |
      | .github/workflows/build-delivery.yml                |
      | .github/workflows/claude-review.yml                 |
      | .github/workflows/claude-security-review.yml        |
      | .github/workflows/claude.yml                        |
      | .github/workflows/codebase-scan-part.yml            |
      | .github/workflows/codebase-scan-publish.yml         |
      | .github/workflows/codebase-scan-report.yml          |
      | .github/workflows/codebase-scan.yml                 |
      | .github/workflows/gate-lane.yml                     |
      | .github/workflows/gate-proof.yml                    |
      | .github/workflows/gate-push.yml                     |
      | .github/workflows/gate-run.yml                      |
      | .github/workflows/gate.yml                          |
      | .github/workflows/intent-delivery.yml               |
      | .github/workflows/live.yml                          |
      | .github/workflows/loop-stage.yml                    |
      | .github/workflows/oncall.yml                        |
      | .github/workflows/owner-approval.yml                |
      | .github/workflows/pipeline-after-merge.yml          |
      | .github/workflows/pull-request-delivery.yml         |
      | .github/workflows/release-try.yml                   |
      | .github/workflows/release.yml                       |
      | .github/workflows/specimens.yml                     |
      | .github/workflows/stage-delivery.yml                |
      | REVIEW.md                                           |
      | packages/contracts/src/decision-table.ts            |
      | packages/contracts/src/github-answer.ts             |
      | packages/sandbox/src/github-answer.ts               |
      | packages/sandbox/src/hosted-specimens.ts            |
      | packages/sandbox/src/proved-decisions.ts            |
      | rattle                                              |
      | scripts/ci_job_end.py                               |
      | scripts/ci_job_retry.py                             |
      | scripts/ci_publish_version.py                       |
      | scripts/ci_review_budget.py                         |
      | scripts/ci_review_git.py                            |
      | scripts/ci_review_input.py                          |
      | scripts/ci_review_parts.py                          |
      | scripts/ci_review_runs.py                           |
      | scripts/ci_review_shown.py                          |
      | scripts/ci_rulesets.py                              |
      | scripts/ci_run_awaited.py                           |
      | scripts/hosted-specimens.mjs                        |
      | tools/deliver/src/domain/trial.ts                   |
      | tools/evidence/src/domain/decide.ts                 |
      | tools/loop/src/main.ts                              |
      | tools/test-gate/fetch-ci-artifacts.sh               |
      | tools/test-gate/fetch-gate-base.sh                  |
      | tools/test-gate/src/domain/finding.ts               |
      | tools/watch/src                                     |
      | tools/workflow-programs/package.json                |
      | tools/workflow-programs/src                         |

  Scenario Outline: a file that is added: <file>, with the line <line>
    When a commit adds "<file>" with the line "<line>"
    Then rattle/surface.json leaves out "<left out>"

    Examples: it has a part in a decision
      | file                      | line                                                          | left out                  |
      | scripts/new.py            | TABLE = 'rattle/tables/gate_admission.tsv'                    | scripts/new.py            |
      | .github/workflows/new.yml | run: python3 -I .github/claude/admit.py                       | .github/workflows/new.yml |
      | .github/workflows/new.yml | uses: ./.github/workflows/gate-run.yml                        | .github/workflows/new.yml |
      | .github/workflows/new.yml | uses: cdeust/architect-os/.github/workflows/gate-run.yml@main | .github/workflows/new.yml |
      | .github/workflows/new.yml | uses: ./.github/workflows/gate.yml                            | .github/workflows/new.yml |

    Examples: a program of the list takes it as evidence, or a workflow of the list starts it
      | file                                               | line                                                                 | left out                                           |
      | tools/workflow-programs/src/new.ts                 | const RUN = '.github/workflows/watch.yml';                           | .github/workflows/watch.yml                        |
      | .github/workflows/claude-review.yml                | run: python3 -I .github/claude-bands/run-view-guard.py               | .github/claude-bands/run-view-guard.py             |
      | .github/workflows/claude-review.yml                | run: python3 -I review-config/.github/claude-bands/run-view-guard.py | .github/claude-bands/run-view-guard.py             |
      | scripts/ci_review_budget.py                        | PLUGIN = Path(__file__).with_name('test-files-plugin.mjs')           | scripts/test-files-plugin.mjs                      |
      | .github/claude/admit.py                            | GUARD = HERE.parent / 'claude-bands' / 'run-view-guard.py'           | .github/claude-bands/run-view-guard.py             |
      | scripts/ci_review_input.py                         | POLICY = 'CONTRIBUTING.md'                                           | CONTRIBUTING.md                                    |
      | scripts/__pycache__/ci_review_runs.cpython-312.pyc | compiled                                                             | scripts/__pycache__/ci_review_runs.cpython-312.pyc |
      | .github/workflows/gate-run.yml                     | uses: ./.github/workflows/delivery-witness.yml                       | .github/workflows/delivery-witness.yml             |

    Examples: it has none
      | file                           | line                                              | left out |
      | docs/new.md                    | uses: ./.github/workflows/gate-run.yml            | nothing  |
      | features/steps/new.ts          | const TABLE = 'rattle/tables/new.tsv';            | nothing  |
      | .github/workflows/new.yml      | uses: ./.github/workflows/delivery-witness.yml    | nothing  |
      | .github/workflows/new.yml      | # The gate is gate.yml, which calls another       | nothing  |
      | .github/workflows/gate-run.yml | run: python3 -I tools/test-gate/with-tree-lock.py | nothing  |

  Scenario: a module that a program of the list imports has a part in its decision, with what that module reads
    When a commit adds "scripts/new.py" with the line "POLICY = 'CONTRIBUTING.md'"
    Then rattle/surface.json leaves out "nothing"
    When a commit adds "scripts/ci_job_retry.py" with the line "import new"
    Then rattle/surface.json leaves out "CONTRIBUTING.md, scripts/new.py"

  Scenario Outline: after a revision of <file>, what decides is <is>
    When a commit revises "<file>"
    Then what decides is <is>

    Examples:
      | file                            | is       |
      | .github/workflows/gate.yml      | another  |
      | .github/workflows/gate-push.yml | another  |
      | rattle/tables/proof_record.tsv  | another  |
      | docs/engineering.md             | the same |
