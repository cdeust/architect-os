Feature: The Step admission receipt binds the approved work and its launcher

  Scenario: Accept the exact approved subject and every required role
    Then the Step admission matches the approved tree, digests and role models

  Scenario Outline: Refuse an independently changed subject
    Then Step admission refuses a changed "<field>"

    Examples:
      | field              |
      | step name          |
      | worktree           |
      | commit             |
      | tree               |
      | clean flag         |
      | input bytes        |
      | launcher bytes     |
      | approved manifest  |
      | Define digest      |
      | proposal digest    |
      | reviewed Plan      |
      | Define review      |
      | Plan review        |
      | missing review     |
      | renamed scout      |
      | build model        |

  Scenario Outline: Match each source and input in the approved manifest to the Step
    Then Step admission refuses approved manifest field "<field>" for a different input

    Examples:
      | field         |
      | step          |
      | define        |
      | proposal      |
      | reviewed_plan |
      | files         |

  Scenario: Unordered digest keys retain the approved input identity
    Then Step admission accepts reverse-ordered file digest keys

  Scenario Outline: Two tables of file digests are compared by their names and digests, never by the order of their keys: <case>
    Then the file digests <left> and <right> are <verdict>

    Examples:
      | case                                    | left                                                    | right                                                   | verdict   |
      | the same entries, the right one sorted  | {"brief.md":"a","step.json":"b","scout.history.md":"c"} | {"brief.md":"a","scout.history.md":"c","step.json":"b"} | the same  |
      | the same entries, the left one sorted   | {"brief.md":"a","scout.history.md":"c","step.json":"b"} | {"brief.md":"a","step.json":"b","scout.history.md":"c"} | the same  |
      | the same entries, neither sorted        | {"step.json":"b","brief.md":"a","scout.history.md":"c"} | {"scout.history.md":"c","step.json":"b","brief.md":"a"} | the same  |
      | a name the right one lacks              | {"brief.md":"a","step.json":"b","scout.history.md":"c"} | {"brief.md":"a","step.json":"b"}                        | different |
      | a name the left one lacks               | {"brief.md":"a","step.json":"b"}                        | {"brief.md":"a","step.json":"b","scout.history.md":"c"} | different |
      | another name with the same digest       | {"brief.md":"a","step.json":"b","scout.history.md":"c"} | {"brief.md":"a","step.json":"b","scout.other.md":"c"}   | different |
      | a different digest under the same name  | {"brief.md":"a","step.json":"b","scout.history.md":"c"} | {"brief.md":"a","step.json":"b","scout.history.md":"d"} | different |
      | two digests exchanged between two names | {"brief.md":"a","step.json":"b"}                        | {"brief.md":"b","step.json":"a"}                        | different |

  Scenario: Resolve the fixed location of host admission receipts
    Then the Step authority is located in the operating-system user's configuration directory

  Scenario: Read the exact receipt and close its descriptor
    Then the Step host reads private UTF-8 authority bytes through a single protected descriptor

  Scenario Outline: Refuse unusable authority bytes before Step execution
    Then the Step authority reader refuses "<condition>"

    Examples:
      | condition                                                   |
      | missing path                                                |
      | relative path                                               |
      | different parent                                            |
      | worktree authority                                          |
      | worktree authority, named by its second spelling            |
      | authority inside the worktree, named by its second spelling |
      | worktree under the authority                                |
      | shared directory                                            |
      | shared receipt                                              |
      | extra hard link                                             |
      | directory receipt                                           |
      | oversized receipt                                           |
      | invalid UTF-8                                               |
      | invalid JSON                                                |

  Scenario Outline: Enforce the exact one-mebibyte byte limit at its boundary
    Then an authority receipt of <size> bytes is "<decision>"

    Examples:
      | size    | decision |
      | 1048575 | accepted |
      | 1048576 | accepted |
      | 1048577 | refused  |

  Scenario: Freeze only the supplied launcher files and dispose the private copy
    Then the frozen Step launcher is a private read-only snapshot with its original file layout

  Scenario Outline: Reject ownership or size observations that no longer match the opened receipt
    Then the Step authority rejects a descriptor with "<observation>" and closes it

    Examples:
      | observation       |
      | other file owner  |
      | grew during read  |
      | shrank during read |

  Scenario Outline: Refuse a parent that cannot act as a private authority directory
    Then Step authority refuses parent observation "<observation>" before opening the receipt

    Examples:
      | observation    |
      | wrong owner    |
      | not directory  |

  Scenario Outline: Abandon partial launcher copies and preserve the failing cause
    Then the frozen launcher cleans its temporary directory after "<condition>"

    Examples:
      | condition                                          |
      | copy inside worktree                               |
      | copy inside worktree, named by its second spelling |
      | worktree that does not exist                       |
      | noncanonical file name                             |
      | storage failure                                    |

  Scenario: A build-only Step binds no scout or review launcher
    Then a build-only Step admission verifies using only the build launcher files

  Scenario: Unavailable Step input bytes are not an approved empty file
    Then Step admission rejects a missing input value when an empty file was approved

  Scenario: A specimen may both admit and refuse independent cases
    Then Step admission accepts a specimen with successful pass and refuse replays

  Scenario Outline: Every replay must match its own expected verdict and findings
    Then Step admission refuses a specimen with "<discrepancy>"

    Examples:
      | discrepancy           |
      | duplicate case ID     |
      | changed case digest   |
      | different verdict     |
      | different findings    |
      | different model route |
      | different prompt      |

  Scenario: A review prompt proof replays a status for each acceptance criterion
    Then Step admission accepts a review specimen whose criteria statuses replay

  Scenario: A review prompt proof may hold cases without criteria beside the one that attests them
    Then Step admission accepts a review specimen with "a case without criteria beside it"

  Scenario Outline: A criterion of a specimen is named by an acceptance identifier, whole: <id>
    Then Step admission does not parse a review specimen with "the criterion id <id>"

    Examples:
      | id       |
      | xAC-001  |
      | AC-001x  |
      | AC-      |

  Scenario Outline: A review prompt proof that does not attest the criteria is refused: <discrepancy>
    Then Step admission refuses a review specimen with "<discrepancy>"

    Examples:
      | discrepancy                |
      | different criterion status |
      | missing observed criteria  |
      | no case with criteria      |

  Scenario: A receipt whose reviews share their drafters' provider is admitted
    Then Step admission admits a receipt whose reviews are by their drafters' provider and other models

  Scenario Outline: Keep each layer of the approved receipt bound to its subject
    Then Step admission rejects receipt discrepancy "<discrepancy>"

    Examples:
      | discrepancy               |
      | changed approval digest   |
      | changed Step name         |
      | changed manifest approval |
      | changed input hashes      |
      | different Define for Plan |
      | shared review model       |
      | prefixed oracle digest    |
      | suffixed oracle digest    |

  Scenario Outline: Require the canonical authority and receipt paths
    Then Step authority rejects a changed canonical "<location>" before opening the receipt

    Examples:
      | location  |
      | directory |
      | receipt   |

  Scenario: A host without an effective user identity cannot authorize a Step
    Then Step authority refuses a platform without a user identity

  Scenario: A subscription Step binds each admitted provider and the selected private host policy
    Then the host checks the subscription builder and each separate reader provider against the receipt

  Scenario: Local host policy and a hosted Responses grant are separate proofs
    Then only the local backend can authorize a workstation specimen and carry a local policy digest

  Scenario: A review by dimension is admitted on a proof that attests the rubric it receives
    Then Step admission accepts a review by dimension whose proof attests its rubric

  Scenario Outline: A review by dimension is refused on a proof with <discrepancy>
    Then Step admission refuses a review by dimension whose proof has "<discrepancy>"

    Examples:
      | discrepancy                      |
      | no rubric                        |
      | another rubric                   |
      | a rubric for a review without one |

  Scenario: A receipt without a delivery target is refused by Step
    Then Step admission refuses a receipt without a delivery target

  Scenario: A receipt is admitted with the plan.md its approval binds, and one sealed with the retired selection of operator summaries is refused
    Then a V1 or V2 receipt is admitted with its own folder, and one that still carries the retired selection of summaries is refused

  Scenario Outline: A "<approval>" approval <verdict> a folder that holds "<folder>"
    Then a "<approval>" approval <verdict> a folder that holds "<folder>"

    Examples:
      | approval  | verdict  | folder            |
      | version 1 | binds    | no plan.md        |
      | version 1 | refuses  | the plan.md shown |
      | version 2 | binds    | the plan.md shown |
      | version 2 | refuses  | another plan.md   |
      | version 2 | refuses  | no plan.md        |

  Scenario: Parsing a sealed Step admission receipt returns the valid receipt
    Then parseSealedStepAdmission accepts a valid sealed Step receipt

  Scenario Outline: Parsing a sealed Step admission receipt rejects "<condition>"
    Then parseSealedStepAdmission returns undefined for "<condition>"

    Examples:
      | condition                        |
      | a specimen receipt               |
      | a malformed receipt              |
      | a tampered approved_sha256       |
      | a prefixed target repository     |
      | a suffixed target repository     |
