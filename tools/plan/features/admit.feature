Feature: npm run admit issues the Step admission receipt only for an approved, independently reviewed Plan
  The issuing entry (journal, §125) re-derives the manifest from the three sources, requires a reviewed Plan, the
  approval the operator must have typed on that exact preview, computed from the sources and never read here nor taken
  from a path of the caller (journal, §172), and a specimen proof, keeps the Step folder outside every checkout, then
  hands the evidence to the issuer of the sandbox package, which alone reads the approval in the host authority
  directory once per verification, apart from the worktree it judges, and verifies the folder, the tree, the launcher and the specimens
  before writing a receipt. The proof form (journal, §151) takes the same inputs without the operator's
  specimens file, goes through the same refusals, and prints the proof the issuer derives, which is that file: it asks
  the issuer for no receipt. The auto form (§242) hands this proof back to the issuer in memory.

  Background:
    Given a recorded delivery Plan input
    And the recorded proposal carries independent Define and Plan reviews
    When I prepare the Plan once
    And the operator records an approval of the preview
    And I materialize the Plan

  Scenario: The auto form reaches the issuer once, and an old selection of summaries never reaches it
    Then the auto form issues one receipt and an old selection of summaries is refused before the proof

  Scenario Outline: Every refusal before the issuer is named: <change>
    When the host runs admit with "<change>"
    Then admit refuses with "<code>" before the issuer

    Examples:
      | change                          | code                         |
      | an invalid Define               | ADMIT_INPUT_INVALID          |
      | a missing policy                | ADMIT_INPUT_INVALID          |
      | an unreviewed proposal          | ADMIT_REVIEWED_PLAN_REQUIRED |
      | the path of a decision file     | ADMIT_DECISION_ARGUMENT_REFUSED |
      | no specimens                    | ADMIT_SPECIMENS_REQUIRED     |
      | specimens that are not JSON     | ADMIT_SPECIMENS_REQUIRED     |
      | a relative folder               | ADMIT_FOLDER_INVALID         |
      | a folder of another name        | ADMIT_FOLDER_INVALID         |
      | a non-normalized folder         | ADMIT_FOLDER_INVALID         |
      | an absent folder                | ADMIT_FOLDER_INVALID         |
      | a folder inside a checkout      | ADMIT_FOLDER_INVALID         |
      | a folder linked into a checkout | ADMIT_FOLDER_INVALID         |

  Scenario Outline: The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: <form> with <change>
    When the host runs <form> with "<change>"
    Then the issuer was asked once, with the approval computed from the sources of the preview, and the entry read no approval

    Examples:
      | form        | change                          |
      | admit       | no approval in the authority    |
      | admit       | an approval that is not JSON    |
      | admit       | an approval for another preview |
      | admit       | an approval of another document |
      | admit       | a rejected decision             |
      | admit       | a version 1 approval            |
      | admit proof | no approval in the authority    |
      | admit proof | an approval that is not JSON    |
      | admit proof | an approval for another preview |
      | admit proof | an approval of another document |
      | admit proof | a rejected decision             |
      | admit proof | a version 1 approval            |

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
      | the path of a decision file     | ADMIT_DECISION_ARGUMENT_REFUSED |
      | a relative folder               | ADMIT_FOLDER_INVALID         |
      | a folder of another name        | ADMIT_FOLDER_INVALID         |
      | a non-normalized folder         | ADMIT_FOLDER_INVALID         |
      | an absent folder                | ADMIT_FOLDER_INVALID         |
      | a folder inside a checkout      | ADMIT_FOLDER_INVALID         |
      | a folder linked into a checkout | ADMIT_FOLDER_INVALID         |

  Scenario: admission in memory passes the very proof derived to the same issuer, without reading a specimens file
    When the host runs admit auto with "specimens that are not JSON"
    Then the issuer received the same approved Step for proof and receipt, with that proof in memory
    And admit prints the issued receipt

  Scenario: a refusal of automatic proof is final, without an issuance or fallback to disk
    Given the issuer refuses with "ADMIT_SPECIMENS_NOT_HELD"
    When the host runs admit auto with "measured specimens"
    Then admit exits with 2 and the diagnostic "ADMIT_SPECIMENS_NOT_HELD"
    And only the proof was requested

  Scenario: automatic admission does not publish an intermediate proof when the final comparison refuses
    Given the comparison at issuance refuses the newly derived proof
    When the host runs admit auto with "measured specimens"
    Then the issuer received the same approved Step for proof and receipt, with that proof in memory
    And automatic admission reports only the refusal of the comparison

  Scenario Outline: admission in memory requires the same reviewed Plan and folder: <change>
    When the host runs admit auto with "<change>"
    Then admit refuses with "<code>" before the issuer

    Examples:
      | change                      | code                            |
      | an invalid Define           | ADMIT_INPUT_INVALID             |
      | an unreviewed proposal      | ADMIT_REVIEWED_PLAN_REQUIRED    |
      | a relative folder           | ADMIT_FOLDER_INVALID            |
      | the path of a decision file | ADMIT_DECISION_ARGUMENT_REFUSED |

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

  Scenario: The proof form of before §172 that kept the proof, a decision after the policy and the output ninth, is refused by name and keeps nothing
    When the host runs the proof form of before §172 that kept the proof in a private directory
    Then admit refuses with "ADMIT_DECISION_ARGUMENT_REFUSED" before the issuer
    And no file was kept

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

  Scenario: The ancestors that the access lists are read for are all the directories above the private one
    Then the sealed ancestors of a private directory are every directory above it, the nearest first, up to the root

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

  Scenario: A refusal of the writer of the authority keeps its name, then names each name it created and left behind
    Given the writer of the authority refuses with "ADMIT_AUTHORITY_UNSAFE", leaving two created names
    When the host runs admit with "measured specimens"
    Then admit exits with 2, the diagnostic "ADMIT_AUTHORITY_UNSAFE", then the two names left behind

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
      | six arguments                            |
      | nine arguments                           |
      | an empty argument                        |
      | the specimen form without a specimen     |
      | the specimen form with an empty specimen |
      | the specimen form with two specimens     |
      | two arguments of another form            |
      | four arguments of another form           |
      | the native specimen without a backend    |
      | the auto form with five inputs            |
      | the auto form with an empty target        |
      | the auto form with an output              |
      | the proof form alone                     |
      | the proof form with one input            |
      | the proof form with five inputs          |
      | the proof form with an output and one more |
      | the proof form with an empty output      |
      | nine arguments with the marker of the output |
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
    When the admit entry runs without arguments
    Then the admit entry printed its usage and set the exit code 2

  Scenario: The explicit native build specimen receipt names the exact model and backend
    When the host asks admit for a native specimen with model "gpt-6.3-astra" and backend "docker"
    Then admit issues the native specimen receipt with the declared model and backend

  Scenario: The native form cannot name an unknown backend
    When the host asks admit for a native specimen with model "gpt-6.3-astra" and backend "privileged"
    Then admit refuses an invalid native specimen route before issuance
