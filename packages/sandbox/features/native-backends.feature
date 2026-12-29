@sbx-offline
Feature: Native Step host binds its selected backend, credentials and returned changes

  Scenario Outline: Review checks the local prerequisites without attempting sign-in
    Then native review preflight checks "<case>" on the selected backend before opening a grant

    Examples:
      | case                 |
      | default              |
      | explicit sbx         |
      | explicit docker      |
      | expected sbx         |
      | expected docker      |
      | no registration      |
      | missing limits       |
      | missing pin          |
      | invalid backend      |
      | rejected grant       |
      | unavailable keyring  |

  Scenario Outline: Only the admitted role and backend receive the host settings
    Then the Step launcher gives "<role>" its "<backend>" settings and closes the account

    Examples:
      | role   | backend |
      | review | sbx     |
      | review | docker  |
      | build  | docker  |

  Scenario Outline: Only a completed build can apply an inspected container's changes
    Then the native Docker "<role>" turn handles "<case>" as "<outcome>"

    Examples:
      | role   | case             | outcome                 |
      | build  | completed        | accepted                |
      | build  | no completion    | refused                 |
      | build  | no requests      | refused                 |
      | build  | missing delta    | DOCKER_DELTA_REQUIRED   |
      | build  | missing base     | DOCKER_DELTA_REQUIRED   |
      | build  | wrong base       | DOCKER_DELTA_BASE       |
      | build  | output limit     | BUILDER_OUTPUT_LIMIT    |
      | build  | output refused   | BUILDER_OUTPUT_REFUSED  |
      | build  | wrong uid        | SBX_RESULT_INVALID      |
      | build  | abort during run | stopped                 |
      | build  | launch failed    | DOCKER_LAUNCH_FAILED    |
      | review | completed        | accepted                |
      | review | review delta     | DOCKER_DELTA_UNEXPECTED |
      | review | abort during run | stopped                 |

  Scenario: Review readiness never creates a replacement host for an existing registration
    Then native review preflight checks "missing host" on the selected backend before opening a grant

  Scenario Outline: Docker execution cannot register a missing host or account after preflight
    Then Docker refuses "<role>" without "<file>" before opening the account or the client

    Examples:
      | role   | file              |
      | build  | host-id           |
      | build  | registration.json |
      | review | host-id           |
      | review | registration.json |

  Scenario Outline: Docker rechecks the saved account at launch and the host keeps the grant
    Then Docker "<role>" reaches the relay with a "<grant>" fixture only when the binding matches

    Examples:
      | role   | grant          |
      | build  | matching       |
      | review | matching       |
      | build  | missing        |
      | review | missing        |
      | build  | other client   |
      | review | other account  |
