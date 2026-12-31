Feature: A lost native observation costs its series, never the case it measures
  An observation is reserved before its session, and an attempt is never replayed. A session lost to the network or to
  the machine therefore ends the series: only the operator opens another one, on the engine this host has selected.

  Scenario Outline: The operator opens a new series after a session lost on <engine>
    Given the operator approved a pair of replay series on "<engine>"
    And a native session was lost after its observation was reserved
    When the same case is replayed
    Then the replay is refused with "NATIVE_SPECIMEN_RESERVED" and no session starts
    When the operator approves another pair of replay series
    And the same case is replayed
    Then the first observation of the new series is recorded and the lost one keeps its slot

    Examples:
      | engine |
      | sbx    |
      | docker |

  Scenario Outline: No observation starts on <engine> without the decision of the operator
    Given a host that selected "<engine>" and has no decision of the operator
    When the same case is replayed
    Then the replay is refused with "NATIVE_SPECIMEN_APPROVAL_REQUIRED" and no session starts

    Examples:
      | engine |
      | sbx    |
      | docker |

  Scenario Outline: A decision for <engine> authorizes nothing on <other>
    Given the operator approved a pair of replay series on "<engine>"
    And the host now selects "<other>"
    When the same case is replayed
    Then the replay is refused with "NATIVE_SPECIMEN_APPROVAL_REQUIRED" and no session starts

    Examples:
      | engine | other  |
      | docker | sbx    |
      | sbx    | docker |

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
