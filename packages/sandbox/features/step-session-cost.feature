Feature: Step reports each model session before interpreting its verdict
  The host receives one completion per start, even when evidence or a verdict prevents delivery.

  Background:
    Given a step folder
    And the Step host records session costs

  Scenario: A negative verdict keeps the cost of the completed review
    Given the step folder holds a step.json with a build and "a review"
    And the build session writes the fixture "build-exact.jsonl"
    And the review session writes the fixture "review-request-changes.jsonl"
    When I run the step with the arguments "<folder>"
    Then the step exits with 1
    And the Step cost receipts record "build review"

  Scenario: A sandbox error leaves the Build measurement and an unknown review cost
    Given the step folder holds a step.json with a build and "a review"
    And the build session writes the fixture "build-exact.jsonl"
    And the review session 1 fails with the sandbox error "ISOLATION_UNAVAILABLE" "private detail"
    When I run the step with the arguments "<folder>"
    Then the step exits with 2
    And the Step cost receipts record "build interrupted-review"

  Scenario: A failed Build result has a cost but starts no review
    Given the step folder holds a step.json with a build and "a review"
    And the build session writes the fixture "result-error.jsonl"
    When I run the step with the arguments "<folder>"
    Then the step exits with 1
    And the Step cost receipts record "failed-build"

  Scenario: A scout has a separate receipt even if the host rejects all its facts
    Given the step folder holds a step.json with a build, the scouts "alpha=claude-haiku-5-5" and the reviews "quality=claude-opus-5-5"
    And the step folder holds the questions of the scouts "alpha"
    And the scout session 1 writes the fixture "scout-facts-rejected.jsonl"
    And the build session writes the fixture "build-exact.jsonl"
    And the review session writes the fixture "structured.jsonl"
    When I run the step with the arguments "<folder>"
    Then the step exits with 0
    And the Step cost receipts record "scout build review"

  Scenario: Generating fresh inputs costs one session even when the runner then plays a check
    Given the step folder holds a step.json with a build, the checks "", 1 fresh inputs on and the reviews ""
    And the worktree of the step holds the files "src/a.ts"
    And the build session writes the fixture "build-exact.jsonl"
    And the fresh session invents one input on each of the targets "src/a.ts"
    When I run the step with the arguments "<folder>"
    Then the step exits with 0
    And the Step cost receipts record "build fresh"
