Feature: A refused pass of a hosted Build goes back to the builder in the same job
  The launcher, its admission and the decision of the loop it reads again, the Step, step:next, the issuer, Git and Deliver
  are those of production. Each job is a new process on a new machine: only the artifacts of the run pass from one to the
  next. The checks are those the target of this repository asks of a Step, and their program is the real one, in a process
  of its own. Stand-ins answer for the model sessions, for the commands npm runs, for the policy of the launcher and the
  replays that prove its models, for the API of GitHub over the repository of the scenario, and for the sandbox of a check:
  features/sandbox/change-check.feature plays the same program in a real one.

  Background:
    Given a hosted Build of the approved Plan

  Scenario: An accepted first pass leaves as one commit, with nothing beside it
    When its job plays "accepted"
    Then the job ends with "0" after the sessions "scout, build, review"
    And its log holds "change passed: quality accept 0 0 0 1 AC-1 met AC-2 met CL-1 verified"
    And Step prints the summary of each of these passes before its line
    And the candidate holds only "build.bundle"
    And the job leaves no evidence
    And the publisher opens the pull request of the passes "change passed"

  Scenario Outline: A pass refused by the <judge> is followed by the one step:next writes, and both are delivered
    When its job plays "refused by the <judge>, accepted"
    Then the job ends with "0" after the sessions "<sessions>, scout, build, review"
    And its log holds "<refusal>; change-p2 passed: quality accept 0 0 0 1 AC-1 met AC-2 met CL-1 verified"
    And Step prints the summary of each of these passes before its line
    And the job leaves no evidence
    And the publisher opens the pull request of the passes "change refused, change-p2 passed"
    And that pull request says that 1 refused pass comes before the accepted one

    Examples:
      | judge  | sessions             | refusal                                                                                 |
      | check  | scout, build         | change refused: compile failed                                                          |
      | review | scout, build, review | change refused: quality request_changes 0 2 1 0 AC-1 met AC-2 unmet CL-1 refuted |

  Scenario: A scenario of the change that fails refuses the pass before its review, and the next builder reads why
    When its job plays "refused by its scenario, a credential"
    Then the job ends with "2" after the sessions "scout, build, scout, build"
    And its log holds "change refused: scenarios failed; PASS_CREDENTIAL"
    And the job leaves as evidence of "PASS_CREDENTIAL" the passes "change"
    And that evidence holds the output of the check "scenarios" of the pass "change", which the builder of "change-p2" reads:
      """
      Refused: what the change adds or edits is not shown to pass.
      Scenarios the change adds or edits: 0 pass, 1 do not, 0 not played.
      """

  Scenario: A scenario that a refused pass left failing refuses the next pass too, though this one leaves it as it is
    When its job plays "refused by its scenario, left as it was, left as it was"
    Then the job ends with "STEP_NEXT_PASSES_EXHAUSTED" after the sessions "scout, build, scout, build, scout, build"
    And its log holds "change refused: scenarios failed; change-p2 refused: scenarios failed; change-p3 refused: scenarios failed"

  Scenario: The next pass repairs the scenario that refused the one before it, and the same checks accept both
    When its job plays "refused by its scenario, repaired"
    Then the job ends with "0" after the sessions "scout, build, scout, build, review"
    And its log holds "change refused: scenarios failed; change-p2 passed: quality accept 0 0 0 1 AC-1 met AC-2 met CL-1 verified"
    And the job leaves no evidence
    And the publisher opens the pull request of the passes "change refused, change-p2 passed"

  Scenario: A pass that moves its scenarios to another file is accepted, though one of them always failed
    When its job plays "its scenarios in another file"
    Then the job ends with "0" after the sessions "scout, build, review"
    And its log holds "change passed: quality accept 0 0 0 1 AC-1 met AC-2 met CL-1 verified"
    And the review reads in the output of a check:
      """
      Scenarios the starting commit already has: 1 pass, 0 fail with the change alone, 1 fail without it too, 0 not settled, 0 not played.
      Scenarios of the starting commit the change removes: 0.
      """
    And the review reads in the output of a check:
      """
      Fail without the change too:
          "features/moved.feature" line 4 "it always failed"
      """

  # expected because: to delete a scenario is the shortest way out of a refusal, and the review alone can say if it is right
  Scenario: A pass that breaks a scenario and deletes it is accepted by the checks, and the review reads which one is gone
    When its job plays "a scenario it breaks deleted"
    Then the job ends with "0" after the sessions "scout, build, review"
    And the review reads in the output of a check:
      """
      Scenarios of the starting commit the change removes: 1.
      """
    And the review reads in the output of a check:
      """
      Removed by the change:
          "features/kept.feature" line 2 "it passes"
      """

  Scenario Outline: A check the machine stopped says nothing of the change: no other builder is paid, nothing is accepted
    When its job plays "<stopped> by the machine"
    Then the job ends with "BUILD_CHECK_NOT_ESTABLISHED" after the sessions "scout, build"
    And its log holds "change not_established: compile not established; the check compile judged nothing"
    And Step prints the summary of each of these passes before its line
    And no candidate leaves the job
    And the job leaves as evidence of "BUILD_CHECK_NOT_ESTABLISHED" the passes "change"

    Examples:
      | stopped             |
      | its compiler killed |
      | its sandbox stopped |

  Scenario: A machine that stops a check of a later pass leaves the pass refused before it readable too
    When its job plays "refused by its scenario, its compiler killed by the machine"
    Then the job ends with "BUILD_CHECK_NOT_ESTABLISHED" after the sessions "scout, build, scout, build"
    And its log holds "change refused: scenarios failed; change-p2 not_established: compile not established; the check compile judged nothing"
    And no candidate leaves the job
    And the job leaves as evidence of "BUILD_CHECK_NOT_ESTABLISHED" the passes "change, change-p2"
    And that evidence holds the output of the check "compile" of the pass "change-p2":
      """
      Not established: the check could not be played.
      The check compile:
          | tsc -b: ended by SIGKILL.
      """

  Scenario: A pass takes the next number when another Step already has its name
    Given main already holds the Step "change-p2"
    When its job plays "refused by the check, accepted"
    Then the job ends with "0" after the sessions "scout, build, scout, build, review"
    And its log holds "change refused: compile failed; change-p3 passed: quality accept 0 0 0 1 AC-1 met AC-2 met CL-1 verified"
    And the publisher opens the pull request of the passes "change refused, change-p3 passed"
    And that pull request says that 1 refused pass comes before the accepted one

  Scenario: The Build ends refused when step:next writes no other pass, and a person reads why
    When its job plays "refused by the review, refused by the check, refused by the review"
    Then the job ends with "STEP_NEXT_PASSES_EXHAUSTED" after the sessions "scout, build, review, scout, build, scout, build, review"
    And its log holds "change refused: quality request_changes 0 2 1 0 AC-1 met AC-2 unmet CL-1 refuted; change-p2 refused: compile failed; change-p3 refused: quality request_changes 0 2 1 0 AC-1 met AC-2 unmet CL-1 refuted"
    And no candidate leaves the job
    And the job leaves as evidence of "STEP_NEXT_PASSES_EXHAUSTED" the passes "change, change-p2, change-p3"

  Scenario: A first pass that stops on an error ends the job at once, and leaves nothing
    When its job plays "a credential"
    Then the job ends with "2" after the sessions "scout, build, review"
    And its log holds "PASS_CREDENTIAL"
    And no candidate leaves the job
    And the job leaves no evidence

  Scenario: A later pass that stops on an error ends the job, and the refused pass before it stays readable
    When its job plays "refused by the check, a credential"
    Then the job ends with "2" after the sessions "scout, build, scout, build, review"
    And its log holds "change refused: compile failed; PASS_CREDENTIAL"
    And no candidate leaves the job
    And the job leaves as evidence of "PASS_CREDENTIAL" the passes "change"

  Scenario: A job that GitHub stops during a later pass leaves the pass refused before it
    When its job plays "refused by the review, the end of its time"
    Then the job ends with "SIGKILL" after the sessions "scout, build, review, scout, build"
    And no candidate leaves the job
    And the job leaves as evidence of "BUILD_STOPPED" the passes "change"

  Scenario: The reason of a stop comes from Step alone, never from what a session writes on its errors
    When its job plays "refused by the check, refused by the check that prints a key"
    Then the job ends with "2" after the sessions "scout, build, scout, build"
    And its log holds "change refused: compile failed"
    And the job leaves as evidence of "BUILD_STEP_FAILED" the passes "change"

  Scenario: A key that a check printed is kept nowhere: the pass stops without a commit
    When its job plays "refused by the check that prints a key"
    Then the job ends with "2" after the sessions "scout, build"
    And its log holds ""
    And no candidate leaves the job
    And the job leaves no evidence

  Scenario Outline: A <role> session that no model served is not a refusal: no other pass is written
    When its job plays "no model at <role>"
    Then the job ends with "BUILD_SESSION_NOT_SERVED" after the sessions "<sessions>"
    And its log holds "change refused: <session>; <name> not served: rate-limit"
    And no candidate leaves the job
    And the job leaves as evidence of "BUILD_SESSION_NOT_SERVED" the passes "change"

    Examples:
      | role   | sessions             | name    | session                                |
      | build  | scout, build         | build   | build stopped short                    |
      | review | scout, build, review | quality | quality stopped short, quality invalid |

  Scenario Outline: The evidence keeps the text of a refusal whatever is changed later in what the host kept: <change>
    When its job plays "refused by the review, accepted after <change>"
    Then the job ends with "BUILD_PASS_EVIDENCE_CHANGED" after the sessions "scout, build, review, scout, build, review"
    And no candidate leaves the job
    And the job leaves as evidence of "BUILD_PASS_EVIDENCE_CHANGED" the passes "change"

    Examples:
      | change            |
      | an altered text   |
      | a key in its text |

  Scenario: A refusal whose files changed since adds nothing to what an earlier refusal kept
    When its job plays "refused by the review, refused by the check after an altered text, a credential"
    Then the job ends with "2" after the sessions "scout, build, review, scout, build, scout, build, review"
    And its log says that the evidence of the last refusal is "unavailable"
    And the job leaves as evidence of "PASS_CREDENTIAL" the passes "change"

  Scenario: The shape of a key in one file withholds all of it, what an earlier refusal kept included
    When its job plays "refused by the review, refused by the check after a key in its text, a credential"
    Then the job ends with "2" after the sessions "scout, build, review, scout, build, scout, build, review"
    And its log says that the evidence of the last refusal is "withheld"
    And the job leaves no evidence

  Scenario Outline: The publisher delivers no pass it cannot derive again: <what>
    When its job plays "refused by the review, accepted"
    And its candidate reaches the publisher with <what>
    Then the publisher refuses it with "<code>"

    Examples:
      | what                              | code                   |
      | another verdict in its passes     | BUILD_ARTIFACT_INVALID |
      | a link in its passes              | BUILD_ARTIFACT_INVALID |
      | nothing of the pass it refused    | BUILD_ARTIFACT_INVALID |
      | a commit no pass made, named last | BUILD_RESULT_INVALID   |
      | a commit no pass made, not named  | BUILD_BUNDLE_DIGEST_MISMATCH |

  Scenario: A delivery started again finds the pull request GitHub opened before it answered with an error
    When its job plays "accepted"
    And GitHub opens the pull request of its delivery, then answers 502
    Then the delivery started again finds that pull request, and opens no other

  Scenario Outline: A delivery whose <branch> moved during the trial stops in the job <job>, and its log says so
    When its job plays "accepted"
    And <branch> moves while its trial is judged
    Then the job "<job>" of its delivery stops and says "<code>"

    # expected because: a person starts again a trial that had no machine, and it reads the same facts as the publication
    Examples:
      | branch      | job     | code                    |
      | main        | publish | BUILD_DESTINATION_MOVED |
      | step/change | publish | LOOP_HEAD_SUPERSEDED    |
      | main        | trial   | BUILD_DESTINATION_MOVED |
      | step/change | trial   | LOOP_HEAD_SUPERSEDED    |
