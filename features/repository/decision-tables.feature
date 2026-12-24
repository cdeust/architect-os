Feature: a decision of the host is a whole table of yes and no
  A decision takes facts and gives an answer: it reads nothing, writes nothing and starts nothing (docs/design/journal/427.md).
  The answer is a row of the tables that the programs of rattle/ print once they are proved, and the code asks no other.
  A row says yes, no, or "-" for either. Every combination is tried, so nothing is left to a default nobody wrote.

  Scenario Outline: what the code has not read yet does not hold: <decision>, told of <told>
    Then the decision <decision>, told only that <told> hold, is <answer>

    Examples:
      | decision    | told                                      | answer                 |
      | pauseOf     | nothing                                   | nothing                |
      | pauseOf     | modelAway                                 | STEP_MODEL_UNAVAILABLE |
      | pauseOf     | accountRefused                            | STEP_ACCOUNT_REFUSED   |
      | pauseOf     | machineEnded                              | STEP_TIME_SPENT        |
      | trialAnswer | failed                                    | control                |
      | trialAnswer | failed and controlled                     | unproven               |
      | trialAnswer | controlled and sound                      | recheck                |
      | trialAnswer | controlled and sound and rechecked        | unproven               |

  Scenario: a pass waits only for what is not its work
    Then the decision pauseOf is, for every yes and no:
      | hostFailed | finished | modelAway | accountRefused | machineEnded | answer                 |
      | yes        | -        | -         | -              | -            | STEP_HOST_UNAVAILABLE  |
      | no         | yes      | -         | -              | -            | nothing                |
      | no         | no       | yes       | -              | -            | STEP_MODEL_UNAVAILABLE |
      | no         | no       | no        | yes            | -            | STEP_ACCOUNT_REFUSED   |
      | no         | no       | no        | no             | yes          | STEP_TIME_SPENT        |
      | no         | no       | no        | no             | no           | nothing                |

  Scenario: a session with no answer of a model says why
    Then the decision incidentOf is, for every yes and no:
      | account | limited | down | served | refused | answer           |
      | yes     | -       | -    | -      | -       | authentication   |
      | no      | yes     | -    | -      | -       | rate-limit       |
      | no      | no      | yes  | -      | -       | upstream         |
      | no      | no      | no   | yes    | -       | nothing          |
      | no      | no      | no   | no     | yes     | refused          |
      | no      | no      | no   | no     | no      | no-model-message |

  Scenario: a pass takes up its own pause, with the work that pause put aside
    Then the decision takesUp is, for every yes and no:
      | samePass | sameWork | answer |
      | yes      | yes      | yes    |
      | yes      | no       | no     |
      | no       | -        | no     |

  Scenario: what was done before a pause is not done again for the same input
    Then the decision stillServes is, for every yes and no:
      | sameInput | whole | answer |
      | yes       | yes   | yes    |
      | yes       | no    | no     |
      | no        | -     | no     |

  Scenario: a refused pass is followed by another while the build advances and no limit of the operator is met
    Then the decision afterRefusal is, for every yes and no:
      | first | changed | better | passesSpent | costUnknown | costSpent | answer                 |
      | no    | no      | -      | -           | -           | -         | STEP_NEXT_NO_PROGRESS  |
      | no    | yes     | no     | -           | -           | -         | STEP_NEXT_NO_PROGRESS  |
      | yes   | -       | -      | yes         | -           | -         | STEP_NEXT_PASS_LIMIT   |
      | no    | yes     | yes    | yes         | -           | -         | STEP_NEXT_PASS_LIMIT   |
      | yes   | -       | -      | no          | yes         | -         | STEP_NEXT_COST_UNKNOWN |
      | no    | yes     | yes    | no          | yes         | -         | STEP_NEXT_COST_UNKNOWN |
      | yes   | -       | -      | no          | no          | yes       | STEP_NEXT_COST_LIMIT   |
      | no    | yes     | yes    | no          | no          | yes       | STEP_NEXT_COST_LIMIT   |
      | yes   | -       | -      | no          | no          | no        | nothing                |
      | no    | yes     | yes    | no          | no          | no        | nothing                |

  Scenario: a job of a hosted Build delivers, plays another pass, waits or stops
    Then the decision afterPass is, for every yes and no:
      | passed | refused | waits | answer   |
      | yes    | -       | -     | deliver  |
      | no     | yes     | -     | relaunch |
      | no     | no      | yes   | wait     |
      | no     | no      | no    | stop     |

  Scenario: a new attempt pays again only when a person asks for it
    Then the decision takeUpOf is, for every yes and no:
      | paid | kept | person | answer |
      | no   | -    | -      | start  |
      | yes  | yes  | -      | resume |
      | yes  | no   | yes    | start  |
      | yes  | no   | no     | refuse |

  Scenario: others may merge while a Build runs
    Then the decision holdsLauncher is, for every yes and no:
      | read | same | descends | answer |
      | no   | -    | -        | no     |
      | yes  | yes  | -        | yes    |
      | yes  | no   | yes      | yes    |
      | yes  | no   | no       | no     |

  Scenario: the trial an earlier attempt pushed is not pushed again
    Then the decision asksTrial is, for every yes and no:
      | again | there | answer |
      | no    | -     | yes    |
      | yes   | no    | yes    |
      | yes   | yes   | no     |

  Scenario: the first look at a mutant
    Then the decision lookAnswer is, for every yes and no:
      | passes | selected | several | answer   |
      | yes    | -        | -       | passes   |
      | no     | no       | -       | unproven |
      | no     | yes      | yes     | one      |
      | no     | yes      | no      | all      |

  Scenario: a mutant is detected only against the original
    Then the decision trialAnswer is, for every yes and no:
      | passes | failed | controlled | sound | rechecked | stillSound | answer   |
      | yes    | -      | -          | -     | -         | -          | passes   |
      | no     | -      | no         | -     | -         | -          | control  |
      | no     | -      | yes        | no    | -         | -          | unproven |
      | no     | yes    | yes        | yes   | -         | -          | detected |
      | no     | no     | yes        | yes   | no        | -          | recheck  |
      | no     | no     | yes        | yes   | yes       | yes        | detected |
      | no     | no     | yes        | yes   | yes       | no         | unproven |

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

  Scenario: what the registry of the DOIs says
    Then the decision registryAnswer is, for every yes and no:
      | askable | absent | titled | answer      |
      | no      | -      | -      | unknown     |
      | yes     | yes    | -      | unknown     |
      | yes     | no     | yes    | found       |
      | yes     | no     | no     | unavailable |

  Scenario: an answer refused by itself
    Then the codes of answerRefusals are, for every yes and no:
      | valid | ownId | asked | code               |
      | no    | -     | -     | ANSWER_INVALID     |
      | yes   | no    | -     | ANSWER_ID_MISMATCH |
      | -     | -     | no    | QUESTION_UNKNOWN   |

  Scenario: a source refused, by every reason that holds
    Then the codes of sourceRefusals are, for every yes and no:
      | known | sameTitle | retracted | textRead | titleHeld | quoteHeld | code                |
      | no    | -         | -         | -        | -         | -         | DOI_UNKNOWN         |
      | yes   | no        | -         | -        | -         | -         | TITLE_MISMATCH      |
      | yes   | -         | yes       | -        | -         | -         | RETRACTED           |
      | -     | -         | -         | no       | -         | -         | SOURCE_TEXT_MISSING |
      | yes   | -         | -         | yes      | no        | -         | TEXT_NOT_OF_DOI     |
      | -     | -         | -         | yes      | -         | no        | QUOTE_ABSENT        |

  Scenario: the registry is asked only about an answer it can decide
    Then the decision beforeRegistry is, for every yes and no:
      | rejectedAsIs | refused | answer   |
      | yes          | -       | kept     |
      | no           | yes     | rejected |
      | no           | no      | asked    |

  Scenario: an answer is judged once everything it rests on was read
    Then the decision afterRegistry is, for every yes and no:
      | answered | sameTexts | sound | answer   |
      | no       | -         | -     | deferred |
      | yes      | no        | -     | deferred |
      | yes      | yes       | yes   | verified |
      | yes      | yes       | no    | rejected |
