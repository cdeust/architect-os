Feature: a decision of the host is a whole table of yes and no
  A decision takes facts and gives an answer: it reads nothing, writes nothing and starts nothing (docs/design/journal/453.md).
  The answer is a row of the tables that the programs of rattle/ print once they are proved, and the code asks no other.
  A row says yes, no, or "-" for either. Every combination is tried, so nothing is left to a default nobody wrote.

  Scenario Outline: what the code has not read yet does not hold: <decision>, told of <told>
    Then the decision <decision>, told only that <told> hold, is <answer>

    Examples:
      | decision    | told                                                                        | answer   |
      | trialAnswer | failed                                                                      | unproven |
      | trialAnswer | selected and failed                                                         | control  |
      | trialAnswer | selected and failed and controlled                                          | unproven |
      | trialAnswer | selected and controlled and sound                                           | repeat   |
      | trialAnswer | selected and controlled and sound and repeated                              | unproven |
      | trialAnswer | selected and controlled and sound and repeated and failsAgain               | recheck  |
      | trialAnswer | selected and controlled and sound and repeated and failsAgain and rechecked | unproven |

  Scenario: the first look at a mutant
    Then the decision lookAnswer is, for every yes and no:
      | passes | selected | several | answer   |
      | -      | no       | -       | unproven |
      | yes    | yes      | -       | passes   |
      | no     | yes      | yes     | one      |
      | no     | yes      | no      | all      |

  Scenario: a mutant is detected only when it fails twice, around the original that passes
    Then the decision trialAnswer is, for every yes and no:
      | passes | selected | failed | controlled | sound | repeated | failsAgain | rechecked | stillSound | answer   |
      | -      | no       | -      | -          | -     | -        | -          | -         | -          | unproven |
      | yes    | yes      | -      | -          | -     | -        | -          | -         | -          | passes   |
      | no     | yes      | -      | no         | -     | -        | -          | -         | -          | control  |
      | no     | yes      | -      | yes        | no    | -        | -          | -         | -          | unproven |
      | no     | yes      | -      | yes        | yes   | no       | -          | -         | -          | repeat   |
      | no     | yes      | -      | yes        | yes   | yes      | no         | -         | -          | unproven |
      | no     | yes      | yes    | yes        | yes   | yes      | yes        | -         | -          | detected |
      | no     | yes      | no     | yes        | yes   | yes      | yes        | no        | -          | recheck  |
      | no     | yes      | no     | yes        | yes   | yes      | yes        | yes       | yes        | detected |
      | no     | yes      | no     | yes        | yes   | yes      | yes        | yes       | no         | unproven |

  Scenario: what is left of a mutant after the lanes
    Then the decision leftOf is, for every yes and no:
      | looked | passed | answer |
      | no     | -      | all    |
      | yes    | yes    | rest   |
      | yes    | no     | none   |

  Scenario: two parts of the scenarios of a mutant say one thing
    Then the decision joinAnswer is, for every yes and no:
      | detected | passes | otherDetected | answer |
      | yes      | -      | -             | first  |
      | no       | yes    | -             | other  |
      | no       | no     | yes           | other  |
      | no       | no     | no            | first  |
