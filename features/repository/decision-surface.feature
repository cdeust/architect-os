Feature: rattle/surface.json lists every file of the repository that has a part in a decision (journal §430)
  A merge is made when what decides there was proved together, or is what main has already
  (features/descriptive/rattle-surface.feature). A reader or a table that the list leaves out could then change on one side
  while a program changes on the other, and nothing would hold the merge.

  A file has a part in a decision when it names the programs, their tables, one of the scripts that read or ask them, or the
  workflow that proves them. What describes them has none: the documents, the features with their steps, and the areas of
  the scan, which name every folder.

  Scenario: every committed file that names the decisions is under a path of the list
    Then each committed file that names the decisions is under a path of rattle/surface.json

  Scenario Outline: a copy of the list without <path> is refused
    Then a copy of rattle/surface.json without "<path>" leaves out a file that names the decisions

    Examples:
      | path                                        |
      | .github/claude-review/publish.py            |
      | .github/claude-scan/report.py               |
      | .github/claude/admit.py                     |
      | .github/claude/decisions.py                 |
      | .github/workflows/claude-review.yml         |
      | .github/workflows/codebase-scan-part.yml    |
      | .github/workflows/gate-proof.yml            |
      | .github/workflows/gate-run.yml              |
      | .github/workflows/pipeline-after-merge.yml  |
      | packages/contracts/src/decision-table.ts    |
      | packages/sandbox/src/hosted-specimens.ts    |
      | rattle                                      |
      | scripts/ci_job_retry.py                     |
      | scripts/ci_review_input.py                  |
      | scripts/ci_review_runs.py                   |
      | scripts/ci_review_shown.py                  |
      | scripts/hosted-specimens.mjs                |
      | tools/watch/src                             |
      | tools/workflow-programs/package.json        |
      | tools/workflow-programs/src                 |
