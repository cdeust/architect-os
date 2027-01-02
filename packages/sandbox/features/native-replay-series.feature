Feature: A lost native observation costs its series, never the case it measures
  An observation is reserved before its session, and an attempt is never replayed. A session lost to the network or to
  the machine therefore ends the series: only the operator opens another one, on the engine this host has selected.

  Scenario: The operator opens a new series after a session lost on Docker
    Given the operator approved a pair of replay series on "docker"
    And a native session was lost after its observation was reserved
    When the same case is replayed
    Then the replay is refused with "NATIVE_SPECIMEN_RESERVED" and no session starts
    When the operator approves another pair of replay series
    And the same case is replayed
    Then the first observation of the new series is recorded and the lost one keeps its slot

  Scenario: A guest with the client already installed needs no separate client archive
    Given the operator approved a pair of replay series on "docker"
    When the case is replayed with the prebuilt client and an empty cache
    Then one observation is recorded using the installed client

  Scenario: No observation starts on Docker without the decision of the operator
    Given a host that selected "docker" and has no decision of the operator
    When the same case is replayed
    Then the replay is refused with "NATIVE_SPECIMEN_APPROVAL_REQUIRED" and no session starts

  # expected because: a slot is never given back, and the engine could mount nothing below that root: the launch would fail
  Scenario Outline: A runtime root that Docker cannot mount costs no observation
    Given the operator approved a pair of replay series on "docker"
    And the runtime root now ends with <end>
    When the same case is replayed
    Then the replay is refused with "NATIVE_SPECIMEN_MOUNT_PATH" and no session starts
    And no observation is reserved

    Examples:
      | end  |
      | ,two |
      | :two |
      | "two |
