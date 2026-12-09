Feature: npm run admit issues the Step admission receipt only for an approved, independently reviewed Plan
  The issuing entry (journal, §125) re-derives the manifest from the three sources, requires a reviewed Plan, the
  operator's decision on that exact preview and a specimen proof, keeps the Step folder outside every checkout, then
  hands the evidence to the issuer of the sandbox package, which verifies the folder, the tree, the launcher and the
  specimens before writing a receipt. The proof form (journal, §151) takes the same inputs without the operator's
  specimens file, goes through the same refusals, and prints the proof the issuer derives, which is that file: it asks
  the issuer for no receipt.

  Background:
    Given a recorded delivery Plan input
    And the recorded proposal carries independent Define and Plan reviews
    When I prepare the Plan once
    And the operator records an approval of the preview
    And I materialize the Plan

  Scenario Outline: Every refusal before the issuer is named: <change>
    When the host runs admit with "<change>"
    Then admit refuses with "<code>" before the issuer

    Examples:
      | change                          | code                         |
      | an invalid Define               | ADMIT_INPUT_INVALID          |
      | a missing policy                | ADMIT_INPUT_INVALID          |
      | an unreviewed proposal          | ADMIT_REVIEWED_PLAN_REQUIRED |
      | no decision                     | ADMIT_NOT_APPROVED           |
      | a decision that is not JSON     | ADMIT_NOT_APPROVED           |
      | a decision for another preview  | ADMIT_NOT_APPROVED           |
      | a rejected decision             | ADMIT_NOT_APPROVED           |
      | no specimens                    | ADMIT_SPECIMENS_REQUIRED     |
      | specimens that are not JSON     | ADMIT_SPECIMENS_REQUIRED     |
      | a relative folder               | ADMIT_FOLDER_INVALID         |
      | a folder of another name        | ADMIT_FOLDER_INVALID         |
      | a non-normalized folder         | ADMIT_FOLDER_INVALID         |
      | an absent folder                | ADMIT_FOLDER_INVALID         |
      | a folder inside a checkout      | ADMIT_FOLDER_INVALID         |
      | a folder linked into a checkout | ADMIT_FOLDER_INVALID         |

  Scenario: The issuer receives the approved Plan with both independent reviews, and admit prints its receipt
    When the host runs admit with "measured specimens"
    Then the issuer received the approved manifest, its approval and both independent reviews
    And admit prints the issued receipt

  Scenario Outline: Every refusal of the proof form before the issuer is named and prints nothing: <change>
    When the host runs admit proof with "<change>"
    Then admit refuses with "<code>" before the issuer

    Examples:
      | change                          | code                         |
      | an invalid Define               | ADMIT_INPUT_INVALID          |
      | a missing policy                | ADMIT_INPUT_INVALID          |
      | an unreviewed proposal          | ADMIT_REVIEWED_PLAN_REQUIRED |
      | no decision                     | ADMIT_NOT_APPROVED           |
      | a decision that is not JSON     | ADMIT_NOT_APPROVED           |
      | a decision for another preview  | ADMIT_NOT_APPROVED           |
      | a rejected decision             | ADMIT_NOT_APPROVED           |
      | a relative folder               | ADMIT_FOLDER_INVALID         |
      | a folder of another name        | ADMIT_FOLDER_INVALID         |
      | a non-normalized folder         | ADMIT_FOLDER_INVALID         |
      | an absent folder                | ADMIT_FOLDER_INVALID         |
      | a folder inside a checkout      | ADMIT_FOLDER_INVALID         |
      | a folder linked into a checkout | ADMIT_FOLDER_INVALID         |

  Scenario: admit proof asks the issuer for the proof of the approved Plan and for no receipt, and prints that proof alone
    When the host runs admit proof with "measured specimens"
    Then the issuer was asked for the proof of the approved manifest, its approval and both independent reviews, and for no receipt
    And admit prints the proof alone, in one line that reads back as the specimens file

  Scenario: The proof form reads no specimens file: one that is absent changes nothing
    When the host runs admit proof with "no specimens"
    Then admit prints the proof alone, in one line that reads back as the specimens file

  Scenario: admit proof keeps the proof it prints in a new private file that the host writes
    When the host runs admit proof keeping the proof in "a private directory"
    Then admit prints the proof alone, in one line that reads back as the specimens file
    And the kept file holds that line, mode 0600, and the issuer derived the proof once

  Scenario Outline: admit proof keeps its proof only in a private host directory that nobody else can change: <place>
    When the host runs admit proof keeping the proof in "<place>"
    Then admit refuses with "<code>" before the issuer
    And no file was kept

    Examples:
      | place                        | code                                    |
      | a relative path              | ADMIT_SPECIMENS_OUTPUT_ABSOLUTE_REQUIRED |
      | a dirty path                 | ADMIT_SPECIMENS_OUTPUT_CANONICAL_REQUIRED |
      | a public directory           | ADMIT_SPECIMENS_OUTPUT_REFUSED          |
      | a group directory            | ADMIT_SPECIMENS_OUTPUT_REFUSED          |
      | a setgid directory           | ADMIT_SPECIMENS_OUTPUT_REFUSED          |
      | another account's directory  | ADMIT_SPECIMENS_OUTPUT_REFUSED          |
      | a linked directory           | ADMIT_SPECIMENS_OUTPUT_REFUSED          |
      | a linked ancestor            | ADMIT_SPECIMENS_OUTPUT_REFUSED          |
      | an absent directory          | ADMIT_SPECIMENS_OUTPUT_REFUSED          |
      | a file parent                | ADMIT_SPECIMENS_OUTPUT_REFUSED          |
      | an ancestor open to the group | ADMIT_SPECIMENS_OUTPUT_REFUSED         |
      | a distant ancestor open to the group | ADMIT_SPECIMENS_OUTPUT_REFUSED |
      | an ancestor open to everyone | ADMIT_SPECIMENS_OUTPUT_REFUSED          |
      | a checkout directory         | ADMIT_SPECIMENS_OUTPUT_INSIDE_CHECKOUT  |
      | a checkout descendant        | ADMIT_SPECIMENS_OUTPUT_INSIDE_CHECKOUT  |
      | a linked worktree            | ADMIT_SPECIMENS_OUTPUT_INSIDE_CHECKOUT  |

  Scenario: A sticky directory that every account may write in, as /tmp is, does not close the private directory in it
    When the host runs admit proof keeping the proof in "a sticky shared ancestor"
    Then admit prints the proof alone, in one line that reads back as the specimens file
    And the kept file holds that line, mode 0600, and the issuer derived the proof once

  Scenario: A directory opened while the proof is derived is checked again before the file is written
    Given the directory of the proof is opened to everyone while the proof is derived
    When the host runs admit proof keeping the proof in "a private directory"
    Then admit exits with 2, says "ADMIT_SPECIMENS_OUTPUT_REFUSED" and prints nothing
    And no file was kept

  Scenario: An occupied output is never replaced and nothing is printed
    When the host runs admit proof keeping the proof in "an occupied output"
    Then admit exits with 2, says "ADMIT_SPECIMENS_OUTPUT_REFUSED" and prints nothing
    And the occupied output keeps its bytes

  Scenario: A directory above the private one that belongs to neither the account nor the superuser closes it
    Then the check of a private output refuses an ancestor of another account and accepts the same path for its own

  Scenario Outline: The probe of the access lists is called as the host means it and read as it prints: <probe>
    Then the check of the access lists with "<probe>" gives "<verdict>"

    Examples:
      | probe                                                                                          | verdict               |
      | the real ls                                                                                    | accepted              |
      | a macOS probe that lists an allowing entry                                                     | refused as open       |
      | a macOS probe that lists a deny entry only                                                     | accepted              |
      | a probe without -e that shows none                                                             | accepted              |
      | a probe that fails                                                                             | refused as unreadable |
      | a probe without -e that shows a plus and getfacl that finds no other account                   | accepted              |
      | a probe without -e that shows a plus and getfacl that finds another account that can write     | refused as open       |
      | a probe without -e that shows a plus and getfacl that is absent                                | refused as unreadable |
      | a probe without -e that shows a plus and getfacl that fails                                    | refused as unreadable |

  Scenario Outline: An access list that ls prints is exposing only where it allows: <listing>
    Then the access list read as "<listing>" is "<verdict>"

    Examples:
      | listing                                                        | verdict  |
      | a macOS entry that allows                                      | exposed  |
      | a macOS entry that only denies                                 | harmless |
      | a macOS directory without entry                                | harmless |
      | a macOS deny entry then an allowing entry of another directory | exposed  |

  Scenario Outline: A plus that ls does not explain is left to getfacl: <listing>
    Then the listing read as "<listing>" leaves an access list unread: "<unread>"

    Examples:
      | listing                                  | unread |
      | a Linux mode with a plus                 | yes    |
      | a Linux mode without a plus              | no     |
      | a macOS directory with entries printed   | no     |

  Scenario Outline: A posix access list exposes a directory only where it lets another account in: <list>
    Then the posix access list of "<list>" read for the account 1001 is "<verdict>"

    Examples:
      | list                                                    | verdict  |
      | only the base entries                                   | harmless |
      | the account itself named                                | harmless |
      | another account named on the parent                     | exposed  |
      | another account named on an ancestor that cannot write  | harmless |
      | another account named on an ancestor that can write     | exposed  |
      | another account named whose write the mask removes      | harmless |
      | a named group on an ancestor that can write             | exposed  |
      | a default entry on the parent                           | exposed  |
      | a default entry on an ancestor                          | harmless |

  Scenario: A refusal of the proof keeps its name and prints no proof
    Given the issuer refuses with "ADMIT_SPECIMENS_NOT_HELD"
    When the host runs admit proof with "measured specimens"
    Then admit exits with 2 and the diagnostic "ADMIT_SPECIMENS_NOT_HELD"

  Scenario Outline: An unexpected failure of the proof prints no proof: <failure>
    Given the issuer fails with "<failure>"
    When the host runs admit proof with "measured specimens"
    Then admit exits with 3 and the diagnostic "ADMIT_UNEXPECTED_ERROR"

    Examples:
      | failure            |
      | an unnamed error   |
      | a code with a tail |
      | a thrown string    |

  Scenario: A refusal of the issuer keeps its name
    Given the issuer refuses with "ADMIT_TREE_DIRTY"
    When the host runs admit with "measured specimens"
    Then admit exits with 2 and the diagnostic "ADMIT_TREE_DIRTY"

  Scenario Outline: An unexpected failure attests nothing: <failure>
    Given the issuer fails with "<failure>"
    When the host runs admit with "measured specimens"
    Then admit exits with 3 and the diagnostic "ADMIT_UNEXPECTED_ERROR"

    Examples:
      | failure                            |
      | an unnamed error                   |
      | a code with a tail                 |
      | a code with a head                 |
      | a code without a name              |
      | a thrown string                    |
      | a plain object with a code message |

  Scenario Outline: Invocations of the wrong shape are refused: <shape>
    When the host runs admit with "<shape>"
    Then admit prints its usage before the issuer

    Examples:
      | shape                                    |
      | seven arguments                          |
      | nine arguments                           |
      | an empty argument                        |
      | the specimen form without a specimen     |
      | the specimen form with an empty specimen |
      | the specimen form with two specimens     |
      | two arguments of another form            |
      | the proof form alone                     |
      | the proof form with one input            |
      | the proof form with six inputs           |
      | the proof form with an output and one more |
      | the proof form with an empty input       |
      | the next form alone                      |
      | the next form with four inputs           |
      | the next form with six inputs            |
      | the next form with an empty input        |
      | six arguments of another form            |

  Scenario: admit next hands the validated next folder and paths to the next issuer and prints its receipt
    When the host runs admit next with "a valid next folder"
    Then admit asked the next issuer for "delivery-p2" alone and prints its receipt

  Scenario Outline: Every refusal of the next form before the issuer is named: <change>
    When the host runs admit next with "<change>"
    Then admit refuses with "ADMIT_FOLDER_INVALID" before the issuer

    Examples:
      | change                               |
      | a relative next folder               |
      | a non-normalized next folder         |
      | an absent next folder                |
      | a next folder inside a checkout      |
      | a next folder linked into a checkout |
      | a next folder with an invalid name   |

  Scenario: A refusal of the next issuer keeps its name
    Given the issuer refuses with "ADMIT_PREVIOUS_RECEIPT_MISMATCH"
    When the host runs admit next with "a valid next folder"
    Then admit exits with 2 and the diagnostic "ADMIT_PREVIOUS_RECEIPT_MISMATCH"

  Scenario: An unexpected failure of the next issuer attests nothing
    Given the issuer fails with "an unnamed error"
    When the host runs admit next with "a valid next folder"
    Then admit exits with 3 and the diagnostic "ADMIT_UNEXPECTED_ERROR"

  Scenario: The production next issuer refuses an invalid worktree by name, and writes nothing
    When the host runs admit next with the production issuers on an invalid worktree
    Then admit exits with 2, says "ADMIT_WORKTREE_INVALID" and prints nothing

  Scenario: admit specimen asks the issuer of the specimen receipt for that specimen alone, and prints its receipt
    When the host runs admit with "the specimen form"
    Then admit asked the specimen issuer for "build-anchor" alone and prints its receipt

  Scenario: The production specimen issuer refuses a launcher that is not a git checkout by name, and writes nothing
    When the host runs admit specimen "build-anchor" with the production issuers on a launcher that is not a git checkout
    Then admit exits with 2, says "ADMIT_SPECIMENS_UNCOMMITTED" and prints nothing

  Scenario: A refusal of the specimen issuer keeps its name
    Given the issuer refuses with "ADMIT_SPECIMEN_NOT_BUILD"
    When the host runs admit with "the specimen form"
    Then admit exits with 2 and the diagnostic "ADMIT_SPECIMEN_NOT_BUILD"

  Scenario: An unexpected failure of the specimen issuer attests nothing
    Given the issuer fails with "an unnamed error"
    When the host runs admit with "the specimen form"
    Then admit exits with 3 and the diagnostic "ADMIT_UNEXPECTED_ERROR"

  Scenario: The admit entry only hands the process to runAdmit
    When the admit entry runs without arguments
    Then the admit entry printed its usage and set the exit code 2
