@openai-offline
Feature: Native Step host binds its selected backend, credentials and returned changes

  Scenario: Installation checks work before the owner gives access to an account
    Then the offline installation check verifies the pinned archive and daemon without opening any account

  Scenario: A controller rejects an image installed while the Build is starting
    Then a change of the local image between resolution and grant lookup stops the Build

  Scenario: Every proof must match the installed backend and policy, including the last review
    Then a single foreign observation invalidates a batch of local proofs in either order

  Scenario: Moving a Step to an unsupported machine cannot carry its admission
    Then a default Build on an unsupported controller refuses before the account lock

  Scenario: The ARM64 controller uses the prebuilt client for both qualification and inspection
    Then ARM64 inspection reads the same image kit as the native specimen and fails closed without a receipt

  Scenario Outline: Review checks the local prerequisites without attempting sign-in
    Then native review preflight checks "<case>" on the selected backend before opening a grant

    Examples:
      | case                 |
      | default              |
      | explicit docker      |
      | wrong admission      |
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
      | build  | wrong uid        | OPENAI_RESULT_INVALID      |
      | build  | abort during run | stopped                 |
      | build  | mute after its right ended | stopped       |
      | build  | right ended before its start | stopped     |
      | build  | launch failed    | DOCKER_LAUNCH_FAILED    |
      | review | completed        | accepted                |
      | review | review delta     | DOCKER_DELTA_UNEXPECTED |
      | review | abort during run | stopped                 |
      | review | mute after its right ended | stopped       |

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
      | build  | identity only  |
      | review | missing invoke |
      | build  | lookalike use  |
      | review | no offline     |
      | build  | scope changed  |
      | review | scope changed  |

  Scenario: Only the private Docker host can confirm its original committed observation
    Then the Docker witness checks the Git commit, private account, budget and exact evidence bytes

  Scenario Outline: An admitted Docker policy stays pinned until the actual role opens the account
    Then a changed Docker "<file>" blocks "<role>" before account access
    Examples:
      | file              | role   |
      | limits.json       | build  |
      | registration.json | review |
      | host-id           | build  |

  Scenario: An installed Docker plan grant can rotate without new consent
    Then the Docker account fixture rotates its expired grant once and verifies the exact model

  Scenario: Invalid host paths cannot reach a Docker replay
    Then a Docker replay refuses unsafe mount roots before checking the local installation

  Scenario Outline: The installed Docker host checks current visibility without requesting consent
    Then a Docker catalogue fixture with "<case>" verifies the private host and closes its session

    Examples:
      | case           |
      | listed         |
      | hidden         |
      | unavailable    |
      | changed policy |

  Scenario Outline: Only an operator may start another private series
    Then a private replay approval on "<engine>" names both roles and preserves every earlier slot

    Examples:
      | engine |
      | docker |
