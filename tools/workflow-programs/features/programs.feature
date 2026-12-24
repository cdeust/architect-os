Feature: The programs of the merge chain (application and composition root, over the forge and the verifier in memory)
  The three programs of pipeline-after-merge.yml, resolve, verdict and merge, run through main.ts with every dependency
  injected: GitHub answers from memory, keyed by the exact call, and the verifier of receipts answers by predicate type.
  Each case is one change to a pull request #7 of o/r whose head 1111…, reviewed by run 12, approved by its owner o, and
  judged green by gate run 50 with its two jobs and its receipt (docs/design/journal/407.md). A wait ends green, writes no output
  and says why in a notice; a failure is red, writes no output and says why on stderr.

  Rule: the resolver decides approve, block or already-merged, and writes it

    The check states the gate and the review: an approving review is decided, and its success posted, while the merge
    waits. What is no wait (a hold a person put, a closed pull request, an answer it does not read) does not stop the
    check either: the job merge reads it again, fails and says it.

    Scenario Outline: the resolver decides on <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "<last>", its error "(none)" and its outputs "<outputs>"

      Examples:
        | case                                                       | last                                                                                                                      | outputs                                                                                                                                                                                                                                                                                                                                   |
        | the base                                                   | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | an approval woken by its review                            | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | the approval of the owner                                  | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | decisions changed here alone                               | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 6666666666666666666666666666666666666666\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | decisions changed on main alone                            | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | decisions changed here and on main                         | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 6666666666666666666666666666666666666666\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a review woken after two gate runs                         | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a review woken on a head whose pull requests are elsewhere | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | an older review running                                    | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a review list of two pages                                 | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a gate run of two pull requests, one into main             | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a title that holds the merge                               | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a label that holds the merge                               | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a label named hold                                         | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a closed pull request                                      | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a draft state that is not a boolean                        | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a title that is not text                                   | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | labels that are not a list                                 | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | the approvals refused                                      | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | changes requested, then an approval                        | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | an approval, then a comment                                | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | an approval, then changes another account requests         | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | an approval on the second page                             | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a pull request whose author is gone                        | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n |
        | a block                                                    | ::notice title=Merge not made::merge held: Claude review verdict is block                                                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=block\nreview=12/1\nreason=merge held: Claude review verdict is block\n                                                                                                                                                                                          |
        | a block whose gate run is refused                          | ::notice title=Merge not made::merge held: Claude review verdict is block                                                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=block\nreview=12/1\nreason=merge held: Claude review verdict is block\n                                                                                                                                                                                          |
        | a block, its gate run read again refused                   | ::notice title=Merge not made::merge held: Claude review verdict is block                                                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=block\nreview=12/1\nreason=merge held: Claude review verdict is block\n                                                                                                                                                                                          |
        | a block woken by its review                                | ::notice title=Merge not made::merge held: Claude review verdict is block                                                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=block\nreview=12/1\nreason=merge held: Claude review verdict is block\n                                                                                                                                                                                          |
        | the approval of the owner on a blocked head                | ::notice title=Merge not made::merge held: Claude review verdict is block                                                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=block\nreview=12/1\nreason=merge held: Claude review verdict is block\n                                                                                                                                                                                          |
        | a draft that blocks                                        | ::notice title=Merge not made::merge held: Claude review verdict is block                                                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=block\nreview=12/1\nreason=merge held: Claude review verdict is block\n                                                                                                                                                                                          |
        | a newer block over the approval                            | ::notice title=Merge not made::merge held: Claude review verdict is block                                                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=block\nreview=13/1\nreason=merge held: Claude review verdict is block\n                                                                                                                                                                                          |
        | a block whose required receipt is refused                  | ::notice title=Merge not made::merge held: Claude review verdict is block                                                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=block\nreview=12/1\nreason=merge held: Claude review verdict is block\n                                                                                                                                                                                          |
        | a block whose required receipt disagrees                   | ::notice title=Merge not made::merge held: Claude review verdict is block                                                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=block\nreview=12/1\nreason=merge held: Claude review verdict is block\n                                                                                                                                                                                          |
        | a block whose required receipt agrees                      | ::notice title=Merge not made::merge held: Claude review verdict is block                                                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=block\nreview=12/1\nreason=merge held: Claude review verdict is block\n                                                                                                                                                                                          |
        | a merged pull request                                      | PR #7: Test the confirmed protected merge commit; head 1111111111111111111111111111111111111111                           | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=already-merged\ntested_sha=3333333333333333333333333333333333333333\nrun_tests=true\nreason=Test the confirmed protected merge commit\n                                                                                                                          |
        | a merged pull request whose push run judges nothing        | PR #7: Test the confirmed protected merge commit; head 1111111111111111111111111111111111111111                           | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=already-merged\ntested_sha=3333333333333333333333333333333333333333\nrun_tests=true\nreason=Test the confirmed protected merge commit\n                                                                                                                          |
        | a merged pull request already tested on main               | PR #7: An exact-SHA main push Pipeline already exists; head 1111111111111111111111111111111111111111                      | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=already-merged\ntested_sha=3333333333333333333333333333333333333333\nrun_tests=false\nreason=An exact-SHA main push Pipeline already exists\n                                                                                                                    |
        | a merged pull request whose review woke the resolver       | PR #7: Already merged when the review or the approval came; head 1111111111111111111111111111111111111111                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=already-merged\ntested_sha=3333333333333333333333333333333333333333\nrun_tests=false\nreason=Already merged when the review or the approval came\n                                                                                                               |
        | a merged pull request the approval woke                    | PR #7: Already merged when the review or the approval came; head 1111111111111111111111111111111111111111                 | pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=already-merged\ntested_sha=3333333333333333333333333333333333333333\nrun_tests=false\nreason=Already merged when the review or the approval came\n                                                                                                               |

    Scenario Outline: the resolver approves and starts no merge on <case>
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::<wait>", its error "(none)" and its outputs "pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=false\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=<wait>\n"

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
        | case                                                                | wait                                                                                                             |
        | a head that moved                                                   | PR head advanced after testing                                                                                   |
        | a review woken on a superseded head                                 | PR head advanced after testing                                                                                   |
        | a gate run bound to no pull request, on a superseded head           | PR head advanced after testing                                                                                   |
        | a superseded head also held by a pull request whose fork is deleted | PR head advanced after testing                                                                                   |
        | a gate run of a fork deleted since                                  | merge held: the head is a branch of another repository, whose commits a maintainer takes on a branch of this one |
        | an approval that came before the gate succeeded                     | merge held: Pipeline has not succeeded on this head                                                              |
        | an approval that came before the review                             | merge held: no Claude review ran on this head                                                                    |
        | a gate run of a fork                                                | merge held: the head is a branch of another repository, whose commits a maintainer takes on a branch of this one |
        | a gate run read again of a fork                                     | merge held: the head is a branch of another repository, whose commits a maintainer takes on a branch of this one |
        | a review woken on a head of a fork                                  | merge held: the head is a branch of another repository, whose commits a maintainer takes on a branch of this one |
        | a notice on a head of a fork                                        | merge held: the head is a branch of another repository, whose commits a maintainer takes on a branch of this one |
        | a gate run of a pull request into another branch                    | merge held: the pull request goes to another branch than main                                                    |
        | a gate run read again into another branch                           | merge held: the pull request goes to another branch than main                                                    |
        | a review woken on a head of a pull request into another branch      | merge held: the pull request goes to another branch than main                                                    |
        | a notice of another file                                            | merge held: the run that woke the resolver is not a completed notice of an approval                              |
        | a notice of another event                                           | merge held: the run that woke the resolver is not a completed notice of an approval                              |
        | a notice that has not completed                                     | merge held: the run that woke the resolver is not a completed notice of an approval                              |
        | a notice that was skipped                                           | merge held: the run that woke the resolver is not a completed notice of an approval                              |
        | no review run                                                       | merge held: no Claude review ran on this head                                                                    |
        | a review run without a verdict                                      | merge held: Claude has given no verdict on this head                                                             |
        | an approval of a run that failed                                    | merge held: Claude has given no verdict on this head                                                             |
        | a newer review running                                              | merge held: a newer review of this head is running, or ran again without a verdict                               |
        | a newer review run again without a verdict                          | merge held: a newer review of this head is running, or ran again without a verdict                               |
        | a review woken on a review not completed                            | merge held: the review that woke the resolver is not a completed run of the default branch's file                |
        | a review woken on a run of another file                             | merge held: the review that woke the resolver is not a completed run of the default branch's file                |
        | a review woken before the gate succeeded                            | merge held: Pipeline has not succeeded on this head                                                              |

    Scenario Outline: the resolver fails on <case>
      When the program "resolve" runs on "<case>"
      Then the program fails with "post-merge: <error>" and writes no output

      Examples:
        | case                                                         | error                                                                                                                                                                                                     |
        | a head of a fork                                             | PR head repository differs                                                                                                                                                                                |
        | a base of another branch                                     | PR base is not this main                                                                                                                                                                                  |
        | a base of another repository                                 | PR base is not this main                                                                                                                                                                                  |
        | a head that is null                                          | the field repo of an answer that is not an object                                                                                                                                                         |
        | a pull request refused                                       | GitHub GET /repos/o/r/pulls/7: HTTP 403                                                                                                                                                                   |
        | a review list refused                                        | GitHub GET /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1: HTTP 500                                            |
        | a review list that is not a list                             | GitHub returned an invalid record list                                                                                                                                                                    |
        | a creation date that is not a date                           | invalid PR creation date                                                                                                                                                                                  |
        | a creation date that is a number                             | invalid PR creation date                                                                                                                                                                                  |
        | a pull request without its creation date                     | invalid PR creation date                                                                                                                                                                                  |
        | a creation date that adds to the query                       | invalid PR creation date                                                                                                                                                                                  |
        | another repository in the event                              | event repository differs                                                                                                                                                                                  |
        | an event without its run                                     | missing workflow_run                                                                                                                                                                                      |
        | a repository that is not a name                              | invalid repository                                                                                                                                                                                        |
        | a gate run of main                                           | source must be a PR branch outside main                                                                                                                                                                   |
        | a gate run that failed                                       | source Pipeline did not complete successfully                                                                                                                                                             |
        | a gate run of another file                                   | source workflow differs                                                                                                                                                                                   |
        | a gate run of a push                                         | source event is not pull_request                                                                                                                                                                          |
        | a gate run without an attempt                                | invalid source run attempt                                                                                                                                                                                |
        | a gate run whose id is text                                  | invalid source run ID                                                                                                                                                                                     |
        | a gate run whose head is short                               | GitHub did not return a full commit SHA                                                                                                                                                                   |
        | a gate run with two pull requests                            | source run must identify exactly one PR                                                                                                                                                                   |
        | a gate run whose pull request has no number                  | invalid PR number                                                                                                                                                                                         |
        | a gate run read again on a newer attempt                     | source run has a newer attempt                                                                                                                                                                            |
        | a gate run read again of another head                        | source run identity changed                                                                                                                                                                               |
        | a gate run read again that failed                            | source Pipeline did not complete successfully                                                                                                                                                             |
        | a gate run read again running                                | source Pipeline did not complete successfully                                                                                                                                                             |
        | a gate run read again of another file                        | source workflow differs                                                                                                                                                                                   |
        | a gate run read again of another name                        | source workflow differs                                                                                                                                                                                   |
        | a gate run read again of a push                              | source event is not pull_request                                                                                                                                                                          |
        | a gate run read again of main                                | source must be a PR branch outside main                                                                                                                                                                   |
        | a gate run read again with another id                        | source run identity changed                                                                                                                                                                               |
        | a gate run read again that is not an object                  | missing workflow_run                                                                                                                                                                                      |
        | a gate run bound to no pull request, on a head without one   | source run must identify exactly one PR                                                                                                                                                                   |
        | a review woken on a head no pull request holds               | source run must identify exactly one PR                                                                                                                                                                   |
        | a review woken on a commit only pull requests elsewhere hold | source run must identify exactly one PR                                                                                                                                                                   |
        | a notice whose head is short                                 | GitHub did not return a full commit SHA                                                                                                                                                                   |
        | a merged pull request whose gate run is refused              | GitHub GET /repos/o/r/actions/runs/50: HTTP 403                                                                                                                                                           |
        | a merged pull request whose gate run has no receipt          | the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names the proof of its decisions: no verified receipt                                        |
        | a gate whose macOS job failed                                | source merge gate requires completed gate-macos                                                                                                                                                           |
        | a gate whose Linux job is running again                      | source merge gate requires completed gate-linux                                                                                                                                                           |
        | a gate without its Linux job                                 | source merge gate requires exactly one gate-linux job                                                                                                                                                     |
        | a gate run without a receipt                                 | the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names the proof of its decisions: no verified receipt                                        |
        | a gate receipt the verifier did not complete                 | the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names the proof of its decisions: gh attestation verify did not complete                     |
        | a gate receipt from before the proof                         | the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names the proof of its decisions: receipt does not bind this run, attempt, subject and proof |
        | a gate receipt without the proof of the commit               | the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names the proof of its decisions: receipt does not bind this run, attempt, subject and proof |
        | a review woken on a run of a fork                            | source head repository differs                                                                                                                                                                            |
        | a review woken on a run read again with another id           | source run identity changed                                                                                                                                                                               |
        | a review woken without an id                                 | invalid source run ID                                                                                                                                                                                     |
        | a review woken on a head with two pull requests              | source run must identify exactly one PR                                                                                                                                                                   |
        | a review receipt required and refused                        | the review run 12 has no receipt signed by .github/workflows/claude-review.yml of the default branch: no receipt of the review binds this run, attempt, pull request and head                             |
        | a review receipt required that disagrees                     | the review run 12 signed block, its step says approve                                                                                                                                                     |
        | a review run that names no attempt                           | the review run names no attempt                                                                                                                                                                           |
        | a merged pull request whose merge commit is short            | GitHub did not return a full commit SHA                                                                                                                                                                   |
        | an event that is not JSON                                    | the event is not JSON                                                                                                                                                                                     |
        | no token                                                     | GH_TOKEN is required                                                                                                                                                                                      |
        | no output file                                               | the step sets no GITHUB_OUTPUT                                                                                                                                                                            |
        | no event file                                                | the step sets no GITHUB_EVENT_PATH                                                                                                                                                                        |

  Rule: a new run of the file is given the run that woke an earlier one, and decides on it as on that of an event

    The job `decide-again` starts one when another merge changed what decides, and a person can (journal 430). What GitHub
    says of the run now is judged by the same rules as an event: a number opens nothing that its own completion would not.

    Scenario Outline: the resolver is given <case>, and decides as if it had just ended
      When the program "resolve" runs on "<case>"
      Then the program ends with 0, its last line "PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n"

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
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                                |
        | job-token | GET | /repos/o/r/pulls/7                                                                                                                        |
        | job-token | GET | /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                       |
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                                |
        | job-token | GET | /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1                                                                            |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                            |

    Scenario Outline: the resolver refuses <case>
      When the program "resolve" runs on "<case>"
      Then the program fails with "post-merge: <error>" and writes no output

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
        | the number of a gate run that failed      | source Pipeline did not complete successfully    |
        | the number of a run of another repository | event repository differs                         |

  Rule: a block reads no gate run; a merge reads the gate run of the head, its jobs and its receipt, after the review

    Scenario: an approval woken by the gate reads the pull request, the reviews, the gate run and its jobs, then the approval of the owner
      When the program "resolve" runs on "the base"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7                                                                                                                        |
        | job-token | GET | /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                       |
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                                |
        | job-token | GET | /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1                                                                            |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                            |
      And the verifier was asked, in this order:
        | https://github.com/cdeust/architect-os/review-verdict/v1 | https://github.com/o/r/.github/workflows/claude-review.yml@refs/heads/main | {"head_sha":"1111111111111111111111111111111111111111","pull_request":7,"repository":"o/r","run_attempt":1,"run_id":12}                                                                                |
        | https://github.com/cdeust/architect-os/gate-receipt/v2   | https://github.com/o/r/.github/workflows/gate-run.yml@refs/heads/main      | {"base_ref":"main","event":"pull_request","head_sha":"1111111111111111111111111111111111111111","jobs":{"gate-linux":"success","gate-macos":"success"},"repository":"o/r","run_attempt":1,"run_id":50} |

    Scenario: a block whose gate run is refused reads the review alone and verifies no gate receipt
      When the program "resolve" runs on "a block whose gate run is refused"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7                                                                                                                        |
        | job-token | GET | /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                       |

    Scenario: an approval woken by its review reads the run again, finds its pull request, then the newest green gate run
      When the program "resolve" runs on "a review woken after two gate runs"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/actions/runs/12                                                                                                                         |
        | job-token | GET | /repos/o/r/commits/1111111111111111111111111111111111111111/pulls?per_page=100&page=1                                                              |
        | job-token | GET | /repos/o/r/pulls/7                                                                                                                                 |
        | job-token | GET | /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1          |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                                |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&status=success&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/50                                                                                                                         |
        | job-token | GET | /repos/o/r/actions/runs/50/jobs?filter=all&per_page=100&page=1                                                                                     |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                                     |

    Scenario: an approval that came before the gate succeeded reads the review and its receipt before it waits
      When the program "resolve" runs on "an approval that came before the gate succeeded"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/actions/runs/70                                                                                                                         |
        | job-token | GET | /repos/o/r/commits/1111111111111111111111111111111111111111/pulls?per_page=100&page=1                                                              |
        | job-token | GET | /repos/o/r/pulls/7                                                                                                                                 |
        | job-token | GET | /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1          |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                                |
        | job-token | GET | /repos/o/r/actions/workflows/gate.yml/runs?head_sha=1111111111111111111111111111111111111111&event=pull_request&status=success&per_page=100&page=1 |
      And the verifier was asked 1 times

    Scenario: a pull request merged and already tested on main stops at the first push run that covers its commit
      When the program "resolve" runs on "a merged pull request already tested on main"
      Then the forge was asked 4 times

  Rule: today the reads of the reviews grow with the review runs of other pull requests since the pull request opened

    The list of the review runs of claude-review.yml, filtered by date only, is read to its last page: one GET per
    100 runs of any pull request since #7 opened, then one GET of the jobs of each run of this head. Linear in the
    history: these rows are the measure of that cost, which journal 407 names and leaves open.

    Scenario Outline: an approval among <foreign> review runs of other pull requests reads <pages> pages of the review list
      When the program "resolve" runs on "<foreign> review runs of other pull requests"
      Then the program ends with 0, its last line "PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111", its error "(none)" and its outputs "pr_number=7\nhead_sha=1111111111111111111111111111111111111111\ndecision=approve\nreview=12/1\nmerge=true\nproved_surface={\"gate.yml\":\"100644 8888888888888888888888888888888888888888\",\"rattle\":\"040000 5555555555555555555555555555555555555555\"}\nreason=Claude approves this head: the check of the verdict, then the merge\n"
      And the forge was asked <calls> times

      Examples:
        | foreign | pages | calls |
        | 99      | 2     | 7     |
        | 199     | 3     | 8     |
        | 1099    | 12    | 17    |
        | 2199    | 23    | 28    |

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
        | job-token | GET  | /repos/o/r/pulls/7                                                                                                                        |
        | job-token | GET  | /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1 |
        | job-token | GET  | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                       |
        | app-token | POST | /repos/o/r/check-runs                                                                                                                     |
      And the body of "POST /repos/o/r/check-runs" is:
        """
        {"name":"aos-verdict","head_sha":"1111111111111111111111111111111111111111","status":"completed","conclusion":"success","details_url":"https://github.com/o/r/actions/runs/77","output":{"title":"verdict success","summary":"Pull request #7 at 1111111111111111111111111111111111111111: success, decided by the resolver run https://github.com/o/r/actions/runs/77 on the review run 12/1."}}
        """
      And the verifier was asked nothing

    Scenario Outline: the job verdict on <case>
      When the program "verdict" runs on "<case>"
      Then the program ends with <code>, its last line "<last>", its error "<error>" and its outputs "<outputs>"

      Examples:
        | case                                                    | code | last                                                                                                                | error                                                                                        | outputs       |
        | a success judged on another review                      | 0    | ::notice title=Check not posted::merge held: a newer review of this head decides                                    | (none)                                                                                       | (none)        |
        | a newer review running                                  | 0    | ::notice title=Check not posted::merge held: a newer review of this head is running, or ran again without a verdict | (none)                                                                                       | (none)        |
        | a failure to post                                       | 0    | posted check run 900 by app 6125816: success                                                                        | (none)                                                                                       | posted=true\n |
        | a failure of a head with no verdict left                | 0    | posted check run 900 by app 6125816: success                                                                        | (none)                                                                                       | posted=true\n |
        | a failure under a newer block                           | 0    | posted check run 900 by app 6125816: success                                                                        | (none)                                                                                       | posted=true\n |
        | a failure judged on a later attempt                     | 0    | posted check run 900 by app 6125816: success                                                                        | (none)                                                                                       | posted=true\n |
        | a failure whose read is refused                         | 1    | posted check run 900 by app 6125816: success                                                                        | verdict: the failure is posted, but its read failed: GitHub GET /repos/o/r/pulls/7: HTTP 500 | posted=true\n |
        | a failure whose review is not named                     | 1    | posted check run 900 by app 6125816: success                                                                        | verdict: the failure is posted, but its read failed: the decision names no review            | posted=true\n |
        | a failure under a newer approval                        | 0    | ::notice title=Check not posted::merge held: a newer review of this head decides                                    | (none)                                                                                       | (none)        |
        | a failure under the same review run again and approving | 0    | ::notice title=Check not posted::merge held: a newer review of this head decides                                    | (none)                                                                                       | (none)        |
        | a check run without its app                             | 0    | posted check run 901 by app None: failure                                                                           | (none)                                                                                       | posted=true\n |

    Scenario Outline: the job verdict fails on <case>
      When the program "verdict" runs on "<case>"
      Then the program fails with "verdict: <error>" and writes no output

      Examples:
        | case                                  | error                                     |
        | a success whose read is refused       | GitHub GET /repos/o/r/pulls/7: HTTP 500   |
        | a success whose review is not named   | the decision names no review              |
        | a pull request that is not an object  | GitHub returned no pull request           |
        | no token                              | GH_TOKEN is required                      |
        | no token of the App                   | CHECKS_TOKEN is required                  |
        | a check run answered as a list        | GitHub returned no check run              |
        | no run id                             | the step sets no GITHUB_RUN_ID            |
        | no server                             | the step sets no GITHUB_SERVER_URL        |
        | no head                               | the step sets no HEAD_SHA                 |
        | a head that is not a commit           | invalid head SHA                          |
        | a pull request number that is not one | invalid PR number                         |
        | a merge already made                  | the decision is neither approve nor block |
        | no decision                           | the decision is neither approve nor block |
        | a repository that is not a name       | invalid repository                        |

    Scenario: a failure is posted with its conclusion and the review it judged
      When the program "verdict" runs on "a failure whose review is not named"
      Then the body of "POST /repos/o/r/check-runs" is:
        """
        {"name":"aos-verdict","head_sha":"1111111111111111111111111111111111111111","status":"completed","conclusion":"failure","details_url":"https://github.com/o/r/actions/runs/77","output":{"title":"verdict failure","summary":"Pull request #7 at 1111111111111111111111111111111111111111: failure, decided by the resolver run https://github.com/o/r/actions/runs/77 on the review run 12."}}
        """

    Scenario: a failure is posted even when the step sets no review, and names none
      When the program "verdict" runs on "a failure whose step sets no review"
      Then the body of "POST /repos/o/r/check-runs" is:
        """
        {"name":"aos-verdict","head_sha":"1111111111111111111111111111111111111111","status":"completed","conclusion":"failure","details_url":"https://github.com/o/r/actions/runs/77","output":{"title":"verdict failure","summary":"Pull request #7 at 1111111111111111111111111111111111111111: failure, decided by the resolver run https://github.com/o/r/actions/runs/77 on the review run ."}}
        """

  Rule: the job merge merges, its head pinned, only while the review the decision judged is still the latest

    Scenario: a merge confirmed by the pull request read again is passed on to the test of its commit
      When the program "merge" runs on "a merge confirmed"
      Then the program ends with 0, its last line "PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\nrun_tests=true\npr_number=7\nreason=Test the confirmed protected merge commit\n"
      And the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7                                                                                                                        |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1                                                                                            |
        | job-token | GET | /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1 |
        | job-token | GET | /repos/o/r/actions/runs/12/jobs?per_page=100&page=1                                                                                       |
        | job-token | PUT | /repos/o/r/pulls/7/merge                                                                                                                  |
        | job-token | GET | /repos/o/r/pulls/7                                                                                                                        |
      And the body of "PUT /repos/o/r/pulls/7/merge" is:
        """
        {"sha":"1111111111111111111111111111111111111111","merge_method":"squash"}
        """

    Scenario Outline: the job merge gives main <case>, which a run of the gate proved whole
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\nrun_tests=true\npr_number=7\nreason=Test the confirmed protected merge commit\n"

      Examples:
        | case                            |
        | decisions changed here alone    |
        | decisions changed on main alone |

    Scenario Outline: nothing that this run decided is taken once <case>
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::merge held: what decides (rattle/surface.json) changed on main since this run decided; a new run decides with what main has now", its error "(none)" and its outputs "again=true\nreason=merge held: what decides (rattle/surface.json) changed on main since this run decided; a new run decides with what main has now\n"
      And the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7                             |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1 |

      Examples:
        | case                                                                |
        | another merge changed what decides, and this one brings none of it  |
        | another merge changed what decides, and this one was judged with it |
        | another merge changed what decides, and nobody judged the two       |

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

    Scenario: a pull request already merged whose commit no push run judged is passed on to its test
      When the program "merge" runs on "a merge already made, to test"
      Then the program ends with 0, its last line "PR #7: Already merged, confirmed by the resolver; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\nrun_tests=true\npr_number=7\nreason=Already merged, confirmed by the resolver\n"

    Scenario: a pull request already merged is passed on without a call
      When the program "merge" runs on "a merge already made"
      Then the program ends with 0, its last line "PR #7: Already merged, confirmed by the resolver; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\nrun_tests=false\npr_number=7\nreason=Already merged, confirmed by the resolver\n"
      And the forge was asked 0 times

    Scenario: a re-run merges nothing, and passes on the commit an earlier attempt merged before it failed
      An attempt can fail after GitHub merged: the answer of the PUT is lost, or the read that confirms it fails. The
      commit is on main and no push run judges it, so the re-run hands it to its test.
      When the program "merge" runs on "a re-run after a merge that was not confirmed"
      Then the program ends with 0, its last line "PR #7: Test the commit an earlier attempt merged; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\nrun_tests=true\npr_number=7\nreason=Test the commit an earlier attempt merged\n"
      And the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7 |

    Scenario: a re-run passes on the commit merged on a head its own attempt had blocked
      The attempt failed to post its failure; a later approval of the head merged it. A test asked twice is harmless,
      a commit of main without one is not.
      When the program "merge" runs on "a re-run of a block after a merge"
      Then the program ends with 0, its last line "PR #7: Test the commit an earlier attempt merged; SHA 3333333333333333333333333333333333333333", its error "(none)" and its outputs "tested_sha=3333333333333333333333333333333333333333\nrun_tests=true\npr_number=7\nreason=Test the commit an earlier attempt merged\n"

    Scenario: a superseded head costs the read of its run and of its pull requests, never its gate
      When the program "resolve" runs on "a review woken on a superseded head"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/actions/runs/12 |
        | job-token | GET | /repos/o/r/commits/1111111111111111111111111111111111111111/pulls?per_page=100&page=1 |

    Scenario: a re-run on a pull request still open asks for no merge
      When the program "merge" runs on "a re-run on a pull request still open"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7 |

    Scenario: the job merge reads the approval of the owner, then the review, right before the PUT
      When the program "merge" runs on "no approval"
      Then the forge was asked, with the token of each call, in this order:
        | job-token | GET | /repos/o/r/pulls/7                             |
        | job-token | GET | /repos/o/r/pulls/7/reviews?per_page=100&page=1 |

    Scenario Outline: the job merge waits on <case>
      When the program "merge" runs on "<case>"
      Then the program ends with 0, its last line "::notice title=Merge not made::<wait>", its error "(none)" and its outputs "(none)"

      Examples:
        | case                                      | wait                                                                                                                                                                                                                                                              |
        | decisions changed here and on main        | merge held: with main as it is now, what decides (rattle/surface.json) is neither what the gate of this head proved nor what main has; merge main into its branch: the gate of that new head proves both together, and with its review and its approval it merges |
        | a head that conflicts with main           | merge held: this head conflicts with main as it is now; merge main into its branch                                                                                                                                                                                |
        | a merge made meanwhile                    | PR merged since the decision                                                                                                                                                                                                                                      |
        | a draft                                   | merge held: PR is a draft                                                                                                                                                                                                                                         |
        | a draft with a label that holds the merge | merge held: PR is a draft                                                                                                                                                                                                                                         |
        | a head that moved                         | PR head advanced after testing                                                                                                                                                                                                                                    |
        | no approval                               | merge held: the owner has not approved this head                                                                                                                                                                                                                  |
        | an approval of an older head              | merge held: the owner has not approved this head                                                                                                                                                                                                                  |
        | an approval, then dismissed               | merge held: the owner has not approved this head                                                                                                                                                                                                                  |
        | a pull request the owner opened           | merge held: the owner cannot approve their own pull request, open it with pull-request-delivery.yml                                                                                                                                                               |
        | a success judged on another review        | merge held: a newer review of this head decides                                                                                                                                                                                                                   |
        | a newer review running                    | merge held: a newer review of this head is running, or ran again without a verdict                                                                                                                                                                                |

    Scenario Outline: the job merge fails on <case>
      When the program "merge" runs on "<case>"
      Then the program fails with "merge: <error>" and writes no output

      Examples:
        | case                                                | error                                                                                                                                                          |
        | a step that did not make the merge                  | the step sets no MERGED_SURFACE                                                                                                                                |
        | a step that does not say what this run decides with | invalid surface of this run                                                                                                                                    |
        | a step that did not read main                       | invalid surface of main                                                                                                                                        |
        | a decision that names nothing proved                | invalid proved surface                                                                                                                                         |
        | the base                                            | PR does not confirm the returned merge commit                                                                                                                  |
        | a pull request without its title                    | PR does not confirm the returned merge commit                                                                                                                  |
        | a pull request without its labels                   | PR does not confirm the returned merge commit                                                                                                                  |
        | a label without its name                            | PR does not confirm the returned merge commit                                                                                                                  |
        | a merge the pull request does not confirm           | PR does not confirm the returned merge commit                                                                                                                  |
        | a merge the pull request confirms as not merged     | PR does not confirm the returned merge commit                                                                                                                  |
        | a merge read again as nothing                       | GitHub returned no pull request                                                                                                                                |
        | a merge read again on a moved head                  | PR does not confirm the returned merge commit                                                                                                                  |
        | a merge read again into another branch              | PR does not confirm the returned merge commit                                                                                                                  |
        | a merge GitHub did not make                         | GitHub did not confirm a completed merge                                                                                                                       |
        | a merge whose commit is short                       | GitHub did not return a full commit SHA                                                                                                                        |
        | a merge already made, its test unnamed              | the resolver did not say whether to test                                                                                                                       |
        | a merge already made of a short commit              | invalid tested SHA                                                                                                                                             |
        | a decision to block                                 | the decision is neither approve nor already-merged                                                                                                             |
        | a pull request number that is not one               | invalid PR number                                                                                                                                              |
        | a head that is not a commit                         | invalid head SHA                                                                                                                                               |
        | a pull request that is not an object                | GitHub returned no pull request                                                                                                                                |
        | no decision                                         | the decision is neither approve nor already-merged                                                                                                             |
        | a closed pull request                               | PR is closed                                                                                                                                                   |
        | a closed draft                                      | PR is closed                                                                                                                                                   |
        | a pull request without its draft state              | PR draft state is not a boolean                                                                                                                                |
        | a draft state that is text                          | PR draft state is not a boolean                                                                                                                                |
        | a draft state that is not a boolean                 | PR draft state is not a boolean                                                                                                                                |
        | a title that holds the merge                        | PR title holds merge                                                                                                                                           |
        | a label that holds the merge                        | PR label holds merge                                                                                                                                           |
        | a label named hold                                  | PR label holds merge                                                                                                                                           |
        | a title that is not text                            | a title or a label name that is not text                                                                                                                       |
        | labels that are not a list                          | an answer that is not a list                                                                                                                                   |
        | the approvals refused                               | GitHub GET /repos/o/r/pulls/7/reviews?per_page=100&page=1: HTTP 403                                                                                            |
        | a review list refused                               | GitHub GET /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1: HTTP 500 |
        | a re-run on a pull request still open               | a re-run posts no check and merges nothing: start pipeline-after-merge.yml on main with the number of the run that woke it, or approve the head again          |
        | a re-run of a block on a pull request still open    | a re-run posts no check and merges nothing: start pipeline-after-merge.yml on main with the number of the run that woke it, or approve the head again          |
        | a re-run without a decision                         | the decision is neither approve nor already-merged                                                                                                             |
        | a re-run after a merge into another branch          | a re-run passes on the merge of its own head into main, and GitHub gives another: start gate-push.yml on main with that commit, unless a run judged it         |
        | a re-run after a merge into another main            | a re-run passes on the merge of its own head into main, and GitHub gives another: start gate-push.yml on main with that commit, unless a run judged it         |
        | a re-run after a merge from another repository      | a re-run passes on the merge of its own head into main, and GitHub gives another: start gate-push.yml on main with that commit, unless a run judged it         |
        | a re-run after a merge on a moved head              | a re-run passes on the merge of its own head into main, and GitHub gives another: start gate-push.yml on main with that commit, unless a run judged it         |
        | a re-run after a merge whose commit is short        | GitHub did not return a full commit SHA                                                                                                                        |
        | no run attempt                                      | the step sets no GITHUB_RUN_ATTEMPT                                                                                                                            |
        | no token                                            | GH_TOKEN is required                                                                                                                                           |
        | a repository that is not a name                     | invalid repository                                                                                                                                             |
