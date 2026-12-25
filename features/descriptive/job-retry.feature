Feature: A job that stopped for want of an answer, of time or of a machine is run again, until it is done
  From 28 to 29 November 2026, 22 of 42 runs of the Claude review failed on the limit of their account, and nothing ran
  them again: the event of a run is past. scripts/ci_job_retry.py, started by job-retry.yml, reads the word the failed
  job left and runs it again. The wait doubles, so no limit is too long and no number of attempts is chosen here
  (docs/design/journal/426.md). From 21 to 23 December 2026, nine runs of the gate on main were red because GitHub found
  no macOS machine: such a job starts again at once. So does one that GitHub lost, with its machine or for want of an
  answer to a step that only asks, and it waits when it was lost before. The merge chain starts itself again, by its job
  decide-again (docs/design/journal/445.md): that job alone is run again here. Nothing starts for what nobody waits for
  any more. All of it runs against a GitHub in memory.

  Scenario Outline: a run of <file> that says <word>, swept at <now>
    Given a run of "<file>" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "<word>"
    When the retry sweeps at "2026-12-20T<now>Z", the last sweep having run at "2026-12-20T<last>Z"
    Then it runs "<again>" again, and the pull request reads "<wait>"

    Examples:
      | file              | word        | last     | now      | again   | wait                                                                |
      | claude-review.yml | RATE_LIMIT  | 00:17:00 | 01:17:00 |         | pending: a job got no answer: runs again after 2026-12-20T02:00:00Z |
      | claude-review.yml | RATE_LIMIT  | 01:17:00 | 02:17:00 | job 410 | pending: a job got no answer: attempt 2 started                     |
      | claude-review.yml | PROVIDER    | 01:17:00 | 02:00:00 | job 410 | pending: a job got no answer: attempt 2 started                     |
      | claude-review.yml | RATE_LIMIT  | 00:17:00 | 05:17:00 | job 410 | pending: a job got no answer: attempt 2 started                     |
      | claude-review.yml | RATE_LIMIT  | 01:17:00 | 01:59:59 |         |                                                                     |
      | claude-review.yml | RATE_LIMIT  | 02:00:00 | 02:17:00 |         |                                                                     |
      | claude-review.yml | AUTH        | 00:17:00 | 05:17:00 |         |                                                                     |
      | claude-review.yml | ACCOUNT     | 00:17:00 | 05:17:00 |         |                                                                     |
      | claude-review.yml | REQUEST     | 00:17:00 | 05:17:00 |         |                                                                     |
      | claude-review.yml | UNAVAILABLE | 00:17:00 | 05:17:00 |         |                                                                     |
      | oncall.yml        | RATE_LIMIT  | 01:17:00 | 02:17:00 | job 410 |                                                                     |
      | loop.yml          | UNREACHED   | 01:17:00 | 02:17:00 | job 410 |                                                                     |
      | loop.yml          | UNREACHED   | 00:17:00 | 01:17:00 |         |                                                                     |
      | loop.yml          | TIME_SPENT  | 00:17:00 | 01:17:00 | job 410 |                                                                     |

  Scenario Outline: a review where <change>
    Given a run of "claude-review.yml" created at "2026-12-20T00:00:00Z" whose attempt 2 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T05:17:00Z", the last sweep having run at "2026-12-20T00:17:00Z"
    Then it runs "<again>" again, and the pull request reads "<wait>"

    Examples:
      | change                                                               | again   | wait                                                             |
      | another failed job says it                                           | job 411 | pending: a job got no answer: attempt 3 started                  |
      | two failed jobs say it                                               | 41      | pending: a job got no answer: attempt 3 started                  |
      | two failed jobs say it beside another                                | job 411 | pending: a job got no answer: attempt 3 started, 1 more after it |
      | two failed jobs say it and another waited for them                   | 41      | pending: a job got no answer: attempt 3 started                  |
      | its note is on the attempt before                                    | job 410 | pending: a job got no answer: attempt 3 started                  |
      | the note has another title                                           |         |                                                                  |
      | the run is of another branch                                         |         |                                                                  |
      | the run is of the main branch of a fork                              |         |                                                                  |
      | its pull request is a draft                                          |         |                                                                  |
      | its pull request is closed                                           |         |                                                                  |
      | its pull request has another head                                    |         |                                                                  |
      | its pull request comes from a fork                                   |         |                                                                  |
      | its pull request is closed, and another branch has one on its commit |         |                                                                  |
      | another branch has a pull request on its commit too                  | job 410 | pending: a job got no answer: attempt 3 started                  |
      | the branch it read has a pull request into each of a hundred others  | job 410 | pending: a job got no answer: attempt 3 started                  |
      | a newer review of its head was admitted                              |         |                                                                  |
      | a newer review that says it is of its head read another              | job 410 | pending: a job got no answer: attempt 3 started                  |
      | a newer review of its head found it reviewed already                 | job 410 | pending: a job got no answer: attempt 3 started                  |
      | its title names no commit                                            | job 410 |                                                                  |
      | it was dispatched with the title of a review                         | job 410 |                                                                  |
      | the review is the one of security                                    | job 410 |                                                                  |
      | the review is the one of security, and its pull request is closed    |         |                                                                  |
      | a newer review of security read its pull request                     |         |                                                                  |
      | a newer review of security read another branch                       | job 410 |                                                                  |
      | it says to wait, and GitHub gives the runs of every end              | job 410 | pending: a job got no answer: attempt 3 started                  |
      | it succeeded, its wait written                                       |         | success: the review ran                                          |
      | it succeeded, no wait written                                        |         |                                                                  |
      | it succeeded, and its title names no commit                          |         |                                                                  |
      | it succeeded at its first attempt, its wait written by another run   |         | success: the review ran                                          |
      | it succeeded, and only found its head reviewed already               |         |                                                                  |

  Scenario Outline: a run of the gate where <change>
    Given a run of "gate.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "AUTH"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T01:00:09Z", the last sweep having run at "2026-12-20T00:59:59Z"
    Then it runs "<again>" again, and the pull request reads ""

    Examples: GitHub found no machine, and the job that waited for one starts again at once with those that depend on it
      | change                                                       | again   |
      | a job met no machine                                         | job 410 |
      | a job met no machine and another failed                      | job 411 |
      | two jobs met no machine                                      | 41      |
      | two jobs met no machine and another failed                   | job 411 |
      | two jobs met no machine and a person cancelled another       | job 410 |
      | two jobs met no machine and another waited for them          | 41      |
      | two jobs met no machine and one that waited failed by itself | job 411 |
      | two jobs met no machine and one that waits failed before     | job 411 |
      | the job that met no machine is a copy of the attempt before  | job 410 |
      | one of the two that met no machine is a copy                 | 41      |
      | two jobs met no machine and another was skipped              | 41      |
      | two jobs met no machine and another ended neutral            | 41      |
      | a job of a pull request met no machine                       | job 410 |
      | a job of a draft met no machine                              | job 410 |
      | a job of a pull request into a stage met no machine          | job 410 |
      | a job of a pull request from a fork met no machine           | job 410 |

    Examples: a job that ran, or whose result nobody waits for any more
      | change                                                          | again |
      | a person cancelled a job in the queue                           |       |
      | a person cancelled the job that met no machine before           |       |
      | a job of another name met no machine before                     |       |
      | a job cancelled on its machine wrote those words                |       |
      | a job cancelled on its machine before its first step            |       |
      | a job that failed wrote those words                             |       |
      | a job that succeeded wrote those words                          |       |
      | a job of a closed pull request met no machine                   |       |
      | a job of a pull request from a fork that is gone met no machine |       |
      | a job of a pull request met no machine, under a newer head      |       |

    Examples: GitHub lost the machine, or did not answer a step that only asks
      | change                                                                  | again   |
      | a job lost its machine                                                  | job 410 |
      | a job lost its machine and another failed                               | job 411 |
      | two jobs lost their machine                                             | 41      |
      | two jobs lost their machine and another failed                          | job 411 |
      | a job lost its machine and another waited for it                        | job 410 |
      | a job lost its machine and another met none                             | job 411 |
      | a job lost its machine after a hundred that passed                      | job 410 |
      | a job failed at its checkout                                            | job 410 |
      | a job failed at a script of the gate that got no answer                 | job 410 |
      | a job failed at an action without a name                                | job 410 |
      | a job failed at the end of its checkout                                 | job 410 |
      | a job failed before its first step                                      | job 410 |
      | a job was cut by GitHub                                                 | job 410 |
      | a job had its machine shut down                                         | job 410 |
      | a job failed at the image of an action                                  | job 410 |
      | a job of a pull request failed at its checkout                          | job 410 |
      | a job of a pull request failed at a script of the gate that got no answer | job 410 |
      | a job of a pull request failed at the image of an action                | job 410 |
      | a job of a pull request failed before its first step                    | job 410 |
      | a job failed at its checkout and at what came after                     | job 410 |
      | a job of a pull request lost its machine                                | job 410 |
      | a job of a pull request from the main branch of a fork lost its machine | job 410 |
      | a job of the approval of a pull request lost its machine                | job 410 |
      | a job of the approval of a pull request from a fork lost its machine    | job 410 |
      | a job of a push to a branch lost its machine                            | job 410 |

    Examples: a job that repeats what others came to starts again with them, and by itself when each of them passed
      | change                                                                               | again   |
      | every job passed and the one that repeats the verdict got no answer                  | job 411 |
      | two producers lost their machine and the two jobs that repeat them waited            | 41      |
      | two replays lost their machine and the job that adds them waited                     | 41      |
      | two jobs lost their machine and the job that compares the producers failed by itself | job 411 |
      | every producer passed and the job that compares them failed                          |         |
      | the one that repeats a verdict finds no job of that name                             |         |
      | every job passed and the one that repeats the verdict got no answer, in a fork       |         |

    Examples: a job that failed for what it judges, or whose result nobody waits for any more
      | change                                                               | again |
      | a job failed at a step and at its upload                             |       |
      | a job failed at a step for want of a service                         |       |
      | a job failed at its checkout for want of what it asked for           |       |
      | a job failed at a step named almost like a checkout                  |       |
      | a job that failed at a step wrote that it lost its machine           |       |
      | a job stopped without a step that failed or a word                   |       |
      | a job of a closed pull request lost its machine                      |       |
      | a job of a pull request failed at a step of its own and wrote that it got no answer | |
      | a job of a push to a branch lost its machine, under a newer head     |       |
      | a job of a push to a branch lost its machine, and the branch is gone |       |
      | a job failed at a step named almost like the one of an image         |       |

    Examples: a run of a fork, whose author names its steps: no name says that GitHub lost a job
      | change                                                                                        | again |
      | a job of a pull request from a fork failed at its checkout                                    |       |
      | a job of a pull request from a fork failed at a script of the gate that got no answer         |       |
      | a job of a pull request from a fork failed at the image of an action                          |       |
      | a job of a pull request from a fork failed before its first step                              |       |
      | a job of a pull request from a fork failed at its checkout and wrote that it lost its machine |       |
      | a job of the approval of a pull request from a fork failed at its checkout                    |       |
      | a job of a pull request from a fork that is gone failed at its checkout                       |       |

  Scenario Outline: a run of the gate of a pull request, whose job met no machine, where <change>
    Given a run of "gate.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "AUTH"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T01:00:09Z", the last sweep having run at "2026-12-20T00:59:59Z"
    Then it runs "<again>" again, and the pull request reads ""

    Examples: a newer run of its concurrency group stands for it: started again, it would cancel that one
      | change                                                                 | again   |
      | a newer run of its pull request was started                            |         |
      | a newer run of its pull request was started in the same second         |         |
      | a newer run of its branch that names no pull request was started       |         |
      | it names no pull request, and a newer run of its branch was started    |         |
      | a newer run of its pull request was started after a hundred of another |         |
      | a run of its pull request was started before it                        | job 410 |
      | a newer run of another pull request of its branch was started          | job 410 |
      | a newer run of the same branch of a fork was started                   | job 410 |
      | a newer run of its branch was started by another event                 | job 410 |
      | a newer run of another branch was started                              | job 410 |
      | a newer run of another file was started                                | job 410 |

    Examples: a pull request is known by its number, else by its branch, and never by its commit
      | change                                                                       | again   |
      | its pull request was closed, and another of its branch is open on its commit |         |
      | its pull request was closed, and one of another branch is open on its commit |         |
      | it names no pull request, and one of its branch is open on its commit        | job 410 |
      | its branch has a pull request into each of a hundred others                  | job 410 |
      | the pull request of another file has the title of a run of the gate          | job 410 |

  Scenario Outline: a run of <file> is started again while what its title names is there: <change>
    Given a run of "<file>" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs "<again>" again, and the pull request reads ""

    Examples:
      | file           | change                                                             | again   |
      | claude.yml     | what it names is there                                             | job 410 |
      | claude.yml     | its issue is closed                                                |         |
      | claude.yml     | its title names no issue                                           |         |
      | claude.yml     | it is of the main branch of a fork, by an event of no pull request |         |
      | loop-stage.yml | what it names is there                                             | job 410 |
      | loop-stage.yml | its branch has another commit                                      |         |
      | loop-stage.yml | its branch is gone                                                 |         |
      | loop-stage.yml | its title names no branch                                          |         |
      | oncall.yml     | its issue is closed                                                | job 410 |

  Scenario Outline: a program that GitHub left without an answer writes <title> and <word>
    Given a run of "live.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "AUTH"
    And one of its jobs says "<title>" and "<word>"
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs "<again>" again, and the pull request reads ""

    Examples: the word counts under its title alone
      | title                  | word       | again   |
      | No answer              | GITHUB     | job 410 |
      | No answer              | RATE_LIMIT |         |
      | Claude session failure | GITHUB     |         |

  Scenario: the titles that the retry reads are those that the workflows write
    Then the title of a run of each workflow is the one that the retry reads
    And the retry knows each workflow whose newer run cancels the older one

  Scenario Outline: what a job writes starts nothing outside the files of the default branch: <change>
    Given a run of "gate.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs "<again>" again, and the pull request reads ""

    Examples:
      | change                                                             | again   |
      | it was dispatched on the default branch                            | job 410 |
      | it was pushed to another branch                                    |         |
      | it is of a pull request                                            |         |
      | it is of a pull request from the default branch                    |         |
      | it is of the approval of one from the default branch               |         |
      | it is of the main branch of a fork, by an event of no pull request |         |

  Scenario Outline: a job that GitHub loses again waits as long as its run lasts: <change>, attempt <attempt> of <file>, swept at <now>
    Given a run of "<file>" created at "2026-12-20T00:00:00Z" whose attempt <attempt> failed at "2026-12-20T01:00:00Z", saying "AUTH"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T<now>Z", the last sweep having run at "2026-12-20T<last>Z"
    Then it runs "<again>" again, and the pull request reads "<wait>"
    And it says "<line>"

    Examples:
      | file              | attempt | change                                               | last     | now      | again   | wait                                                                    | line                                                                   |
      | gate.yml          | 1       | a job failed at its checkout                         | 00:17:00 | 01:17:00 | job 410 |                                                                         | run 41: GitHub lost a job: attempt 2 started                           |
      | gate.yml          | 2       | a job failed at its checkout again                   | 00:17:00 | 01:17:00 |         |                                                                         | run 41: GitHub lost a job again: runs again after 2026-12-20T02:00:00Z |
      | gate.yml          | 2       | a job of a pull request lost its machine again       | 01:17:00 | 02:17:00 | job 410 |                                                                         | run 41: GitHub lost a job again: attempt 3 started                     |
      | claude-review.yml | 1       | a job lost its machine                               | 00:17:00 | 01:17:00 | job 410 |                                                                         | run 41: GitHub lost a job: attempt 2 started                           |
      | claude-review.yml | 2       | a job lost its machine again                         | 00:17:00 | 01:17:00 |         | pending: GitHub lost a job again: runs again after 2026-12-20T02:00:00Z | run 41: GitHub lost a job again: runs again after 2026-12-20T02:00:00Z |
      | gate.yml          | 2       | the one that repeats the verdict got no answer again | 00:17:00 | 01:17:00 |         |                                                                         | run 41: GitHub lost a job again: runs again after 2026-12-20T02:00:00Z |
      | gate.yml          | 2       | the one that repeats the verdict got no answer, then lost its machine beside a job that failed | 00:17:00 | 01:17:00 | | | run 41: GitHub lost a job again: runs again after 2026-12-20T02:00:00Z |

  Scenario Outline: a job that GitHub loses for the first time waits for nothing, whatever the attempt: <change>
    Given a run of "gate.yml" created at "2026-12-20T00:00:00Z" whose attempt 2 failed at "2026-12-20T01:00:00Z", saying "AUTH"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T01:17:00Z", the last sweep having run at "2026-12-20T00:17:00Z"
    Then it runs "<again>" again, and the pull request reads ""
    And it says "<line>"

    Examples:
      | change                                                                | again   | line                                         |
      | a job lost its machine, which failed by itself before                 | job 410 | run 41: GitHub lost a job: attempt 3 started |
      | a job lost its machine, and another had before                        | job 411 | run 41: GitHub lost a job: attempt 3 started |
      | the second of two lost jobs waits for the end of the first            | job 411 | run 41: GitHub lost a job: attempt 3 started |
      | a job lost its machine again, and another for the first time          | job 411 | run 41: GitHub lost a job: attempt 3 started |
      | the one that repeats the verdict waited before and gets no answer now | job 411 | run 41: GitHub lost a job: attempt 3 started |

  Scenario Outline: a run of the merge chain where <change>, swept at <now>
    Given a run of "pipeline-after-merge.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "AUTH"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T<now>Z", the last sweep having run at "2026-12-20T<last>Z"
    Then it runs "<again>" again, and the pull request reads ""

    Examples: the job that starts the chain again is run again alone, at once without a machine, else after the wait
      | change                                                       | last     | now      | again   |
      | its job decide-again got no answer                           | 01:17:00 | 02:17:00 | job 410 |
      | its job decide-again got no answer                           | 00:17:00 | 01:17:00 |         |
      | its jobs resolve and decide-again got no answer              | 01:17:00 | 02:17:00 | job 411 |
      | its job decide-again got no answer, and merge met no machine | 01:17:00 | 02:17:00 | job 411 |
      | its job decide-again met no machine                          | 00:17:00 | 01:17:00 | job 410 |
      | its jobs resolve and decide-again met no machine             | 00:17:00 | 01:17:00 | job 411 |
      | its job decide-again lost its machine                        | 00:17:00 | 01:17:00 | job 410 |

    Examples: GitHub refused the new run, or the program the event: a person reads why
      | change                      | last     | now      | again |
      | its job decide-again failed | 01:17:00 | 02:17:00 |       |
      | its job decide-again failed | 00:17:00 | 01:17:00 |       |

    Examples: its other jobs are left to it
      | change                                                            | last     | now      | again |
      | its job resolve failed and decide-again succeeded                 | 01:17:00 | 02:17:00 |       |
      | its job merge met no machine and decide-again succeeded           | 00:17:00 | 01:17:00 |       |
      | its job merge lost its machine and decide-again succeeded         | 00:17:00 | 01:17:00 |       |
      | its job resolve failed at its checkout and decide-again succeeded | 00:17:00 | 01:17:00 |       |
      | its job resolve says the model did not answer                     | 01:17:00 | 02:17:00 |       |
      | its job resolve says that its time is spent                       | 00:17:00 | 01:17:00 |       |
      | a person cancelled its job decide-again                           | 01:17:00 | 02:17:00 |       |

  Scenario Outline: what is said of a run of the merge chain where <change>
    Given a run of "pipeline-after-merge.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "AUTH"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T00:17:00Z"
    Then it says "<line>"

    Examples:
      | change                              | line                                                    |
      | its job decide-again got no answer  | run 41: a job got no answer: attempt 2 started          |
      | its job decide-again met no machine | run 41: GitHub gave a job no machine: attempt 2 started |

  Scenario Outline: a job that GitHub runs for the owner alone would be skipped here, its run a success with nothing done
    Given a run of "<file>" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "AUTH"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T00:17:00Z"
    Then it runs "<again>" again, and the pull request reads ""

    Examples: the owner starts it again
      | file                      | change                                          | again |
      | pull-request-delivery.yml | its job "publish" lost its machine              |       |
      | pull-request-delivery.yml | its job "publish" met no machine                |       |
      | pull-request-delivery.yml | its job "publish" got no answer                 |       |
      | intent-delivery.yml       | its job "deliver-intent / prepare" got no answer |      |
      | intent-delivery.yml       | its job "deliver-intent / publish" got no answer |      |
      | specimens.yml             | its job "Read what the branch owes" lost its machine | |

    Examples: another job of these files, and one of the same name in another file, are for whoever starts them
      | file          | change                                | again   |
      | bands.yml     | its job "publish" got no answer       | job 410 |
      | specimens.yml | its job "Replay one" lost its machine | job 410 |

  Scenario: the jobs that GitHub runs for the owner alone are read in the workflows
    Then the retry knows each job that GitHub runs for the owner alone, and no other

  Scenario Outline: what is said of a run of loop.yml that says <word>, whose attempt <attempt> <change>
    Given a run of "loop.yml" created at "2026-12-20T00:00:00Z" whose attempt <attempt> failed at "2026-12-20T01:00:00Z", saying "<word>"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it says "<line>"

    Examples:
      | word      | attempt | change                       | line                                               |
      | UNREACHED | 1       | what it names is there       | run 41: a job got no answer: attempt 2 started     |
      | AUTH      | 2       | a job lost its machine again | run 41: GitHub lost a job again: attempt 3 started |

  Scenario Outline: what is said of a run of loop.yml, swept as it ended, where <word> is written and <change>
    Given a run of "loop.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "<word>"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T01:17:00Z", the last sweep having run at "2026-12-20T00:17:00Z"
    Then it says "<line>"

    Examples:
      | word       | change                 | line                                                    |
      | TIME_SPENT | what it names is there | run 41: a stage is longer than a job: attempt 2 started |
      | AUTH       | a job lost its machine | run 41: GitHub lost a job: attempt 2 started            |

  Scenario Outline: a run that ended in the second the last sweep began is looked at by the next one: <change>
    Given a run of "claude-review.yml" created at "2026-12-20T01:00:00Z" whose attempt 2 failed at "2026-12-20T01:17:00Z", saying "RATE_LIMIT"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs "<again>" again, and the pull request reads "<wait>"

    Examples:
      | change                                 | again   | wait                                            |
      | two failed jobs say it                 | 41      | pending: a job got no answer: attempt 3 started |
      | a job met no machine                   | job 410 |                                                 |
      | a job of a pull request met no machine | job 410 |                                                 |
      | it succeeded, its wait written         |         | success: the review ran                         |

  Scenario Outline: a job without a machine is asked for once per attempt: <change>, seen by the last sweep
    Given a run of "gate.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "AUTH"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs "" again, and the pull request reads ""

    Examples:
      | change                                 |
      | a job met no machine                   |
      | a job of a pull request met no machine |

  Scenario Outline: GitHub runs a run again fifty times, and this says when it is over: attempt <attempt>
    Given a run of "gate.yml" created at "2026-12-20T00:00:00Z" whose attempt <attempt> failed at "2026-12-20T01:00:00Z", saying "AUTH"
    And a job met no machine, for that run
    When the retry sweeps at "2026-12-20T01:17:00Z", the last sweep having run at "2026-12-20T00:17:00Z"
    Then it runs "<again>" again, and the pull request reads ""
    And it says "<line>"

    Examples:
      | attempt | again   | line                                                                                          |
      | 50      | job 410 | run 41: GitHub gave a job no machine: attempt 51 started                                      |
      | 51      |         | run 41: GitHub gave a job no machine: GitHub runs it again no more, a person starts a new run |

  Scenario: a review at its last attempt says on its pull request that a person starts a new run
    Given a run of "claude-review.yml" created at "2026-12-20T00:00:00Z" whose attempt 51 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs "" again, and the pull request reads "failure: a job got no answer: GitHub runs it again no more, a person starts a new run"

  Scenario: the first sweep ever looks at the thirty days GitHub runs a run again
    Given a run of "claude-review.yml" created at "2026-12-01T00:00:00Z" whose attempt 1 failed at "2026-12-01T01:00:00Z", saying "RATE_LIMIT"
    When the retry sweeps at "2026-12-20T05:17:00Z", the last sweep having run at ""
    Then it runs "job 410" again, and the pull request reads "pending: a job got no answer: attempt 2 started"

  Scenario Outline: a wait that would end after GitHub stops running the run is told to a person: <ended>
    Given a run of "claude-review.yml" created at "2026-12-01T00:00:00Z" whose attempt 9 failed at "<ended>", saying "RATE_LIMIT"
    When the retry sweeps at "2026-12-16T00:17:00Z", the last sweep having run at "2026-12-15T22:17:00Z"
    Then it runs "" again, and the pull request reads "<wait>"

    Examples:
      | ended                | wait                                                                                  |
      | 2026-12-15T23:59:00Z | pending: a job got no answer: runs again after 2026-12-30T23:58:00Z                   |
      | 2026-12-16T00:00:00Z | failure: a job got no answer: GitHub runs it again no more, a person starts a new run |

  Scenario: a cause that waits for nothing starts the run again as long as GitHub does, whatever a wait would last
    Given a run of "gate.yml" created at "2026-12-01T00:00:00Z" whose attempt 9 failed at "2026-12-20T00:00:00Z", saying "AUTH"
    And a job met no machine, for that run
    When the retry sweeps at "2026-12-20T00:17:00Z", the last sweep having run at "2026-12-19T23:17:00Z"
    Then it runs "job 410" again, and the pull request reads ""

  Scenario Outline: a limit of <what> is met without a number for it
    Given a run of "loop.yml" created at "2026-12-01T00:00:00Z" whose attempt 1 failed at "2026-12-01T00:02:00Z", saying "UNREACHED"
    Then swept every hour, a limit that lasts <limit> hours is met by the attempts that start at the hours "<hours>"

    Examples:
      | what       | limit | hours                    |
      | an instant | 0     | 0                        |
      | five hours | 5     | 0 1 3 7                  |
      | a week     | 168   | 0 1 3 7 15 31 63 127 255 |

  Scenario: thousands of runs of the month cost a sweep a few calls
    Given a run of "claude-review.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    And 5000 runs of the month that failed for another reason
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs "job 410" again, and the pull request reads "pending: a job got no answer: attempt 2 started"
    And it looked into 1 runs, in fewer than 40 calls

  Scenario: a run GitHub refuses to run again holds back no other
    Given a run of "oncall.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    And 1000 other runs like it, the first of which GitHub refuses
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs 1000 again and names the one it could not: "CalledProcessError"

  Scenario Outline: a run GitHub gives in a form the retry cannot read holds back no other: its end is <ended>
    Given a run of "oncall.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    And 2 other runs like it, the first of which ended at <ended>
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs 2 again and names the one it could not: "<error>"

    Examples:
      | ended       | error      |
      | null        | RunsError  |
      | "yesterday" | ValueError |

  Scenario Outline: a job GitHub gives in a form the retry cannot read holds back no other run: its <field> is no number
    Given a run of "oncall.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    And 2 other runs like it, the first of which has a job whose <field> is null
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs 2 again and names the one it could not: "RunsError"

    Examples:
      | field       |
      | id          |
      | run_attempt |

  Scenario: a job that repeats what others came to is no failure of its own
    Then each job that repeats what others came to is red for them at the step the retry knows

  Scenario: the steps that only ask GitHub are read in the workflows
    Then the retry knows each step that only asks GitHub by its name, and no other step has such a name

  Scenario: every job that calls the model says why it failed, by the one program that names it
    Then every job that calls the model says why it failed, by the one program that names it

  Scenario: a session of the model that starts again does nothing twice
    Each one only reads GitHub: what it answers is posted by another job, which knows what it said already.
    Then no job that gives a session to the model may write on GitHub

  Scenario Outline: a session that could write, because <change>, is refused
    Then a review whose session could write, because <change>, is refused for that

    Examples:
      | change                                                    |
      | its job may write the contents                            |
      | its job says nothing of its rights, nor does the workflow |
      | its job has every right, in one word                      |
      | its job holds the key of an App                           |
      | it is given another token                                 |
      | it is given no token                                      |

  Scenario: job-retry.yml runs from main, when a run it may start again ends and on its schedule, with the permissions it names
    Then the retry workflow runs from main alone, with the permissions it names
    And it listens to every other workflow that starts by itself, and to no other

  Scenario Outline: a run that ended in <conclusion> at attempt <attempt> <wakes> the retry
    Then a run that ended in "<conclusion>" at attempt <attempt> "<wakes>" the retry

    Examples:
      | conclusion | attempt | wakes         |
      | failure    | 1       | wakes         |
      | failure    | 2       | wakes         |
      | success    | 2       | wakes         |
      | success    | 1       | does not wake |
      | cancelled  | 1       | does not wake |
      | skipped    | 1       | does not wake |

  Scenario Outline: a copy of job-retry.yml <kind> is rejected
    Then a copy of the retry workflow <kind> is rejected

    Examples:
      | kind                                                      |
      | triggered by a pull request too                           |
      | woken by the start of a run                               |
      | that reads the event of the run                           |
      | with a write permission on the contents                   |
      | where a run that skips the job takes a place in the queue |
      | with a secret                                             |
      | running the script of the pull request                    |
      | running the script of a branch by its name                |
