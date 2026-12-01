Feature: Disposable PostgreSQL servers do not outlive their test process
  Stryker kills its test-runner workers, so the AfterAll hook never runs. Each orphan server keeps one SysV shared
  memory segment and macOS allows 32 of them (kern.sysv.shmmni). A watchdog owns the whole life of the server: it makes
  its directory, runs initdb and pg_ctl itself, each in a group of its own under a bound, reports the start to the test
  process over a channel that process holds, and stops the server when that process is gone, however it died. Stryker kills a worker with every process that descends from it,
  found by parent (tree-kill): the watchdog, and every process of the server, are therefore no descendants of the test
  process. The fake initdb and pg_ctl of the scenarios that need no PostgreSQL are written by the steps; their server
  is a `sleep`.

  Scenario: the watchdog stops the server and removes its directory within seconds of the SIGKILL of its owner
    Given a test process that started its own PostgreSQL server
    And the server is running
    When the test process is killed with SIGKILL
    Then within 15 seconds the server process is gone and its directory is removed

  Scenario: the server of a test process does not survive the kill of that process, of its descendants and of its group
    Given a test process that started its own PostgreSQL server
    And the server is running
    When the test process is killed with its descendants and its group, as Stryker kills a worker
    Then within 15 seconds the server process is gone and its directory is removed

  Scenario: a kill while the server is starting leaves no server, no directory and no shared memory segment
    Given a test process whose pg_ctl stays the parent of its server for a while after it is ready
    When its server is ready and its pg_ctl has not returned
    And the test process is killed with its descendants and its group, as Stryker kills a worker
    Then within 30 seconds the server process is gone, its directory is removed and its shared memory segment is released
    And the pg_ctl that started it did not descend from the test process

  Scenario: the watchdog keeps the directory of a server that does not stop, and removes it once the server is gone
    Given a test process that started a fake server which refuses to stop
    When the test process is killed with SIGKILL
    Then 2 seconds later the fake server runs and its directory is kept
    When the fake server ends
    Then within 5 seconds its directory is removed

  Scenario Outline: the watchdog refuses a directory that is not a disposable server directory: <case>
    Given a directory "<dir>" holding a data directory "<data>"
    When the watchdog is asked to dispose of it
    Then it exits with 2 and the directory is kept

    Examples:
      | case                          | dir                         | data                       |
      | a relative path               | aos-pg-guard                | aos-pg-guard/data          |
      | a path not normalised         | <root>/x/../aos-pg-guard    | <root>/aos-pg-guard/data   |
      | a name that is not mkdtemp's  | <root>/guard                | <root>/guard/data          |
      | a data directory elsewhere    | <root>/aos-pg-guard         | <root>/elsewhere/data      |

  Scenario Outline: a start that the watch around the server fails is named, and leaves no directory: <code>
    Given a test process that starts its server with <fault>
    Then the test process reports the failure <code> and made no directory

    Examples:
      | fault                                  | code                   |
      | a launcher of the watchdog that fails  | WATCHDOG_LAUNCH_FAILED |
      | a watchdog that ends without a report  | WATCHDOG_ENDED         |

  Scenario: an initdb that hangs is ended with its whole group at its bound, named, and leaves nothing behind
    Given a test process that starts its server with an initdb that hangs, bound to 1 second
    Then the test process reports the failure INITDB_TIMED_OUT naming its directory
    And within 5 seconds the hung initdb, the rest of its group, the watchdog and the directory are gone

  Scenario: a kill as soon as the test process asks for its server leaves no directory and no process of the start
    Given a test process that announces it asks for a fake server
    When the test process is killed with its descendants and its group as soon as it asks for its server
    Then within 5 seconds no server directory is left and no process of its start runs

  Scenario: a kill as soon as the launcher runs leaves no directory and no process of the start
    Given a test process that starts a fake server
    When the test process is killed with its descendants and its group as soon as its launcher runs
    Then within 5 seconds no server directory is left and no process of its start runs

  Scenario: the watchdog makes nothing while it is still a child of its launcher, so a kill then leaves nothing
    Given a test process whose launcher lingers 3 seconds after it starts the watchdog
    When the test process is killed with its descendants and its group while its watchdog is still a child of the launcher
    Then within 5 seconds no server directory is left and no process of its start runs

  Scenario: a server whose watchdog was killed during its start is stopped at the end of the test process's run
    Given a test process whose watchdog is killed while its pg_ctl starts a fake server
    Then the test process reports the failure WATCHDOG_ENDED naming its directory
    When its fake server has started and the test process ends its run
    Then within 5 seconds its fake server is gone and its directory is removed

  Scenario: a server that fails to start is reported by the watchdog, which removes its directory once no server runs in it
    Given a test process that starts its server with an initdb that fails
    Then the test process reports the failure INITDB_FAILED naming its directory
    And the failure holds what initdb wrote
    And within 5 seconds the directory of the failed start is removed

  Scenario: the report of the watchdog is not lost when the test process is busy while the watchdog reports
    Given a test process that starts its server with its event loop held for 1000 ms while the watchdog reports
    Then the test process reports that its server started

  Scenario Outline: a failed start is kept for the next @postgres scenarios of the process only when the server itself failed: <code>
    Given a shared server whose start fails with <code>
    When a server is asked of it twice
    Then its start ran <times> times

    Examples:
      | code                    | times |
      | INITDB_FAILED           | 1     |
      | PG_CTL_START_FAILED     | 1     |
      | WATCHDOG_LAUNCH_FAILED  | 2     |
      | WATCHDOG_ENDED          | 2     |
      | WATCHDOG_NOT_DETACHED   | 2     |
      | WATCHDOG_FAILED         | 2     |
      | WATCHDOG_REPORT_INVALID | 2     |
      | NOT_READY_IN_TIME       | 2     |
      | INITDB_TIMED_OUT        | 2     |
      | PG_CTL_TIMED_OUT        | 2     |
      | Error                   | 2     |

  Scenario: the shared memory ids of a recorded `ipcs -m` of macOS are its second field
    Given a recorded `ipcs -m` of macOS:
      """
      IPC status from <running system> as of Tue Dec  1 16:04:17 CET 2026
      T     ID     KEY        MODE       OWNER    GROUP
      Shared Memory:
      m 5898240 0x51114deb --rw-------   cdeust    staff
      m 2228225 0x053bd5f5 --rw-------   cdeust    staff
      m 157220868 0x00000000 --rw-rw---- eset-ecsm-netprotd eset-ecsm-daemons
      """
    Then its shared memory ids are "5898240, 2228225, 157220868"

  Scenario: the shared memory ids of a recorded `ipcs -m` of Linux are its second field, not a size or a count
    Given a recorded `ipcs -m` of Linux:
      """

      ------ Shared Memory Segments --------
      key        shmid      owner      perms      bytes      nattch     status
      0x00000000 0          runner     600        56         6
      0x0052e2c1 32769      runner     600        56         0          dest
      0x00000000 6          runner     600        32769      56
      """
    Then its shared memory ids are "0, 32769, 6"
