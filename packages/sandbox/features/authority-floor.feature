Feature: One floor judges the host authority directory, for every writer and every reader
  The authority directory is judged by one function (journal, §172, decisions 9 to 11 and 13), read by the issuer for its
  writers and its readers and by the reader of a receipt for Step, Deliver and the replay of a specimen: its own real
  place, apart from the checkout of the launcher and from the worktree the act judges, a private directory of the
  account. Every directory above it is held by the account too: owned by it or by root, and closed to the group and to
  the others unless it is sticky. A directory another account could write, or owns, lets that account put another
  directory in the place of the authority. A name the writer created is its own from its creation, whether or not its
  identity could be read. Played on the real file system of the scenario.

  Scenario Outline: An authority to create below a directory the account does not hold is refused before anything is created: <ancestor>
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "<ancestor>"
    When the host records the approval of the Plan
    Then recording the approval is refused with "ADMIT_AUTHORITY_UNSAFE" and nothing is created anywhere

    Examples:
      | ancestor                                            |
      | an authority below a directory the others can write |
      | an authority below a directory the group can write  |
      | an authority below a directory of another account   |

  Scenario: Without a user identity no owner is compared, and no name is created, whoever owns the directories above
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "a host with no user identity, below directories reported as those of root"
    When the host records the approval of the Plan
    Then recording the approval is refused with "ADMIT_AUTHORITY_UNSAFE" and nothing is created anywhere
    And the writer never asked the file system to create a name

  Scenario Outline: An authority to create below a directory the account holds is recorded: <ancestor>
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "<ancestor>"
    When the host records the approval of the Plan
    Then the authority directory holds the approval alone, private, under the name of its digest

    Examples:
      | ancestor                                                   |
      | an authority below a sticky directory the others can write |
      | an authority below a directory of root                     |

  Scenario: A parent the writer created, opened to the others before the created place is judged again, refuses the authority and is removed
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "a created parent of the authority opened to the others before the refusal"
    When the host records the approval of the Plan
    Then recording the approval is refused with "ADMIT_AUTHORITY_UNSAFE" and nothing is created anywhere
    And the refusal names nothing left behind

  Scenario: A created name replaced by a private directory right after its identity was read refuses the authority, and is left and named
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "a created name of the authority replaced by a private directory right after its identity was read"
    When the host records the approval of the Plan
    Then recording the approval is refused with "ADMIT_AUTHORITY_UNSAFE", the replacing directory is left in place, and the refusal names it and each created name above it

  Scenario: A created authority the system resolves to another spelling is refused, and what was created is removed
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "a created authority that the system resolves to another spelling"
    When the host records the approval of the Plan
    Then recording the approval is refused with "ADMIT_AUTHORITY_UNSAFE" and nothing is created anywhere
    And the refusal names nothing left behind

  Scenario: A created name whose identity could not be read is never removed, and is named with the created name above it
    Given a host authority directory for the approval of a Plan
    And the recording of the approval is changed by "a created name of the authority whose identity cannot be read"
    When the host records the approval of the Plan
    Then recording the approval is refused with "ADMIT_AUTHORITY_UNSAFE", the name whose identity could not be read is left in place, and the refusal names it and the created name above it

  Scenario Outline: A recorded approval is not read from an authority below a directory the account does not hold: <change>
    Given a host authority directory for the approval of a Plan
    And the host records the approval of the Plan
    And the authority is changed by "<change>"
    When the host reads the approval of the Plan
    Then reading the approval is refused with "ADMIT_AUTHORITY_UNSAFE" and the authority is as the change left it

    Examples:
      | change                                                               |
      | a parent of the authority opened to the others                       |
      | a parent of the authority opened to the group                        |
      | a grandparent of the authority opened to the others                  |
      | a parent of the authority of another account                         |
      | an absent authority directory below a directory the others can write |

  Scenario: A worktree that exists but is not named by its one absolute spelling gives the authority no place
    Given a host authority directory for the approval of a Plan
    And the host records the approval of the Plan
    And the authority is changed by "a worktree named by a dot"
    When the host reads the approval of the Plan
    Then reading the approval is refused with "ADMIT_AUTHORITY_UNSAFE" and the authority is as the change left it

  Scenario Outline: The reader of a receipt holds the authority to the floor of its writers: <place>
    Then the reader of a Step receipt, given an authority "<place>", answers "<answer>"

    Examples:
      | place                                         | answer                  |
      | beside the launcher checkout and the worktree | the receipt             |
      | below a sticky directory the others can write | the receipt             |
      | inside the launcher checkout                  | STEP_ADMISSION_REQUIRED |
      | that is the parent of the launcher checkout   | STEP_ADMISSION_REQUIRED |
      | inside the worktree                           | STEP_ADMISSION_REQUIRED |
      | below a directory the others can write        | STEP_ADMISSION_REQUIRED |
      | below a directory the group can write         | STEP_ADMISSION_REQUIRED |
      | that does not exist                           | STEP_ADMISSION_REQUIRED |

  Scenario: The reader of a receipt takes as its launcher the checkout this package is read from
    Then the launcher checkout of the reader of a Step receipt is the checkout of this package

  # expected because: « Loaded from `dist`, that would give `packages` » (issue 307)
  Scenario: the package is found at one place from its source and from its build
    Then the module that finds the package names it from "src" and from "dist/src"

  Scenario: The home of the account is the place the system resolves, the one the floor of the authority judges by
    Then the home of an account written in another case than the disk is the place the system resolves, and an approval is recorded and read under it
