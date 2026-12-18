Feature: The files of a change that the craftsmanship checker judges are those the gate lists
  `npm run craftsmanship` first writes the files of the change (tools/test-gate/src/infrastructure/craftsmanship.ts):
  each path the gate lists as changed against the first parent it judges at its destination, never a merge base, a
  deleted path excepted, then each untracked path; each ended by a NUL, in the order of their code units. Then
  tools/test-gate/craftsmanship.sh runs the pinned checker on them and on the whole tree (docs/design/journal/296.md;
  features/repository/craftsmanship.feature).

  Background:
    Given a gate repository
    And the gate repository file "kept.txt" reads:
      """
      kept
      """
    And the gate repository file "edited.txt" reads:
      """
      first
      """
    And the gate repository file "gone.txt" reads:
      """
      gone
      """
    And the gate first parent is committed

  Rule: the list is the diff against the judged first parent, without what was deleted, and the untracked files

    Scenario: a file changed by the branch, one changed in the working tree, one added and one untracked are listed; a deleted and an unchanged one are not
      Given the gate repository file "edited.txt" reads:
        """
        second
        """
      And the gate repository file "gone.txt" is removed
      And the gate repository file "added.txt" reads:
        """
        added
        """
      And the gate branch is committed
      And the gate repository file "kept.txt" reads:
        """
        changed in the working tree
        """
      And the gate repository file "Untracked.txt" reads:
        """
        untracked
        """
      When the craftsmanship lists the files of the change
      Then the gate exits with 0
      And the gate output is:
        """
        artisanat : 4 fichier(s) du changement -> reports/craftsmanship-files
        """
      And the files of the change are "Untracked.txt, added.txt, edited.txt, kept.txt"

    Scenario: a branch that changes nothing lists no file
      Given the gate branch is committed
      When the craftsmanship lists the files of the change
      Then the gate exits with 0
      And the gate output is:
        """
        artisanat : 0 fichier(s) du changement -> reports/craftsmanship-files
        """
      And the files of the change are ""

    Scenario: a root commit has no first parent: every tracked file is a file of the change
      When the craftsmanship lists the files of the change
      Then the gate exits with 0
      And the files of the change are ".gitignore, edited.txt, gone.txt, kept.txt, mutation-debt.json, tools/test-gate/gate.json"

  Rule: a list the gate cannot give is refused by name, and no list of an earlier run is left to be read

    Scenario: a destination absent from the repository is refused, and the list of the run before is removed
      Given the gate branch is committed
      And the craftsmanship lists the files of the change
      And the gate destination is deleted
      When the craftsmanship lists the files of the change
      Then the gate exits with 1
      And the gate output is:
        """
        artisanat : GATE_DESTINATION_MISSING : la destination refs/remotes/origin/main est absente du dépôt ; la récupérer avant la porte
        """
      And no list of the files of the change is left

    Scenario: an absent configuration of the gate is refused
      Given the gate configuration is absent
      When the craftsmanship lists the files of the change
      Then the gate exits with 1
      And the gate output is:
        """
        artisanat : tools/test-gate/gate.json absent
        """
      And no list of the files of the change is left

    Scenario: a configuration of the gate outside its schema is refused
      Given the gate configuration reads:
        """
        {}
        """
      When the craftsmanship lists the files of the change
      Then the gate exits with 1
      And the gate output includes "artisanat : tools/test-gate/gate.json : "
      And no list of the files of the change is left
