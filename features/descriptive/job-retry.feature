Feature: a job that GitHub gave no machine is started again
  From 24 to 29 December 2026, 20 of 64 macOS jobs of the gate were cancelled before they had a machine, and a person had
  to start each one again. job-retry.yml runs scripts/ci_job_retry.py at the end of each gate. The program runs here
  against a table that stands for gh, which refuses any call but those written there (docs/design/journal/490.md).

  Scenario Outline: at the end of a gate where <situation>
    When the job retry reads the end of a gate where "<situation>"
    Then the job retry asks GitHub for "<request>" and says "<said>"

    Examples:
      | situation                                                 | request                                 | said                                  |
      | macOS had no machine                                      | repos/o/r/actions/jobs/7/rerun          | started again: gate-macos             |
      | macOS had no machine, on the second page of the jobs      | repos/o/r/actions/jobs/7/rerun          | started again: gate-macos             |
      | macOS had no machine, for the sixtieth time               | repos/o/r/actions/jobs/7/rerun          | started again: gate-macos             |
      | macOS had no machine and a test failed on Linux           | repos/o/r/actions/jobs/7/rerun          | started again: gate-macos             |
      | macOS and a lane had no machine                           | repos/o/r/actions/runs/41/rerun-failed-jobs | started again: gate-macos, gate-lane |
      | macOS had no machine and somebody started it again        |                                         | a newer attempt has started           |
      | a test failed on macOS                                    |                                         | every job had a machine               |
      | somebody cancelled macOS while it waited                  |                                         | every job had a machine               |
      | macOS was cancelled on its machine, with the words of GitHub |                                      | every job had a machine               |
      | macOS was cancelled after a step, with the words of GitHub |                                        | every job had a machine               |

  Scenario: a call that GitHub refuses stops the job retry, which has started nothing
    When the job retry reads the end of a gate where "GitHub does not answer"
    Then the job retry fails and has asked GitHub for nothing

  Scenario: job-retry.yml runs at the end of each workflow that needs macOS, from main, with the permissions it names
    Then the job retry workflow satisfies its rules

  Scenario Outline: a copy of job-retry.yml <fault> is refused
    Then a copy of the job retry workflow "<fault>" is refused

    Examples:
      | fault                                         |
      | that forgets a workflow which needs macOS     |
      | started by a pull request too                 |
      | with a write permission on the contents       |
      | with a secret                                 |
      | running the script of the commit of the run   |
      | starting again what a pull request left behind |
