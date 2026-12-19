Feature: the job believes of its event only the head of a push of a step branch through the entry
  loop-stage.yml runs from the default branch when loop-entry.yml, a file the pushed branch holds, completes
  (docs/design/journal/336.md). The branch could have rewritten the entry: the job takes of the run only its head
  commit and its branch, and only for a completed push of this repository's `step/<name>` through the entry file.

  # expected because: journal §336, the event of a push of step/demo through the entry names its branch, its step and
  # its head
  Scenario: the run of the entry for a push of a step branch is read
    Given the run of the entry completed for a push of the step branch
    When the job reads the event
    Then the job decides on the branch "step/demo" of the step "demo"

  # expected because: journal §336 (STRIDE), a run of another event, of another file, that did not succeed, of a head
  # of another repository, a head that is not a commit, or a branch that is not a step branch with a step name is
  # refused before any read of the forge; a step name shaped like an option or a path among them
  Scenario Outline: a run whose <field> is <value> is refused
    Given the run of the entry completed for a push of the step branch
    And its field "<field>" is '<value>'
    When the job reads the event
    Then the job refuses the event with "<refusal>"

    Examples:
      | field           | value                                      | refusal                                             |
      | event           | "pull_request"                             | LOOP_EVENT_REFUSED: not a push                      |
      | event           | "workflow_dispatch"                        | LOOP_EVENT_REFUSED: not a push                      |
      | path            | ".github/workflows/gate.yml"               | LOOP_EVENT_REFUSED: not the entry of the loop       |
      | conclusion      | "failure"                                  | LOOP_EVENT_REFUSED: the entry did not succeed       |
      | conclusion      | null                                       | LOOP_EVENT_REFUSED: the entry did not succeed       |
      | head_repository | {"full_name":"stranger/architect-os"}      | LOOP_EVENT_REFUSED: a head of another repository    |
      | head_repository | null                                       | LOOP_EVENT_REFUSED: a head of another repository    |
      | head_sha        | "main"                                     | LOOP_EVENT_REFUSED: not a commit                    |
      | head_sha        | "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" | LOOP_EVENT_REFUSED: not a commit                    |
      | head_sha        | "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" | LOOP_EVENT_REFUSED: not a commit                   |
      | head_sha        | "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"   | LOOP_EVENT_REFUSED: not a commit                    |
      | head_sha        | "zbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" | LOOP_EVENT_REFUSED: not a commit                   |
      | head_sha        | "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbz" | LOOP_EVENT_REFUSED: not a commit                   |
      | head_branch     | "task/demo"                                | LOOP_BRANCH_NAME                                    |
      | head_branch     | "main"                                     | LOOP_BRANCH_NAME                                    |
      | head_branch     | null                                       | LOOP_BRANCH_NAME                                    |
      | head_branch     | "step/--force"                             | LOOP_BRANCH_NAME                                    |
      | head_branch     | "step/../main"                             | LOOP_BRANCH_NAME                                    |
      | head_branch     | "step/demo/intent"                         | LOOP_BRANCH_NAME                                    |
      | head_branch     | "step/Demo"                                | LOOP_BRANCH_NAME                                    |
      | head_branch     | "step/"                                    | LOOP_BRANCH_NAME                                    |
      | head_branch     | "xstep/demo"                               | LOOP_BRANCH_NAME                                    |
      | head_sha        | 1                                          | LOOP_EVENT_REFUSED: not a run of a workflow         |

  Scenario: an event that is no run of a workflow is refused
    Given the run of the entry completed for a push of the step branch
    And the event is '{"push":{}}'
    When the job reads the event
    Then the job refuses the event with "LOOP_EVENT_REFUSED: not a run of a workflow"
