Feature: Linux x64 runs only an inspected, local rootless Docker guest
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

  Scenario: An observation asks the engine of the host itself, unless a test names another
    Then the inspection of the replay host starts the Docker client of the host, and accepts what it proves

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

  # expected because: the engine could neither mount a copy made there nor empty it, and the session would stay for ever
  Scenario Outline: A runtime root that the engine cannot mount is refused before anything is made there
    Given an admitted run under a runtime root named <name>
    Then Docker refuses the runtime root of that run, and leaves nothing in the run

    Examples:
      | name    |
      | one,two |
      | one:two |
      | one"two |

  Scenario: A launch refused before the daemon is asked for a container leaves nothing behind
    Then a launch with an unknown role leaves neither a private copy nor a removal program

  # expected because: an empty or cut program would be announced as a command that works, at each launch and for ever
  Scenario: A removal program that cannot be written whole is never there to be run
    Then a full disk stops the session before its container, and no removal program is announced

  Scenario: A local daemon has to prove rootless operation and the pinned image identity before install
    Then Docker stops on missing commands, failed probes, rootful daemons and unpinned images

  Scenario: Create responses and pre-start inspections must identify the requested container
    Then Docker rejects a malformed ID or a substituted initial inspection before any guest work

  Scenario: Successful client output is provisional until the stopped guest passes inspection
    Then Docker discards results on an unsuccessful exit or altered final inspection

  Scenario: Interruptions distinguish an admitted container from a failed launch
    Then Docker aborts its client on each termination signal and cleans up

  Scenario Outline: An act that asks for a stop never cuts a cleanup, however often its signal comes
    When "<signals>" come during <moment>
    Then the host removes the container and its private copy, answers <answers> signals, and the session <outcome>

    Examples:
      | signals                   | moment                               | answers | outcome          |
      | SIGINT                    | the removal after a complete session | 1       | keeps its result |
      | SIGINT, SIGINT            | the removal after a complete session | 2       | keeps its result |
      | SIGHUP, SIGHUP            | the removal after a stopped session  | 2       | is interrupted   |
      | SIGTERM, SIGINT, SIGTERM  | the removal after a stopped session  | 3       | is interrupted   |
      | SIGINT, SIGINT            | the last inspection                  | 2       | keeps its result |
      | SIGHUP, SIGHUP            | the removal, on a closed terminal    | 0       | keeps its result |

  Scenario Outline: The operator gives up a cleanup by an act of another kind, and learns what remains
    When "SIGQUIT" come during <moment>
    Then the host stops waiting, names what remains and how to remove it, and gives no result

    Examples:
      | moment                               |
      | the removal after a complete session |
      | the removal after a stopped session  |
      | the session                          |

  Scenario Outline: A cleanup that fails by itself names what remains, as one that is given up does
    When a cleanup fails with "<failure>"
    Then the host names what remains and how to remove it, and fails with "<failure>"

    Examples:
      | failure                     |
      | DOCKER_CREATE_UNCONFIRMED   |
      | DOCKER_CLEANUP_INVALID      |
      | DOCKER_CLEANUP_INCOMPLETE   |
      | DOCKER_COMMAND_FAILED       |
      | DOCKER_STAGE_CLEANUP_FAILED |

  # expected because: the host may be killed at any time, and its guest live on: what removes both is there beforehand
  Scenario: The program that removes a session is written before its container, and goes with a cleanup that is whole
    Then a complete session has its removal program from before its container to the end of its cleanup

  # expected because: until its container is gone, the guest can turn a removal of its directories elsewhere
  Scenario: The removal program stops at the first step that fails, and can be run again
    Given the private copy of a session, and its removal program
    When the removal program runs while the daemon refuses "rm"
    Then the removal program failed after "rm", and left the copy and itself
    When the removal program runs while the daemon refuses "run"
    Then the removal program failed after "rm run", and left the copy and itself
    When the removal program runs while the daemon refuses "nothing"
    Then the removal program succeeded after "rm run", and removed the copy and itself

  Scenario: The removal program of a session whose private copy is gone removes its container and itself
    Given the private copy of a session, and its removal program
    When the private copy is gone, and the removal program runs
    Then the removal program succeeded after "rm", and removed the copy and itself

  Scenario: Ambiguous ownership of a guest keeps the staged copy sealed
    Then Docker reconciles lost creates, ambiguous listings and failed removals before any local release

  Scenario: Cleanup diagnostics retain only known failure codes
    Then Docker preserves a bounded failure cause without exposing either raw exception

  Scenario: Workspace validation rejects aliases, special files and multiply linked files
    Then Docker checks the workspace tree and path before any CLI call
    And Docker refuses a worktree with a hard link to an outside witness

  Scenario: A failed host probe or installation can still require cleanup before container creation
    Then Docker reports the failed release, keeps the probe code and hides the private copy error
