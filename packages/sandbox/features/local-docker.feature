Feature: A local OpenAI delivery is confined to the Docker host
  Scenario: Unsupported machines are stopped before looking at private state
    Then a local OpenAI launch rejects macOS and Linux arm64 before reading private state

  Scenario: An isolated Linux host never falls back to another engine
    Then Linux x64 accepts Docker alone and refuses a changed or unreadable local engine

  Scenario: The production issuer rechecks the local host after a planning decision
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "an OpenAI build"
    And the Plan was approved with grounding for "this worktree and target"
    Then a local engine mismatch stops both proof and issuance before opening the account
