Feature: the job decides the stage of a push and publishes it
  `npm run loop -- decide` is the one command of the job `decide` of loop-stage.yml (docs/design/journal/336.md). It
  reads the event GitHub wrote and the description of this repository's target, reads the forge through the API with
  the token of the run, and publishes the decision in the summary of the run, as a check on the head and as one JSON
  object on its output, whose `since` names the commit the stage starts from. Exit 0: a decision published, a refusal
  included; 2: nothing read of the forge; 3: the forge could not be read or written.

  # expected because: journal §336, the end to end path: the event, the committed description and its operator, the
  # forge through the API, the check on the head, the summary and the output
  Scenario: the merge of the intent triggers the specification, published
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    When the job runs the command
    Then the command exits 0 and writes '{"head":"<head>","stage":"spec","since":"<since>"}'
    And the summary of the run reads "<head>: triggers spec at <since>"
    And the head carries the check "triggers spec at <since>"
    And the job exports the stage "spec" at the validated merge

  Scenario Outline: The accepted Intent selects the provider instead of the moving branch
    Given the step branch holds the intent an operator merged, and a workflow pushed after it completed the entry
    And the intent of the execution commit has "provider <provider>"
    When the job runs the command
    Then the command exits 0 and writes '{"head":"<head>","stage":"spec","since":"<since>"}'
    And the job exports the accepted provider "<provider>" and its bound intent

    Examples:
      | provider |
      | anthropic |
      | openai |
      | google |

  # expected because: §353, an operator merge requires a separate approval even for an intent or a revert.
  Scenario Outline: an unapproved <change> exports no stage
    Given the operator merged an unapproved "<change>"
    When the job runs the command
    Then the command exits 0 and writes '{"head":"<head>","refusal":"LOOP_DOCUMENT_UNVALIDATED: <document>: NO_APPROVAL"}'
    And the head carries the check "triggers nothing: LOOP_DOCUMENT_UNVALIDATED: <document>: NO_APPROVAL"
    And the job exports no stage or commit

    Examples:
      | change      | document |
      | intent      | intent   |
      | spec revert | spec     |

  Scenario Outline: a merged intent unfit for Define cannot dispatch Spec
    Given the step branch holds the intent an operator merged, and a workflow pushed after it completed the entry
    And the intent of the execution commit has "<problem>"
    When the job runs the command
    Then the command exits 0 and writes '{"head":"<head>","refusal":"LOOP_INTENT_<reason>"}'
    And the head carries the check "triggers nothing: LOOP_INTENT_<reason>"
    And an unsuitable tree entry for "<problem>" is refused before downloading a blob
    And the job exports no stage or commit

    Examples:
      | problem             | reason       |
      | draft               | INVALID      |
      | provider invalid    | INVALID      |
      | invalid UTF-8       | INVALID      |
      | symlink             | FILE_INVALID |
      | submodule           | FILE_INVALID |
      | wrong path          | FILE_INVALID |
      | missing size        | FILE_INVALID |
      | wrong blob          | FILE_INVALID |
      | wrong length        | FILE_INVALID |
      | wrong byte count    | FILE_INVALID |
      | damaged base64      | FILE_INVALID |
      | substituted content | FILE_INVALID |

  Scenario: the forge cannot return the validated intent
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And the intent of the execution commit has "unavailable blob"
    When the job runs the command
    Then the job fails to read the blob without publishing a decision
    And the job exports no stage or commit

  # expected because: second review of journal §336, the stage starts from the state of the chain, never from the
  # head: after a workflow pushed on the merge of the intent, the decision names that merge, not the head
  Scenario: a workflow pushed after the merge of the intent publishes the specification at that merge
    Given the step branch holds the intent an operator merged, and a workflow pushed after it completed the entry
    When the job runs the command
    Then the command exits 0 and writes '{"head":"<head>","stage":"spec","since":"<since>"}'
    And the summary of the run reads "<head>: triggers spec at <since>"
    And the head carries the check "triggers spec at <since>"
    And the head is not the commit the stage starts from
    And the job exports the stage "spec" at the validated merge

  # expected because: §336, the artifact merge (including a revert) fixes the input even when the head moves.
  Scenario Outline: the job exports <stage> from the last merge of <history>
    Given the job observes a report after the operator merged "<history>"
    When the job runs the command
    Then the command exits 0 and writes '{"head":"<head>","stage":"<stage>","since":"<since>"}'
    And the job exports the stage "<stage>" at the validated merge
    And the head is not the commit the stage starts from
    And the head carries the check "triggers <stage> at <since>"
    And the summary of the run reads "<head>: triggers <stage> at <since>"

    Examples:
      | history                                     | stage |
      | add intent, add spec                        | plan  |
      | add intent, add spec, add plan, remove plan | plan  |
      | add intent, add spec, remove spec           | spec  |

  Scenario: the Build base stays at the branch point when main and the step head have moved
    Given the job observes a report after the operator merged "add intent, add spec, add plan"
    And main moved since the branch was cut
    When the job runs the command
    Then the command exits 0 and writes '{"head":"<head>","stage":"build","since":"<since>","base_sha":"<base>"}'
    And the job exports the stage "build" at the validated merge
    And the head is not the commit the stage starts from
    And the head carries the check "triggers build at <since>"
    And the summary of the run reads "<head>: triggers build at <since>"

  # §372. A fresh read of the forge decides whether the selected inputs still stand.
  Scenario Outline: the Build job rechecks the Plan after <change>
    Given the job observes a report after the operator merged "add intent, add spec, add plan"
    When the job runs the command
    Then the job exports the stage "build" at the validated merge
    And the Build reread after "<change>" returns "<result>" without publishing a check

    Examples:
      | change                  | result                                                |
      | main advances           | verified                                              |
      | stale Plan approval     | LOOP_DOCUMENT_UNVALIDATED: plan: APPROVAL_STALE       |
      | revoked Plan approval   | LOOP_DOCUMENT_UNVALIDATED: plan: NO_APPROVAL          |
      | undeclared merger       | LOOP_DOCUMENT_UNVALIDATED: plan: MERGED_BY_UNDECLARED |
      | withdrawn Spec approval | LOOP_DOCUMENT_UNVALIDATED: spec: CHANGES_REQUESTED    |
      | new branch head         | LOOP_HEAD_SUPERSEDED                                  |
      | wrong event             | LOOP_EVENT_REFUSED: not a push                        |
      | missing target accounts | LOOP_OPERATORS_UNDECLARED                             |
      | another step            | LOOP_BUILD_DISPATCH_MISMATCH                          |
      | another execution       | LOOP_BUILD_DISPATCH_MISMATCH                          |
      | another base            | LOOP_BUILD_DISPATCH_MISMATCH                          |
      | another source digest   | LOOP_BUILD_DISPATCH_MISMATCH                          |
      | another provider        | LOOP_BUILD_DISPATCH_MISMATCH                          |
      | another feature digest  | LOOP_BUILD_DISPATCH_MISMATCH                          |
      | substituted intent      | LOOP_INTENT_FILE_INVALID                              |
      | API failure             | LOOP_FORGE_UNREADABLE: GET /pulls/1 502               |
      | its pull request opened | LOOP_OUTPUT_EXISTS: build                             |

  # expected because: journal §499, the delivery reads the same facts as the Build, and gives the commit it delivers
  Scenario Outline: the delivery of a Build rechecks the Plan after <change>
    Given the job observes a report after the operator merged "add intent, add spec, add plan"
    When the job runs the command
    Then the job exports the stage "build" at the validated merge
    And the delivery reread after "<change>" returns "<result>" without publishing a check

    Examples:
      | change                       | result                                          |
      | main advances                | verified                                        |
      | its pull request opened      | verified                                        |
      | another pull request opened  | LOOP_OUTPUT_EXISTS: build                       |
      | revoked Plan approval        | LOOP_DOCUMENT_UNVALIDATED: plan: NO_APPROVAL    |
      | another base                 | LOOP_BUILD_DISPATCH_MISMATCH                    |

  Scenario: a Plan revert cannot be passed to the Build reader
    Given the operator just merged "add intent, add spec, add plan, remove plan"
    When the job runs the command
    Then the job exports the stage "plan" at the validated merge
    And the Build reread after "main advances" returns "LOOP_BUILD_NOT_DUE" without publishing a check

  Scenario Outline: the complete tree of a fresh merge binds <stage> to its original intent
    Given the operator just merged "<history>"
    When the job runs the command
    Then the job exports the stage "<stage>" at the validated merge
    And the head carries the check "triggers <stage> at <since>"

    Examples:
      | history                                     | stage |
      | add intent, add spec                        | plan  |
      | add intent, add spec, add plan              | build |
      | add intent, add spec, add plan, remove plan | plan  |

  # The job re-reads the intent in the selected tree even when that merge only removed the Plan.
  Scenario Outline: a corrupted intent in the selected merge prevents <stage> from starting
    Given the job observes a report after the operator merged "<history>"
    And the intent of the execution commit has "substituted content"
    When the job runs the command
    Then the command exits 0 and writes '{"head":"<head>","refusal":"LOOP_INTENT_FILE_INVALID"}'
    And the head carries the check "triggers nothing: LOOP_INTENT_FILE_INVALID"
    And the job exports no stage or commit

    Examples:
      | history                                     | stage |
      | add intent, add spec                        | plan  |
      | add intent, add spec, add plan              | build |
      | add intent, add spec, add plan, remove plan | plan  |

  Scenario: a run without a summary still publishes its check
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And the environment of the job has no "GITHUB_STEP_SUMMARY"
    And the environment of the job has no "GITHUB_OUTPUT"
    When the job runs the command
    Then the command exits 0 and writes '{"head":"<head>","stage":"spec","since":"<since>"}'
    And the summary of the run reads ""
    And the head carries the check "triggers spec at <since>"

  # expected because: journal §336, a refusal is a decision: it is published, and the output names no commit to start
  # from
  Scenario: a refusal is published with no commit to start from
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And the pull request of the specification is open
    When the job runs the command
    Then the command exits 0 and writes '{"head":"<head>","refusal":"LOOP_OUTPUT_EXISTS: spec"}'
    And the summary of the run reads "<head>: triggers nothing: LOOP_OUTPUT_EXISTS: spec"
    And the head carries the check "triggers nothing: LOOP_OUTPUT_EXISTS: spec"
    And the job exports no stage or commit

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
      | no command               | the command is given ""                                       | usage: loop decide \| loop merged-build                           |
      | another command          | the command is given "decide now"                             | usage: loop decide \| loop merged-build                           |
      | another word             | the command is given "trigger"                                | usage: loop decide \| loop merged-build                           |
      | two words of another one | the command is given "merged-build now"                      | usage: loop decide \| loop merged-build                           |

  # expected because: journal §510, in another repository the job reads the description that repository commits, put in
  # the folder of the job, and one that declares a gate is not of a target
  Scenario Outline: the job of another repository <case>
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And the job runs in the repository "someone/snakes", whose description has "<field>" set to '<value>'
    When the job runs the command
    Then the command exits 2 and writes "<line>"
    And the forge was not read

    Examples:
      | case                                  | field         | value                   | line                                            |
      | reads the operators it declares       | operators     | "none"                  | architect-os loop: LOOP_OPERATORS_UNDECLARED    |
      | refuses the description of a third one | repository   | "someone/other"         | architect-os loop: LOOP_TARGET_OTHER_REPOSITORY |

  Scenario: the job of another repository refuses a gate its description declares
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And the job runs in the repository "someone/snakes", whose description declares a gate
    When the job runs the command
    Then the command exits 2 and refuses the gate of the description
    And the forge was not read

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
    And the job exports no stage or commit

  # expected because: journal §336, an error that is not a refusal of the forge is reported by its code alone: its
  # message, which could carry what the API answered, is never written
  Scenario: a failure of the forge that names no refusal is reported without its message
    Given the step branch holds the intent an operator merged, and the push of its merge completed the entry
    And the forge fails with the message "the body the API answered"
    When the job runs the command
    Then the command exits 3 and writes "architect-os loop: LOOP_FORGE_UNREADABLE"
