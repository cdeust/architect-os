Feature: The programs of the merge chain (application and composition root, over the forge and the verifier in memory)
  The three programs of pipeline-after-merge.yml, resolve, verdict and merge, run through main.ts with every dependency
  injected: GitHub answers from memory, keyed by the exact call, and the verifier of receipts answers by predicate type
  and by the bytes that the receipt of a gate is about. The runs, the pull requests and the lists of them are held once:
  the memory filters them as GitHub does by branch, by base and by commit, and refuses an address that it does not have.
  Each case is one change to a pull request #7 of o/r whose head 1111…, reviewed by run 12, approved by its owner o, and
  judged green by gate run 50 with its two jobs and its receipt (docs/design/journal/407.md, 445.md). A wait ends green,
  writes no output and says why in a notice. A failure is red and says why on stderr. One that refuses for what it read
  writes that it is settled; one that lost an answer writes nothing, and a new run decides again (again.feature).

  Rule: the resolver decides approve or block on the commit, and writes it

    The check states the gate and the review: an approving review is decided, and its success posted, while the merge
    waits. What is no wait (a hold a person put, an answer it does not read) does not stop the check either: the job merge
    reads it again, fails and says it. A block is that of the commit: it needs neither a gate nor an open pull request.

    Scenario Outline: the resolver approves on <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=true\npr_numbers=7\ngate=50\nreason=Claude approves this head: the check of the verdict, then the merge\n"

      Examples:
        | case                                                          |
        | the base                                                      |
        | an approval woken by its review                               |
        | the approval of the owner                                     |
        | an approval of a branch with a line separator in its name     |
        | decisions changed here alone                                  |
        | decisions changed on main alone                               |
        | decisions changed here and on main                            |
        | a review woken on a head whose pull requests are elsewhere    |
        | an older review running                                       |
        | a review list of two pages                                    |
        | a gate run of a name that its author chose                    |
        | a gate run that GitHub does not list yet                      |
        | a gate run that failed, then passed when it was started again |
        | a title that holds the merge                                  |
        | a label that holds the merge                                  |
        | a label named hold                                            |
        | a draft state that is not a boolean                           |
        | a title that is not text                                      |
        | labels that are not a list                                    |
        | the approvals refused                                         |
        | changes requested, then an approval                           |
        | an approval, then a comment                                   |
        | an approval, then changes another account requests            |
        | an approval on the second page                                |
        | a pull request whose author is gone                           |

    Scenario Outline: the resolver blocks on <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: Claude review verdict is block", its error "(none)" and its outputs "decision=block\nhead_sha=1111111111111111111111111111111111111111\nreview=<review>\nreason=merge held: Claude review verdict is block\n"

      Examples:
        | case                                         | review |
        | a block                                      | 12/1   |
        | a block whose gate run is refused            | 12/1   |
        | a block woken by a gate run that failed      | 12/1   |
        | a block woken by its review                  | 12/1   |
        | the approval of the owner on a blocked head  | 12/1   |
        | a draft that blocks                          | 12/1   |
        | a block with no open pull request            | 12/1   |
        | a block whose pull requests cannot be listed | 12/1   |
        | a block whose required receipt is refused    | 12/1   |
        | a block whose required receipt disagrees     | 12/1   |
        | a block whose required receipt agrees        | 12/1   |
        | a newer block over the approval              | 13/1   |

    Scenario Outline: the resolver approves and starts no merge on <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::<wait>", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=false\npr_numbers=\ngate=50\nreason=<wait>\n"

      Examples:
        | case                                         | wait                                                                                                |
        | no approval                                  | merge held: the owner has not approved this head                                                    |
        | an approval of an older head                 | merge held: the owner has not approved this head                                                    |
        | an approval of another account               | merge held: the owner has not approved this head                                                    |
        | an approval of an App named as the owner     | merge held: the owner has not approved this head                                                    |
        | an approval of an account that is gone       | merge held: the owner has not approved this head                                                    |
        | an approval, then changes requested          | merge held: the owner has not approved this head                                                    |
        | an approval, then dismissed                  | merge held: the owner has not approved this head                                                    |
        | a notice that claims an approval nobody gave | merge held: the owner has not approved this head                                                    |
        | a pull request the owner opened              | merge held: the owner cannot approve their own pull request, open it with pull-request-delivery.yml |
        | a draft                                      | merge held: PR is a draft                                                                           |
        | a draft with a label that holds the merge    | merge held: PR is a draft                                                                           |

    Scenario Outline: the resolver waits on <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::<wait>", its error "(none)" and its outputs "(none)"

      Examples:
        | case                                                                | wait                                                                                                                                  |
        | a head that moved                                                   | PR head advanced after testing                                                                                                        |
        | a gate run on a superseded head                                     | PR head advanced after testing                                                                                                        |
        | a review woken on a superseded head                                 | PR head advanced after testing                                                                                                        |
        | a run before this one on a superseded head                          | PR head advanced after testing                                                                                                        |
        | a superseded head also held by a pull request whose fork is deleted | PR head advanced after testing                                                                                                        |
        | a closed pull request                                               | merge held: no open pull request into main has this commit as its head                                                                |
        | a closed draft                                                      | merge held: no open pull request into main has this commit as its head                                                                |
        | a merged pull request                                               | merge held: no open pull request into main has this commit as its head                                                                |
        | a head of a fork                                                    | merge held: no open pull request into main has this commit as its head                                                                |
        | a base of another branch                                            | merge held: no open pull request into main has this commit as its head                                                                |
        | a base of another repository                                        | merge held: no open pull request into main has this commit as its head                                                                |
        | a review woken on a head no pull request holds                      | merge held: no open pull request into main has this commit as its head                                                                |
        | a review woken on a commit only pull requests elsewhere hold        | merge held: no open pull request into main has this commit as its head                                                                |
        | a gate run of a fork                                                | merge held: the head is a branch of another repository, whose commits a maintainer takes on a branch of this one                      |
        | a gate run of a fork deleted since                                  | merge held: the head is a branch of another repository, whose commits a maintainer takes on a branch of this one                      |
        | a notice on a head of a fork                                        | merge held: the head is a branch of another repository, whose commits a maintainer takes on a branch of this one                      |
        | an approval that came before the gate began                         | merge held: no gate of this pull request ran on this head                                                                             |
        | an approval that came before the gate ended                         | merge held: the gate run 50 attempt 1 has not ended, and its end wakes the resolver                                                   |
        | an approval that came before the review                             | merge held: no Claude review ran on this head                                                                                         |
        | a gate run that failed                                              | merge held: the gate run 50 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit |
        | a gate run that passed, then failed when it was started again       | merge held: the gate run 50 attempt 2 ended in failure, and an older success does not stand in for it: run it again, or push a commit |
        | a gate run started again between its jobs and its state             | merge held: the gate run 50 attempt 2 has not ended, and its end wakes the resolver                                                   |
        | a gate run read again of another head                               | merge held: no gate of this pull request ran on this head                                                                             |
        | a gate run read again of a fork                                     | merge held: no gate of this pull request ran on this head                                                                             |
        | a gate run read again of another file                               | merge held: no gate of this pull request ran on this head                                                                             |
        | a gate run read again of a push                                     | merge held: no gate of this pull request ran on this head                                                                             |
        | a gate run read again of another branch                             | merge held: no gate of this pull request ran on this head                                                                             |
        | a gate receipt from before the pull requests were named             | merge held: the receipt of the gate run 50 attempt 1 is of the kind that names no pull request; merge main into its branch: the gate of that new head names it, and with its review and its approval it merges                |
        | a notice of another file                                            | merge held: the run that woke the resolver is not a completed notice of an approval                                                   |
        | a notice of another event                                           | merge held: the run that woke the resolver is not a completed notice of an approval                                                   |
        | a notice that has not completed                                     | merge held: the run that woke the resolver is not a completed notice of an approval                                                   |
        | a notice that was skipped                                           | merge held: the run that woke the resolver is not a completed notice of an approval                                                   |
        | no review run                                                       | merge held: no Claude review ran on this head                                                                                         |
        | a review run whose title names two branches                         | merge held: no Claude review ran on this head                                                                                         |
        | a review run without a verdict                                      | merge held: Claude has given no verdict on this head                                                                                  |
        | an approval of a run that failed                                    | merge held: Claude has given no verdict on this head                                                                                  |
        | a newer review running                                              | merge held: a newer review of this head is running, or ran again without a verdict                                                    |
        | a newer review run again without a verdict                          | merge held: a newer review of this head is running, or ran again without a verdict                                                    |
        | a review woken on a review not completed                            | merge held: the review that woke the resolver is not a completed run of the default branch's file                                     |
        | a review woken on a run of another file                             | merge held: the review that woke the resolver is not a completed run of the default branch's file                                     |

    Scenario: a step that gives no output file is refused, with nowhere to say so
      When the program "resolve" runs on "no output file"
      Then the program fails with "post-merge: the step sets no GITHUB_OUTPUT" and has nowhere to write

    Scenario Outline: the resolver fails on <case>
      When the program "resolve" runs on "<case>"
      Then the program fails with "post-merge: <error>" and says that it refuses

      Examples:
        | case                                               | error                                                                                                                                                                                                 |
        | a head that is null                                | the field repo of an answer that is not an object                                                                                                                                                     |
        | pull requests that cannot be listed                | GitHub GET /repos/o/r/pulls?state=open&base=main&head=o:feature&per_page=100&page=1: HTTP 403                                                                                                         |
        | a review list that is not a list                   | GitHub returned an invalid record list                                                                                                                                                                |
        | a review list whose artifact names no run          | an artifact of the Claude review names no run                                                                                                                                                         |
        | another repository in the event                    | event repository differs                                                                                                                                                                              |
        | an event without its run                           | missing workflow_run                                                                                                                                                                                  |
        | a repository that is not a name                    | invalid repository                                                                                                                                                                                    |
        | a gate run of another file                         | source workflow differs                                                                                                                                                                               |
        | a gate run of a push                               | source workflow differs                                                                                                                                                                               |
        | a gate run whose id is text                        | invalid source run ID                                                                                                                                                                                 |
        | a gate run whose head is short                     | GitHub did not return a full commit SHA                                                                                                                                                               |
        | a gate run without its branch                      | the run names no branch                                                                                                                                                                               |
        | a gate run of a branch without a name              | the run names no branch                                                                                                                                                                               |
        | a gate list whose run has no number                | invalid source run ID                                                                                                                                                                                 |
        | a gate run read again with another id              | source run identity changed                                                                                                                                                                           |
        | a gate run read again that is not an object        | source run identity changed                                                                                                                                                                           |
        | a notice whose head is short                       | GitHub did not return a full commit SHA                                                                                                                                                               |
        | a gate whose macOS job failed                      | source merge gate requires completed gate-macos                                                                                                                                                       |
        | a gate whose Linux job is running again            | source merge gate requires completed gate-linux                                                                                                                                                       |
        | a gate without its Linux job                       | source merge gate requires exactly one gate-linux job                                                                                                                                                 |
        | a gate run without a receipt                       | the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: gh attestation verify refused the receipt                        |
        | a gate receipt that no verified answer gives       | the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: no verified receipt                                              |
        | a gate receipt the verifier did not complete       | the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: gh attestation verify did not complete                           |
        | a gate receipt that names no pull request          | the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: it names none                                                    |
        | a gate receipt without the proof of the commit     | the receipt of the gate run 50 attempt 1 does not say that both verdict jobs passed on a merge into main, with the proof of its decisions: close the pull request and open it again, or push a commit |
        | a gate receipt of a merge into another branch      | the receipt of the gate run 50 attempt 1 does not say that both verdict jobs passed on a merge into main, with the proof of its decisions: close the pull request and open it again, or push a commit |
        | a review woken on a run of a fork                  | source head repository differs                                                                                                                                                                        |
        | a review woken on a run read again with another id | source run identity changed                                                                                                                                                                           |
        | a review woken without an id                       | invalid source run ID                                                                                                                                                                                 |
        | a review receipt required and refused              | the review run 12 has no receipt signed by .github/workflows/claude-review.yml of the default branch: no receipt of the review binds this run, attempt, pull request and head                         |
        | a review receipt required that disagrees           | the review run 12 signed block, its step says approve                                                                                                                                                 |
        | a review run that names no attempt                 | the review run names no attempt                                                                                                                                                                       |
        | an event that is not JSON                          | the event is not JSON                                                                                                                                                                                 |
        | no token                                           | GH_TOKEN is required                                                                                                                                                                                  |
        | no event file                                      | the step sets no GITHUB_EVENT_PATH                                                                                                                                                                    |
        | no run attempt                                     | the step sets no GITHUB_RUN_ATTEMPT                                                                                                                                                                   |

    Scenario Outline: the resolver loses its answer on <case>
      When the program "resolve" runs on "<case>"
      Then the program is lost with "post-merge: <error>" and writes no output

      Examples:
        | case                                          | error                                                                                                                                |
        | a review list refused                         | GitHub GET /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1: HTTP 500 |
        | a review run refused                          | GitHub GET /repos/o/r/actions/runs/12: HTTP 500                                                                                      |
        | a gate receipt that did not come              | the words of the network                                                                                                             |
        | a gate receipt from before, that did not come | the words of the network                                                                                                             |
        | a review receipt required that did not come   | the words of the network                                                                                                             |

  Rule: a new run of the file is given the run that woke an earlier one, and decides on it as on that of an event

    The job `decide-again` starts one when another merge changed what decides, and a person can (journal 430). What GitHub
    says of the run now is judged by the same rules as an event: a number opens nothing that its own completion would not.

    Scenario Outline: the resolver is given <case>, and decides as if it had just ended
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=true\npr_numbers=7\ngate=50\nreason=Claude approves this head: the check of the verdict, then the merge\n"

      Examples:
        | case                                     |
        | the number of the gate run               |
        | the number of the review run             |
        | the number of the notice of the approval |
        | a number of one digit                    |
        | a number of eleven digits                |

    Scenario: the run is read by its number first, then all that a decision reads
      When the program "resolve" runs on "the number of the gate run"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                          |
        | job-token | GET | /repos/o/r/commits/1111111111111111111111111111111111111111/pulls?per_page=100&page=1                                               |
        | job-token | GET | /repos/o/r/pulls?state=open&base=main&head=o:feature&per_page=100&page=1                                                            |
        | job-token | GET | /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1                     |
        | job-token | GET | /repos/o/r/actions/runs/12                                                                                                          |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                 |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1                                                                      |
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                          |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                      |

    Scenario Outline: the resolver refuses <case>
      When the program "resolve" runs on "<case>"
      Then the program fails with "post-merge: <error>" and says that it refuses

      Examples:
        | case                                      | error                                            |
        | a number that is not a text               | invalid source run ID                            |
        | a number with a zero before it            | invalid source run ID                            |
        | a number with a word before it            | invalid source run ID                            |
        | a number with a word after it             | invalid source run ID                            |
        | no number                                 | invalid source run ID                            |
        | inputs that are not an object             | the field run of an answer that is not an object |
        | a number that GitHub answers with another | source run identity changed                      |
        | a number that GitHub answers with a list  | source run identity changed                      |
        | the number of a run of another repository | event repository differs                         |

    Scenario Outline: the resolver waits when it is given <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::<wait>", its error "(none)" and its outputs "(none)"

      Examples:
        | case                                 | wait                                                                                                                                  |
        | the number of a gate run that failed | merge held: the gate run 50 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit |

  Rule: a new start hands on what an earlier run merged, whatever it still finds of the gate and of the review

    A run can merge and lose its machine before the commit was given to the tests: the commit is in main, and nothing else
    looks for it. The new start is given the run that woke the lost one. What GitHub says was merged since then is handed
    to the test, unless a run of the push gate covers it, and its issues are closed.

    Scenario Outline: the resolver hands on <case>, to test
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "PR #7: merged by a run before this one, left to test: 3333333333333333333333333333333333333333", its error "(none)" and its outputs "merged_numbers=7\nuntested_shas=3333333333333333333333333333333333333333\n"

      Examples:
        | case                                                                   |
        | a merge of a run before this one                                       |
        | a merge of a run before this one, whose push run judges nothing        |
        | a merge of a run before this one, whose gate and review cannot be read |
        | a merge of a run before this one, that a review woke                   |
        | a merge of a run before this one, that the approval woke               |
        | a merge of an earlier attempt of this run                              |
        | a merge in the second when the run that woke an earlier one began      |

    Scenario: a commit that a push run covers is not tested twice, and the first page of runs is enough to know it
      When the program "resolve" runs on "a merge of a run before this one, already tested on main"
      Then the program ends with 0, its last line "PR #7: merged by a run before this one, and tested", its error "(none)" and its outputs "merged_numbers=7\nuntested_shas=\n"
      And the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                        |
        | job-token | GET | /repos/o/r/commits/1111111111111111111111111111111111111111/pulls?per_page=100&page=1                                             |
        | job-token | GET | /repos/o/r/pulls?state=open&base=main&head=o:feature&per_page=100&page=1                                                          |
        | job-token | GET | /repos/o/r/actions/workflows/gate-push.yml/runs?branch=main&head_sha=3333333333333333333333333333333333333333&per_page=100&page=1 |

    Scenario: a merge from before the run that woke an earlier one began is not one that it lost
      When the program "resolve" runs on "a merge from before the run that woke an earlier one began"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: no open pull request into main has this commit as its head", its error "(none)" and its outputs "(none)"

    Scenario: a run that does not say when it began bounds nothing
      When the program "resolve" runs on "a merge of a run before this one, given a run that does not say when it began"
      Then the program fails with "post-merge: the source run does not say when it was created" and says that it refuses

    Scenario: a merge whose commit GitHub does not say yet is asked for again by a new run
      When the program "resolve" runs on "a merge of a run before this one, whose commit GitHub does not say yet"
      Then the program is lost with "post-merge: GitHub does not say yet by which commit it merged #7" and writes no output

  Rule: a block reads neither a pull request nor a gate; an approval reads the gate of each open pull request, after the review

  Rule: the receipts are verified and said; the gate's is required, the review's observed until its second time

    Scenario Outline: the resolver says what it found of the receipts on <case>
      When the program "resolve" runs on "<case>"
      Then the program printed, in this order:
        | <review>                                                                                                                  |
        | <gate>                                                                                                                    |
        | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 |

      Examples:
        | case                                   | review                                                                                                                                                                                              | gate                                                                                               |
        | the base                               | ::notice title=Review receipt::receipt of review run 12 attempt 1 verified: approve, 0 blockers, 1 notes, Codex reviews of the head 2; agrees with the step; observed, not required                 | ::notice title=Gate receipt::receipt of run 50 attempt 1 verified, with the proof of its decisions |
        | a review receipt refused               | ::notice title=Review receipt::refused (gh attestation verify refused the receipt); observed, not required                                                                                          | ::notice title=Gate receipt::receipt of run 50 attempt 1 verified, with the proof of its decisions |
        | a review receipt that did not come     | ::notice title=Review receipt::refused (the words of the network); observed, not required                                                                                                           | ::notice title=Gate receipt::receipt of run 50 attempt 1 verified, with the proof of its decisions |
        | a review receipt that disagrees        | ::notice title=Review receipt::receipt of review run 12 attempt 1 verified: block, 2 blockers, 3 notes, Codex reviews of the head unread; disagrees with the step (approve); observed, not required | ::notice title=Gate receipt::receipt of run 50 attempt 1 verified, with the proof of its decisions |
        | a review receipt required and verified | ::notice title=Review receipt::receipt of review run 12 attempt 1 verified: approve, 0 blockers, 1 notes, Codex reviews of the head 2; agrees with the step                                         | ::notice title=Gate receipt::receipt of run 50 attempt 1 verified, with the proof of its decisions |

    Scenario: a review run that names no attempt has no receipt to verify, and decides nothing
      When the program "resolve" runs on "a review run that names no attempt"
      Then the program printed, in this order:
        | ::notice title=Review receipt::refused (the review run names no attempt); observed, not required |
      And the verifier was asked nothing

    Scenario Outline: a block is decided whatever its required receipt says, on <case>
      When the program "resolve" runs on "<case>"
      Then the program printed, in this order:
        | <review>                                                                  |
        | ::notice title=Merge not made::merge held: Claude review verdict is block |

      Examples:
        | case                                      | review                                                                                                                                                                                         |
        | a block whose required receipt is refused | ::notice title=Review receipt::refused (gh attestation verify did not complete); observed, not required                                                                                        |
        | a block whose required receipt disagrees  | ::notice title=Review receipt::receipt of review run 12 attempt 1 verified: approve, 0 blockers, 1 notes, Codex reviews of the head 2; disagrees with the step (block); observed, not required |
        | a block whose required receipt agrees     | ::notice title=Review receipt::receipt of review run 12 attempt 1 verified: block, 1 blockers, 0 notes, Codex reviews of the head 2; agrees with the step; observed, not required              |

  Rule: the job verdict posts the check of the decision while its review is still the latest verdict of the head

    Scenario: a success still judged on the latest review is posted with the token of the App, after the reads of the job
      When the program "verdict" runs on "the base"
      Then the program ends with 0, its last line "posted check run 900 by app 6125816: success", its error "(none)" and its outputs "posted=true\n"
      And the forge was asked, with the token of each call, in this order:
        | job-token | GET  | /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1 |
        | job-token | GET  | /repos/o/r/actions/runs/12                                                                                      |
        | job-token | GET  | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                             |
        | app-token | POST | /repos/o/r/check-runs                                                                                           |
      And the body of "POST /repos/o/r/check-runs" is:
        """
        {"name":"aos-verdict","head_sha":"1111111111111111111111111111111111111111","status":"completed","conclusion":"success","details_url":"https://github.com/o/r/actions/runs/77","output":{"title":"verdict success","summary":"Commit 1111111111111111111111111111111111111111: success, decided by the resolver run https://github.com/o/r/actions/runs/77 on the review run 12/1."}}
        """
      And the verifier was asked nothing

    Scenario Outline: the job verdict on <case>
      When the program "verdict" runs on "<case>"
      Then the program ends with <code>, its last line "<last>", its error "<error>" and its outputs "<outputs>"

      Examples:
        | case                                                    | code | last                                                                                                                | error                                                                                                                                                                                     | outputs                     |
        | a success judged on another review                      | 0    | ::notice title=Check not posted::merge held: a newer review of this head decides                                    | (none)                                                                                                                                                                                    | (none)                      |
        | a newer review running                                  | 0    | ::notice title=Check not posted::merge held: a newer review of this head is running, or ran again without a verdict | (none)                                                                                                                                                                                    | (none)                      |
        | a failure to post                                       | 0    | posted check run 900 by app 6125816: success                                                                        | (none)                                                                                                                                                                                    | posted=true\n               |
        | a failure of a head with no verdict left                | 0    | posted check run 900 by app 6125816: success                                                                        | (none)                                                                                                                                                                                    | posted=true\n               |
        | a failure under a newer block                           | 0    | posted check run 900 by app 6125816: success                                                                        | (none)                                                                                                                                                                                    | posted=true\n               |
        | a failure judged on a later attempt                     | 0    | posted check run 900 by app 6125816: success                                                                        | (none)                                                                                                                                                                                    | posted=true\n               |
        | a failure whose read is refused                         | 1    | posted check run 900 by app 6125816: success                                                                        | verdict: the failure is posted, but its read failed: GitHub GET /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1: HTTP 500 | posted=true\n               |
        | a failure whose read is forbidden                       | 1    | posted check run 900 by app 6125816: success                                                                        | verdict: the failure is posted, but its read failed: GitHub GET /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1: HTTP 403 | posted=true\nsettled=true\n |
        | a failure whose review is not named                     | 1    | posted check run 900 by app 6125816: success                                                                        | verdict: the failure is posted, but its read failed: the decision names no review                                                                                                         | posted=true\nsettled=true\n |
        | a failure under a newer approval                        | 0    | ::notice title=Check not posted::merge held: a newer review of this head decides                                    | (none)                                                                                                                                                                                    | (none)                      |
        | a failure under the same review run again and approving | 0    | ::notice title=Check not posted::merge held: a newer review of this head decides                                    | (none)                                                                                                                                                                                    | (none)                      |
        | a check run without its app                             | 0    | posted check run 901 by app None: failure                                                                           | (none)                                                                                                                                                                                    | posted=true\n               |

    Scenario Outline: the job verdict fails on <case>
      When the program "verdict" runs on "<case>"
      Then the program fails with "verdict: <error>" and says that it refuses

      Examples:
        | case                                | error                                     |
        | a success whose review is not named | the decision names no review              |
        | no token                            | GH_TOKEN is required                      |
        | no token of the App                 | CHECKS_TOKEN is required                  |
        | a check run answered as a list      | GitHub returned no check run              |
        | no run id                           | the step sets no GITHUB_RUN_ID            |
        | no server                           | the step sets no GITHUB_SERVER_URL        |
        | no head                             | the step sets no HEAD_SHA                 |
        | a head that is not a commit         | invalid head SHA                          |
        | no decision                         | the decision is neither approve nor block |
        | a repository that is not a name     | invalid repository                        |

    Scenario Outline: the job verdict loses its answer on <case>
      When the program "verdict" runs on "<case>"
      Then the program is lost with "verdict: <error>" and writes no output

      Examples:
        | case                                   | error                                                                                                                                |
        | a success whose read is refused        | GitHub GET /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1: HTTP 500 |
        | a check run whose post is not answered | GitHub POST /repos/o/r/check-runs: HTTP 502                                                                                          |

    Scenario: a failure is posted with its conclusion and the review it judged
      When the program "verdict" runs on "a failure whose review is not named"
      Then the body of "POST /repos/o/r/check-runs" is:
        """
        {"name":"aos-verdict","head_sha":"1111111111111111111111111111111111111111","status":"completed","conclusion":"failure","details_url":"https://github.com/o/r/actions/runs/77","output":{"title":"verdict failure","summary":"Commit 1111111111111111111111111111111111111111: failure, decided by the resolver run https://github.com/o/r/actions/runs/77 on the review run 12."}}
        """

    Scenario: a failure is posted even when the step sets no review, and names none
      When the program "verdict" runs on "a failure whose step sets no review"
      Then the body of "POST /repos/o/r/check-runs" is:
        """
        {"name":"aos-verdict","head_sha":"1111111111111111111111111111111111111111","status":"completed","conclusion":"failure","details_url":"https://github.com/o/r/actions/runs/77","output":{"title":"verdict failure","summary":"Commit 1111111111111111111111111111111111111111: failure, decided by the resolver run https://github.com/o/r/actions/runs/77 on the review run ."}}
        """

  Rule: the job merge merges, its head pinned, only while the pull request rests on its last gate and the review the decision judged is still the latest

    The job waited for its turn: it reads again what holds the pull request, the gate runs of its commit, the one it rests on
    with its receipt, and the review. The step before it read main and made the merge that git would make: what that proves
    holds while main has the same commit, so main is read last.

    Scenario: a merge confirmed by the pull request read again is passed on to the test of its commit
      When the program "merge" runs on "a merge confirmed"
      Then the program ends with 0, its last line "PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\npr_number=7\nreason=Test the confirmed protected merge commit\n"
      And the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7                                                                                                                  |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                      |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1                                                                      |
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                          |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/git/ref/heads/main                                                                                                       |
        | job-token | GET | /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1                     |
        | job-token | GET | /repos/o/r/actions/runs/12                                                                                                          |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                 |
        | job-token | PUT | /repos/o/r/pulls/7/merge                                                                                                            |
        | job-token | GET | /repos/o/r/pulls/7                                                                                                                  |
      And the body of "PUT /repos/o/r/pulls/7/merge" is:
        """
        {"sha":"1111111111111111111111111111111111111111","merge_method":"squash"}
        """
      And the verifier was asked, in this order:
        | https://github.com/cdeust/architect-os/gate-receipt/v3 | https://github.com/o/r/.github/workflows/gate-run.yml@refs/heads/main | {"event":"pull_request","head_sha":"1111111111111111111111111111111111111111","repository":"o/r","run_attempt":1,"run_id":50} |

    Scenario Outline: the job merge gives main <case>, which a run of the gate proved whole
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\npr_number=7\nreason=Test the confirmed protected merge commit\n"

      Examples:
        | case                                                         |
        | decisions changed here alone                                 |
        | decisions changed on main alone                              |
        | a gate of another branch on the commit that begins meanwhile |

    Scenario Outline: nothing that this run decided is taken once <case>
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: main moved since this run began; a new run decides with what main has now", its error "(none)" and its outputs "again=true\nreason=merge held: main moved since this run began; a new run decides with what main has now\n"
      And the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7                             |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1 |

      Examples:
        | case                                                                |
        | another merge changed what decides, and this one brings none of it  |
        | another merge changed what decides, and this one was judged with it |
        | another merge changed what decides, and nobody judged the two       |

    Scenario: nothing that this run decided is taken once main moved after git made the merge, and the merge is not asked for
      When the program "merge" runs on "a main that moved after git made the merge"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: main moved since this run began; a new run decides with what main has now", its error "(none)" and its outputs "again=true\nreason=merge held: main moved since this run began; a new run decides with what main has now\n"
      And the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7                                                                                                                  |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                      |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1                                                                      |
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                          |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/git/ref/heads/main                                                                                                       |

    Scenario Outline: no new run is asked for while <case>: what is missing starts its own
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::<wait>", its error "(none)" and its outputs "(none)"

      Examples:
        | case                                                                      | wait                                                                               |
        | another merge changed what decides, on a head that conflicts with it      | merge held: this head conflicts with main as it is now; merge main into its branch |
        | another merge changed what decides, on a head that waits for its approval | merge held: the owner has not approved this head                                   |

    Scenario: a head that moved is asked for nothing more, neither its reviews nor its merge
      When the program "merge" runs on "a head that moved"
      Then the forge was asked 1 times

    Scenario Outline: a re-run asks for a new run of the file, and reads nothing: <case>
      A re-run replays the file of its first attempt, and keeps what that one decided. An attempt can also have merged
      before it failed. The new run reads which.
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::a re-run posts no check and merges nothing; a new run decides with what main has now", its error "(none)" and its outputs "again=true\nreason=a re-run posts no check and merges nothing; a new run decides with what main has now\n"
      And the forge was asked 0 times

      Examples:
        | case                |
        | a re-run            |
        | a re-run of a block |
        | a tenth attempt     |

    Scenario: the job merge reads the approval of the owner before the gate runs
      When the program "merge" runs on "no approval"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7                             |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1 |

    Scenario: what somebody merged meanwhile is handed to the test of its commit and to its issues
      The run that merged it can be the one that this run follows, lost before its next job.
      When the program "merge" runs on "a merge made meanwhile"
      Then the program ends with 0, its last line "PR #7: PR merged since the decision; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\npr_number=7\nreason=PR merged since the decision\n"
      And the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7 |

    Scenario Outline: the job merge waits on <case>
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::<wait>", its error "(none)" and its outputs "(none)"

      Examples:
        | case                                                    | wait                                                                                                                                                                                                                                                              |
        | decisions changed here and on main                      | merge held: with main as it is now, what decides (rattle/surface.json) is neither what the gate of this head proved nor what main has; merge main into its branch: the gate of that new head proves both together, and with its review and its approval it merges |
        | a head that conflicts with main                         | merge held: this head conflicts with main as it is now; merge main into its branch                                                                                                                                                                                |
        | a draft                                                 | merge held: PR is a draft                                                                                                                                                                                                                                         |
        | a draft with a label that holds the merge               | merge held: PR is a draft                                                                                                                                                                                                                                         |
        | a head that moved                                       | PR head advanced after testing                                                                                                                                                                                                                                    |
        | no approval                                             | merge held: the owner has not approved this head                                                                                                                                                                                                                  |
        | an approval of an older head                            | merge held: the owner has not approved this head                                                                                                                                                                                                                  |
        | an approval, then dismissed                             | merge held: the owner has not approved this head                                                                                                                                                                                                                  |
        | a pull request the owner opened                         | merge held: the owner cannot approve their own pull request, open it with pull-request-delivery.yml                                                                                                                                                               |
        | a gate run that failed                                  | merge held: the gate run 50 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit                                                                                                                             |
        | a gate run started again between its jobs and its state | merge held: the gate run 50 attempt 2 has not ended, and its end wakes the resolver                                                                                                                                                                               |
        | a gate of the pull request that begins meanwhile        | merge held: a newer gate of this pull request began; its end wakes the resolver                                                                                                                                                                                   |
        | a gate of the pull request started again meanwhile      | merge held: a newer gate of this pull request began; its end wakes the resolver                                                                                                                                                                                   |
        | a success judged on another review                      | merge held: a newer review of this head decides                                                                                                                                                                                                                   |
        | a newer review running                                  | merge held: a newer review of this head is running, or ran again without a verdict                                                                                                                                                                                |

    Scenario Outline: the job merge loses its answer on <case>
      Once the merge is asked for, a refusal alone is settled. That of a main that just moved, or of a check that has not
      ended, holds for now: a new run reads whether the pull request is merged, and asks again.
      When the program "merge" runs on "<case>"
      Then the program is lost with "merge: <error>" and writes no output

      Examples:
        | case                                                           | error                                                                                                                                |
        | the base                                                       | PR does not confirm the returned merge commit                                                                                        |
        | a pull request without its title                               | PR does not confirm the returned merge commit                                                                                        |
        | a pull request without its labels                              | PR does not confirm the returned merge commit                                                                                        |
        | a label without its name                                       | PR does not confirm the returned merge commit                                                                                        |
        | a merge the pull request does not confirm                      | PR does not confirm the returned merge commit                                                                                        |
        | a merge the pull request confirms as not merged                | PR does not confirm the returned merge commit                                                                                        |
        | a merge read again as nothing                                  | GitHub returned no pull request                                                                                                      |
        | a merge GitHub did not make                                    | GitHub did not confirm a completed merge                                                                                             |
        | a merge whose commit is short                                  | GitHub did not return a full commit SHA                                                                                              |
        | a merge made meanwhile, whose commit GitHub does not say yet   | PR merged since the decision                                                                                                         |
        | a review list refused                                          | GitHub GET /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1: HTTP 500 |
        | a merge read again on a moved head                             | PR head advanced after testing                                                                                                       |
        | a list of gates without the newest that the resolver was given | GitHub lists the gate runs of this head without the newest one that it gave before                                                   |
        | a merge whose answer is lost                                   | GitHub PUT /repos/o/r/pulls/7/merge: HTTP 502                                                                                        |
        | a merge that GitHub refuses for now                            | GitHub PUT /repos/o/r/pulls/7/merge: HTTP 405                                                                                        |

    Scenario Outline: the job merge fails before it asks GitHub anything on <case>
      When the program "merge" runs on "<case>"
      Then the program fails with "merge: <error>" and says that it refuses
      And the forge was asked 0 times

      Examples:
        | case                                                | error                               |
        | a step that did not make the merge                  | the step sets no MERGED_SURFACE     |
        | a step that does not say what this run decides with | invalid surface of this run         |
        | a step that did not read main                       | invalid surface of main             |
        | a step that does not name the commit of main        | invalid commit of main              |
        | a decision that names no gate                       | invalid gate run                    |
        | a decision to block                                 | the decision is not to approve      |
        | no decision                                         | the decision is not to approve      |
        | a pull request number that is not one               | invalid PR numbers                  |
        | a head that is not a commit                         | invalid head SHA                    |
        | no run attempt                                      | the step sets no GITHUB_RUN_ATTEMPT |
        | a decision that names no review                     | the step sets no REVIEW             |

    Scenario Outline: the job merge fails on <case>
      When the program "merge" runs on "<case>"
      Then the program fails with "merge: <error>" and says that it refuses

      Examples:
        | case                                   | error                                                                                                                                                                          |
        | a pull request that is not an object   | GitHub returned no pull request                                                                                                                                                |
        | a pull request refused                 | GitHub GET /repos/o/r/pulls/7: HTTP 403                                                                                                                                        |
        | a merge that GitHub refuses            | GitHub PUT /repos/o/r/pulls/7/merge: HTTP 405                                                                                                                                  |
        | a head of a fork                       | PR head repository differs                                                                                                                                                     |
        | a base of another branch               | PR base is not this main                                                                                                                                                       |
        | a base of another repository           | PR base is not this main                                                                                                                                                       |
        | a closed pull request                  | PR is closed                                                                                                                                                                   |
        | a closed draft                         | PR is closed                                                                                                                                                                   |
        | a pull request without its draft state | PR draft state is not a boolean                                                                                                                                                |
        | a draft state that is text             | PR draft state is not a boolean                                                                                                                                                |
        | a draft state that is not a boolean    | PR draft state is not a boolean                                                                                                                                                |
        | a title that holds the merge           | PR title holds merge                                                                                                                                                           |
        | a label that holds the merge           | PR label holds merge                                                                                                                                                           |
        | a label named hold                     | PR label holds merge                                                                                                                                                           |
        | a title that is not text               | a title or a label name that is not text                                                                                                                                       |
        | labels that are not a list             | an answer that is not a list                                                                                                                                                   |
        | the approvals refused                  | GitHub GET /repos/o/r/pulls/7/reviews?per_page=100&page=1: HTTP 403                                                                                                            |
        | a gate run without a receipt           | the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: gh attestation verify refused the receipt |
        | no token                               | GH_TOKEN is required                                                                                                                                                           |
        | a repository that is not a name        | invalid repository                                                                                                                                                             |
