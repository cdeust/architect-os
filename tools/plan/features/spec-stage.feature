Feature: Hand the reviewed specification to a fresh Plan job
  The changed files of a single Spec commit are the entire exchange. The reader has the trusted
  form, model routes and the accepted intent of this step, without the drafter's session.

  Scenario Outline: Only the three files and independently supplied expectations cross jobs
    Then a fresh Plan job can read the exact Spec files <policy>

    Examples:
      | policy                      |
      | with repository policies    |
      | without repository policies |

  Scenario Outline: A job cannot publish another result as this specification
    Then packing a Spec result refuses "<problem>"

    Examples:
      | problem             |
      | unfinished          |
      | result run          |
      | result step         |
      | invalid step        |
      | self review         |
      | changed Define      |
      | open finding        |
      | changed policy      |
      | changed intent      |
      | wrong drafter       |
      | wrong reviewer      |
      | wrong digest        |
      | wrong run           |
      | wrong step          |
      | absent Define LF    |
      | extra Define LF     |
      | invalid Define      |

  Scenario Outline: A later job refuses an inconsistent set of committed bytes
    Then reading a Spec commit refuses "<problem>"

    Examples:
      | problem                 |
      | missing page            |
      | missing Define          |
      | missing review          |
      | unexpected file         |
      | another folder          |
      | invalid step            |
      | changed page            |
      | changed Define          |
      | wrong digest            |
      | absent Define LF        |
      | extra Define LF         |
      | absent review LF        |
      | duplicate field         |
      | invalid UTF-8           |
      | invalid Define          |
      | wrong run               |
      | wrong step              |
      | changed intent          |
      | changed feature         |
      | unexpected policy       |
      | missing policy          |
      | changed policy          |
      | wrong drafter           |
      | wrong reviewer          |
      | unexpected grounding    |
      | open finding            |
      | private receipt         |

  Scenario: Only an independently confirmed graph can cross jobs
    Then the Spec writer and reader require the exact expected grounding
