Feature: Disposable PostgreSQL servers do not outlive their test process
  Stryker kills its test-runner workers, so the AfterAll hook never runs. Each orphan server keeps one SysV shared
  memory segment and macOS allows 32 of them (kern.sysv.shmmni). A watchdog stops the server when the process that
  started it is gone, however it died. Stryker kills a worker with every process that descends from it, found by
  parent (tree-kill): the watchdog is therefore no child of the process it watches.

  Scenario: the watchdog stops the server and removes its directory within seconds of the SIGKILL of its owner
    Given a PostgreSQL server started on behalf of a separate process
    And the server is running
    When the separate process is killed with SIGKILL
    Then within 15 seconds the server process is gone and its directory is removed

  Scenario: the server of a test process does not survive the kill of that process, of its descendants and of its group
    Given a test process that started its own PostgreSQL server
    And the server is running
    When the test process is killed with its descendants and its group, as Stryker kills a worker
    Then within 15 seconds the server process is gone and its directory is removed
