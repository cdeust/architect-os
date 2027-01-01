Feature: One command at a time changes the private state of a replay pair
  The operator's decisions form a chain, and each paid observation reserves a slot of the active one. A command that
  ends at any point, or a second command of the same host, must cost neither an earlier decision nor an observation.

  Scenario: A disk that fills or a process that ends during an approval costs nothing
    Then an interrupted approval costs no earlier decision and no later one

  Scenario: An approval ends once its decision is on the disk
    Then an approval that ended is on the disk under its name

  Scenario: Two operators cannot both succeed the same decision
    Then two approvals of one predecessor publish exactly one complete decision

  Scenario: Two commands of a pair reserve one after the other
    Then a reservation waits for the command that holds the pair and takes over from a killed one

  Scenario: A decision damaged on the disk is named, never repaired nor skipped
    Then a decision whose file lost its end refuses the replay and the approval, and stays as it is

  Scenario: A decision on a model retired since keeps its place in the chain and qualifies nothing new
    Then a recorded decision on a retired model stays readable, and only admitted models succeed it
