Feature: A local OpenAI delivery is confined to the Docker host
  Scenario: Codex receives only closed alternatives of the host verdict
    Then every property of each Docker verdict alternative is required and correctness retains its scenario

  Scenario: Unsupported machines are stopped before looking at private state
    Then a local OpenAI launch rejects Mac x64 and Linux arm64 before reading private state

  Scenario: An isolated Linux host never falls back to another engine
    Then Linux x64 accepts Docker alone and refuses a changed or unreadable local engine

  Scenario: The Mac operator pins the prebuilt image before the first account operation
    Then a Mac ARM64 controller requires a private immutable image receipt and rejects changed kit bytes

  Scenario Outline: The Mac adapter runs through the actual builder, with a simulated local daemon
    Then the Mac ARM64 guest and the host proxy handle "<case>" without any Mac mount
    Examples:
      | case                  |
      | build                 |
      | review                |
      | missing Lima socket   |
      | changed image         |
      | daemon lacks seccomp  |
      | wrong cpu             |
      | directory volume      |
      | seed changed          |
      | substituted mount     |
      | wrong token           |
      | extra relay target    |
      | injected environment  |
      | failed after exit     |
      | reserved case alias   |

  Scenario: The production issuer rechecks the local host after a planning decision
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "an OpenAI build"
    And the Plan was approved with grounding for "this worktree and target"
    Then a local engine mismatch stops both proof and issuance before opening the account

  Scenario Outline: A Docker guest without Git metadata can follow the committed rules
    Then the Docker "<role>" gets the committed rules and only the context for its role
    Examples:
      | role   |
      | build  |
      | review |

  Scenario Outline: The working copy cannot supply missing or invalid committed rules
    Then the Docker session refuses "<case>" rules at HEAD despite a readable working copy
    Examples:
      | case      |
      | missing   |
      | symlink   |
      | oversized |
