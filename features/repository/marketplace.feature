Feature: The pinned Claude Code installs the plugin of this commit
  `scripts/test-claude-marketplace` takes the marketplace of the checkout as a person does, with the Claude Code the
  lockfile pins, in a profile of its own. It calls the server of the installed copy, then plays the two executables
  against this checkout as the engine. No model session starts (docs/design/journal/428.md).

  Scenario: the marketplace gives the skills, the server and the executables, and each refusal has its name
    When the plugin of this commit is installed from its marketplace and played against this checkout
    Then the smoke test of the marketplace exits with status 0
    And it found the four skills and the server of the plugin
