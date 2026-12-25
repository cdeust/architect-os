Feature: a decision of the host is a whole table of yes and no
  A decision takes facts and gives an answer: it reads nothing, writes nothing and starts nothing (docs/design/journal/453.md).
  The answer is a row of the tables that the programs of rattle/ print once they are proved, and the code asks no other.
  A row says yes, no, or "-" for either. Every combination is tried, so nothing is left to a default nobody wrote.

  Scenario Outline: what the code has not read yet does not hold: <decision>, told of <told>
    Then the decision <decision>, told only that <told> hold, is <answer>

    Examples:
      | decision    | told                                                                                                | answer   |
      | trialAnswer | sameScenario                                                                                        | unproven |
      | trialAnswer | selected                                                                                            | control  |
      | trialAnswer | selected and controlled                                                                             | unproven |
      | trialAnswer | selected and controlled and sound                                                                   | repeat   |
      | trialAnswer | selected and controlled and sound and repeated                                                      | unproven |
      | trialAnswer | selected and controlled and sound and repeated and broke                                            | unproven |
      | trialAnswer | selected and controlled and sound and repeated and sameRun                                          | unproven |
      | trialAnswer | selected and controlled and sound and repeated and sameRun and broke                                | recheck  |
      | trialAnswer | selected and controlled and sound and repeated and sameRun and broke and rechecked                  | unproven |
      | trialAnswer | selected and controlled and sound and repeated and sameRun and broke and rechecked and stillSound   | broken   |

  Scenario: the first look at a mutant
    Then the decision lookAnswer is, for every yes and no:
      | passes | selected | several | named | answer   |
      | -      | no       | -       | -     | unproven |
      | yes    | yes      | -       | -     | passes   |
      | no     | yes      | yes     | yes   | one      |
      | no     | yes      | yes     | no    | last     |
      | no     | yes      | no      | -     | all      |

  Scenario: two runs that did not pass broke alike
    Then the decision breaksAnswer is, for every yes and no:
      | named | namedAgain | began | beganAgain | samePlace | answer |
      | -     | -          | yes   | no         | -         | apart  |
      | -     | -          | no    | yes        | -         | apart  |
      | yes   | yes        | yes   | yes        | -         | apart  |
      | yes   | no         | yes   | yes        | yes       | alike  |
      | yes   | no         | yes   | yes        | no        | apart  |
      | no    | yes        | yes   | yes        | yes       | alike  |
      | no    | yes        | yes   | yes        | no        | apart  |
      | no    | no         | yes   | yes        | -         | alike  |
      | no    | no         | no    | no         | -         | alike  |
      | yes   | yes        | no    | no         | -         | apart  |
      | yes   | no         | no    | no         | yes       | alike  |
      | yes   | no         | no    | no         | no        | apart  |
      | no    | yes        | no    | no         | yes       | alike  |
      | no    | yes        | no    | no         | no        | apart  |

  Scenario: a mutant is detected only when it fails twice, around the original that passes
    Then the decision trialAnswer is, for every yes and no:
      | passes | selected | controlled | sound | repeated | sameScenario | sameRun | broke | rechecked | stillSound | answer   |
      | -      | no       | -          | -     | -        | -            | -       | -     | -         | -          | unproven |
      | yes    | yes      | -          | -     | -        | -            | -       | -     | -         | -          | passes   |
      | no     | yes      | no         | -     | -        | -            | -       | -     | -         | -          | control  |
      | no     | yes      | yes        | no    | -        | -            | -       | -     | -         | -          | unproven |
      | no     | yes      | yes        | yes   | no       | -            | -       | -     | -         | -          | repeat   |
      | no     | yes      | yes        | yes   | yes      | yes          | -       | -     | -         | -          | killed   |
      | no     | yes      | yes        | yes   | yes      | no           | no      | -     | -         | -          | unproven |
      | no     | yes      | yes        | yes   | yes      | no           | yes     | no    | -         | -          | unproven |
      | no     | yes      | yes        | yes   | yes      | no           | yes     | yes   | no        | -          | recheck  |
      | no     | yes      | yes        | yes   | yes      | no           | yes     | yes   | yes       | yes        | broken   |
      | no     | yes      | yes        | yes   | yes      | no           | yes     | yes   | yes       | no         | unproven |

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
