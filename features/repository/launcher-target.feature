Feature: plan feature-request reads the launcher's own target from this checkout, through its real entry (journal §286)
  The scenarios of packages/sandbox and tools/plan read the launcher's own target from a launcher checkout they make,
  since the copy of the mutation tool has no git directory. This one runs the command as the operator does, in a
  child process from the entry of tools/plan, nothing injected: the committed target of this checkout, read at its
  real path and equal to HEAD (§152), is the launcher's, whose gate judges the change. It needs the checkout itself,
  so it lives in features/repository, outside the mutation profile (cucumber.mjs).

  Scenario: the committed target of this checkout needs no check of the Step, its gate judges the change
    When plan feature-request runs from its entry on the committed target of this checkout
    Then plan feature-request from its entry writes a policy without a check, sourced from that target
