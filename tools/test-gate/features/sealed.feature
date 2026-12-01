Feature: Sealed files (rule 8)
  A path of `sealed` in gate.json names a file, or a directory and every file under it. A file the first parent records
  there keeps its bytes in the working tree: changed, removed or renamed (git lists a rename as a removal and an
  addition), it makes the gate red; a new file is accepted. The journal of the design is sealed so: its closed file,
  and each section file once on the destination (docs/design/journal/145-une-section-par-fichier.md). Every job reads
  the rule, the one without mutation included.

  Background:
    Given a gate repository
    And the gate configuration seals "journal.md, journal"
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository file "journal.md" reads:
      """
      # Journal
      """
    And the gate repository file "journal/1-a.md" reads:
      """
      ## 1. A
      """
    And the gate repository file "journal-notes.md" reads:
      """
      notes
      """
    And the gate first parent is committed

  Scenario: a new file under a sealed directory, and a change outside every sealed path, are accepted
    Given the gate repository file "journal/2-b.md" reads:
      """
      ## 2. B
      """
    And the gate repository file "journal-notes.md" reads:
      """
      notes, changed
      """
    And the gate head is committed
    And the gate cucumber report is the fixture "green"
    When the gate checks the "macos" job
    Then the gate verdict is green
    And the gate reports no violation

  Scenario: a sealed file changed is refused
    Given the gate repository file "journal.md" reads:
      """
      # Journal
      ## 2. Ajoutée
      """
    And the gate head is committed
    And the gate cucumber report is the fixture "green"
    When the gate checks the "macos" job
    Then the gate verdict is red
    And the gate violations are:
      """
      8: fichier scellé changé : journal.md
      """

  Scenario: a file of a sealed directory changed is refused
    Given the gate repository file "journal/1-a.md" reads:
      """
      ## 1. A, réécrite
      """
    And the gate head is committed
    And the gate cucumber report is the fixture "green"
    When the gate checks the "macos" job
    Then the gate verdict is red
    And the gate violations are:
      """
      8: fichier scellé changé : journal/1-a.md
      """

  Scenario: a file of a sealed directory removed is refused
    Given the gate repository file "journal/1-a.md" is removed
    And the gate head is committed
    And the gate cucumber report is the fixture "green"
    When the gate checks the "macos" job
    Then the gate verdict is red
    And the gate violations are:
      """
      8: fichier scellé retiré : journal/1-a.md
      """

  Scenario: a file of a sealed directory renamed is refused as removed, its new name being new
    Given the gate repository file "journal/1-a.md" is removed
    And the gate repository file "journal/1-renamed.md" reads:
      """
      ## 1. A
      """
    And the gate head is committed
    And the gate cucumber report is the fixture "green"
    When the gate checks the "linux" job
    Then the gate violations of rule 8 are:
      """
      8: fichier scellé retiré : journal/1-a.md
      """

  Scenario: without sealed paths, a change is not judged by rule 8
    Given the gate configuration seals no path
    And the gate repository file "journal/1-a.md" is removed
    And the gate head is committed
    And the gate cucumber report is the fixture "green"
    When the gate checks the "macos" job
    Then the gate verdict is green
    And the gate reports no violation
