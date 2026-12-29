Feature: Each pass of a Step has its own name

  A refused pass is followed by another in a folder of its own, beside those of the passes before it. The launcher of the
  hosted Build names them without a person, and every reader derives the same names (docs/design/journal/446.md).

  Scenario Outline: the pass <pass> of "<base>"
    Then the pass <pass> of the Step "<base>" is named "<name>"

    Examples: the first pass is the Step itself
      | pass | base                             | name                             |
      | 1    | change                           | change                           |
      | 1    | abcdefghijklmnopqrstuvwxyz-12345 | abcdefghijklmnopqrstuvwxyz-12345 |

    Examples: a later one is told by its number
      | pass | base   | name        |
      | 2    | change | change-p2   |
      | 10   | change | change-p10  |
      | 1000 | change | change-p1000 |

    Examples: a long base stays whole
      | pass | base                                     | name                                         |
      | 1    | abcdefghijklmnopqrstuvwxyz-0123456789-ab | abcdefghijklmnopqrstuvwxyz-0123456789-ab     |
      | 10   | abcdefghijklmnopqrstuvwxyz-0123456789-ab | abcdefghijklmnopqrstuvwxyz-0123456789-ab-p10 |

  Scenario: a base that is no Step name gives none
    Then no later pass of the Step "../change" has a name
