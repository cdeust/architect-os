Feature: A refused pass of a hosted Build goes back to the builder in the same job
  The launcher, the Step, step:next, the issuer, Git and Deliver are those of production. Each job is a new process on a
  new machine: only the artifacts of the run pass from one to the next. Stand-ins answer for the model sessions, for the
  commands npm runs and for GitHub.

  Background:
    Given a hosted Build of the approved Plan

  Scenario: An accepted first pass leaves as one commit, with nothing beside it
    When its job plays "accepted"
    Then the job ends with "0" after the sessions "scout, build, review"
    And its log holds "change passed: quality accept 0 0 0 1 AC-1 met AC-2 met CL-1 verified"
    And the candidate holds only "build.bundle"
    And the job leaves no evidence
    And the publisher opens the pull request of the passes "change passed"

  Scenario Outline: A pass refused by the <judge> is followed by the one step:next writes, and both are delivered
    When its job plays "refused by the <judge>, accepted"
    Then the job ends with "0" after the sessions "<sessions>, scout, build, review"
    And its log holds "<refusal>; change-p2 passed: quality accept 0 0 0 1 AC-1 met AC-2 met CL-1 verified"
    And the job leaves no evidence
    And the Gate judges the last commit of the passes "change refused, change-p2 passed"
    And the publisher opens the pull request of the passes "change refused, change-p2 passed"
    And that pull request says that 1 refused pass comes before the accepted one

    Examples:
      | judge  | sessions             | refusal                                                                                 |
      | check  | scout, build         | change refused: unit failed                                                             |
      | review | scout, build, review | change refused: quality request_changes 0 2 1 0 AC-1 met AC-2 unmet CL-1 refuted |

  Scenario: The Build ends refused when step:next writes no other pass, and a person reads why
    When its job plays "refused by the review, refused by the check, refused by the review"
    Then the job ends with "STEP_NEXT_PASSES_EXHAUSTED" after the sessions "scout, build, review, scout, build, scout, build, review"
    And its log holds "change refused: quality request_changes 0 2 1 0 AC-1 met AC-2 unmet CL-1 refuted; change-p2 refused: unit failed; change-p3 refused: quality request_changes 0 2 1 0 AC-1 met AC-2 unmet CL-1 refuted"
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
    And its log holds "change refused: unit failed; PASS_CREDENTIAL"
    And no candidate leaves the job
    And the job leaves as evidence of "PASS_CREDENTIAL" the passes "change"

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

  Scenario Outline: What the host kept of a refused pass is <kept> when a file of it has <change>
    When its job plays "refused by the review, <change>"
    Then the job ends with "BUILD_PASS_EVIDENCE_CHANGED" after the sessions "scout, build, review, scout, build, review"
    And no candidate leaves the job
    And the evidence is "<kept>"

    Examples:
      | change            | kept        |
      | an altered text   | unavailable |
      | a key in its text | withheld    |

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

  Scenario: The Gate runs nothing on a bundle that is not the one the job named
    When its job plays "refused by the review, accepted"
    And a commit no pass made is added to its bundle
    Then the Gate refuses it with "BUILD_BUNDLE_DIGEST_MISMATCH"
