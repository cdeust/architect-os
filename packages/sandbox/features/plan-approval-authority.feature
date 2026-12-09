Feature: The issuer records the approval of a Plan in the host authority directory, and is its only reader
  `plan approve` hands the decision the operator typed to the issuer module, which writes it in the authority
  directory, `approval.<approval_sha256>.json`, version 2 alone, 0600, never over another; `plan materialize`,
  `admit` and `admit -- proof` read it there by the same module, under the digest they re-derive from the three
  sources, and create nothing (journal, §172). The reader holds the authority to the floor of the writer, by the same
  check: a path in one spelling only (absolute, normalized, without a final slash), that is its own real place as the
  system resolves it (links followed, the case of the disk), apart from the checkout of the launcher and from the
  worktree the act judges (neither inside one nor an ancestor of one), judged by the identity of each directory (device
  and inode), never by a string: a macOS firmlink gives one directory two real paths. Whether the directory exists or
  not, nothing is created in its place. Played on the real file system of the scenario.

  Scenario: The approval typed at the terminal is recorded once, private, under its digest, and read back as recorded
    Given a host authority directory for the approval of a Plan
    When the host records the approval of the Plan
    Then the authority directory holds the approval alone, private, under the name of its digest
    And the approval read for its digest is the one recorded

  Scenario: The authority the writer creates is private whatever the file mode mask of the host
    Given a host authority directory for the approval of a Plan
    And the file mode mask of the host lets others read what it creates
    When the host records the approval of the Plan
    Then the authority directory holds the approval alone, private, under the name of its digest

  Scenario: A second approval of the same Plan is refused by name, and the first is left intact
    Given a host authority directory for the approval of a Plan
    When the host records the approval of the Plan
    And the host records the approval of the Plan again
    Then recording the approval is refused with "ADMIT_APPROVAL_EXISTS" and the first approval is unchanged

  Scenario Outline: Recording an approval is refused by name and records nothing: <change>
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "<change>"
    When the host records the approval of the Plan
    Then recording the approval is refused with "<code>" and the authority holds no approval

    Examples:
      | change                                                         | code                        |
      | a version 1 decision                                           | ADMIT_APPROVAL_INVALID      |
      | a decision with a field more                                   | ADMIT_APPROVAL_INVALID      |
      | a rejected decision                                            | ADMIT_APPROVAL_INVALID      |
      | an authority readable by others                                | ADMIT_AUTHORITY_UNSAFE      |
      | an authority inside the launcher checkout                      | ADMIT_AUTHORITY_UNSAFE      |
      | an authority reached through a link into the launcher checkout | ADMIT_AUTHORITY_UNSAFE      |
      | an authority closed to writing                                 | ADMIT_AUTHORITY_UNSAFE      |
      | an authority whose parent is a file                            | ADMIT_AUTHORITY_UNSAFE      |
      | a failed link                                                  | ADMIT_APPROVAL_WRITE_FAILED |
      | a name of the authority replaced by a link while it is created | ADMIT_AUTHORITY_UNSAFE      |

  Scenario Outline: A writer refused after it created names of the authority leaves none of them behind: <change>
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "<change>"
    When the host records the approval of the Plan
    Then recording the approval is refused with "ADMIT_AUTHORITY_UNSAFE" and nothing is created anywhere
    And the refusal names nothing left behind

    Examples:
      | change                                                        |
      | an authority created for another owner                        |
      | a name of the authority that cannot be created midway         |
      | a created name of the authority moved away before the refusal |

  Scenario: A created name replaced before the refusal is left where it is, and named with the created names above it
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "a created name of the authority replaced by another directory before the refusal"
    When the host records the approval of the Plan
    Then recording the approval is refused with "ADMIT_AUTHORITY_UNSAFE", the replacing directory is left in place, and the refusal names it and each created name above it

  Scenario: The identity of a place keeps an inode number above 2^53 whole
    Given a host authority directory for the approval of a Plan
    And the file system gives the authority an inode number above 2^53
    Then the identity of the authority names that inode number whole

  Scenario Outline: An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: <change>
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "<change>"
    When the host records the approval of the Plan
    Then recording the approval is refused with "ADMIT_AUTHORITY_UNSAFE" and nothing is created anywhere

    Examples:
      | change                                                                                               |
      | a relative authority                                                                                 |
      | an authority named with a dot segment                                                                |
      | an authority named with a double slash                                                               |
      | an authority named with a final slash                                                                |
      | an authority named through a link, then back by a dot-dot into the launcher checkout                 |
      | an authority under a linked parent                                                                   |
      | an authority that is the parent of the launcher checkout                                             |
      | an authority that is the grandparent of the launcher checkout                                        |
      | an authority inside a launcher checkout of the scenario, named by its second spelling                |
      | an authority that is the parent of a launcher checkout of the scenario, named by its second spelling |
      | a host with no user identity                                                                         |

  Scenario: An authority still to be created is recorded beside a launcher checkout, whatever ancestor they share
    Given a host authority directory for the approval of a Plan
    And a launcher checkout of the scenario beside the authority, whose nearest present ancestor holds both
    When the host records the approval of the Plan
    Then the authority directory holds the approval alone, private, under the name of its digest

  Scenario Outline: An authority in another spelling is refused before the file system is asked anything: <change>
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "<change>"
    And the file system counts what the writer asks of it
    When the host records the approval of the Plan
    Then recording the approval is refused with "ADMIT_AUTHORITY_UNSAFE" and the file system was asked nothing

    Examples:
      | change                                                                               |
      | a relative authority                                                                 |
      | an authority named with a dot segment                                                |
      | an authority named with a double slash                                               |
      | an authority named with a final slash                                                |
      | an authority named through a link, then back by a dot-dot into the launcher checkout |

  Scenario: An authority named by a case variant of the launcher checkout is judged where the disk puts it
    Given a host authority directory for the approval of a Plan
    And the authority is named by a case variant of a launcher checkout of the scenario
    When the host records the approval of the Plan
    Then where the file system folds case the recording is refused with "ADMIT_AUTHORITY_UNSAFE" and nothing is created in the checkout, and where it keeps case the approval is recorded at its own real place, apart from the checkout

  Scenario: An approval a session left in its worktree is never read through a case variant of that worktree
    Given a host authority directory for the approval of a Plan
    And a session left the approval of the Plan in an authority of its worktree, named by a case variant of the worktree
    When the host reads the approval of the Plan
    Then where the file system folds case the reading is refused with "ADMIT_AUTHORITY_UNSAFE", and where it keeps case with "ADMIT_NOT_APPROVED"; never is the approval of the session read

  Scenario Outline: Reading an approval is refused by name and creates nothing: <change>
    Given a host authority directory for the approval of a Plan
    And the host records the approval of the Plan
    And the authority is changed by "<change>"
    When the host reads the approval of the Plan
    Then reading the approval is refused with "<code>" and the authority is as the change left it

    Examples:
      | change                                                                                               | code                           |
      | an absent authority directory                                                                        | ADMIT_NOT_APPROVED             |
      | no approval for this digest                                                                          | ADMIT_NOT_APPROVED             |
      | a digest that is not one                                                                             | ADMIT_NOT_APPROVED             |
      | a digest with a byte before                                                                          | ADMIT_NOT_APPROVED             |
      | a digest with a byte after                                                                           | ADMIT_NOT_APPROVED             |
      | a relative authority                                                                                 | ADMIT_AUTHORITY_UNSAFE         |
      | a relative authority, the launcher outside the working directory                                     | ADMIT_AUTHORITY_UNSAFE         |
      | an authority that is a file                                                                          | ADMIT_AUTHORITY_UNSAFE         |
      | an authority readable by others                                                                      | ADMIT_AUTHORITY_UNSAFE         |
      | an authority of another owner                                                                        | ADMIT_AUTHORITY_UNSAFE         |
      | no user identity                                                                                     | ADMIT_AUTHORITY_UNSAFE         |
      | an authority under a linked parent                                                                   | ADMIT_AUTHORITY_UNSAFE         |
      | an authority inside the launcher checkout                                                            | ADMIT_AUTHORITY_UNSAFE         |
      | a launcher reached through a link, the authority inside its checkout                                 | ADMIT_AUTHORITY_UNSAFE         |
      | an authority reached through a link into the launcher checkout                                       | ADMIT_AUTHORITY_UNSAFE         |
      | an approval that is a link                                                                           | ADMIT_APPROVAL_INVALID         |
      | an approval readable by others                                                                       | ADMIT_APPROVAL_INVALID         |
      | an approval with a second link                                                                       | ADMIT_APPROVAL_INVALID         |
      | an approval that is not JSON                                                                         | ADMIT_APPROVAL_INVALID         |
      | an approval that is a directory                                                                      | ADMIT_APPROVAL_INVALID         |
      | an approval with a field more                                                                        | ADMIT_APPROVAL_INVALID         |
      | a version 1 approval                                                                                 | ADMIT_APPROVAL_VERSION_REFUSED |
      | an approval under the name of another                                                                | ADMIT_APPROVAL_MISMATCH        |
      | an authority named with a dot segment                                                                | ADMIT_AUTHORITY_UNSAFE         |
      | an authority named with a final slash                                                                | ADMIT_AUTHORITY_UNSAFE         |
      | an authority named through a link, then back by a dot-dot into the launcher checkout                 | ADMIT_AUTHORITY_UNSAFE         |
      | an authority that is the parent of the worktree                                                      | ADMIT_AUTHORITY_UNSAFE         |
      | an authority that is the grandparent of the worktree                                                 | ADMIT_AUTHORITY_UNSAFE         |
      | an authority that is the parent of the launcher checkout                                             | ADMIT_AUTHORITY_UNSAFE         |
      | an authority that is the grandparent of the launcher checkout                                        | ADMIT_AUTHORITY_UNSAFE         |
      | a relative worktree                                                                                  | ADMIT_AUTHORITY_UNSAFE         |
      | an authority whose parent is a file                                                                  | ADMIT_AUTHORITY_UNSAFE         |
      | an authority inside the worktree, named by its second spelling                                       | ADMIT_AUTHORITY_UNSAFE         |
      | an authority that is the parent of the worktree, named by its second spelling                        | ADMIT_AUTHORITY_UNSAFE         |
      | an authority inside a launcher checkout of the scenario, named by its second spelling                | ADMIT_AUTHORITY_UNSAFE         |
      | an authority that is the parent of a launcher checkout of the scenario, named by its second spelling | ADMIT_AUTHORITY_UNSAFE         |
