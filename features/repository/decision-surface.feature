Feature: rattle/surface.json lists every file of the repository that has a part in a decision (journal §430)
  A merge is made when what decides there was proved together, or is what main has already, and by files that are still
  those of main (features/descriptive/rattle-surface.feature). A reader or a table that the list leaves out could then change
  on one side while a program changes on the other, and nothing would hold the merge.

  A file has a part in a decision when it names the programs, their tables, one of the scripts that read or ask them, or the
  workflow that proves them. So has a workflow that calls one of the list: the entries of the gate choose which one judges,
  and give its verdict its name. What describes them has none: the documents, the features with their steps, and the
  areas of the scan, which name every folder.

  Scenario: every committed file with a part in a decision is under a path of the list
    Then each committed file that has a part in a decision is under a path of rattle/surface.json

  Scenario Outline: a copy of the list without <path> is refused
    Then a copy of rattle/surface.json without "<path>" leaves out a file that has a part in a decision

    Examples:
      | path                                       |
      | .github/claude-review/publish.py           |
      | .github/claude-scan/report.py              |
      | .github/claude/admit.py                    |
      | .github/claude/decisions.py                |
      | .github/workflows/claude-review.yml        |
      | .github/workflows/codebase-scan-part.yml   |
      | .github/workflows/codebase-scan.yml        |
      | .github/workflows/gate-proof.yml           |
      | .github/workflows/gate-push.yml            |
      | .github/workflows/gate-run.yml             |
      | .github/workflows/gate.yml                 |
      | .github/workflows/pipeline-after-merge.yml |
      | packages/contracts/src/decision-table.ts   |
      | packages/sandbox/src/hosted-specimens.ts   |
      | rattle                                     |
      | scripts/ci_job_retry.py                    |
      | scripts/ci_review_input.py                 |
      | scripts/ci_review_runs.py                  |
      | scripts/ci_review_shown.py                 |
      | scripts/hosted-specimens.mjs               |
      | tools/watch/src                            |
      | tools/workflow-programs/package.json       |
      | tools/workflow-programs/src                |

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

    Examples: it has none
      | file                      | line                                        | left out |
      | docs/new.md               | uses: ./.github/workflows/gate-run.yml      | nothing  |
      | features/steps/new.ts     | const TABLE = 'rattle/tables/new.tsv';      | nothing  |
      | .github/workflows/new.yml | uses: ./.github/workflows/gate-lane.yml     | nothing  |
      | .github/workflows/new.yml | # The gate is gate.yml, which calls another | nothing  |

  Scenario Outline: after a revision of <file>, what decides is <is>
    When a commit revises "<file>"
    Then what decides is <is>

    Examples:
      | file                            | is       |
      | .github/workflows/gate.yml      | another  |
      | .github/workflows/gate-push.yml | another  |
      | rattle/tables/proof_record.tsv  | another  |
      | docs/engineering.md             | the same |
