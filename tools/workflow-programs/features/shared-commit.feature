Feature: The merge chain on a commit that several gate runs judged, or that several pull requests have as their head
  A commit is the head of as many pull requests as branches hold it, and gate.yml runs for each of them, for each time that
  one is closed and opened again, and for each branch that one goes into. The names of runs and jobs are written by the
  author of a pull request. What GitHub says of a run, and the number that the signed receipt of gate-run.yml names, are
  facts (docs/design/journal/445.md). The cases are changes to that of programs.feature: #7 of the branch `feature` with
  its gate run 50, and #8 of the branch `other` with its gate run 60, both into main on the commit 1111….

  Rule: a pull request rests on the last gate of its own, whatever that one came to

    An older success says nothing of what the gate finds now: main, the runner and what the pull request goes into can have
    changed since. The newer one holds the merge until it ends, or until it is run again.

    Scenario Outline: <case>: the merge waits for it
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::<wait>", its error "(none)" and its outputs "(none)"

      Examples:
        | case                                              | wait                                                                                                                                    |
        | opened again, its newer gate failed               | merge held: the gate run 51 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit   |
        | opened again, its newer gate cancelled            | merge held: the gate run 51 attempt 1 ended in cancelled, and an older success does not stand in for it: run it again, or push a commit |
        | opened again, its newer gate running              | merge held: the gate run 51 attempt 1 has not ended, and its end wakes the resolver                                                     |
        | opened again, woken by its newer gate that failed | merge held: the gate run 51 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit   |

    Scenario Outline: the job merge asks the same of the gate, in its turn: <case>
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::<wait>", its error "(none)" and its outputs "(none)"

      Examples:
        | case                                   | wait                                                                                                                                    |
        | opened again, its newer gate failed    | merge held: the gate run 51 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit   |
        | opened again, its newer gate cancelled | merge held: the gate run 51 attempt 1 ended in cancelled, and an older success does not stand in for it: run it again, or push a commit |
        | opened again, its newer gate running   | merge held: the gate run 51 attempt 1 has not ended, and its end wakes the resolver                                                     |

    Scenario: the receipt of a gate that still runs is not asked for
      When the program "resolve" runs on "opened again, its newer gate running"
      Then the verifier was asked, in this order:
        | https://github.com/cdeust/architect-os/review-verdict/v1 | https://github.com/o/r/.github/workflows/claude-review.yml@refs/heads/main | {"head_sha":"1111111111111111111111111111111111111111","pull_request":7,"repository":"o/r","run_attempt":1,"run_id":12} |

    Scenario: the older success is not even read once the newer gate failed
      When the program "resolve" runs on "opened again, its newer gate failed"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1                     |
        | job-token | GET | /repos/o/r/actions/runs/12                                                                                                          |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                 |
        | job-token | GET | /repos/o/r/commits/1111111111111111111111111111111111111111/pulls?per_page=100&page=1                                               |
        | job-token | GET | /repos/o/r/pulls?state=open&base=main&head=o:feature&per_page=100&page=1                                                            |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/51/jobs?filter=all&per_page=100&page=1                                                                      |
        | job-token | GET | /repos/o/r/actions/runs/51                                                                                                          |

    Scenario Outline: the newer gate decides alone: <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=true\npr_numbers=7\ngate=51\nreason=Claude approves this head: the check of the verdict, then the merge\n"

      Examples:
        | case                                                     |
        | opened again, its newer gate green                       |
        | opened again, its newer gate green after one that failed |

    Scenario Outline: a newer success without a receipt is refused, and the older one does not stand in for it, in the program <program>
      When the program "<program>" runs on "opened again, its newer gate green without a receipt"
      Then the program fails with "<says>: the gate run 51 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: gh attestation verify refused the receipt" and says that it refuses

      Examples:
        | program | says       |
        | resolve | post-merge |
        | merge   | merge      |

  Rule: a gate of another pull request neither holds this one nor lends it its success

    A branch has at most one open pull request into main, and GitHub gives the branch of a run: a run of another branch is
    that of another pull request. A run of the same branch can be that of a pull request into another one, which its receipt
    names. While it runs, or when it was cancelled before it was signed, nothing says whose it is, and the merge waits.

    Scenario Outline: #7 rests on its own gate, under <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=true\npr_numbers=7\ngate=<newest>\nreason=Claude approves this head: the check of the verdict, then the merge\n"

      Examples:
        | case                                                            | newest |
        | a newer gate of another branch on the commit, that failed       | 60     |
        | a newer gate of another branch on the commit, that runs         | 60     |
        | a hundred newer gates of another branch on the commit           | 200    |
        | a newer gate of the same branch into step/x, green              | 61     |
        | a newer gate of the same branch into step/x, that failed        | 61     |
        | the end of the gate of the same branch into step/x, that failed | 61     |

    Scenario Outline: no gate is lent, on <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: no gate of this pull request ran on this head", its error "(none)" and its outputs "(none)"

      Examples:
        | case                                                                        |
        | no gate but that of another branch on the commit                            |
        | no gate but that of the same branch into step/x                             |
        | no gate but those of another file, another event, a fork and another commit |

    Scenario Outline: a run of the same branch that nothing names yet holds the merge, in the program <program>
      When the program "<program>" runs on "a newer gate of the same branch into step/x, that runs"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: the gate run 61 attempt 1 has not ended, and its end wakes the resolver", its error "(none)" and its outputs "(none)"

      Examples:
        | program |
        | resolve |
        | merge   |

    Scenario: a run of another branch is not read, whatever became of it
      When the program "resolve" runs on "a newer gate of another branch on the commit, that failed"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1                     |
        | job-token | GET | /repos/o/r/actions/runs/12                                                                                                          |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                 |
        | job-token | GET | /repos/o/r/commits/1111111111111111111111111111111111111111/pulls?per_page=100&page=1                                               |
        | job-token | GET | /repos/o/r/pulls?state=open&base=main&head=o:feature&per_page=100&page=1                                                            |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1                                                                      |
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                          |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                      |

    Scenario: a run of the same branch that is passed over is read, and the one before it decides
      When the program "resolve" runs on "a newer gate of the same branch into step/x, green"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1                     |
        | job-token | GET | /repos/o/r/actions/runs/12                                                                                                          |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                 |
        | job-token | GET | /repos/o/r/commits/1111111111111111111111111111111111111111/pulls?per_page=100&page=1                                               |
        | job-token | GET | /repos/o/r/pulls?state=open&base=main&head=o:feature&per_page=100&page=1                                                            |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/61/jobs?filter=all&per_page=100&page=1                                                                      |
        | job-token | GET | /repos/o/r/actions/runs/61                                                                                                          |
        | job-token | GET | /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1                                                                      |
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                          |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                      |

    Scenario: a receipt is said to be verified only when a merge can rest on it
      When the program "resolve" runs on "a newer gate of the same branch into step/x, green"
      Then the program printed, in this order:
        | ::notice title=Review receipt::receipt of review run 12 attempt 1 verified: approve, 0 blockers, 1 notes, Codex reviews of the head 2; agrees with the step; observed, not required |
        | ::notice title=Gate receipt::receipt of run 50 attempt 1 verified, with the proof of its decisions                                                                                  |
        | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111                                                           |

    Scenario: of two receipts of one run, that with the proof is the one a merge rests on
      When the program "resolve" runs on "two gate receipts, the second alone with the proof of the commit"
      Then the program said "PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111"

    Scenario: every page of the gate runs is read, however many other pull requests have the commit
      When the program "resolve" runs on "a hundred newer gates of another branch on the commit"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1                     |
        | job-token | GET | /repos/o/r/actions/runs/12                                                                                                          |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                 |
        | job-token | GET | /repos/o/r/commits/1111111111111111111111111111111111111111/pulls?per_page=100&page=1                                               |
        | job-token | GET | /repos/o/r/pulls?state=open&base=main&head=o:feature&per_page=100&page=1                                                            |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=2 |
        | job-token | GET | /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1                                                                      |
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                          |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                      |

  Rule: each open pull request of the commit has its turn, first that of the branch that woke the chain

    What is wrong with one, a wait or a refusal of GitHub, keeps no other from its merge. The check is that of the commit: a
    success as soon as one of them rests on a gate of its own, a failure whenever the last review blocks.

    Scenario: the pull request of the branch is asked for by its name, whatever that name has
      When the program "resolve" runs on "a branch whose name means something in an address"
      Then the program ends with 0, its last line "PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=true\npr_numbers=7\ngate=50\nreason=Claude approves this head: the check of the verdict, then the merge\n"
      And the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1                     |
        | job-token | GET | /repos/o/r/actions/runs/12                                                                                                          |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                 |
        | job-token | GET | /repos/o/r/commits/1111111111111111111111111111111111111111/pulls?per_page=100&page=1                                               |
        | job-token | GET | /repos/o/r/pulls?state=open&base=main&head=o:fix%2Fa%26b%23c%2Bd%25e%3F&per_page=100&page=1                                         |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1                                                                      |
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                          |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                      |

    Scenario: a pull request is named by its whole number
      When the program "resolve" runs on "a pull request whose number has three digits"
      Then the program ends with 0, its last line "PR #390: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=true\npr_numbers=390\ngate=50\nreason=Claude approves this head: the check of the verdict, then the merge\n"

    Scenario Outline: <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "PR <named>: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=true\npr_numbers=<numbers>\ngate=60\nreason=Claude approves this head: the check of the verdict, then the merge\n"

      Examples:
        | case                                                              | named | numbers |
        | two open pull requests                                            | #7 #8 | 7 8     |
        | two open pull requests, woken by the gate of the second           | #8 #7 | 8 7     |
        | two open pull requests, woken by the review of the second         | #8 #7 | 8 7     |
        | two open pull requests, woken by the approval of the second       | #8 #7 | 8 7     |
        | two open pull requests, the review names a branch that is neither | #7 #8 | 7 8     |

    Scenario Outline: <case>: it waits, and the merge of the second is asked for
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "PR #8: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=true\npr_numbers=8\ngate=60\nreason=Claude approves this head: the check of the verdict, then the merge\n"
      And the program said "::notice title=Pull request #7 held::<held>"

      Examples:
        | case                                                 | held                                                                                                                                  |
        | two open pull requests, the gate of the first failed | merge held: the gate run 50 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit |
        | two open pull requests, the first a draft            | merge held: PR is a draft                                                                                                             |

    Scenario Outline: <case>: the job merge reads it again and says it, and the second has its turn
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "PR #7 #8: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=true\npr_numbers=7 8\ngate=60\nreason=Claude approves this head: the check of the verdict, then the merge\n"
      And the program said "::notice title=Pull request #7 held::<held>"

      Examples:
        | case                                                          | held                                                                                |
        | two open pull requests, the first held by a person            | PR label holds merge                                                                |
        | two open pull requests, the reviews of the first not answered | GitHub GET /repos/o/r/pulls/7/reviews?per_page=100&page=1: HTTP 502                 |
        | two open pull requests, the gate of the first not answered    | GitHub GET /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1: HTTP 502 |

    Scenario: an approval of the commit is said while neither merge can start
      When the program "resolve" runs on "two open pull requests, neither approved"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: #7: merge held: the owner has not approved this head; #8: merge held: the owner has not approved this head", its error "(none)" and its outputs "decision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=false\npr_numbers=\ngate=60\nreason=merge held: #7: merge held: the owner has not approved this head; #8: merge held: the owner has not approved this head\n"

    Scenario: nothing is said of a commit of which no pull request rests on its gate
      When the program "resolve" runs on "two open pull requests, neither with its gate"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: #7: merge held: the gate run 50 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit; #8: merge held: the gate run 60 attempt 1 has not ended, and its end wakes the resolver", its error "(none)" and its outputs "(none)"

    Scenario: a refusal is red whatever the other waits for
      When the program "resolve" runs on "two open pull requests, one without a receipt and one whose gate runs"
      Then the program fails with "post-merge: #7: the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: gh attestation verify refused the receipt" and says that it refuses

    Scenario: an answer that is lost has a new run, whatever the other waits for
      When the program "resolve" runs on "two open pull requests, one whose gate runs and one not answered"
      Then the program is lost with "post-merge: #8: GitHub GET /repos/o/r/actions/runs/60/jobs?filter=all&per_page=100&page=1: HTTP 502" and writes no output

    Scenario: a newer review that has not settled holds each of them
      When the program "resolve" runs on "two open pull requests under a newer review"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: a newer review of this head is running, or ran again without a verdict", its error "(none)" and its outputs "(none)"

    Scenario: a block is that of the commit
      When the program "resolve" runs on "two open pull requests on a blocked commit"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: Claude review verdict is block", its error "(none)" and its outputs "decision=block\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nreason=merge held: Claude review verdict is block\n"

    Scenario: the receipt of the review is asked for the pull request of the branch in its title
      When the program "resolve" runs on "two open pull requests, the review names the branch of the second"
      Then the verifier was asked, in this order:
        | https://github.com/cdeust/architect-os/review-verdict/v1 | https://github.com/o/r/.github/workflows/claude-review.yml@refs/heads/main | {"head_sha":"1111111111111111111111111111111111111111","pull_request":8,"repository":"o/r","run_attempt":1,"run_id":12}       |
        | https://github.com/cdeust/architect-os/gate-receipt/v3   | https://github.com/o/r/.github/workflows/gate-run.yml@refs/heads/main      | {"event":"pull_request","head_sha":"1111111111111111111111111111111111111111","repository":"o/r","run_attempt":1,"run_id":50} |
        | https://github.com/cdeust/architect-os/gate-receipt/v3   | https://github.com/o/r/.github/workflows/gate-run.yml@refs/heads/main      | {"event":"pull_request","head_sha":"1111111111111111111111111111111111111111","repository":"o/r","run_attempt":1,"run_id":60} |

  Rule: what a run before this one merged is handed on whichever pull request of the commit it was, beside the open ones

    Scenario: the merged pull request is that of another branch than the one that woke the chain
      When the program "resolve" runs on "a merge of a run before this one, of another branch than the one that woke it"
      Then the program ends with 0, its last line "PR #8: merged by a run before this one, left to test: 3333333333333333333333333333333333333333", its error "(none)" and its outputs "merged_numbers=8\nuntested_shas=3333333333333333333333333333333333333333\n"

    Scenario: two were merged, and one of the commits is tested already
      When the program "resolve" runs on "two merges of runs before this one, one already tested"
      Then the program ends with 0, its last line "PR #7 #8: merged by a run before this one, left to test: eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", its error "(none)" and its outputs "merged_numbers=7 8\nuntested_shas=eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee\n"

    Scenario: two were merged, and neither commit is tested
      When the program "resolve" runs on "two merges of runs before this one, neither tested"
      Then the program ends with 0, its last line "PR #7 #8: merged by a run before this one, left to test: 3333333333333333333333333333333333333333 eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", its error "(none)" and its outputs "merged_numbers=7 8\nuntested_shas=3333333333333333333333333333333333333333 eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee\n"

    Scenario: the open one is judged in the same run
      When the program "resolve" runs on "a merge of a run before this one, beside an open pull request"
      Then the program ends with 0, its last line "PR #8: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "merged_numbers=7\nuntested_shas=3333333333333333333333333333333333333333\ndecision=approve\nhead_sha=1111111111111111111111111111111111111111\nreview=12/1\nmerge=true\npr_numbers=8\ngate=60\nreason=Claude approves this head: the check of the verdict, then the merge\n"
      And the program said "PR #7: merged by a run before this one, left to test: 3333333333333333333333333333333333333333"

    Scenario: the open one waits, and the merged one is handed on
      When the program "resolve" runs on "a merge of a run before this one, beside an open pull request whose gate runs"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: the gate run 60 attempt 1 has not ended, and its end wakes the resolver", its error "(none)" and its outputs "merged_numbers=7\nuntested_shas=3333333333333333333333333333333333333333\n"

    Scenario: the open one is not read, and the merged one is handed on before the failure
      When the program "resolve" runs on "a merge of a run before this one, beside an open pull request not answered"
      Then the program ends with 1, its last line "::notice title=Review receipt::refused (no receipt of the review binds this run, attempt, pull request and head); observed, not required", its error "post-merge: GitHub GET /repos/o/r/actions/runs/60/jobs?filter=all&per_page=100&page=1: HTTP 502" and its outputs "merged_numbers=7\nuntested_shas=3333333333333333333333333333333333333333\n"

  Rule: the job merge gives main one of them, and asks for a new run while others are left

    Main has another commit after a merge: the review and the gate of what is left are judged against it by a new run.

    Scenario: what holds a pull request that is alone on its commit is said once
      When the program "merge" runs on "a draft"
      Then the program printed, in this order:
        | ::notice title=Merge not made::merge held: PR is a draft |

    Scenario: the first is merged, and a new run looks at the second
      When the program "merge" runs on "the first of two is merged"
      Then the program ends with 0, its last line "PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\npr_number=7\nagain=true\nreason=Test the confirmed protected merge commit\n"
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

    Scenario Outline: <case>: the second is merged, and nothing is left
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "PR #8: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\npr_number=8\nreason=Test the confirmed protected merge commit\n"
      And the program said "::notice title=Pull request #7 held::<held>"

      Examples:
        | case                                                           | held                                                                                                                                                                                                                                                              |
        | the first of two is a draft                                    | merge held: PR is a draft                                                                                                                                                                                                                                         |
        | the first of two is held by a person                           | PR label holds merge                                                                                                                                                                                                                                              |
        | the first of two moved on                                      | PR head advanced after testing                                                                                                                                                                                                                                    |
        | the first of two has a newer gate that runs                    | merge held: the gate run 65 attempt 1 has not ended, and its end wakes the resolver                                                                                                                                                                               |
        | the first of two was proved with other decisions than main has | merge held: with main as it is now, what decides (rattle/surface.json) is neither what the gate of this head proved nor what main has; merge main into its branch: the gate of that new head proves both together, and with its review and its approval it merges |
        | the reviews of the first of two are refused                    | GitHub GET /repos/o/r/pulls/7/reviews?per_page=100&page=1: HTTP 403                                                                                                                                                                                               |
        | GitHub refuses the first of two                                | GitHub PUT /repos/o/r/pulls/7/merge: HTTP 405                                                                                                                                                                                                                     |

    Scenario Outline: <case>: whether it is held is not known, and a new run looks at it
      What waits, or was refused, has an event that wakes the resolver again. An answer that is lost has none.
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "PR #<merged>: <reason>; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\npr_number=<merged>\nagain=true\nreason=<reason>\n"
      And the program said "::notice title=Pull request #7 held::GitHub GET /repos/o/r/pulls/7: HTTP 502"

      Examples:
        | case                                                                                  | merged | reason                                    |
        | the first of two is not read                                                          | 8      | Test the confirmed protected merge commit |
        | the first of two is not read, and somebody merges the second meanwhile                | 8      | PR merged since the decision              |
        | the first of three is not read, the second waits, and somebody merges the third       | 9      | PR merged since the decision              |

    Scenario: the request to merge the first is not answered: main may have it, and the second is not asked for
      When the program "merge" runs on "GitHub does not answer for the first of two"
      Then the program is lost with "merge: GitHub PUT /repos/o/r/pulls/7/merge: HTTP 502" and writes no output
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

    Scenario: somebody merged the first meanwhile: main has another commit, and a new run looks at the second
      When the program "merge" runs on "the first of two is merged meanwhile"
      Then the program ends with 0, its last line "PR #7: PR merged since the decision; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\npr_number=7\nagain=true\nreason=PR merged since the decision\n"
      And the forge was asked 1 times

    Scenario: somebody merged the last one meanwhile: nothing is left
      When the program "merge" runs on "the second of two is merged meanwhile"
      Then the program ends with 0, its last line "PR #8: PR merged since the decision; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\npr_number=8\nreason=PR merged since the decision\n"

    Scenario: both wait
      When the program "merge" runs on "both of two wait"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: #7: merge held: PR is a draft; #8: merge held: the owner has not approved this head", its error "(none)" and its outputs "(none)"

    Scenario: one waits and a person holds the other
      When the program "merge" runs on "both of two are held"
      Then the program fails with "merge: #8: PR label holds merge" and says that it refuses

    Scenario: a merge that GitHub refused is red, whatever the other waits for
      When the program "merge" runs on "GitHub refuses the first of two, and the second waits"
      Then the program fails with "merge: #7: GitHub PUT /repos/o/r/pulls/7/merge: HTTP 405" and says that it refuses

    Scenario: a merge that GitHub refuses for now has a new run, which looks at both with what main has then
      When the program "merge" runs on "GitHub refuses the first of two for now"
      Then the program is lost with "merge: GitHub PUT /repos/o/r/pulls/7/merge: HTTP 405" and writes no output
