Feature: publish the reviewed Spec as one proposal rooted at the accepted intent
  # §361. A trusted job has already checked the three documents with readSpecStage.
  Scenario Outline: the hosted Git writer keeps the validated parent and never replaces an existing proposal
    Then publishing Spec with "<case>" leaves "<result>" on the Git remote

    Examples:
      | case                  | result          |
      | original              | proposal        |
      | advanced outside step | proposal        |
      | advanced inside step  | BASE_DIVERGED   |
      | reports before revert | proposal        |
      | reports after revert  | proposal        |
      | report in review      | PATH_OCCUPIED   |
      | existing execution    | PATH_OCCUPIED   |
      | execution after merge | BASE_DIVERGED   |
      | stale digest          | DIGEST_MISMATCH |
      | missing digest        | DIGEST_MISMATCH |
      | lost response         | proposal        |
      | retry                 | proposal        |
      | changed retry         | REF_OCCUPIED    |
      | rejected push         | PUSH_FAILED     |
      | reset step            | BASE_DIVERGED   |
      | raced step            | BASE_MOVED      |
      | occupied proposal     | REF_OCCUPIED    |
      | hard link             | FILE_INVALID    |
      | missing step          | STEP_MISSING    |
      | unrelated step        | BASE_DIVERGED   |
      | changed intent        | BASE_DIVERGED   |
      | reverted intent       | BASE_DIVERGED   |
      | merged change         | BASE_DIVERGED   |
      | folded change         | BASE_DIVERGED   |
      | occupied path         | PATH_OCCUPIED   |
      | executable intent     | PATH_OCCUPIED   |
      | linked intent         | PATH_OCCUPIED   |
      | invalid name          | REF_INVALID     |
      | invalid parent        | REF_INVALID     |
      | missing file          | FILE_INVALID    |
      | extra file            | FILE_INVALID    |
      | extra directory       | FILE_INVALID    |
      | extra review          | FILE_INVALID    |
      | extra peer            | FILE_INVALID    |
      | linked review         | FILE_INVALID    |
      | linked file           | FILE_INVALID    |
      | linked folder         | FILE_INVALID    |
      | linked root           | FILE_INVALID    |
      | executable file       | FILE_INVALID    |
      | invalid utf8          | FILE_INVALID    |
      | page above 1 MiB      | proposal        |
      | missing LF            | FILE_INVALID    |

  Scenario Outline: the artifact ID must match the run and selected decision before download
    Then the artifact publisher with "<case>" stops after "<last>" with result "<result>"

    Examples:
      | case              | last     | result  |
      | current           | artifact | success |
      | foreign           | artifact | success |
      | wrong-stage       | artifact | refusal |
      | wrong-id          | artifact | refusal |
      | wrong-run         | artifact | refusal |
      | wrong-main        | artifact | refusal |
      | wrong-branch      | artifact | refusal |
      | wrong-decision    | artifact | refusal |
      | expired           | artifact | refusal |
      | empty             | artifact | refusal |
      | api-error         | artifact | refusal |
      | multiple          | none     | refusal |
      | step              | none     | refusal |
      | invalid-execution | none     | refusal |

  Scenario Outline: the App verifies the proposal parent and compatible base before opening a Spec PR
    Then the spec publisher with "<case>" stops after "<last>" with result "<result>"

    Examples:
      | case              | last   | result  |
      | new               | verify | success |
      | foreign-new       | verify | success |
      | retry             | verify | success |
      | app               | none   | refusal |
      | invalid-execution | none   | refusal |
      | unexpected-parent | commit | refusal |
      | extra-parent      | commit | refusal |
      | other-commit      | commit | refusal |
      | moved-step        | step   | refusal |
      | moved-spec        | spec   | refusal |
      | api-spec          | spec   | refusal |
      | unavailable       | list   | refusal |
      | duplicate         | list   | refusal |
      | reject            | post   | refusal |
      | closed            | verify | refusal |
      | author            | verify | refusal |
      | parent            | verify | refusal |
      | base              | verify | refusal |
      | fork              | verify | refusal |
      | branch            | verify | refusal |
      | head              | verify | refusal |
