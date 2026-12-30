Feature: Only an inspected, local rootless Docker guest can run
  Scenario: The host binds the real process and filesystem primitives and requires an admitted run
    Then Docker checks the host admission before touching a worktree or daemon

  Scenario Outline: Check the Docker host with read-only operations before reserving an observation
    Then Docker checks "<host>" before reservation and reports "<result>" without starting a guest
    Examples:
      | host                 | result                       |
      | ready                | ready                        |
      | root user            | DOCKER_HOST_UID              |
      | unsupported platform | DOCKER_PLATFORM_UNSUPPORTED  |
      | unsupported CPU      | DOCKER_PLATFORM_UNSUPPORTED  |
      | missing CLI          | DOCKER_CLI_REQUIRED          |
      | inaccessible daemon  | DOCKER_COMMAND_FAILED        |
      | rootful daemon       | DOCKER_ROOTLESS_REQUIRED     |
      | wrong cgroup         | DOCKER_ROOTLESS_REQUIRED     |
      | malformed reply      | DOCKER_COMMAND_FAILED        |
      | missing image        | DOCKER_PINNED_IMAGE_REQUIRED |
      | wrong image          | DOCKER_PINNED_IMAGE_REQUIRED |
      | malformed image id   | DOCKER_PINNED_IMAGE_REQUIRED |
      | invalid pin          | DOCKER_PINNED_IMAGE_REQUIRED |
      | missing Python       | DOCKER_PYTHON_REQUIRED       |

  Scenario: The proxy relay closes both sockets on error and drains live peers on exit
    Then the Docker relay forwards only to loopback and disposes its peers

  Scenario: A guest gets an answer to each of its calls, however many connections it holds
    Then a third connection of the guest gets the answer of the host while two others wait

  Scenario: A busy relay endpoint belongs to its original owner
    Then Docker refuses an occupied relay path without changing its bytes or permissions

  Scenario Outline: A pinned guest runs against an isolated copy and releases its stage only after removal
    Then the Docker "<role>" host uses the "<reference>" digest with "<modules>" dependencies
    Examples:
      | role   | reference | modules   |
      | build  | canonical | directory |
      | review | short     | absent    |
      | build  | registry  | symlink   |
      | review | library   | file      |

  Scenario: Refused hosts and unsafe sources never reach the daemon
    Then Docker refuses an unsupported platform, identity, worktree or host asset before lookup

  Scenario: A local daemon has to prove rootless operation and the pinned image identity before install
    Then Docker stops on missing commands, failed probes, rootful daemons and unpinned images

  Scenario: Create responses and pre-start inspections must identify the requested container
    Then Docker rejects a malformed ID or a substituted initial inspection before any guest work

  Scenario: Successful client output is provisional until the stopped guest passes inspection
    Then Docker discards results on an unsuccessful exit or altered final inspection

  Scenario: Interruptions distinguish an admitted container from a failed launch
    Then Docker aborts its client on each termination signal and cleans up

  Scenario Outline: A signal ends a cleanup the daemon does not answer, after <work>
    Given the Docker daemon does not answer the removal of a container after <work>
    When the operator sends "<signal>" during the cleanup
    Then the host stops waiting with "DOCKER_CLEANUP_INTERRUPTED", names <cause> and keeps the stage

    Examples:
      | work                | signal  | cause              |
      | a complete session  | SIGTERM | no other failure   |
      | a stopped session   | SIGINT  | DOCKER_INTERRUPTED |

  Scenario: Ambiguous ownership of a guest keeps the staged copy sealed
    Then Docker reconciles lost creates, ambiguous listings and failed removals before any local release

  Scenario: Cleanup diagnostics retain only known failure codes
    Then Docker preserves a bounded failure cause without exposing either raw exception
