Feature: Native prompt specimen proof is bound to real subscription evidence
  Scenario: The receipt seals the ordered native launcher and original host oracle
    Then a native specimen binds every host and guest asset to the subscription client

  Scenario Outline: Native proof refuses a missing, altered or unsuccessful replay
    Then the native specimen evidence fixture "<case>" is judged by the original host oracle
    Examples:
      | case                 |
      | valid build          |
      | valid review         |
      | missing slot         |
      | malformed evidence   |
      | wrong specimen       |
      | wrong ordinal        |
      | wrong version        |
      | nonzero exit         |
      | stopped              |
      | unfinished           |
      | no receipts          |
      | bad second receipt   |
      | build session        |
      | untracked changes    |
      | review omits session |
      | review runs command  |
      | review bad report    |
      | wrong prompt         |
      | wrong tool           |
      | duplicate run        |
      | duplicate session    |
      | wrong model          |
      | wrong backend        |
      | wrong client         |
      | wrong binding        |
      | wrong receipt model  |
      | receipt interrupted  |
      | receipt cut, resent  |
      | receipt sequence     |
      | second sequence      |
      | unknown input usage  |
      | unknown output usage |
      | missing context      |
      | changed launcher     |
      | changed host limits  |
      | tool failed          |
      | missing file         |
      | wrong review verdict |
      | additional change    |
      | review writes        |
      | unsafe credential    |
      | other provider       |
      | dimension absent     |

  Scenario: Docker qualifies independent Build and Review series on the same host and launcher
    Then Docker refuses mixed qualification contexts and shared executions across native roles

  Scenario Outline: A construction specimen receipt binds its native model and backend
    Then a native build specimen receipt refuses substitution "<case>"
    Examples:
      | case             |
      | exact            |
      | exact sbx        |
      | legacy           |
      | other model      |
      | other backend    |
      | missing route    |
      | other provider   |
      | replaced asset   |

  Scenario: The host pins launchers to Git and atomically reserves a slot before service
    Then native replay reads exact committed files and consumes each private reservation once

  Scenario Outline: The explicit native specimen replay never bypasses the host
    Then the native replay command fixture "<case>" keeps subscription evidence and refusal boundaries
    Examples:
      | case                      |
      | build held                |
      | review held               |
      | sbx held                  |
      | no commands held          |
      | review checks held        |
      | bad arguments             |
      | unknown                   |
      | scout                     |
      | retired                   |
      | max effort                |
      | setup failure             |
      | bad final slot            |
      | wrong build provider      |
      | review wrong provider     |
      | wrong session backend     |
      | empty session             |
      | review empty session      |
      | unsafe source             |
      | unsafe prefix             |
      | unsafe suffix             |
      | non error                 |
      | missing account           |
      | docker unavailable        |
      | old client                |
      | review unavailable        |
      | missing archive           |
      | damaged archive           |
      | wrong backend             |
      | missing admission         |
      | interrupted slot          |
      | repeated run              |
      | other launcher            |
      | other account budget      |
      | drift during launch       |
      | lost witness              |
      | changed evidence          |
      | missing peer model        |
      | review missing builder    |
      | catalogue failure         |
      | drift before reserve      |
      | review after build held   |
      | after review held         |
      | review old launcher       |
      | review other budget       |
      | peer duplicate run        |
      | review peer gap           |
      | peer interrupted          |
      | review lost peer witness  |
      | previous duplicate run    |
      | backend drift             |
      | no active peer            |
      | orphan reservation        |
      | review orphan peer        |
      | retired peer ignored held |
      | approval missing          |
      | approval stale            |
      | approval policy changed   |
      | approval reversed         |
      | review approval reversed  |
      | peer reserved meanwhile   |
      | review peer reserved meanwhile |
      | same slot reserved meanwhile |
      | same slot recorded meanwhile |
      | same run recorded meanwhile |
      | peer run recorded meanwhile |
      | stale current role        |
      | sbx unavailable           |
      | sbx interrupted slot      |
      | sbx orphan reservation    |
      | sbx approval missing      |
      | sbx approval reversed     |
      | sbx drift before reserve  |
      | sbx drift during launch   |
      | sbx backend drift         |
      | sbx lost witness          |
      | sbx after review held     |
      | sbx peer duplicate run    |
      | sbx same slot reserved meanwhile |

  Scenario Outline: A frozen specimen supplies the exact guest files of the selected backend
    Then the frozen "<backend>" specimen reaches the archive check and refuses each missing native script

    Examples:
      | backend |
      | docker  |
      | sbx     |
