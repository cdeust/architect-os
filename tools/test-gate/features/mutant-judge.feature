Feature: How the gate judges one mutant: its scenarios on its text, on the original, then on its text again
  tools/test-gate/src/infrastructure/mutant-judge.ts and src/domain/replay.ts. A run is written `timeout`, `unreadable`,
  `hook <STATUS>`, `selection`, or its scenarios separated by ` | `, each one the statuses of its steps, prefixed by
  `2 attempts: ` when it ran twice; `then badExit` and `then no end` say how the run itself ended.

  Rule: a run is a clean pass, a failure of its scenarios, or broken

    Scenario Outline: "<run>" over <n> scenario(s): <reading>
      Then the run "<run>" over <n> scenario(s) reads "<reading>"

      Examples: clean
        | run              | n | reading |
        | PASSED           | 1 | clean   |
        | PASSED \| PASSED PASSED | 2 | clean |

      Examples: every scenario that did not pass has a failed step
        | run                      | n | reading                            |
        | FAILED SKIPPED \| PASSED | 2 | failed : p1 : FAILED               |
        | PASSED \| FAILED         | 2 | failed : p2 : FAILED               |
        | FAILED \| FAILED         | 2 | failed : p1 : FAILED, p2 : FAILED  |
        | FAILED, then badExit     | 1 | failed : p1 : FAILED               |

      Examples: anything else is what a broken machine gives too
        | run                   | n | reading                                          |
        | FAILED \| UNDEFINED   | 2 | broken : p1 : FAILED, p2 : UNDEFINED             |
        | UNDEFINED \| FAILED   | 2 | broken : p1 : UNDEFINED, p2 : FAILED             |
        | SKIPPED PASSED        | 1 | broken : p1 : SKIPPED                            |
        | timeout               | 1 | broken : délai dépassé                           |
        | unreadable            | 1 | broken : illisible                               |
        | hook FAILED           | 1 | broken : hook h : FAILED                         |
        | selection             | 1 | broken : sélection refusée                       |
        | cut at its start      | 1 | broken : run coupé avant d’avoir confirmé sa sélection : il ne dit rien du mutant |
        | 2 attempts: PASSED    | 1 | broken : p1 : 2 tentatives                       |
        | unfinished            | 1 | broken : p1 : tentative non terminée ou répétée  |
        | retried               | 1 | broken : p1 : tentative non terminée ou répétée  |
        | second                | 1 | broken : p1 : tentative non terminée ou répétée  |
        | no step               | 1 | broken : p1 : scénario sans step                 |
        | PASSED                | 2 | broken : 1 scénario(s) exécuté(s) sur 2          |
        | FAILED                | 2 | broken : 1 scénario(s) exécuté(s) sur 2          |
        | PASSED \| PASSED      | 1 | broken : 2 scénario(s) exécuté(s) sur 1          |
        | PASSED, then no end   | 1 | broken : rapport Cucumber sans fin de run        |
        | PASSED, then badExit  | 1 | broken : Cucumber a échoué sans step en échec    |

    Scenario Outline: "<run>", which began "<begun>", failed in "<failed>"
      Then the run "<run>" that began "<begun>" failed in "<failed>"

      Examples: each scenario with a failed step, when the run came to its end
        | run                                      | begun      | failed |
        | PASSED \| FAILED \| FAILED, then badExit | s1, s2, s3 | s2, s3 |
        | SKIPPED \| PASSED FAILED, then badExit   | s1, s2     | s2     |
        | PASSED \| UNDEFINED \| SKIPPED           | s1, s2, s3 |        |
        | PASSED \| PASSED                         | s1, s2     |        |
        | FAILED \| PASSED \| PASSED, then no end  | s1, s2, s3 |        |
        | unreadable                               | s1, s2     |        |

    Scenario Outline: a run that began "<begun>" broke in "<broke>" and stopped at "<stop>": <what>
      Then a run that began "<begun>" and failed in "<failed>" broke in "<broke>" and stopped at "<stop>"

      Examples: its report shows a scenario that did not end, or that did not pass
        | what                                                    | begun                            | failed | broke | stop |
        | it was stopped in its second scenario                   | s1 passed, s2 unended            |        | s2    | s2   |
        | it was stopped in its third, after a failure            | s1 failed, s2 passed, s3 unended |        | s3    | s3   |
        | its second scenario did not pass                        | s1 passed, s2 failed, s3 failed  |        | s2    | s2   |
        | its first did not pass, and a step of its second failed | s1 failed, s2 failed             | s2     | s1    | s2   |

      Examples: every scenario it began ended and passed, so the last one is where to look and no place where it broke
        | what                                                                                       | begun                | failed | broke | stop |
        | its last hook failed, its process never ended, or it was stopped before its third scenario | s1 passed, s2 passed |        |       | s2   |
        | it began none                                                                              |                      |        |       |      |

  Rule: a mutant is killed by a scenario that failed on it, passed on the original after that, then failed on it again

    Each run is bounded by what its scenarios last on the original. The first run on the mutant ends at the first scenario
    that fails. The second goes on to its end: `stops at` then says each one that failed. `last` is the scenario that a run
    was in when it broke, or `after` the one that had just passed: nothing there means that it had begun none.

    Scenario: every scenario passes on the mutant, and the original has nothing to add
      When a mutant with the scenarios "s1, s2, s3", 300 ms on the original, is judged by the runs:
        | run  | on     | scenarios  | limit | answers                    |
        | look | mutant | s1, s2, s3 | 10900 | PASSED \| PASSED \| PASSED |
      Then its finding is "passes"

    Scenario: the scenario the look stopped at is run alone, on the original then on the mutant
      When a mutant with the scenarios "s1, s2, s3", 300 ms on the original, is judged by the runs:
        | run     | on       | scenarios  | limit | answers          | ms   | stops at |
        | look    | mutant   | s1, s2, s3 | 10900 | PASSED \| FAILED | 50   | s2       |
        | control | original | s2         | 10900 | PASSED           | 40.1 |          |
        | again   | mutant   | s2         | 10121 | FAILED           | 30   | s2       |
      Then its finding is "Killed by s2"

    Scenario: a mutant with one scenario is run on it twice as well
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers | ms | stops at |
        | look    | mutant   | s1        | 10300 | FAILED  | 50 | s1       |
        | control | original | s1        | 10300 | PASSED  | 40 |          |
        | again   | mutant   | s1        | 10120 | FAILED  | 30 | s1       |
      Then its finding is "Killed by s1"

    Scenario: a second run is never given more time than the first
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers | ms   | stops at |
        | look    | mutant   | s1        | 10300 | FAILED  | 50   | s1       |
        | control | original | s1        | 10300 | PASSED  | 9000 |          |
        | again   | mutant   | s1        | 10300 | FAILED  | 30   | s1       |
      Then its finding is "Killed by s1"

    Scenario Outline: a mutant whose one scenario "<once>" once, and passed the next time, has no verdict
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers | ms | stops at | last  |
        | look    | mutant   | s1        | 10300 | <once>  | 50 | <at>     | <last> |
        | control | original | s1        | 10300 | PASSED  | 40 |          |       |
        | again   | mutant   | s1        | 10120 | PASSED  | 30 |          |       |
      Then its finding is "unproven : second passage sur le mutant : aucun échec"

      Examples:
        | once       | at | last |
        | FAILED     | s1 |      |
        | timeout    |    | s1   |
        | unreadable |    | s1   |
        | unreadable |    |      |

    Scenario: a scenario that fails only after those before it is judged with them, and with none after it
      When a mutant with the scenarios "s1, s2, s3", 300 ms on the original, is judged by the runs:
        | run     | on       | scenarios  | limit | answers          | ms | stops at |
        | look    | mutant   | s1, s2, s3 | 10900 | PASSED \| FAILED | 50 | s2       |
        | control | original | s2         | 10900 | PASSED           | 40 |          |
        | again   | mutant   | s2         | 10120 | PASSED           | 40 |          |
        | control | original | s1, s2     | 10900 | PASSED \| PASSED | 60 |          |
        | again   | mutant   | s1, s2     | 10180 | PASSED \| FAILED | 50 | s2       |
      Then its finding is "Killed by s2"

    Scenario: a scenario that failed after others, and breaks the run alone, is judged with them
      When a mutant with the scenarios "s1, s2, s3", 300 ms on the original, is judged by the runs:
        | run     | on       | scenarios  | limit | answers                    | ms    | stops at | last |
        | look    | mutant   | s1, s2, s3 | 10900 | PASSED \| PASSED \| FAILED | 50    | s3       |      |
        | control | original | s3         | 10900 | PASSED                     | 40    |          |      |
        | again   | mutant   | s3         | 10120 | timeout                    | 10120 |          | s3   |
        | control | original | s1, s2, s3 | 10900 | PASSED \| PASSED \| PASSED | 60    |          |      |
        | again   | mutant   | s1, s2, s3 | 10180 | PASSED \| PASSED \| FAILED | 50    | s3       |      |
      Then its finding is "Killed by s3"

    Scenario Outline: the scenario that failed first is the one that must fail again: then <again>
      When a mutant with the scenarios "s1, s2", 200 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers          | ms | stops at |
        | look    | mutant   | s1, s2    | 10600 | PASSED \| FAILED | 50 | s2       |
        | control | original | s2        | 10600 | FAILED           | 40 |          |
        | control | original | s1, s2    | 10600 | PASSED \| PASSED | 60 |          |
        | again   | mutant   | s1, s2    | 10180 | <again>          | 50 | <at>     |
      Then its finding is "<finding>"

      Examples: it does, whatever the one before it does
        | again            | at     | finding      |
        | PASSED \| FAILED | s2     | Killed by s2 |
        | FAILED \| FAILED | s1, s2 | Killed by s2 |

      Examples: another one fails, and two scenarios that failed once each prove nothing
        | again            | at | finding                                                                               |
        | FAILED \| PASSED | s1 | unproven : second passage sur le mutant : autre échec que le premier, p1 : FAILED |

    Scenario: scenarios that failed once, and passed the next time, have no verdict
      When a mutant with the scenarios "s1, s2, s3", 300 ms on the original, is judged by the runs:
        | run     | on       | scenarios  | limit | answers          | ms | stops at |
        | look    | mutant   | s1, s2, s3 | 10900 | PASSED \| FAILED | 50 | s2       |
        | control | original | s2         | 10900 | PASSED           | 40 |          |
        | again   | mutant   | s2         | 10120 | PASSED           | 40 |          |
        | control | original | s1, s2     | 10900 | PASSED \| PASSED | 90 |          |
        | again   | mutant   | s1, s2     | 10270 | PASSED \| PASSED | 90 |          |
      Then its finding is "unproven : second passage sur le mutant : aucun échec"

    Scenario: scenarios that fail on the original too prove nothing of the mutant
      When a mutant with the scenarios "s1, s2", 200 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers          | ms | stops at |
        | look    | mutant   | s1, s2    | 10600 | PASSED \| FAILED | 50 | s2       |
        | control | original | s2        | 10600 | FAILED           | 40 |          |
        | control | original | s1, s2    | 10600 | PASSED \| FAILED | 60 |          |
      Then its finding is "unproven : témoin : p2 : FAILED"

  Rule: a run that broke names no scenario, and detects a mutant only when the scenarios fail or break again

    The original passes after each of the two.

    Scenario: a mutant that never ends is stopped, and the scenario it was in is run alone on it first
      When a mutant with the scenarios "s1, s2, s3", 300 ms on the original, is judged by the runs:
        | run     | on       | scenarios  | limit | answers | ms    | last |
        | look    | mutant   | s1, s2, s3 | 10900 | timeout | 10900 | s2   |
        | alone   | mutant   | s2         | 10300 | timeout | 10300 | s2   |
        | control | original | s2         | 10900 | PASSED  | 40    |      |
        | again   | mutant   | s2         | 10120 | timeout | 10120 | s2   |
        | recheck | original | s2         | 10900 | PASSED  | 40    |      |
      Then its finding is "Timeout"

    Scenario: the first scenario was alone already when the run broke in it
      When a mutant with the scenarios "s1, s2", 200 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers | ms    | last |
        | look    | mutant   | s1, s2    | 10600 | timeout | 10600 | s1   |
        | control | original | s1        | 10600 | PASSED  | 40    |      |
        | again   | mutant   | s1        | 10120 | timeout | 10120 | s1   |
        | recheck | original | s1        | 10600 | PASSED  | 40    |      |
      Then its finding is "Timeout"

    Scenario: a mutant that breaks before any scenario begins is tried on the last
      When a mutant with the scenarios "s1, s2", 200 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers    | ms |
        | look    | mutant   | s1, s2    | 10600 | unreadable | 50 |
        | alone   | mutant   | s2        | 10300 | unreadable | 50 |
        | control | original | s2        | 10600 | PASSED     | 40 |
        | again   | mutant   | s2        | 10120 | unreadable | 50 |
        | recheck | original | s2        | 10600 | PASSED     | 40 |
      Then its finding is "RuntimeError"

    Scenario: a scenario that a run broke in kills the mutant by its own two failures
      When a mutant with the scenarios "s1, s2", 200 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers | ms    | stops at | last |
        | look    | mutant   | s1, s2    | 10600 | timeout | 10600 |          | s2   |
        | alone   | mutant   | s2        | 10300 | FAILED  | 30    | s2       |      |
        | control | original | s2        | 10600 | PASSED  | 40    |          |      |
        | again   | mutant   | s2        | 10120 | FAILED  | 30    | s2       |      |
      Then its finding is "Killed by s2"

    Scenario Outline: one run that broke is enough to ask for the original once more: <first>, then <second>
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers  | ms | stops at    | last          |
        | look    | mutant   | s1        | 10300 | <first>  | 50 | <first at>  | <first last>  |
        | control | original | s1        | 10300 | PASSED   | 40 |             |               |
        | again   | mutant   | s1        | 10120 | <second> | 30 | <second at> | <second last> |
        | recheck | original | s1        | 10300 | PASSED   | 40 |             |               |
      Then its finding is "<finding>"

      Examples: both were in the scenario
        | first      | first at | first last | second     | second at | second last | finding      |
        | FAILED     | s1       |            | unreadable |           | s1          | RuntimeError |
        | unreadable |          | s1         | FAILED     | s1        |             | RuntimeError |
        | FAILED     | s1       |            | timeout    |           | s1          | RuntimeError |
        | timeout    |          | s1         | unreadable |           | s1          | RuntimeError |
        | timeout    |          | s1         | timeout    |           | s1          | Timeout      |

      Examples: neither came to it, as when the mutant does not load
        | first      | first at | first last | second     | second at | second last | finding      |
        | unreadable |          |            | unreadable |           |             | RuntimeError |
        | timeout    |          |            | timeout    |           |             | Timeout      |

      Examples: both passed it, as when the mutant breaks a hook of the whole run
        | first       | first at | first last | second      | second at | second last | finding      |
        | hook FAILED |          | after s1   | hook FAILED |           | after s1    | RuntimeError |

    Scenario Outline: a run that broke before its scenario, or after it, is no second failure: <first>, then <second>
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers  | ms | stops at    | last         |
        | look    | mutant   | s1        | 10300 | <first>  | 50 | <first at>  | <first last> |
        | control | original | s1        | 10300 | PASSED   | 40 |             |              |
        | again   | mutant   | s1        | 10120 | <second> | 30 | <second at> | <second last> |
      Then its finding is "unproven : second passage sur le mutant : <why>"

      Examples: before it
        | first   | first at | first last | second     | second at | second last | why                                        |
        | FAILED  | s1       |            | timeout    |           |             | aucun scénario n’a commencé, délai dépassé |
        | FAILED  | s1       |            | unreadable |           |             | aucun scénario n’a commencé, illisible     |
        | timeout |          | s1         | timeout    |           |             | aucun scénario n’a commencé, délai dépassé |
        | timeout |          |            | FAILED     | s1        |             | autre échec que le premier, p1 : FAILED    |

      Examples: after it, once it had passed
        | first       | first at | first last | second      | second at | second last | why                                         |
        | FAILED      | s1       |            | hook FAILED |           | after s1    | autre échec que le premier, hook h : FAILED |
        | FAILED      | s1       |            | timeout     |           | after s1    | autre échec que le premier, délai dépassé   |
        | hook FAILED |          | after s1   | FAILED      | s1        |             | autre échec que le premier, p1 : FAILED     |

    Scenario: a run that breaks with all the scenarios and with none alone is judged with those it played
      When a mutant with the scenarios "s1, s2, s3", 300 ms on the original, is judged by the runs:
        | run     | on       | scenarios  | limit | answers          | ms | last     |
        | look    | mutant   | s1, s2, s3 | 10900 | hook FAILED      | 50 | after s2 |
        | alone   | mutant   | s2         | 10300 | PASSED           | 40 |          |
        | control | original | s1, s2     | 10900 | PASSED \| PASSED | 60 |          |
        | again   | mutant   | s1, s2     | 10180 | hook FAILED      | 50 | after s1 |
        | recheck | original | s1, s2     | 10900 | PASSED \| PASSED | 60 |          |
      Then its finding is "RuntimeError"

    Scenario Outline: a run that broke in the scenario that failed in the other counts with it: <first>, then <second>
      When a mutant with the scenarios "s1, s2", 200 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers          | ms | stops at    | last   |
        | look    | mutant   | s1, s2    | 10600 | <first>          | 50 | <first at>  | s2     |
        | <one>   | <text>   | s2        | <max> | <alone>          | 40 |             |        |
        | control | original | s1, s2    | 10600 | PASSED \| PASSED | 60 |             |        |
        | again   | mutant   | s1, s2    | 10180 | <second>         | 50 | <second at> | <last> |
        | recheck | original | s1, s2    | 10600 | PASSED \| PASSED | 60 |             |        |
      Then its finding is "RuntimeError"

      Examples:
        | first            | first at | one     | text     | max   | alone  | second           | second at | last |
        | timeout          |          | alone   | mutant   | 10300 | PASSED | PASSED \| FAILED | s2        |      |
        | timeout          |          | alone   | mutant   | 10300 | PASSED | FAILED \| FAILED | s1, s2    |      |
        | PASSED \| FAILED | s2       | control | original | 10600 | FAILED | timeout          |           | s2   |

    Scenario Outline: a run that broke in a scenario that the other passed proves nothing: <first>, then <second>
      When a mutant with the scenarios "s1, s2", 200 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers          | ms | stops at    | last   |
        | look    | mutant   | s1, s2    | 10600 | <first>          | 50 | <first at>  | s2     |
        | <one>   | <text>   | s2        | <max> | <alone>          | 40 |             |        |
        | control | original | s1, s2    | 10600 | PASSED \| PASSED | 60 |             |        |
        | again   | mutant   | s1, s2    | 10180 | <second>         | 50 | <second at> | <last> |
      Then its finding is "unproven : second passage sur le mutant : autre échec que le premier, <why>"

      Examples:
        | first            | first at | one     | text     | max   | alone  | second           | second at | last | why           |
        | timeout          |          | alone   | mutant   | 10300 | PASSED | FAILED \| PASSED | s1        |      | p1 : FAILED   |
        | PASSED \| FAILED | s2       | control | original | 10600 | FAILED | timeout          |           | s1   | délai dépassé |

    Scenario Outline: two runs broke alike when one broke, and the other does not say that its scenario passed: <what>
      Then a run that failed in "<failed>" and broke in "<broke>", then one that failed in "<then failed>" and broke in "<then broke>", broke alike: <alike>

      Examples:
        | what                                                  | failed | broke       | then failed | then broke  | alike |
        | both broke, in two scenarios                          |        | s2          |             | s1          | yes   |
        | both broke, the second in no scenario                 |        | s2          |             | no scenario | yes   |
        | both broke in no scenario                             |        | no scenario |             | no scenario | yes   |
        | the second failed where the first broke               |        | s2          | s2          | s2          | yes   |
        | the second failed there too                           |        | s2          | s1, s2      | s1          | yes   |
        | the second passed there                               |        | s2          | s1          | s1          | no    |
        | the second broke where the first failed               | s2     | s2          |             | s2          | yes   |
        | the second broke elsewhere                            | s2     | s2          |             | s1          | no    |
        | the first failed, and the second broke in no scenario | s2     | s2          |             | no scenario | no    |
        | the second failed, and the first broke in no scenario |        | no scenario | s2          | s2          | no    |
        | none broke                                            | s2     | s2          | s2          | s2          | no    |
        | both broke before any scenario                        |        |             |             |             | yes   |
        | only the first broke in a scenario                    |        | s2          |             |             | no    |
        | only the second broke in a scenario                   |        |             |             | s2          | no    |
        | the second failed, and the first had begun none       |        |             | s2          | s2          | no    |
        | the first failed, and the second had begun none       | s2     | s2          |             |             | no    |

    Scenario: a machine that broke meanwhile proves nothing of the mutant
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers    | ms | last |
        | look    | mutant   | s1        | 10300 | unreadable | 50 | s1   |
        | control | original | s1        | 10300 | PASSED     | 40 |      |
        | again   | mutant   | s1        | 10120 | unreadable | 50 | s1   |
        | recheck | original | s1        | 10300 | unreadable | 40 | s1   |
      Then its finding is "unproven : témoin après coup : illisible"

    Scenario: a run cut before it confirmed its selection says nothing of the mutant, whichever run it is
      When a mutant with the scenarios "s1, s2", 200 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers          | ms    | last |
        | look    | mutant   | s1, s2    | 10600 | timeout          | 10600 | s2   |
        | alone   | mutant   | s2        | 10300 | cut at its start | 50    |      |
        | control | original | s1, s2    | 10600 | PASSED \| PASSED | 60    |      |
        | again   | mutant   | s1, s2    | 10180 | timeout          | 10180 | s2   |
        | recheck | original | s1, s2    | 10600 | PASSED \| PASSED | 60    |      |
      Then its finding is "Timeout"
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run  | on     | scenarios | limit | answers          | ms |
        | look | mutant | s1        | 10300 | cut at its start | 50 |
      Then its finding is "unproven : run coupé avant d’avoir confirmé sa sélection : il ne dit rien du mutant"
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers          | ms | stops at |
        | look    | mutant   | s1        | 10300 | FAILED           | 50 | s1       |
        | control | original | s1        | 10300 | PASSED           | 40 |          |
        | again   | mutant   | s1        | 10120 | cut at its start | 50 |          |
      Then its finding is "unproven : second passage sur le mutant : run coupé avant d’avoir confirmé sa sélection : il ne dit rien du mutant"
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers          | ms |
        | look    | mutant   | s1        | 10300 | unreadable       | 50 |
        | control | original | s1        | 10300 | PASSED           | 40 |
        | again   | mutant   | s1        | 10120 | cut at its start | 50 |
      Then its finding is "unproven : second passage sur le mutant : run coupé avant d’avoir confirmé sa sélection : il ne dit rien du mutant"

    Scenario: an original cut before it confirmed its selection shows nothing against the mutant
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers          | ms | stops at |
        | look    | mutant   | s1        | 10300 | FAILED           | 50 | s1       |
        | control | original | s1        | 10300 | cut at its start | 50 |          |
      Then its finding is "unproven : témoin : run coupé avant d’avoir confirmé sa sélection : il ne dit rien du mutant"

    Scenario: a run that did not play the scenarios it was given is no answer, on any text
      When a mutant with the scenarios "s1, s2", 200 ms on the original, is judged by the runs:
        | run  | on     | scenarios | limit | answers   | ms |
        | look | mutant | s1, s2    | 10600 | selection | 50 |
      Then its finding is "unproven : sélection refusée"

  Rule: the scenarios of a mutant may be judged in parts, by several jobs, and their findings are one

    Scenario Outline: a first look that found "<look>", then parts that found "<parts>"
      Then a look "<look>" and the parts "<parts>" of a mutant say together "<together>"

      Examples:
        | look         | parts                                    | together     |
        | passes       |                                          | passes       |
        | Killed by s1 |                                          | Killed by s1 |
        | passes       | passes, passes                           | passes       |
        | passes       | Killed by s2, passes                     | Killed by s2 |
        | passes       | passes, Killed by s2                     | Killed by s2 |
        | passes       | unproven : a, passes                     | unproven : a |
        | passes       | passes, unproven : a                     | unproven : a |
        | passes       | unproven : a, unproven : b               | unproven : a |
        | passes       | unproven : a, Killed by s2               | Killed by s2 |
        | passes       | Killed by s2, unproven : a, Killed by s3 | Killed by s2 |

      Examples: a mutant no look reached
        | look | parts                      | together     |
        |      | passes                     | passes       |
        |      | Killed by s2, passes       | Killed by s2 |
        |      | unproven : a, Killed by s2 | Killed by s2 |

  Rule: every run that counts for a mutant is one of its own, made after it failed

    Scenario: the original passed for the mutant before, and fails now
      When a mutant with the scenarios "s1, s2", 200 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers | ms | stops at |
        | look    | mutant   | s1, s2    | 10600 | FAILED  | 50 | s1       |
        | control | original | s1        | 10600 | PASSED  | 40 |          |
        | again   | mutant   | s1        | 10120 | FAILED  | 30 | s1       |
      Then its finding is "Killed by s1"
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers | ms | stops at |
        | look    | mutant   | s1        | 10300 | FAILED  | 50 | s1       |
        | control | original | s1        | 10300 | FAILED  | 40 |          |
      Then its finding is "unproven : témoin : p1 : FAILED"

    Scenario: the same scenario detects two mutants, with a pass on the original for each
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers | ms | stops at |
        | look    | mutant   | s1        | 10300 | FAILED  | 50 | s1       |
        | control | original | s1        | 10300 | PASSED  | 40 |          |
        | again   | mutant   | s1        | 10120 | FAILED  | 30 | s1       |
      Then its finding is "Killed by s1"
      When a mutant with the scenarios "s1", 100 ms on the original, is judged by the runs:
        | run     | on       | scenarios | limit | answers | ms | stops at |
        | look    | mutant   | s1        | 10300 | FAILED  | 50 | s1       |
        | control | original | s1        | 10300 | PASSED  | 60 |          |
        | again   | mutant   | s1        | 10180 | FAILED  | 30 | s1       |
      Then its finding is "Killed by s1"

  Rule: the tree holds a mutant for the time of its run and no longer

    Scenario Outline: a file that <fate> since its inventory is never mutated
      When a mutant of a file that <fate> since its inventory is judged by no run
      Then its finding is "unproven : le fichier du dépôt diffère de celui de l’inventaire"

      Examples:
        | fate     |
        | changed  |
        | was lost |

    Scenario: the original is back when the runner itself throws
      When the runner throws on a mutant
      Then the file of the mutant holds its original text

    Scenario: a tree nobody holds is never mutated
      When a mutant is judged in a tree without its lease
      Then the judge throws "GATE_ACTIVE_LEASE_REQUIRED"
      And the file of the mutant holds its original text

  Rule: the text of a mutant is the program that has its new node in the place of the old one

    Scenario Outline: the new node keeps its place as it is printed: <replaced> of `<source>`
      Then the mutant of "<file>" whose <replaced> in "<source>" becomes "<replacement>" reads "<mutated>"

      Examples:
        | file  | source                                    | replaced     | replacement | mutated                                     |
        | a.ts  | export const s: number = a + b;           | 1:26 to 1:31 | a - b       | export const s: number = a - b;             |
        | a.ts  | one;\ntwo(1);\nthree;                     | 2:5 to 2:6   | 2           | one;\ntwo(2);\nthree;                       |
        | a.ts  | if (a) {\n  b();\n}\n                     | 1:8 to 3:2   | {}          | if (a) {}\n                                 |
        | a.ts  | for (;;) {\n  b();\n}                     | 1:1 to 3:2   | for (; false;) {\n  b();\n} | for (; false;) {\n  b();\n} |
        | a.ts  | switch (a) {\n  case 1:\n    b();\n}     | 2:3 to 3:9   | case 1:     | switch (a) {\n  case 1:\n}                  |
        | a.ts  | a?.b.trim().c;                            | 1:1 to 1:12  | a?.b        | a?.b.c;                                     |
        | a.mjs | a<b>(c);                                  | 1:1 to 1:4   | a<d         | a<d>(c);                                    |

    Scenario Outline: what stands around it would take a part of it, or refuse it: <replaced> of `<source>`
      Then the mutant of "<file>" whose <replaced> in "<source>" becomes "<replacement>" reads "<mutated>"

      Examples:
        | file | source                                            | replaced     | replacement      | mutated                                  |
        | a.ts | left && middle && right;                          | 1:1 to 1:15  | left \|\| middle | (left \|\| middle) && right;             |
        | a.ts | (given ?? '').trim() \|\| '5432';                 | 1:1 to 1:21  | given ?? ''      | (given ?? '') \|\| '5432';               |
        | a.ts | (await list()).filter(Boolean).sort();            | 1:1 to 1:31  | await list()     | (await list()).sort();                   |
        | a.ts | !(a \|\| b) && c;                                 | 1:1 to 1:10  | a \|\| b         | (a \|\| b) && c;                         |
        | a.ts | (a - b).valueOf() * c;                            | 1:1 to 1:18  | a - b            | (a - b) * c;                             |

    Scenario Outline: a comment printed with the new node is no part of it: `<replacement>`
      Then the mutant of "a.ts" whose <replaced> in "<source>" becomes "<replacement>" reads "<mutated>"

      Examples:
        | source                         | replaced    | replacement       | mutated                          |
        | if (\n  // why\n  a === b) c(); | 3:3 to 3:10 | // why\na !== b   | if (\n  // why\n  // why\na !== b) c(); |
        | (/* why */a).b().c;            | 1:1 to 1:17 | /* why */a        | /* why */a.c;                    |
        | a // why\n  .b()\n  .c;        | 1:1 to 2:7  | a // why          | a // why\n  .c;                  |
        | a // why\n  .b().c;            | 1:1 to 2:7  | a // why          | (a // why\n).c;                  |

    Scenario: a new node that stands nowhere has no text
      Then the mutant of "a.ts" whose 1:1 to 1:6 in "a + b;" becomes "case 1:" is refused with "mutant sans texte : a.ts:1:1 case 1:"

  Rule: a mutant is judged on the real suite of a repository, by cucumber-js

    Background:
      Given a gate repository
      And the gate repository can run the fixture suite with cucumber-js

    Scenario Outline: <what>
      When the mutant "<mutated>" of "src/math.mjs" is judged with cucumber-js over <scenarios>
      Then its finding is "<finding>"

      Examples:
        | what                                                                            | mutated                      | scenarios                                                             | finding                                                                                                                                         |
        | a scenario fails on it                                                          | multiplies instead of adding | one scenario                                                          | Killed by specs/second.feature:3                                                                                                                |
        | nothing sees it                                                                 | subtracts instead of adding  | one scenario                                                          | passes                                                                                                                                          |
        | it does not load                                                                | is no JavaScript             | one scenario                                                          | RuntimeError                                                                                                                                    |
        | a run on it never gives its thread back, and writes no other word               | never gives its thread back  | a scenario that waits for a file and those after it                   | Timeout                                                                                                                                         |
        | a scenario failed on it once, and never began the next time                     | multiplies instead of adding | one scenario, that the third run never comes to                       | unproven : second passage sur le mutant : aucun scénario n’a commencé, délai dépassé                                                            |
        | a scenario failed on it once, then passed before a hook of the whole run failed | multiplies instead of adding | one scenario that passes in the third run, before its last hook fails | unproven : second passage sur le mutant : autre échec que le premier, Error: a BeforeAll hook errored, process exiting: specs/steps/third.mjs:8 |
        | a scenario failed on it once, then passed in a run that never exits             | multiplies instead of adding | one scenario that passes in the third run, whose process never ends   | unproven : second passage sur le mutant : autre échec que le premier, délai dépassé                                                             |
