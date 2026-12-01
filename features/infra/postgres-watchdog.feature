Feature: Disposable PostgreSQL servers do not outlive their test process
  Stryker kills its test-runner workers, so the AfterAll hook never runs. Each orphan server keeps one SysV shared
  memory segment and macOS allows 32 of them (kern.sysv.shmmni). A watchdog owns the whole life of the server: it runs
  initdb and pg_ctl itself, reports the start to the test process over a connection that process holds, and stops the
  server when that process is gone, however it died. Stryker kills a worker with every process that descends from it,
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
    When the watchdog is run on it
    Then it exits with 2 and the directory is kept

    Examples:
      | case                          | dir                         | data                       |
      | a relative path               | aos-pg-guard                | aos-pg-guard/data          |
      | a path not normalised         | <root>/x/../aos-pg-guard    | <root>/aos-pg-guard/data   |
      | a name that is not mkdtemp's  | <root>/guard                | <root>/guard/data          |
      | a data directory elsewhere    | <root>/aos-pg-guard         | <root>/elsewhere/data      |

  Scenario Outline: a start that the watch around the server fails is named, and its directory is kept: <code>
    Given a test process that starts its server with <fault>
    Then the test process reports the failure <code> naming its directory
    And the directory of the failed start is kept

    Examples:
      | fault                                  | code                   |
      | a launcher of the watchdog that fails  | WATCHDOG_LAUNCH_FAILED |
      | a watchdog that never connects         | WATCHDOG_NOT_CONNECTED |

  Scenario: a server that fails to start is reported by the watchdog, which removes its directory once no server runs in it
    Given a test process that starts its server with an initdb that fails
    Then the test process reports the failure INITDB_FAILED naming its directory
    And the failure holds what initdb wrote
    And within 5 seconds the directory of the failed start is removed

  Scenario: the connection of the watchdog is not lost when the test process is busy while the watchdog connects
    Given a test process that starts its server with its event loop held for 1000 ms while the watchdog connects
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
      | WATCHDOG_NOT_CONNECTED  | 2     |
      | WATCHDOG_ENDED          | 2     |
      | WATCHDOG_REPORT_INVALID | 2     |
      | NOT_READY_IN_TIME       | 2     |
      | Error                   | 2     |
