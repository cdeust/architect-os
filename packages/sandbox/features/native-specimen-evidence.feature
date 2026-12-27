Feature: Native prompt specimen proof is bound to real subscription evidence
  Scenario Outline: Native proof refuses a missing, altered or unsuccessful replay
    Then the native specimen evidence fixture "<case>" is judged by the original host oracle
    Examples:
      | case                 |
      | valid build          |
      | valid review         |
      | missing slot         |
      | duplicate run        |
      | duplicate session    |
      | wrong model          |
      | wrong backend        |
      | wrong client         |
      | wrong binding        |
      | wrong receipt model  |
      | receipt interrupted  |
      | receipt sequence     |
      | tool failed          |
      | missing file         |
      | wrong review verdict |
      | additional change    |
      | review writes        |
      | unsafe credential    |
      | other provider       |
      | dimension absent     |

  Scenario Outline: A construction specimen receipt binds its native model and backend
    Then a native build specimen receipt refuses substitution "<case>"
    Examples:
      | case             |
      | exact            |
      | legacy           |
      | other model      |
      | other backend    |
      | replaced asset   |

  Scenario Outline: The explicit native specimen replay never bypasses the host
    Then the native replay command fixture "<case>" keeps subscription evidence and refusal boundaries
    Examples:
      | case              |
      | build held        |
      | review held       |
      | missing account   |
      | missing archive   |
      | damaged archive   |
      | wrong backend     |
      | missing admission |
      | interrupted slot  |

  Scenario Outline: A frozen specimen supplies the exact guest files of the selected backend
    Then the frozen "<backend>" specimen reaches the archive check and refuses each missing native script

    Examples:
      | backend |
      | docker  |
      | sbx     |
