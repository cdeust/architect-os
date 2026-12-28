Feature: A fresh job can reconstruct a reviewed Plan from Git and its own launcher policy
  Scenario Outline: Only the three Plan files leave the producer
    Then a fresh reader reconstructs the reviewed Plan <policy> repository skills

    Examples:
      | policy  |
      | with    |
      | without |

  Scenario Outline: Reject a Plan that is inconsistent with its reviewed sources
    Then packing a Plan result refuses "<problem>"

    Examples:
      | problem               |
      | unfinished            |
      | result step           |
      | result run            |
      | missing transport     |
      | reused transport      |
      | wrong step            |
      | wrong run             |
      | substituted scope     |
      | wrong drafter         |
      | wrong reviewer        |
      | unexpected skills     |
      | missing skills        |
      | changed skills        |
      | open finding          |
      | private receipt       |
      | workstation evidence  |
      | unreviewed proposal   |
      | invalid proposal      |
      | reversed criteria     |
      | missing section       |
      | changed Spec page     |
      | changed Define        |
      | changed Define review |
      | invalid policy        |
      | policy BOM            |
      | invalid policy UTF-8  |
      | missing LF            |
      | extra LF              |
      | duplicate field       |

  Scenario Outline: The reader controls the approved inputs independently of the publisher
    Then reading a Plan commit refuses "<problem>"

    Examples:
      | problem               |
      | invalid step          |
      | changed page          |
      | changed document form |
      | changed receipt       |
      | changed policy        |
      | coherent other policy |
      | missing page          |
      | missing receipt       |
      | missing policy        |
      | inherited policy      |
      | another folder        |
      | unexpected file       |
      | invalid UTF-8         |
      | substituted scope     |
      | changed Spec page     |
      | changed Define        |
      | changed Define review |
