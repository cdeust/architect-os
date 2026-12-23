Feature: rattle/surface.json lists every file of the repository that has a part in a decision (journal §430)
  A merge is made when what decides there was proved together, or is what main has already, and by files that are still
  those of main (features/descriptive/rattle-surface.feature). A reader or a table that the list leaves out could then change
  on one side while a program changes on the other, and nothing would hold the merge.

  A file has a part in a decision when it names the programs, their tables, one of the scripts that read or ask them, or the
  workflow that proves them. So has a workflow that calls one of the list: the entries of the gate choose which one judges,
  and give its verdict its name. What describes them has none: the documents, and the features with their steps.

  Scenario: every committed file with a part in a decision is under a path of the list
    Then each committed file that has a part in a decision is under a path of rattle/surface.json

  Scenario Outline: a copy of the list without <path> is refused
    Then a copy of rattle/surface.json without "<path>" leaves out a file that has a part in a decision

    Examples:
      | path                                        |
      | .github/claude/admit.py                     |
      | .github/claude/decisions.py                 |
      | .github/workflows/gate-proof.yml            |
      | .github/workflows/gate-push.yml             |
      | .github/workflows/gate-run.yml              |
      | .github/workflows/gate.yml                  |
      | .github/workflows/pipeline-after-merge.yml  |
      | rattle                                      |
      | tools/workflow-programs/package.json        |
      | tools/workflow-programs/src                 |
