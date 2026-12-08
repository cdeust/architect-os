Feature: The issuer records the approval of a Plan in the host authority directory, and is its only reader
  `plan approve` hands the decision the operator typed to the issuer module, which writes it in the authority
  directory, `approval.<approval_sha256>.json`, version 2 alone, 0600, never over another; `plan materialize`,
  `admit` and `admit -- proof` read it there by the same module, under the digest they re-derive from the three
  sources, and create nothing (journal, §172). The reader holds the authority to the floor of the writer, by the same
  check: its real place, named directly or through a link, outside the real checkout of the launcher, whether the
  directory exists or not, and nothing created in its place. Played on the real file system of the scenario.

  Scenario: The approval typed at the terminal is recorded once, private, under its digest, and read back as recorded
    Given a host authority directory for the approval of a Plan
    When the host records the approval of the Plan
    Then the authority directory holds the approval alone, private, under the name of its digest
    And the approval read for its digest is the one recorded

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

  Scenario Outline: Reading an approval is refused by name and creates nothing: <change>
    Given a host authority directory for the approval of a Plan
    And the host records the approval of the Plan
    And the authority is changed by "<change>"
    When the host reads the approval of the Plan
    Then reading the approval is refused with "<code>" and the authority is as the change left it

    Examples:
      | change                                                               | code                           |
      | an absent authority directory                                        | ADMIT_NOT_APPROVED             |
      | no approval for this digest                                          | ADMIT_NOT_APPROVED             |
      | a digest that is not one                                             | ADMIT_NOT_APPROVED             |
      | a digest with a byte before                                          | ADMIT_NOT_APPROVED             |
      | a digest with a byte after                                           | ADMIT_NOT_APPROVED             |
      | a relative authority                                                 | ADMIT_AUTHORITY_UNSAFE         |
      | a relative authority, the launcher outside the working directory     | ADMIT_AUTHORITY_UNSAFE         |
      | an authority that is a file                                          | ADMIT_AUTHORITY_UNSAFE         |
      | an authority readable by others                                      | ADMIT_AUTHORITY_UNSAFE         |
      | an authority of another owner                                        | ADMIT_AUTHORITY_UNSAFE         |
      | no user identity                                                     | ADMIT_AUTHORITY_UNSAFE         |
      | an authority under a linked parent                                   | ADMIT_AUTHORITY_UNSAFE         |
      | an authority inside the launcher checkout                            | ADMIT_AUTHORITY_UNSAFE         |
      | a launcher reached through a link, the authority inside its checkout | ADMIT_AUTHORITY_UNSAFE         |
      | an authority reached through a link into the launcher checkout       | ADMIT_AUTHORITY_UNSAFE         |
      | an approval that is a link                                           | ADMIT_APPROVAL_INVALID         |
      | an approval readable by others                                       | ADMIT_APPROVAL_INVALID         |
      | an approval with a second link                                       | ADMIT_APPROVAL_INVALID         |
      | an approval that is not JSON                                         | ADMIT_APPROVAL_INVALID         |
      | an approval that is a directory                                      | ADMIT_APPROVAL_INVALID         |
      | an approval with a field more                                        | ADMIT_APPROVAL_INVALID         |
      | a version 1 approval                                                 | ADMIT_APPROVAL_VERSION_REFUSED |
      | an approval under the name of another                                | ADMIT_APPROVAL_MISMATCH        |
