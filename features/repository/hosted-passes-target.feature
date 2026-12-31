Feature: The loop delivers in a repository it does not own, from the intent to the pull request (§510)
  The target is a project in Python named otherwise than the launcher, with `aos` as its default branch. The scripts that
  place it, publish its three documents, install its project, build and deliver are those of production, each in a process
  of its own on a new machine. Stand-ins answer for the model sessions, for the sandbox a check runs in and for GitHub,
  whose repository is one of this machine. The jobs of the workflows are read in features/descriptive/loop-workflows.feature.

  Background:
    Given a target in Python whose intent, Spec and Plan were proposed and merged

  Scenario: The first pass is accepted by the checks of the target, and leaves as a draft for its default branch
    When its job plays "accepted"
    Then the job ends with "0" after the sessions "scout, build, review"
    And its log holds "change passed: quality accept 0 0 0 1 AC-1 met AC-2 met CL-1 verified"
    And the candidate holds only "build.bundle"
    And the publisher opens the pull request of the passes "change passed"
    And the default branch of the target did not move

  Scenario: A check of the target that fails sends the pass back to the builder, and both are delivered
    When its job plays "refused by the check, accepted"
    Then the job ends with "0" after the sessions "scout, build, scout, build, review"
    And its log holds "change refused: tests failed; change-p2 passed: quality accept 0 0 0 1 AC-1 met AC-2 met CL-1 verified"
    And the publisher opens the pull request of the passes "change refused, change-p2 passed"
    And that pull request says that 1 refused pass comes before the accepted one

  # The broken copy: GitHub gives the job an empty text for a secret nobody stored.
  Scenario: A target that stored no subscription stops by name, before any session
    Given the target stored no subscription
    When its job plays "accepted"
    Then the job ends with "LOOP_SUBSCRIPTION_TOKEN_INVALID" after the sessions ""
    And no candidate leaves the job
