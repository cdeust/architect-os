Feature: a scenario runs a program entry afresh each time, in its own process
  A program entry runs its body at import. features/fresh-entry.ts loads a new instance of the entry for every run, so
  a scenario run again in the same process (as Stryker runs it for each mutant) judges the entry again, never the
  instance an earlier import left in the cache (journal, docs/design/journal/212.md).

  Scenario: An entry run twice in one process gives the same run both times, and the process is given back
    When the code entry runs twice in this process through the scenario runner
    Then both runs set the exit code 2 and wrote the Step diagnostic
    And the arguments, the exit code and the stderr of this process are as they were before the runs

  Scenario: A runner whose token never changes reuses the module instance, and the second run judges nothing
    When the code entry runs twice in this process through a runner whose token never changes
    Then the first run set the exit code 2 and the second run set no exit code and wrote nothing
