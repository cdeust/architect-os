Feature: The private settings of a host survive an interrupted command and an open sign-in
  The identity of the host and its registration are published once. Each command that uses the account takes one lock,
  which a sign-in keeps for as long as its browser has not answered.

  Scenario: A stop during an installation costs neither the host nor its next installation
    Then an interrupted publication of the host settings leaves them readable and the next one possible

  Scenario: What an earlier version left between two steps of its publication is repaired by its reader
    Then a setting that an interrupted link left with two names is read again under its own name

  Scenario: Two readers repair the same setting at once
    Then a second name that another reader removes first does not stop this one, and any other failure does

  Scenario: A setting with a second name that no installation wrote stays refused, and the operator reads why
    Then the sign-in command names a setting shared with an unknown file and leaves both names

  Scenario: A lock that another account could open is refused before anything is published or asked
    Then an exposed lock of the settings or of a sign-in is refused by its name

  Scenario Outline: A command that waits for an open sign-in tells the operator what it waits for
    Then "<command>" waiting for another command says so only while a sign-in is open

    Examples:
      | command        |
      | ready          |
      | catalogue      |
      | access         |
      | second sign-in |
