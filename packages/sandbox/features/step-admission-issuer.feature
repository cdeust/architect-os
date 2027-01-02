Feature: The production issuer writes a Step admission receipt only for what it verified
  The issuer (journal, §125) attests the approved Plan, the bytes of the Step folder, the clean tree of the linked
  worktree, the launcher bytes, both independent reviews and a specimen proof for every role. It writes one new private
  file in the host authority directory, never another, and Step revalidates it. The specimen proof is derived from the
  committed replays of the launcher that the specimen check holds, and the operator's file must agree with it (journal,
  §140). The same issuer writes the narrow receipt of the build specimen, which only that replay accepts. It also gives
  that derived proof to read, by the derivation of the receipt, sealing nothing and asking for no authority directory
  (journal, §151): read, saved and declared, it is the operator's file the issuer accepts, until the derived proof
  differs from it.

  Scenario: The issued receipt is private, new, and admitted by the Step authority reader and checker
    Given an approved Step folder for a clean linked worktree with measured specimens
    When the host issues the Step admission receipt
    Then the receipt is a private file named for its Step and approved digest in a private authority directory
    And the Step authority reads the issued receipt and admits the exact subject
    And the receipt carries the proof derived from the held replays of the launcher

  Scenario: A grounded Plan admits the same clean commit, tree and target bytes
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the Plan was approved with grounding for "this worktree and target"
    When the host reads the specimen proof of the Step
    And the operator declares the proof read, saved as JSON and read back
    And the host issues the Step admission receipt
    Then the Step authority reads the issued receipt and admits the exact subject

  Scenario Outline: Grounding for <binding> stops proof and issuance before specimen derivation
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the Plan was approved with grounding for "<binding>"
    And the issuance is changed by "uncommitted specimens"
    When the host reads the specimen proof of the Step
    Then the proof is refused with "ADMIT_GROUNDING_MISMATCH", no proof is given and nothing is created in the authority directory
    When the host issues the Step admission receipt
    Then the issuer refuses with "ADMIT_GROUNDING_MISMATCH" and writes no receipt

    Examples:
      | binding                |
      | another commit         |
      | another tree           |
      | different target bytes |

  Scenario Outline: Folder bytes that Step reads the same way are admitted: <variant>
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the approved folder is varied by "<variant>"
    When the host issues the Step admission receipt
    Then the Step authority reads the issued receipt and admits the exact subject

    Examples:
      | variant                                                      |
      | a brief that begins with a byte order mark                   |
      | file digests listed in reverse order                         |
      | an operator proof with its roles in another order            |
      | an operator proof with its keys in another order             |
      | an owed build specimen for another model beside the held one |
      | a Step that invents fresh inputs                             |
      | reviews by their drafters' provider                          |

  Scenario: The proof the issuer gives to read is the one it derives, in the form of the receipt, and reading it creates nothing in the authority directory
    Given an approved Step folder for a clean linked worktree with measured specimens
    When the host reads the specimen proof of the Step
    Then the proof read is the one the held replays of the launcher give, role by role, in the form of the receipt
    And the proof read holds only hashes, verdicts, the roles and models of the Step, and identifiers the specimens file of the launcher states
    And reading the proof read the approval in the authority directory and created nothing there

  Scenario: The proof read, saved and declared as the operator's file, is the one the issuer accepts and the receipt carries
    Given an approved Step folder for a clean linked worktree with measured specimens
    When the host reads the specimen proof of the Step
    And the operator declares the proof read, saved as JSON and read back
    And the host issues the Step admission receipt
    Then the Step authority reads the issued receipt and admits the exact subject
    And the receipt carries the proof derived from the held replays of the launcher

  Scenario Outline: The proof read follows the Step folder and the replays, as the receipt does: <variant>
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the approved folder is varied by "<variant>"
    When the host reads the specimen proof of the Step
    Then the proof read is the one the held replays of the launcher give, role by role, in the form of the receipt

    Examples:
      | variant                                                      |
      | a Step that invents fresh inputs                             |
      | an owed build specimen for another model beside the held one |
      | a brief that begins with a byte order mark                   |

  Scenario Outline: The proof read does not depend on the file the operator declares: <change>
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "<change>"
    When the host reads the specimen proof of the Step
    Then the proof read is the one the held replays of the launcher give, role by role, in the form of the receipt

    Examples:
      | change                   |
      | no specimens             |
      | an empty specimen list   |
      | a missing build specimen |
      | a failed replay          |

  Scenario: A proof read before a second specimen was held for the build role is refused as the operator's file
    Given an approved Step folder for a clean linked worktree with measured specimens
    When the host reads the specimen proof of the Step
    And the operator declares the proof read, saved as JSON and read back
    And the issuance is changed by "a second build specimen held for the build model"
    And the host issues the Step admission receipt
    Then the issuer refuses with "ADMIT_SPECIMENS_DISAGREE" and writes no receipt

  Scenario Outline: The proof is no admission: what only the sealed receipt or the authority directory refuses is not judged: <change>
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "<change>"
    When the host reads the specimen proof of the Step
    Then the proof read is the one the held replays of the launcher give, role by role, in the form of the receipt
    And reading the proof read the approval in the authority directory and created nothing there

    Examples:
      | change                                |
      | a Plan digest other than the manifest |
      | an approval of another manifest       |
      | a Define review by one model          |
      | a Plan bound to another Define        |
      | an authority closed to writing        |
      | a retired build specimen beside the held one |

  Scenario Outline: Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: <change>
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "<change>"
    When the host reads the specimen proof of the Step
    Then the proof is refused with "<code>", no proof is given and nothing is created in the authority directory

    Examples:
      | change                                                         | code                           |
      | no approval in the authority                                   | ADMIT_NOT_APPROVED             |
      | an absent authority directory                                  | ADMIT_NOT_APPROVED             |
      | a version 1 approval in the Plan                               | ADMIT_APPROVAL_VERSION_REFUSED |
      | a version 1 approval in the authority                          | ADMIT_APPROVAL_VERSION_REFUSED |
      | an approval of another document in the authority               | ADMIT_APPROVAL_MISMATCH        |
      | a relative authority                                           | ADMIT_AUTHORITY_UNSAFE         |
      | an authority of another owner                                  | ADMIT_AUTHORITY_UNSAFE         |
      | no user identity                                               | ADMIT_AUTHORITY_UNSAFE         |
      | an authority inside the worktree                               | ADMIT_AUTHORITY_UNSAFE         |
      | an authority reached through a link into the worktree          | ADMIT_AUTHORITY_UNSAFE         |
      | a worktree named through a link, the authority inside it       | ADMIT_AUTHORITY_UNSAFE         |
      | a forged results line                                          | ADMIT_SPECIMENS_REFUSED        |
      | evidence with one changed byte                                 | ADMIT_SPECIMENS_REFUSED        |
      | an unreadable results file                                     | ADMIT_SPECIMENS_REFUSED        |
      | a replay line relabelled for the model of the build role       | ADMIT_SPECIMENS_REFUSED        |
      | a launcher without the policy a CI review specimen binds       | ADMIT_SPECIMENS_REFUSED        |
      | a stale prompt hash                                            | ADMIT_SPECIMENS_NOT_HELD       |
      | replays held only for another model than the build role        | ADMIT_SPECIMENS_NOT_HELD       |
      | an owed build specimen for the build model beside the held one | ADMIT_SPECIMENS_NOT_HELD       |
      | a build model no specimen names                                | ADMIT_SPECIMENS_NOT_HELD       |
      | a held build specimen retired                                  | ADMIT_SPECIMENS_NOT_HELD       |
      | a review by dimension                                          | ADMIT_SPECIMENS_NOT_HELD       |
      | an OpenAI build                                                | ADMIT_SPECIMENS_NOT_HELD       |
      | an OpenAI build whose model a held build specimen names        | ADMIT_SPECIMENS_NOT_HELD       |
      | uncommitted specimens                                          | ADMIT_SPECIMENS_UNCOMMITTED    |
      | specimens the commit does not give as files                    | ADMIT_SPECIMENS_REFUSED        |
      | a held review specimen without criteria                        | ADMIT_SPECIMENS_REQUIRED       |
      | a folder of another name                                       | ADMIT_FOLDER_INVALID           |
      | a Step name Step refuses                                       | ADMIT_FOLDER_INVALID           |
      | a relative folder                                              | ADMIT_FOLDER_INVALID           |
      | a changed brief                                                | ADMIT_INPUTS_MISMATCH          |
      | a missing brief                                                | ADMIT_STEP_REFUSED             |
      | a brief that is a directory                                    | ADMIT_STEP_REFUSED             |
      | a brief that is a named pipe                                   | ADMIT_STEP_REFUSED             |
      | a brief that is not UTF-8                                      | ADMIT_STEP_REFUSED             |
      | a missing step file                                            | ADMIT_STEP_REFUSED             |
      | a step file refused by its schema                              | ADMIT_STEP_REFUSED             |
      | a missing scout question                                       | ADMIT_STEP_REFUSED             |
      | an approved file the folder lacks                              | ADMIT_INPUTS_MISMATCH          |
      | a folder file the manifest omits                               | ADMIT_INPUTS_MISMATCH          |
      | a changed plan document                                        | ADMIT_PLAN_DOCUMENT_MISMATCH   |
      | a missing plan document                                        | ADMIT_PLAN_DOCUMENT_MISMATCH   |
      | a blank brief                                                  | ADMIT_STEP_REFUSED             |
      | a blank scout question                                         | ADMIT_STEP_REFUSED             |
      | a correctness review on the Anthropic builder                  | ADMIT_STEP_REFUSED             |
      | a launcher inside the worktree                                 | ADMIT_LAUNCHER_INSIDE_WORKTREE |
      | a launcher whose place cannot be read                          | ADMIT_LAUNCHER_INSIDE_WORKTREE |
      | the main checkout                                              | ADMIT_WORKTREE_INVALID         |
      | a directory inside the worktree                                | ADMIT_WORKTREE_INVALID         |
      | a relative worktree                                            | ADMIT_WORKTREE_INVALID         |
      | a failing fingerprint                                          | ADMIT_WORKTREE_INVALID         |
      | a dirty worktree                                               | ADMIT_TREE_DIRTY               |
      | a missing launcher file                                        | ADMIT_LAUNCHER_UNREADABLE      |

  Scenario: The preflight of a Step policy holds on the launcher and the specimens the issuer would read
    Given an approved Step folder for a clean linked worktree with measured specimens
    When the host preflights the routes of the Step policy
    Then the preflight holds

  Scenario Outline: A refusal of the preflight of a Step policy is named as the issuer names it: <change>
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "<change>"
    When the host preflights the routes of the Step policy
    Then the preflight is refused as an admission refusal named "<code>"

    Examples:
      | change                  | code                      |
      | a missing launcher file | ADMIT_LAUNCHER_UNREADABLE |
      | a forged results line   | ADMIT_SPECIMENS_REFUSED   |

  Scenario: The production host reads the launcher Step reads and writes where Step looks
    Then the production admission host reads the launcher of this package and the Step authority directory

  Scenario: the local issuer selects a backend only for an admitted host
    Then the issuer rechecks the local host settings each time it selects a backend

  Scenario Outline: A receipt issued for one subject is refused for another: <change>
    Given an approved Step folder for a clean linked worktree with measured specimens
    When the host issues the Step admission receipt
    Then Step refuses the issued receipt for a subject with "<change>"

    Examples:
      | change           |
      | another brief    |
      | another tree     |
      | another launcher |
      | another worktree |
      | another question |

  Scenario: The issuer never overwrites a receipt
    Given an approved Step folder for a clean linked worktree with measured specimens
    When the host issues the Step admission receipt
    And the host issues the Step admission receipt again
    Then the second issuance is refused with "ADMIT_RECEIPT_EXISTS" and the first receipt is unchanged

  Scenario: Short writes still produce the whole receipt
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the authority file system accepts at most 7 bytes per write
    When the host issues the Step admission receipt
    Then the Step authority reads the issued receipt and admits the exact subject

  Scenario: A target inside the worktree named by a case variant of the worktree is refused where the disk puts it
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "a target file inside the worktree, named by a case variant of the worktree"
    When the host issues the Step admission receipt
    Then the issuer refuses with "ADMIT_TARGET_INSIDE_WORKTREE" where the file system folds case and with "ADMIT_TARGET_INVALID" where it keeps it, and writes no receipt

  Scenario Outline: Every refusal is named and writes nothing: <change>
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "<change>"
    When the host issues the Step admission receipt
    Then the issuer refuses with "<code>" and writes no receipt

    Examples:
      | change                                                         | code                           |
      | no specimens                                                   | ADMIT_SPECIMENS_REQUIRED       |
      | an empty specimen list                                         | ADMIT_SPECIMENS_REQUIRED       |
      | a missing build specimen                                       | ADMIT_SPECIMENS_DISAGREE       |
      | an extra specimen                                              | ADMIT_SPECIMENS_DISAGREE       |
      | a specimen for another prompt                                  | ADMIT_SPECIMENS_DISAGREE       |
      | a specimen for another model                                   | ADMIT_SPECIMENS_DISAGREE       |
      | a specimen for another provider                                | ADMIT_SPECIMENS_DISAGREE       |
      | a failed replay                                                | ADMIT_SPECIMENS_DISAGREE       |
      | a review specimen without criteria                             | ADMIT_SPECIMENS_DISAGREE       |
      | a duplicated role in place of another                          | ADMIT_SPECIMENS_DISAGREE       |
      | a forged results line                                          | ADMIT_SPECIMENS_REFUSED        |
      | evidence with one changed byte                                 | ADMIT_SPECIMENS_REFUSED        |
      | an unreadable results file                                     | ADMIT_SPECIMENS_REFUSED        |
      | a replay line relabelled for the model of the build role       | ADMIT_SPECIMENS_REFUSED        |
      | a stale prompt hash                                            | ADMIT_SPECIMENS_NOT_HELD       |
      | replays held only for another model than the build role        | ADMIT_SPECIMENS_NOT_HELD       |
      | an owed build specimen for the build model beside the held one | ADMIT_SPECIMENS_NOT_HELD       |
      | a build model no specimen names                                | ADMIT_SPECIMENS_NOT_HELD       |
      | a review by dimension                                          | ADMIT_SPECIMENS_NOT_HELD       |
      | an OpenAI build                                                | ADMIT_SPECIMENS_NOT_HELD       |
      | an OpenAI build whose model a held build specimen names        | ADMIT_SPECIMENS_NOT_HELD       |
      | uncommitted specimens                                          | ADMIT_SPECIMENS_UNCOMMITTED    |
      | specimens the commit does not give as files                    | ADMIT_SPECIMENS_REFUSED        |
      | a held review specimen without criteria                        | ADMIT_SPECIMENS_REQUIRED       |
      | a folder of another name                                       | ADMIT_FOLDER_INVALID           |
      | a Step name Step refuses                                       | ADMIT_FOLDER_INVALID           |
      | a relative folder                                              | ADMIT_FOLDER_INVALID           |
      | a changed brief                                                | ADMIT_INPUTS_MISMATCH          |
      | a missing brief                                                | ADMIT_STEP_REFUSED             |
      | a brief that is a directory                                    | ADMIT_STEP_REFUSED             |
      | a brief that is a named pipe                                   | ADMIT_STEP_REFUSED             |
      | a brief that is not UTF-8                                      | ADMIT_STEP_REFUSED             |
      | a missing step file                                            | ADMIT_STEP_REFUSED             |
      | a step file refused by its schema                              | ADMIT_STEP_REFUSED             |
      | a missing scout question                                       | ADMIT_STEP_REFUSED             |
      | an approved file the folder lacks                              | ADMIT_INPUTS_MISMATCH          |
      | a folder file the manifest omits                               | ADMIT_INPUTS_MISMATCH          |
      | a changed plan document                                        | ADMIT_PLAN_DOCUMENT_MISMATCH   |
      | a missing plan document                                        | ADMIT_PLAN_DOCUMENT_MISMATCH   |
      | a blank brief                                                  | ADMIT_STEP_REFUSED             |
      | a blank scout question                                         | ADMIT_STEP_REFUSED             |
      | a correctness review on the Anthropic builder                  | ADMIT_STEP_REFUSED             |
      | a launcher inside the worktree                                 | ADMIT_LAUNCHER_INSIDE_WORKTREE |
      | a launcher whose place cannot be read                          | ADMIT_LAUNCHER_INSIDE_WORKTREE |
      | the main checkout                                              | ADMIT_WORKTREE_INVALID         |
      | a directory inside the worktree                                | ADMIT_WORKTREE_INVALID         |
      | a relative worktree                                            | ADMIT_WORKTREE_INVALID         |
      | a failing fingerprint                                          | ADMIT_WORKTREE_INVALID         |
      | a dirty worktree                                               | ADMIT_TREE_DIRTY               |
      | a missing launcher file                                        | ADMIT_LAUNCHER_UNREADABLE      |
      | a Plan digest other than the manifest                          | ADMIT_EVIDENCE_MISMATCH        |
      | a Define digest that is not a digest                           | ADMIT_EVIDENCE_MISMATCH        |
      | an approval of another manifest                                | ADMIT_EVIDENCE_MISMATCH        |
      | a Define review by one model                                   | ADMIT_EVIDENCE_MISMATCH        |
      | a Plan review by one model                                     | ADMIT_EVIDENCE_MISMATCH        |
      | a Plan bound to another Define                                 | ADMIT_EVIDENCE_MISMATCH        |
      | no approval in the authority                                   | ADMIT_NOT_APPROVED             |
      | an absent authority directory                                  | ADMIT_NOT_APPROVED             |
      | a version 1 approval in the Plan                               | ADMIT_APPROVAL_VERSION_REFUSED |
      | a version 1 approval in the authority                          | ADMIT_APPROVAL_VERSION_REFUSED |
      | an approval of another document in the authority               | ADMIT_APPROVAL_MISMATCH        |
      | a shared authority directory                                   | ADMIT_AUTHORITY_UNSAFE         |
      | an authority inside the worktree                               | ADMIT_AUTHORITY_UNSAFE         |
      | an authority reached through a link into the worktree          | ADMIT_AUTHORITY_UNSAFE         |
      | a worktree named through a link, the authority inside it       | ADMIT_AUTHORITY_UNSAFE         |
      | a relative authority                                           | ADMIT_AUTHORITY_UNSAFE         |
      | an authority that is a file                                    | ADMIT_AUTHORITY_UNSAFE         |
      | an authority that is a link                                    | ADMIT_AUTHORITY_UNSAFE         |
      | an authority under a linked parent                             | ADMIT_AUTHORITY_UNSAFE         |
      | an authority of another owner                                  | ADMIT_AUTHORITY_UNSAFE         |
      | no user identity                                               | ADMIT_AUTHORITY_UNSAFE         |
      | an authority closed to writing                                 | ADMIT_AUTHORITY_UNSAFE         |
      | a failed write                                                 | ADMIT_RECEIPT_WRITE_FAILED     |
      | a failed write and a failed cleanup                            | ADMIT_RECEIPT_WRITE_FAILED     |
      | a failed link                                                  | ADMIT_RECEIPT_WRITE_FAILED     |
      | a temporary name that outlives its link                        | ADMIT_RECEIPT_WRITE_FAILED     |
      | a relative target path                                         | ADMIT_TARGET_INVALID           |
      | a missing target file                                          | ADMIT_TARGET_INVALID           |
      | a target file that is not JSON                                 | ADMIT_TARGET_INVALID           |
      | a host target declaring a gate                                 | ADMIT_TARGET_INVALID           |
      | a target file inside the worktree                              | ADMIT_TARGET_INSIDE_WORKTREE   |
      | a target symlink pointing inside the worktree                  | ADMIT_TARGET_INSIDE_WORKTREE   |
      | a target requiring a check absent from the Step                | ADMIT_TARGET_CHECKS_MISSING    |
      | a target path that is a directory                              | ADMIT_TARGET_INVALID           |
      | a target file with invalid UTF-8                               | ADMIT_TARGET_INVALID           |
      | a target file with the launcher target bytes at another path   | ADMIT_TARGET_INVALID           |
      | the launcher target modified on disk                           | ADMIT_TARGET_INVALID           |
      | a target requiring two checks when the Step declares only one  | ADMIT_TARGET_CHECKS_MISSING    |
      | a target declaring another command for a check of the Step     | ADMIT_TARGET_CHECK_CHANGED     |
      | a target declaring another limit for a check of the Step       | ADMIT_TARGET_CHECK_CHANGED     |

  Scenario: The launcher's own committed target description may declare a gate
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "the launcher's own committed target with a gate"
    When the host issues the Step admission receipt
    Then the Step authority reads the issued receipt and admits the exact subject

  Scenario: The issuer accepts a target whose required checks are all declared by the Step
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "a target requiring a check declared by the Step"
    When the host issues the Step admission receipt
    Then the Step authority reads the issued receipt and admits the exact subject

  Scenario: The issuer accepts a target that declares the very command and limit of the check the Step plays
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "a target declaring the command and limit the Step plays"
    When the host issues the Step admission receipt
    Then the Step authority reads the issued receipt and admits the exact subject

  Scenario Outline: The production admission host reads the launcher's committed target only when disk and HEAD agree: <state>
    Then the production admission host launcherTarget for "<state>" is "<result>"

    Examples:
      | state                   | result  |
      | committed and unchanged | present |
      | modified on disk        | absent  |
      | replaced by a symlink   | absent  |
      | untracked on disk       | absent  |
      | missing on disk         | absent  |

  Scenario Outline: The specimens of a launcher checkout count as committed only when git sees nothing else: <state>
    Given a launcher checkout whose specimens are committed
    When the launcher checkout has "<state>"
    Then its specimens are committed: "<committed>"

    Examples:
      | state                                        | committed |
      | nothing else                                 | yes       |
      | a changed results line                       | no        |
      | an untracked evidence file                   | no        |
      | an ignored evidence file                     | no        |
      | a staged results line                        | no        |
      | a changed file outside the specimens         | yes       |
      | a changed launcher file beside the specimens | yes       |
      | no repository                                | no        |
      | a results line hidden by assume-unchanged    | yes       |
      | a changed submodule under the specimens      | yes       |
      | an untracked repository under the specimens  | no        |

  Scenario: Asking whether the specimens are committed does not rewrite the index of the launcher checkout
    Given a launcher checkout whose specimens are committed
    When the launcher checkout has "a results file touched, its bytes kept"
    Then its specimens are committed: "yes"
    And the question left the index of the launcher checkout byte for byte

  Scenario Outline: Admission reads the specimens of a launcher checkout from its commit, never from its disk: <state>
    Given a launcher checkout whose specimens are committed
    When the launcher checkout has "<state>"
    Then admission reads "<read>" as its committed results

    Examples:
      | state                                                        | read                    |
      | nothing else                                                 | the committed text      |
      | a changed results line                                       | the committed text      |
      | a results line hidden by assume-unchanged                    | the committed text      |
      | a results line hidden by skip-worktree                       | the committed text      |
      | an executable results file                                   | the committed text      |
      | a results file of 4 MiB                                      | the committed text      |
      | a results file of 4 MiB and one byte                         | specimens/results.jsonl |
      | a results file that is not UTF-8                             | nothing                 |
      | a results file committed as a link outside                   | specimens/results.jsonl |
      | a link committed beside the specimens                        | the committed text      |
      | a specimens folder committed as a link to an excluded folder | specimens               |
      | a submodule under the specimens                              | specimens/sub           |
      | no repository                                                | nothing                 |

  Scenario: Admission reads the committed evidence by name, and an input or a file the commit lacks is refused
    Given a launcher checkout whose specimens are committed
    Then admission reads the committed evidence, nothing for an absent one, and refuses an absent input

  Scenario: A native build receipt includes every approved launcher byte
    Given an approved Step folder for a clean linked worktree with measured specimens
    Then the issuer selects the private backend only for native roles and seals the native build assets

  Scenario: A Responses grant cannot be selected by a subscription client
    Given an approved Step folder for a clean linked worktree with measured specimens
    Then only the hosted issuer seals a Responses build replay for the exact driver

  Scenario: The receipt of the build specimen is private, new, and accepted by the replay of that specimen alone
    Given an approved Step folder for a clean linked worktree with measured specimens
    When the host issues the specimen admission receipt for "build-anchor"
    Then the specimen receipt is a private file named for "build-anchor" and its approved digest
    And the replay of "build-anchor" accepts the issued specimen receipt
    And Step refuses the issued specimen receipt with "STEP_ADMISSION_SPECIMEN_KIND"

  Scenario: The receipt of a build specimen with a change binds the change
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "a build specimen with a change"
    When the host issues the specimen admission receipt for "build-anchor"
    Then the replay of "build-anchor" accepts the issued specimen receipt

  Scenario: The replay dependencies read the issued specimen receipt from the host authority directory
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the authority of the issuance is the one of a scenario home
    When the host issues the specimen admission receipt for "build-anchor"
    Then the replay dependencies of this launcher admit "build-anchor" with the issued receipt as their specimen evidence

  Scenario: The issuer never overwrites a specimen receipt
    Given an approved Step folder for a clean linked worktree with measured specimens
    When the host issues the specimen admission receipt for "build-anchor"
    And the host issues the specimen admission receipt for "build-anchor" again
    Then the second issuance is refused with "ADMIT_RECEIPT_EXISTS" and the first receipt is unchanged

  Scenario Outline: Every refusal of the specimen issuer is named and writes nothing: <change>
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "<change>"
    When the host issues the specimen admission receipt for "<specimen>"
    Then the issuer refuses with "<code>" and writes no receipt

    Examples:
      | change                                      | specimen      | code                        |
      | nothing                                     | other-anchor  | ADMIT_SPECIMEN_UNKNOWN      |
      | nothing                                     | scout-anchor  | ADMIT_SPECIMEN_NOT_BUILD    |
      | nothing                                     | review-anchor | ADMIT_SPECIMEN_NOT_BUILD    |
      | nothing                                     | fresh-anchor  | ADMIT_SPECIMEN_NOT_BUILD    |
      | specimens the commit does not give as files | build-anchor  | ADMIT_SPECIMENS_REFUSED     |
      | an unreadable specimens file                | build-anchor  | ADMIT_SPECIMEN_UNKNOWN      |
      | a specimens file refused by its schema      | build-anchor  | ADMIT_SPECIMEN_UNKNOWN      |
      | uncommitted specimens                       | build-anchor  | ADMIT_SPECIMENS_UNCOMMITTED |
      | a missing brief of the build specimen       | build-anchor  | ADMIT_LAUNCHER_UNREADABLE   |
      | a missing change of the build specimen      | build-anchor  | ADMIT_LAUNCHER_UNREADABLE   |
      | a missing build prompt                      | build-anchor  | ADMIT_LAUNCHER_UNREADABLE   |
      | a shared authority directory                | build-anchor  | ADMIT_AUTHORITY_UNSAFE      |
      | an authority inside the launcher checkout   | build-anchor  | ADMIT_AUTHORITY_UNSAFE      |
      | a failed link                               | build-anchor  | ADMIT_RECEIPT_WRITE_FAILED  |

  Scenario: Admission and Step bind the exact target skill bytes approved in the Plan
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the admission uses the "approved" target policy
    When the host issues the Step admission receipt
    Then the Step authority reads the issued receipt and admits the exact subject
    And the Step checks the admitted policy again before presenting the Build data

  Scenario Outline: Approval does not travel to another policy
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the admission uses the "<case>" target policy
    When the host issues the Step admission receipt
    Then the issuer refuses with "ADMIT_POLICY_CHANGED" and writes no receipt

    Examples:
      | case               |
      | legacy             |
      | new revision       |
      | reformatted target |
      | undeclared         |

  Scenario: The independent target specifies the exact commands for mapped checks
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "a mapped check with its command"
    When the host issues the Step admission receipt
    Then the Step authority reads the issued receipt and admits the exact subject

  Scenario: A name alone cannot authorize an acceptance check
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "a mapped check with its name only"
    When the host issues the Step admission receipt
    Then the issuer refuses with "ADMIT_TARGET_CHECK_CHANGED" and writes no receipt
