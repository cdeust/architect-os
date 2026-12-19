Feature: the job decides the stage of a push and publishes it
  `npm run loop -- decide` is the one command of the job `decide` of loop-stage.yml (docs/design/journal/336.md). It
  reads the event GitHub wrote and the description of this repository's target, reads the forge through the API with
  the token of the run, and publishes the decision in the summary of the run and as a check on the head. Exit 0: a
  decision published, a refusal included; 2: nothing read of the forge; 3: the forge could not be read or written.

  # expected because: journal §336, the end to end path: the event, the committed description and its operator, the
  # forge through the API, the check on the head and the summary
  Scenario: the merge of the intent triggers the specification, published
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    When the job runs the command
    Then the command exits 0 and writes "<head>: triggers spec"
    And the summary of the run reads "<head>: triggers spec"
    And the head carries the check "triggers spec"

  Scenario: a run without a summary still publishes its check
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And the environment of the job has no "GITHUB_STEP_SUMMARY"
    When the job runs the command
    Then the command exits 0 and writes "<head>: triggers spec"
    And the summary of the run reads ""
    And the head carries the check "triggers spec"

  # expected because: journal §336, nothing is read of the forge without its environment, an event to believe and a
  # description that names this repository and declares its operators: the loop fails closed
  Scenario Outline: <case> reads nothing of the forge
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And <given>
    When the job runs the command
    Then the command exits 2 and writes "<line>"
    And the forge was not read

    Examples:
      | case                     | given                                                         | line                                                             |
      | no event                 | the environment of the job has no "GITHUB_EVENT_PATH"         | architect-os loop: LOOP_ENVIRONMENT_MISSING                      |
      | no repository            | the environment of the job has no "GITHUB_REPOSITORY"         | architect-os loop: LOOP_ENVIRONMENT_MISSING                      |
      | no token                 | the environment of the job has no "GITHUB_TOKEN"              | architect-os loop: LOOP_ENVIRONMENT_MISSING                      |
      | no API                   | the environment of the job has no "GITHUB_API_URL"            | architect-os loop: LOOP_ENVIRONMENT_MISSING                      |
      | an event of another file | the event is '{"workflow_run":{}}'                            | architect-os loop: LOOP_EVENT_REFUSED: not a run of a workflow   |
      | no operator declared     | the target leaves out its operators                           | architect-os loop: LOOP_OPERATORS_UNDECLARED                     |
      | another repository       | the field "repository" of the target is '"stranger/architect-os"' | architect-os loop: LOOP_TARGET_OTHER_REPOSITORY              |
      | a broken description     | the field "operators" of the target is '[]'                   | architect-os loop: LOOP_TARGET_INVALID: $.operators Too small: expected array to have >=1 items |
      | no command               | the command is given ""                                       | usage: loop decide                                               |
      | another command          | the command is given "decide now"                             | usage: loop decide                                               |
      | another word             | the command is given "trigger"                                | usage: loop decide                                               |

  Scenario: an event file that is not JSON reads nothing of the forge
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And the event file holds "{not json"
    When the job runs the command
    Then the command exits 2 and writes "architect-os loop: LOOP_EVENT_REFUSED: not a run of a workflow"
    And the forge was not read

  # expected because: journal §336, a forge that fails is no decision: nothing is published and the run fails
  Scenario: a forge that fails is refused by name, nothing published
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And the API fails every read of a pull request
    When the job runs the command
    Then the command exits 3 and writes "architect-os loop: LOOP_FORGE_UNREADABLE: GET /pulls/1 502"

  # expected because: journal §336, an error that is not a refusal of the forge is reported by its code alone: its
  # message, which could carry what the API answered, is never written
  Scenario: a failure of the forge that names no refusal is reported without its message
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And the forge fails with the message "the body the API answered"
    When the job runs the command
    Then the command exits 3 and writes "architect-os loop: LOOP_FORGE_UNREADABLE"
