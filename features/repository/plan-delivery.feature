Feature: Publish the reviewed Plan from a four-document Spec merge (§371)
  # The authenticated job has already verified the content of both packages. Publication must recheck
  # the selected snapshot, keep the same parent and never replace the proposal or the step branch.
  Scenario Outline: The Plan uses the same Git preflight and atomic writer as Spec
    Then publishing Plan with "<case>" leaves "<result>" on the Git remote

    Examples:
      | case                       | result          |
      | original                   | proposal        |
      | empty intent               | PATH_OCCUPIED   |
      | oversized Define           | PATH_OCCUPIED   |
      | advanced outside step      | proposal        |
      | advanced inside step       | BASE_DIVERGED   |
      | reports before revert      | proposal        |
      | reports after revert       | proposal        |
      | report in review           | PATH_OCCUPIED   |
      | existing execution         | PATH_OCCUPIED   |
      | execution after merge      | BASE_DIVERGED   |
      | missing spec.md            | PATH_OCCUPIED   |
      | missing define.json        | PATH_OCCUPIED   |
      | missing define-review.json | PATH_OCCUPIED   |
      | linked intent              | PATH_OCCUPIED   |
      | linked spec.md             | PATH_OCCUPIED   |
      | linked define.json         | PATH_OCCUPIED   |
      | executable receipt         | PATH_OCCUPIED   |
      | other file                 | PATH_OCCUPIED   |
      | reverted Define            | BASE_DIVERGED   |
      | changed intent             | BASE_DIVERGED   |
      | merged change              | BASE_DIVERGED   |
      | occupied proposal          | REF_OCCUPIED    |
      | raced step                 | BASE_MOVED      |
      | missing step               | STEP_MISSING    |
      | stale digest               | DIGEST_MISMATCH |
      | missing digest             | DIGEST_MISMATCH |
      | lost response              | proposal        |
      | changed retry              | REF_OCCUPIED    |
      | rejected push              | PUSH_FAILED     |
      | swapped package            | FILE_INVALID    |
      | extra file                 | FILE_INVALID    |
      | linked review              | FILE_INVALID    |
      | executable file            | FILE_INVALID    |
      | missing file               | FILE_INVALID    |
      | invalid utf8               | FILE_INVALID    |
      | invalid parent             | REF_INVALID     |

  Scenario Outline: Only the artifact for this stage, run and selected SHA can reach the publisher
    Then the plan artifact publisher with "<case>" stops after "<last>" with result "<result>"

    Examples:
      | case              | last     | result  |
      | current           | artifact | success |
      | wrong-stage       | artifact | refusal |
      | wrong-id          | artifact | refusal |
      | wrong-run         | artifact | refusal |
      | wrong-main        | artifact | refusal |
      | wrong-decision    | artifact | refusal |
      | invalid-stage     | none     | refusal |
      | invalid-execution | none     | refusal |

  Scenario Outline: Only the delivery App opens a PR for the Plan branch at the verified commit
    Then the plan publisher with "<case>" stops after "<last>" with result "<result>"

    Examples:
      | case              | last   | result  |
      | new               | verify | success |
      | retry             | verify | success |
      | invalid-stage     | none   | refusal |
      | app               | none   | refusal |
      | no-token          | none   | refusal |
      | unexpected-parent | commit | refusal |
      | extra-parent      | commit | refusal |
      | moved-step        | step   | refusal |
      | moved-plan        | plan   | refusal |
      | api-plan          | plan   | refusal |
      | duplicate         | list   | refusal |
      | reject            | post   | refusal |
      | closed            | verify | refusal |
      | author            | verify | refusal |
      | human             | verify | refusal |
      | draft             | verify | refusal |
      | parent            | verify | refusal |
      | base              | verify | refusal |
      | fork              | verify | refusal |
      | branch            | verify | refusal |
      | head              | verify | refusal |
