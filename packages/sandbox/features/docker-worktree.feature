Feature: Only an independently checked Docker worktree delta may reach the project
  Scenario: The host and the guest agree on the snapshot and permissions
    Then Docker stages only the editable tree and readable protected copies

  Scenario: No special entry can be smuggled into a staged copy
    Then Docker refuses unsafe project entries and missing or linked evidence

  Scenario: Paths and both digests must match the complete wire format
    Then Docker only accepts bounded changes at ordinary project paths

  Scenario: Every change is checked before any project file changes
    Then Docker rejects stale or overlapping changes and links at any depth

  Scenario: An accepted patch has a verifiable receipt
    Then Docker applies binary writes and removals with the intended modes

  Scenario: The direct editor uses the same transaction with only nonexecutable writes
    Then source edits keep their snapshot until publication succeeds

  Scenario: The filesystem fails partway through publication
    Then Docker rolls back names, contents, modes and temporary files

  Scenario: The worktree budget includes every file
    Then Docker checks the observed length, per-file limit and whole snapshot size

  Scenario: Encoded and decoded sizes have separate bounds
    Then Docker enforces both the file and aggregate delta limits before writing

  Scenario: Only the stopped private staging tree may be unsealed
    Then Docker cleanup refuses unsafe roots and preserves other owners and link targets
