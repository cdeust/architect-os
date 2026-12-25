Feature: A run of the merge chain that lost an answer starts a new one (application and composition root)
  The program `again` is the job decide-again of pipeline-after-merge.yml. It reads what every other job of the run came
  to, as GitHub gives it to a job that needs them, and asks the table of rattle/merge_again. A job that refuses writes
  that it is settled. One that stopped without it lost an answer: of GitHub, of a machine, or of a step before its
  program (docs/design/journal/445.md). GitHub answers here from memory, and the clock moves only when the program waits.

  Rule: a new run starts at once when a job asks for it, later when one is lost, and never when each said what it came to

    Scenario Outline: the jobs of the run ended so: <jobs>
      Given a run of the merge chain woken by the run 50, whose jobs ended so: "<jobs>"
      When the program again runs
      Then it ends with 0, saying "::notice title=Decide again::<said>"
      And it waited "<waits>" and started "<started>"

      Examples:
        | jobs                                                                                             | waits | started                    | said                                                  |
        | resolve: success, verdict: success, merge: success, test: success, close-issues: success         | none  | none                       | no new run: each job of this one said what it came to |
        | resolve: success, verdict: skipped, merge: skipped, test: skipped, close-issues: skipped         | none  | none                       | no new run: each job of this one said what it came to |
        | resolve: failure settled, verdict: skipped, merge: skipped, test: skipped, close-issues: skipped | none  | none                       | no new run: each job of this one said what it came to |
        | resolve: failure, verdict: skipped, merge: skipped, test: skipped, close-issues: skipped         | 1 min | run=50 since=1000000000000 | a new run decides again on run 50                     |
        | resolve: success, verdict: failure, merge: skipped, test: skipped, close-issues: skipped         | 1 min | run=50 since=1000000000000 | a new run decides again on run 50                     |
        | resolve: success, verdict: cancelled, merge: skipped, test: skipped, close-issues: skipped       | 1 min | run=50 since=1000000000000 | a new run decides again on run 50                     |
        | resolve: success, verdict: success, merge: failure, test: skipped, close-issues: skipped         | 1 min | run=50 since=1000000000000 | a new run decides again on run 50                     |
        | resolve: success, verdict: success, merge: failure settled, test: skipped, close-issues: skipped | none  | none                       | no new run: each job of this one said what it came to |
        | resolve: success, verdict: success, merge: success again, test: skipped, close-issues: skipped   | none  | run=50                     | a new run decides again on run 50                     |
        | resolve: success, verdict: success, merge: success, test: failure, close-issues: success         | 1 min | run=50 since=1000000000000 | a new run decides again on run 50                     |
        | resolve: success, verdict: success, merge: success, test: success, close-issues: cancelled       | 1 min | run=50 since=1000000000000 | a new run decides again on run 50                     |
        | resolve: failure settled, verdict: skipped, merge: skipped, test: failure, close-issues: skipped | 1 min | run=50 since=1000000000000 | a new run decides again on run 50                     |

    Scenario: the new run is the file of main, asked with the token of the job
      Given a run of the merge chain woken by the run 50, whose jobs ended so: "resolve: failure"
      When the program again runs
      Then GitHub was asked once, with the token "job-token", "POST /repos/o/r/actions/workflows/pipeline-after-merge.yml/dispatches" and the body:
        """
        {"ref":"main","inputs":{"run":"50","since":"1000000000000"}}
        """

  Rule: the wait is as long as the trouble already lasts, a minute at least, and the trouble lasts an hour at most

    Scenario Outline: a run lost <ago> after the first one
      Given a run of the merge chain woken by the run 50, whose jobs ended so: "resolve: failure"
      And it was started again for a trouble that began <ago> ago
      When the program again runs
      Then it ends with 0, saying "::notice title=Decide again::<said>"
      And it waited "<waits>" and started "<started>"

      Examples:
        | ago    | waits     | started                    | said                                                                                                     |
        | 0 s    | 1 min     | run=50 since=1000000000000 | a new run decides again on run 50                                                                        |
        | 59 s   | 1 min     | run=50 since=999999941000  | a new run decides again on run 50                                                                        |
        | 61 s   | 1.017 min | run=50 since=999999939000  | a new run decides again on run 50                                                                        |
        | 7 min  | 7 min     | run=50 since=999999580000  | a new run decides again on run 50                                                                        |
        | 59 min | 59 min    | run=50 since=999996460000  | a new run decides again on run 50                                                                        |

    Scenario Outline: a run lost <ago> after the first one is red, and says that no answer came: job-retry.yml runs it again
      Given a run of the merge chain woken by the run 50, whose jobs ended so: "resolve: failure"
      And it was started again for a trouble that began <ago> ago
      When the program again runs
      Then it is lost, saying "::notice title=No answer::GITHUB" and "decide-again: a job is still without its answer after an hour"
      And it waited "none" and started "none"

      Examples:
        | ago    |
        | 60 min |
        | 61 min |

    Scenario: a job that asks for a new run has it whatever the time
      Given a run of the merge chain woken by the run 50, whose jobs ended so: "merge: success again"
      And it was started again for a trouble that began 61 min ago
      When the program again runs
      Then it ends with 0, saying "::notice title=Decide again::a new run decides again on run 50"
      And it waited "none" and started "run=50"

    Scenario: a run that is run again starts its time again
      Given a run of the merge chain woken by the run 50, whose jobs ended so: "resolve: failure"
      And it was started again for a trouble that began 61 min ago
      And it is run again
      When the program again runs
      Then it ends with 0, saying "::notice title=Decide again::a new run decides again on run 50"
      And it waited "1 min" and started "run=50 since=1000000000000"

  Rule: the start of the new run is asked again too

    Scenario Outline: GitHub does not answer the start of the new run <times> times
      Given a run of the merge chain woken by the run 50, whose jobs ended so: "<jobs>"
      And GitHub does not answer the start of a run <times> times
      When the program again runs
      Then it ends with 0, saying "::notice title=Decide again::a new run decides again on run 50"
      And it waited "<waits>" and started "run=50 since=1000000000000"

      Examples:
        | jobs                 | times | waits                                     |
        | resolve: failure     | 1     | 1 min, 1 min                              |
        | resolve: failure     | 3     | 1 min, 1 min, 2 min, 4 min                |
        | merge: success again | 1     | 1 min                                     |
        | merge: success again | 6     | 1 min, 1 min, 2 min, 4 min, 8 min, 16 min |

    Scenario Outline: after an hour without an answer it is red, and says so: <jobs>
      Given a run of the merge chain woken by the run 50, whose jobs ended so: "<jobs>"
      And GitHub does not answer the start of a run 100 times
      When the program again runs
      Then it is lost, saying "::notice title=No answer::GITHUB" and "decide-again: GitHub POST /repos/o/r/actions/workflows/pipeline-after-merge.yml/dispatches: HTTP 502"
      And it waited "1 min, 1 min, 2 min, 4 min, 8 min, 16 min, 32 min" and started "none"

      Examples:
        | jobs                 |
        | resolve: failure     |
        | merge: success again |

    Scenario: a start that GitHub refuses is not asked again, and nothing of it says that no answer came
      Given a run of the merge chain woken by the run 50, whose jobs ended so: "resolve: failure"
      And GitHub refuses the start of a run
      When the program again runs
      Then it refuses, saying "decide-again: GitHub POST /repos/o/r/actions/workflows/pipeline-after-merge.yml/dispatches: HTTP 403"
      And it waited "1 min" and started "none"

  Rule: it is given the run that woke this one, and refuses anything else

    Scenario: a run that was itself asked for hands on the run it was given
      Given a run of the merge chain asked for with the run "12", whose jobs ended so: "resolve: failure"
      When the program again runs
      Then it ends with 0, saying "::notice title=Decide again::a new run decides again on run 12"
      And it waited "1 min" and started "run=12 since=1000000000000"

    Scenario Outline: it refuses <case>
      Given a run of the merge chain woken by the run 50, whose jobs ended so: "resolve: failure"
      But its step is given <case>
      When the program again runs
      Then it refuses, saying "decide-again: <error>"
      And it waited "none" and started "none"

      Examples:
        | case                            | error                                           |
        | a run that is not a number      | invalid source run ID                           |
        | a run with a word after it      | invalid source run ID                           |
        | an event of no run              | the field id of an answer that is not an object |
        | a time that is not one          | the time given is not one that has passed       |
        | a time with a word after it     | the time given is not one that has passed       |
        | a time to come                  | the time given is not one that has passed       |
        | jobs that are not JSON          | the event is not JSON                           |
        | jobs that are a list            | the jobs of this run are not given              |
        | a job without its result        | an answer without the field result              |
        | a job without its outputs       | an answer without the field outputs             |
        | no jobs                         | the step sets no NEEDS                          |
        | no token                        | GH_TOKEN is required                            |
        | no run attempt                  | the step sets no GITHUB_RUN_ATTEMPT             |
        | a repository that is not a name | invalid repository                              |
