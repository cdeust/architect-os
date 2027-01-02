Feature: The workstation keeps reviewed stages in a private Git history
  The trusted host owns this repository. A proposal and its approval are separate operations.

  Scenario: Every proposal needs its own decision and retains the preceding files
    Given a private local planning session
    When the host proposes and accepts each local revision in order
    Then Git holds exactly the three approved revisions with the original bytes

  Scenario: No stale, skipped or duplicate proposal can advance the private history
    Given a private local planning session
    When the host proposes a local Intent
    Then the next local revision needs the approved Intent and the exact parent
    And an approved local Spec cannot be rewritten or reused as the Plan

  Scenario: Admission checks completed stages again
    Given a private local planning session
    When the host proposes and accepts each local revision in order
    Then a changed page, companion, parent or decision refuses the local history

  Scenario: A valid Git tree must still retain the approved files
    Given a private local planning session
    When the host proposes and accepts each local revision in order
    Then a Plan with altered ancestors, extra files or executable pages cannot be accepted

  Scenario: The host rejects a file outside the local stage contract
    Given a private local planning session
    Then the local Intent refuses an extra file, wrong name, lossy text or credential

  Scenario: Links and shared paths cannot redirect the private archive
    Given a private local planning session
    Then a shared session or a link cannot hold local revisions

  Scenario: A decision for identical text in another session cannot approve this revision
    Given a private local planning session
    When the host proposes a local Intent
    Then a separate local history has a distinct revision even for the same Intent

  Scenario: Only the proposed Plan can be reopened for review
    Given a private local planning session
    Then the host can reopen only the undecided Plan of this session

  Scenario: The host checks the entire archive, including nested files
    Given a private local planning session
    When the host proposes a local Intent
    Then a redirected session, a foreign owner, shared storage or a hard link prevents review

  Scenario: A proposal is checked on disk before the host returns it
    Given a private local planning session
    Then Git stores a private local proposal without fetching and reads it back before returning

  Scenario: An incomplete or inconsistent Git answer cannot establish a history
    Given a private local planning session
    When the host proposes and accepts each local revision in order
    Then the local reader rejects missing entries, malformed records and inconsistent parents

  Scenario: Only a verified Intent repository becomes visible to the next launcher
    Given a private local planning session
    Then a failed first Git transaction leaves the local Intent available for a fresh proposal
    And an interrupted publication exposes either no local history or its complete Intent

  Scenario: Publishing an Intent never replaces another local history
    Given a private local planning session
    Then an occupied archive name or another publisher keeps its original local history
