Feature: A local OpenAI delivery is confined to the Docker host
  Scenario: Codex receives only closed alternatives of the host verdict
    Then every property of each Docker verdict alternative is required and correctness retains its scenario

  Scenario: Unsupported machines are stopped before looking at private state
    Then a local OpenAI launch rejects Mac x64 and Linux arm64 before reading private state

  Scenario: An isolated Linux host never falls back to another engine
    Then Linux x64 accepts Docker alone and refuses a changed or unreadable local engine

  Scenario: The Mac operator pins the prebuilt image before the first account operation
    Then a Mac ARM64 controller requires a private immutable image receipt and rejects changed kit bytes

  Scenario Outline: The Mac adapter runs through the actual builder, with a simulated local daemon
    Then the Mac ARM64 guest and the host proxy handle "<case>" without any Mac mount
    Examples:
      | case                  |
      | build                 |
      | review                |
      | missing Lima socket   |
      | changed image         |
      | daemon lacks seccomp  |
      | wrong cpu             |
      | directory volume      |
      | seed changed          |
      | substituted mount     |
      | wrong token           |
      | extra relay target    |
      | injected environment  |
      | failed after exit     |
      | reserved case alias   |
      | null frame            |
      | request over budget   |
      | total over budget     |
      | result over budget    |

  Scenario: Only the portable relay transports the model request inside a JSON line
    Then Docker bounds portable lines including LF and keeps the separate Linux frame limit

  Scenario: The production issuer rechecks the local host after a planning decision
    Given an approved Step folder for a clean linked worktree with measured specimens
    And the issuance is changed by "an OpenAI build"
    And the Plan was approved with grounding for "this worktree and target"
    Then a local engine mismatch stops both proof and issuance before opening the account

  Scenario Outline: A Docker guest without Git metadata can follow the committed rules
    Then the Docker "<role>" gets the committed rules and only the context for its role
    Examples:
      | role   |
      | build  |
      | review |

  Scenario Outline: The working copy cannot supply missing or invalid committed rules
    Then the Docker session refuses "<case>" rules at HEAD despite a readable working copy
    Examples:
      | case      |
      | missing   |
      | symlink   |
      | oversized |

  Scenario: A deleted link has no ordinary pre-change document
    Then Docker refuses to read a previous link as the original document

  Scenario: Only the trusted prompt can request the committed rules
    Then Docker ignores requests in the brief and reports unavailable commits or empty rules

  Scenario: The host accounts for the complete encoded prompt and context
    Then Docker checks the exact UTF-8 session budget and preserves committed bytes

  Scenario: A modified or deleted binary asset can be reviewed alongside text
    Then Docker gives the original binary sizes and digests while preserving the committed text

  Scenario: Binary metadata cannot evade the input budget
    Then Docker counts all binary originals against the limit before reading any blob

  Scenario: The image receipt specifies the complete digests and the local engine
    Then Docker requires complete image pins and uses Colima only when the engine is omitted

  Scenario: Only the canonical Unix socket of the account may control the daemon
    Then Docker accepts the owned socket and rejects absent paths, ordinary files, aliases and foreign owners

  Scenario: The host and the guest must agree on their architecture before launch
    Then Docker rejects a Mac with rootless assets and Linux with a portable image before probing either daemon

  Scenario: The Mac controller validates every local client and engine before launch
    Then the portable Docker probe uses only the chosen local socket, the admitted configuration and the requested signal
    And the portable Docker probe refuses unsupported hosts, missing commands and inconsistent daemon or image facts

  Scenario Outline: Verify volume creation, seeding, guest launch and cleanup on a simulated Mac
    Then the simulated portable Docker launch handles "<fault>" with "<result>" and checks what remains
    Examples:
      | fault                     | result                            |
      | missing volume            | DOCKER_VOLUME_REQUIRED            |
      | wrong volume name         | DOCKER_VOLUME_REQUIRED            |
      | nonlocal volume           | ZodError                          |
      | unexpected volume scope   | ZodError                          |
      | relative mountpoint       | ZodError                          |
      | uncreated guest           | DOCKER_COMMAND_FAILED             |
      | prefixed id               | DOCKER_CONTAINER_ID               |
      | suffixed id               | DOCKER_CONTAINER_ID               |
      | broken input              | DOCKER_SEED_FAILED                |
      | missing receipt           | DOCKER_SEED_FAILED                |
      | duplicate receipt         | DOCKER_SEED_FAILED                |
      | rejected receipt          | DOCKER_SEED_FAILED                |
      | failed process            | DOCKER_SEED_FAILED                |
      | invalid list              | DOCKER_INSPECTION_REFUSED         |
      | duplicate entry           | DOCKER_INSPECTION_REFUSED         |
      | missing entry             | DOCKER_INSPECTION_REFUSED         |
      | wrong id                  | DOCKER_INSPECTION_REFUSED         |
      | missing mounts            | DOCKER_INSPECTION_REFUSED         |
      | empty mounts              | DOCKER_INSPECTION_REFUSED         |
      | wrong mount               | DOCKER_INSPECTION_REFUSED         |
      | missing configuration     | DOCKER_INSPECTION_REFUSED         |
      | changed environment       | DOCKER_INSPECTION_REFUSED         |
      | missing state             | DOCKER_INSPECTION_REFUSED         |
      | running before attachment | DOCKER_INSPECTION_REFUSED         |
      | unexpected exit           | DOCKER_INSPECTION_REFUSED         |
      | altered network           | DOCKER_INSPECTION_REFUSED:network |
      | refused container removal | DOCKER_CLEANUP_INCOMPLETE         |
      | refused volume removal    | DOCKER_CLEANUP_INCOMPLETE         |
      | cancelled build           | DOCKER_INTERRUPTED                |
      | successful build          | accepted                          |

  Scenario: A nested project cannot supply the origin of a change elsewhere in the repository
    Then Docker refuses a review when its commit listing does not cover the changed file

  Scenario: A build reads only the committed rules
    Then Docker limits the build listing to CLAUDE.md and separates the host instructions

  Scenario Outline: A Docker review cannot cover just the visible part of a change
    Then Docker refuses a review before launch when a file under "<folder>" is <change>

    Examples:
      | folder                 | change   |
      | .claude                | modified |
      | .codex                 | added    |
      | reflection             | deleted  |
      | steps/earlier          | modified |
      | node_modules           | added    |
      | nested/node_modules    | deleted  |
      | nested/Node_Modules    | modified |
      | .CoDeX                 | deleted  |

  Scenario: A correction reviews the whole Step using the host's starting commit
    Then Docker reviews earlier deletions and the current edit under the rules at HEAD

  Scenario: The host must still be reviewing the checked tree
    Then Docker refuses a stale corrective change and an invalid starting commit

  Scenario: Older binary files count before any corrective review reads their contents
    Then Docker bounds the earlier deletion and current change together before reading blobs

  Scenario Outline: Host records from previous passes stay private and sealed
    Then Docker refuses the hidden change "<case>" during a corrective review
    Examples:
      | case                      |
      | previously added config   |
      | previously edited record  |
      | currently edited record   |
      | reverted config           |
