Feature: Public GitHub evidence for the OpenAI qualification

  Scenario: A single successful qualification binds all six records
    Then the qualification binds each exact record and the pinned GitHub source

  Scenario: A malformed pin or a noncanonical manifest cannot name an accepted source
    Then the qualification refuses malformed source and manifest bytes before contacting GitHub

  Scenario: Only the last complete owner import can select the active dispatch
    Then qualification refuses a broken or repeated selection without trying an older archive

  Scenario: Only the successful owner dispatch on main counts
    Then the qualification rejects a partial run, a retry or a substituted GitHub artifact

  Scenario: Private or incomplete replies are never evidence
    Then the qualification bounds both GitHub replies and conceals transport errors
