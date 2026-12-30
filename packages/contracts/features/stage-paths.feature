Feature: Review documents live outside every terminal Step directory

  Scenario: the reserved root and its names have a single spelling
    Then the review root is not a Step and only valid Step names can be reviewed

  Scenario: one complete package for each proposal, in any order
    Then the review tree admits the three successive layouts together

  Scenario: only nonempty regular documents count, whatever their size
    Then a review document of any size but none counts, under one Git mode

  Scenario: nothing else can be hidden below the reserved root
    Then an unknown, misplaced, duplicate or incomplete document refuses the whole review tree
