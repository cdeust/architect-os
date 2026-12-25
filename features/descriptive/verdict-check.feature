Feature: the merge chain posts the verdict as a check of the GitHub App, then merges
  Built in three times (docs/design/journal/407.md). The job resolve of pipeline-after-merge.yml decides and writes
  nothing to GitHub: approve, block, or a wait, which writes no decision. The job verdict posts the check run aos-verdict
  on the head with the token of the GitHub App aos-verdict-cdeust, whose key only the environment verdict holds: success
  for an approval, failure for a block. The job merge merges, its head pinned, after that check is posted; test and
  close-issues follow it, or what the resolver found merged by a run that was lost. When the merge before it changed what
  decides, the job merge takes nothing that this run decided, and decide-again starts a new run, given the run that woke
  this one (journal/430.md). It starts one too when a job stopped for want of an answer, or when a merge left another pull
  request of the commit (journal/445.md). The check states the gate and the review: a draft, a title, a label or an
  approval of the owner that is missing hold the merge alone. The ruleset of main (docs/design/ruleset-main.json)
  requires it from that App alone (journal/419.md). Nothing here reaches GitHub: the conditions of the jobs are decided
  as GitHub decides them, and the programs the jobs start run in process, each with what its YAML hands it, over a
  GitHub in memory that records the token of each call (features/support/merge-chain.ts).

  Rule: the jobs that decide, post and merge run the programs of the commit GitHub serves the workflow from

    Each checks out github.sha, for a workflow_run the commit of main, three paths of it, no credentials left on the
    disk, and starts its program with plain Node: no install, and never a file of a pull request. The job of the key
    mints its token once the program is in place, for the write of checks alone, and hands it to the next step alone.

    Scenario: the six jobs are as decided, to the letter
      Given the committed workflow "pipeline-after-merge.yml"
      Then each of its jobs is as journal 407 decided it

    Scenario Outline: a copy whose job <job> <kind> is refused
      Given the committed workflow "pipeline-after-merge.yml"
      Then a copy whose job <job> "<kind>" is not as journal 407 decided it

      Examples:
        | job          | kind                                                     |
        | resolve      | checks out the head of the run that woke it              |
        | verdict      | checks out the head of the run that woke it              |
        | merge        | checks out the head of the run that woke it              |
        | resolve      | checks out the branch of the run that woke it            |
        | verdict      | checks out the branch of the run that woke it            |
        | merge        | checks out the branch of the run that woke it            |
        | resolve      | checks out no commit it names                            |
        | verdict      | checks out no commit it names                            |
        | merge        | checks out no commit it names                            |
        | resolve      | keeps the credentials of the checkout                    |
        | verdict      | keeps the credentials of the checkout                    |
        | merge        | keeps the credentials of the checkout                    |
        | verdict      | checks out with the action at a tag                      |
        | merge        | checks out the whole repository                          |
        | verdict      | restores a cache of packages                             |
        | merge        | installs the packages                                    |
        | resolve      | has no time limit                                        |
        | verdict      | has no time limit                                        |
        | merge        | has no time limit                                        |
        | resolve      | may write the contents                                   |
        | resolve      | may write the pull requests                              |
        | verdict      | names no environment                                     |
        | verdict      | runs in another environment                              |
        | verdict      | may write the runs of the workflows                      |
        | verdict      | may read the pull requests                               |
        | verdict      | mints with the action at a tag                           |
        | verdict      | mints a token that may write the contents                |
        | verdict      | mints a token with every right of the App                |
        | verdict      | keeps its token after the job                            |
        | verdict      | has a step between the token and the post                |
        | verdict      | mints the token before its program is in place           |
        | verdict      | puts the key of the App in a variable                    |
        | verdict      | posts with GITHUB_TOKEN                                  |
        | verdict      | reads with the token of the App                          |
        | verdict      | says it posted whatever its post did                     |
        | verdict      | puts the decision in its command                         |
        | merge        | may write the pull requests                              |
        | merge        | reads the token of the App                               |
        | merge        | is given what a lost run merged                          |
        | merge        | is not told of the newest gate                           |
        | merge        | reads no receipt                                         |
        | resolve      | checks out no table of the decisions                     |
        | resolve      | does not say what a lost run merged                      |
        | resolve      | does not say what a lost run left without its test       |
        | merge        | checks out no table of the decisions                     |
        | merge        | does not know the commit of main                         |
        | merge        | merges beside another merge                              |
        | merge        | loses its place to a later merge                         |
        | merge        | takes the decisions of main for those of the merge       |
        | merge        | makes the merge in reach of the modules of its directory |
        | merge        | goes on when git does not make the merge                 |
        | merge        | takes the decisions of main for its own                  |
        | merge        | does not say that a new run decides                      |
        | resolve      | does not say that it refuses                             |
        | verdict      | does not say that it refuses                             |
        | merge        | does not say that it refuses                             |
        | resolve      | says that it refuses whatever stopped it                 |
        | verdict      | says that it refuses whatever stopped it                 |
        | merge        | says that it refuses whatever stopped it                 |
        | decide-again | checks out the head of the run that woke it              |
        | decide-again | checks out no commit it names                            |
        | decide-again | keeps the credentials of the checkout                    |
        | decide-again | checks out no table of the decisions                     |
        | decide-again | is not told what the jobs came to                        |
        | decide-again | is told of one job alone                                 |
        | decide-again | starts nothing                                           |
        | decide-again | may merge too                                            |
        | decide-again | has no time limit                                        |
        | merge        | reads no review                                          |
        | test         | checks out the head of the run that woke it              |
        | test         | keeps the credentials of the checkout                    |
        | test         | has no time limit                                        |
        | test         | does not say that it refuses                             |
        | test         | says that it refuses whatever stopped it                 |
        | test         | leaves what a lost run left                              |
        | close-issues | checks out the head of the run that woke it              |
        | close-issues | keeps the credentials of the checkout                    |
        | close-issues | has no time limit                                        |
        | close-issues | does not say that it refuses                             |
        | close-issues | says that it refuses whatever stopped it                 |
        | close-issues | leaves what a lost run left                              |
        | test         | reads the runs of the gate alone                         |
        | close-issues | may write the pull request                               |
        | close-issues | cannot close an issue                                    |

  Rule: the jobs after the resolver run on what it decided, and only a first attempt posts or merges

    A re-run replays the file of its first attempt with the key, so only a first attempt posts. A re-run of failed jobs
    runs them and the jobs that need them, and the jobs it does not run keep their outputs ("Re-running workflows and
    jobs", docs.github.com). The job merge runs on any re-run that decided, whichever job had failed; its program merges
    nothing and asks for a new run (tools/workflow-programs/features/programs.feature). Skipped, it would leave a commit
    without its test, or a head without its check, under a green run. The job decide-again runs when merge asks for it, or
    when any job before it failed or was cancelled: it reads which of them said why (journal/445.md). In these tables a job
    that runs is taken as ending in success, but for those the table names. What a run before this one merged is handed to
    test and close-issues by the resolver itself, whatever it decides then on the rest, and even when it fails after it.
    GitHub adds success() to a condition with no function of status over the whole chain of needs: verdict, skipped when
    nothing is decided, would skip test and close-issues, which do not name it (actions/runner#2205). The job verdict says
    it posted only once its check is posted: a stale decision ends in success and posts nothing, and a job that fails or is
    cancelled after its post says it posted; the merge needs both.

    Scenario: after the resolver, the jobs that run
      Given the committed workflow "pipeline-after-merge.yml"
      Then after the resolver, the jobs that run are:
        | resolve ends | decision | merge | merged before | attempt | kept from the attempt before                       | verdict ends             | a later job ends       | merge writes  | jobs that run                                |
        | success      | approve  | true  |               | 1       |                                                    | success                  |                        | merged        | verdict merge test close-issues              |
        | success      | approve  | true  |               | 1       |                                                    | success                  |                        | merged, again | verdict merge test close-issues decide-again |
        | success      | approve  | true  |               | 1       |                                                    | success                  |                        | again         | verdict merge decide-again                   |
        | success      | approve  | true  |               | 1       |                                                    | success                  |                        |               | verdict merge                                |
        | success      | approve  | true  |               | 2       | verdict:success merge:success                      |                          |                        | again         | decide-again                                 |
        | success      | approve  | false |               | 1       |                                                    | success                  |                        |               | verdict                                      |
        | success      | approve  | true  |               | 1       |                                                    | failure                  |                        | merged        | verdict decide-again                         |
        | success      | approve  | true  |               | 1       |                                                    | cancelled                |                        | merged        | verdict decide-again                         |
        | success      | approve  | true  |               | 1       |                                                    | success, posting nothing |                        | merged        | verdict                                      |
        | success      | approve  | true  |               | 1       |                                                    | failure, after posting   |                        | merged        | verdict decide-again                         |
        | success      | approve  | true  |               | 1       |                                                    | cancelled, after posting |                        | merged        | verdict decide-again                         |
        | success      | approve  | true  |               | 1       |                                                    | success                  | merge:failure          |               | verdict merge decide-again                   |
        | success      | approve  | true  |               | 1       |                                                    | success                  | merge:cancelled        |               | verdict merge decide-again                   |
        | success      | approve  | true  |               | 1       |                                                    | success                  | test:failure           | merged        | verdict merge test close-issues decide-again |
        | success      | approve  | true  |               | 1       |                                                    | success                  | test:cancelled         | merged        | verdict merge test close-issues decide-again |
        | success      | approve  | true  |               | 1       |                                                    | success                  | close-issues:failure   | merged        | verdict merge test close-issues decide-again |
        | success      | approve  | true  |               | 1       |                                                    | success                  | close-issues:cancelled | merged        | verdict merge test close-issues decide-again |
        | success      | block    |       |               | 1       |                                                    | success                  |                        |               | verdict                                      |
        | success      | block    |       |               | 1       |                                                    | failure                  |                        |               | verdict decide-again                         |
        | success      | approve  | true  |               | 2       |                                                    |                          |                        | again         | merge decide-again                           |
        | success      | approve  | false |               | 2       |                                                    |                          |                        | again         | merge decide-again                           |
        | success      | block    |       |               | 2       |                                                    |                          |                        | again         | merge decide-again                           |
        | success      | approve  | true  |               | 2       | verdict:success                                    |                          |                        | again         | merge decide-again                           |
        | success      | approve  | true  |               | 2       | verdict:success merge:success close-issues:success |                          |                        | merged        | test                                         |
        | success      | none     |       | not tested    | 1       |                                                    |                          |                        |               | test close-issues                            |
        | success      | none     |       | tested        | 1       |                                                    |                          |                        |               | close-issues                                 |
        | success      | none     |       | not tested    | 1       |                                                    |                          | close-issues:failure   |               | test close-issues decide-again               |
        | success      | none     |       | not tested    | 2       |                                                    |                          |                        |               | test close-issues                            |
        | success      | none     |       | not tested    | 2       | verdict:skipped merge:skipped close-issues:success |                          |                        |               | test                                         |
        | success      | approve  | true  | not tested    | 1       |                                                    | success                  |                        | merged        | verdict merge test close-issues              |
        | success      | approve  | true  | not tested    | 1       |                                                    | success                  |                        |               | verdict merge test close-issues              |
        | success      | approve  | true  | not tested    | 1       |                                                    | failure                  |                        |               | verdict test close-issues decide-again       |
        | success      | approve  | false | tested        | 1       |                                                    | success                  |                        |               | verdict close-issues                         |
        | success      | block    |       | not tested    | 1       |                                                    | success                  |                        |               | verdict test close-issues                    |
        | success      | none     |       |               | 1       |                                                    |                          |                        |               | none                                         |
        | success      | none     |       |               | 2       |                                                    |                          |                        |               | none                                         |
        | failure      | none     |       |               | 1       |                                                    |                          |                        |               | decide-again                                 |
        | failure      | none     |       | not tested    | 1       |                                                    |                          |                        |               | test close-issues decide-again               |
        | failure      | none     |       | tested        | 1       |                                                    |                          |                        |               | close-issues decide-again                    |
        | failure      | approve  | true  |               | 1       |                                                    |                          |                        | merged        | decide-again                                 |
        | failure      | approve  | true  |               | 2       |                                                    |                          |                        | merged        | decide-again                                 |
        | cancelled    | none     |       |               | 1       |                                                    |                          |                        |               | decide-again                                 |

    Scenario Outline: a copy <kind> does not run the jobs the committed one runs
      Given the committed workflow "pipeline-after-merge.yml"
      Then a copy "<kind>" does not run the jobs the committed one runs:
        | resolve ends | decision | merge | merged before | attempt | kept from the attempt before | verdict ends             | a later job ends     | merge writes | jobs that run                                |
        | success      | approve  | true  |               | 1       |                              | success                  |                      | merged       | verdict merge test close-issues              |
        | success      | approve  | true  |               | 1       |                              | success                  |                      | again        | verdict merge decide-again                   |
        | success      | approve  | false |               | 1       |                              | success                  |                      |              | verdict                                      |
        | success      | approve  | true  |               | 1       |                              | failure                  |                      | merged       | verdict decide-again                         |
        | success      | approve  | true  |               | 1       |                              | cancelled                |                      | merged       | verdict decide-again                         |
        | success      | approve  | true  |               | 1       |                              | success, posting nothing |                      | merged       | verdict                                      |
        | success      | approve  | true  |               | 1       |                              | failure, after posting   |                      | merged       | verdict decide-again                         |
        | success      | approve  | true  |               | 1       |                              | cancelled, after posting |                      | merged       | verdict decide-again                         |
        | success      | approve  | true  |               | 1       |                              | success                  | merge:failure        |              | verdict merge decide-again                   |
        | success      | approve  | true  |               | 1       |                              | success                  | test:failure         | merged       | verdict merge test close-issues decide-again |
        | success      | approve  | true  |               | 1       |                              | success                  | close-issues:failure | merged       | verdict merge test close-issues decide-again |
        | success      | block    |       |               | 1       |                              | success                  |                      |              | verdict                                      |
        | success      | approve  | true  |               | 2       |                              |                          |                      | again        | merge decide-again                           |
        | success      | block    |       |               | 2       |                              |                          |                      | again        | merge decide-again                           |
        | success      | approve  | true  |               | 2       | verdict:success              |                          |                      | again        | merge decide-again                           |
        | success      | none     |       | not tested    | 1       |                              |                          |                      |              | test close-issues                            |
        | success      | none     |       | tested        | 1       |                              |                          |                      |              | close-issues                                 |
        | success      | none     |       |               | 1       |                              |                          |                      |              | none                                         |
        | success      | none     |       |               | 2       |                              |                          |                      |              | none                                         |
        | failure      | none     |       | not tested    | 1       |                              |                          |                      |              | test close-issues decide-again               |
        | failure      | approve  | true  |               | 1       |                              |                          |                      | merged       | decide-again                                 |
        | failure      | approve  | true  |               | 2       |                              |                          |                      | merged       | decide-again                                 |

      Examples:
        | kind                                               |
        | whose verdict posts on a re-run                    |
        | whose verdict posts on no decision too             |
        | whose verdict posts nothing while the merge waits  |
        | whose verdict runs whatever the resolver ended     |
        | whose merge does not wait for the verdict          |
        | whose merge runs on a block                        |
        | whose merge runs while the merge waits             |
        | whose merge is skipped on a re-run                 |
        | whose merge runs on a re-run of a wait             |
        | whose merge runs on a re-run of an approval alone  |
        | whose merge runs unless the verdict failed         |
        | whose merge runs though nothing was posted         |
        | whose merge runs whatever the verdict ended        |
        | whose merge runs whatever the resolver ended       |
        | whose merge needs the resolver alone               |
        | whose merge has no function of status              |
        | whose close-issues leaves what a lost run merged   |
        | whose close-issues leaves what this run merged     |
        | whose test leaves what a lost run merged           |
        | whose test leaves what this run merged             |
        | whose test waits for a resolver that succeeds      |
        | whose decide-again leaves a merge that asks for it |
        | whose decide-again leaves a job that failed        |
        | whose decide-again leaves a job without a machine  |
        | whose decide-again runs after a job skipped        |
        | whose decide-again follows the merge alone         |
        | whose decide-again has no function of status       |
        | whose test has no function of status               |
        | whose close-issues has no function of status       |

  Rule: the check says what the gate and the review say, whatever holds the merge

    A run of the chain, from the event that wakes it to the merge. A block is posted from the review alone, so that the
    success of an earlier review cannot stay on a blocked head; an approval is posted while the merge waits, so the
    owner sees a complete state before they approve, and the check can be required of a pull request they have not
    approved yet. What waits (a draft, the approval of the owner) starts no job merge and is green. What decides on main
    after the merge is read by the job merge itself, when its turn comes: a head that must be proved again with main waits
    there, green too. What is no wait (a hold a person put) is said by the job merge, which is red.
    A red job that said why starts no new run: it would come to the same.
    Each situation and each change is a case, or several joined by a plus, of
    tools/workflow-programs/features/steps/fixtures.ts.

    Scenario Outline: on <situation>, the chain posts <posts> and merges <merges>
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "<situation>"
      Then it posts "<posts>", merges "<merges>", runs the jobs "<jobs that run>", starts "none" and ends saying '<says>'

      Examples:
        | situation                                               | posts   | merges | jobs that run                           | says                                                                                                                                                                                                                                                                                             |
        | the base                                                | success | #7     | resolve verdict merge test close-issues | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | an approval woken by its review                         | success | #7     | resolve verdict merge test close-issues | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | the approval of the owner                               | success | #7     | resolve verdict merge test close-issues | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | no approval                                             | success | none   | resolve verdict                         | posted check run 900 by app 6125816: success                                                                                                                                                                                                                                                     |
        | an approval of an older head                            | success | none   | resolve verdict                         | posted check run 900 by app 6125816: success                                                                                                                                                                                                                                                     |
        | a pull request the owner opened                         | success | none   | resolve verdict                         | posted check run 900 by app 6125816: success                                                                                                                                                                                                                                                     |
        | a draft                                                 | success | none   | resolve verdict                         | posted check run 900 by app 6125816: success                                                                                                                                                                                                                                                     |
        | decisions changed here alone                            | success | #7     | resolve verdict merge test close-issues | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | decisions changed on main alone                         | success | #7     | resolve verdict merge test close-issues | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | decisions changed here and on main                      | success | none   | resolve verdict merge                   | ::notice title=Merge not made::merge held: with main as it is now, what decides (rattle/surface.json) is neither what the gate of this head proved nor what main has; merge main into its branch: the gate of that new head proves both together, and with its review and its approval it merges |
        | a head that conflicts with main                         | success | none   | resolve verdict merge                   | ::notice title=Merge not made::merge held: this head conflicts with main as it is now; merge main into its branch                                                                                                                                                                                |
        | a label that holds the merge                            | success | none   | resolve verdict merge decide-again      | merge: PR label holds merge                                                                                                                                                                                                                                                                      |
        | a title that holds the merge                            | success | none   | resolve verdict merge decide-again      | merge: PR title holds merge                                                                                                                                                                                                                                                                      |
        | a closed pull request                                   | nothing | none   | resolve                                 | ::notice title=Merge not made::merge held: no open pull request into main has this commit as its head                                                                                                                                                                                            |
        | the approvals refused                                   | success | none   | resolve verdict merge decide-again      | merge: GitHub GET /repos/o/r/pulls/7/reviews?per_page=100&page=1: HTTP 403                                                                                                                                                                                                                       |
        | a block                                                 | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block woken by its review                             | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block + no approval                                   | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block + a draft                                       | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block + a label that holds the merge                  | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block + a title that holds the merge                  | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block + a closed pull request                         | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | the approval of the owner on a blocked head             | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a newer block over the approval                         | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block whose gate run is refused                       | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block whose required receipt is refused               | failure | none   | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a review receipt required and refused                   | nothing | none   | resolve decide-again                    | post-merge: the review run 12 has no receipt signed by .github/workflows/claude-review.yml of the default branch: no receipt of the review binds this run, attempt, pull request and head                                                                                                        |
        | a gate run without a receipt                            | nothing | none   | resolve decide-again                    | post-merge: the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: gh attestation verify refused the receipt                                                                                                       |
        | a gate receipt from before the pull requests were named | nothing | none   | resolve                                 | ::notice title=Merge not made::merge held: the receipt of the gate run 50 attempt 1 is of the kind that names no pull request; merge main into its branch: the gate of that new head names it, and with its review and its approval it merges                                                                                                                                            |
        | no review run                                           | nothing | none   | resolve                                 | ::notice title=Merge not made::merge held: no Claude review ran on this head                                                                                                                                                                                                                     |
        | a newer review running                                  | nothing | none   | resolve                                 | ::notice title=Merge not made::merge held: a newer review of this head is running, or ran again without a verdict                                                                                                                                                                                |
        | a gate run that failed                                  | nothing | none   | resolve                                 | ::notice title=Merge not made::merge held: the gate run 50 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit                                                                                                                             |
        | a merged pull request                                   | nothing | none   | resolve                                 | ::notice title=Merge not made::merge held: no open pull request into main has this commit as its head                                                                                                                                                                                            |

    Scenario Outline: on a re-run of <situation>, the chain posts nothing, merges nothing and starts a new run
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "<situation> + a re-run"
      Then it posts "nothing", merges "none", runs the jobs "resolve merge decide-again", starts "run 50 at once" and ends saying '::notice title=Merge not made::a re-run posts no check and merges nothing; a new run decides with what main has now'

      Examples:
        | situation   |
        | the base    |
        | no approval |
        | a block     |

    Scenario Outline: a run that lost an answer starts a new one, which merges: <situation>
      A 502 of GitHub on one read left an approved head without its merge (docs/design/journal/445.md).
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "<situation>"
      Then it posts "<posts>", merges "<asked>", runs the jobs "<jobs that run>", starts "run 50 after 1 min" and ends saying '<says>'
      When the chain runs on "the number of the gate run"
      Then it posts "success", merges "#7", runs the jobs "resolve verdict merge test close-issues", starts "none" and ends saying 'PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333'

      Examples:
        | situation                              | posts   | asked | jobs that run                      | says                                                                                                                                             |
        | a review list refused                  | nothing | none  | resolve decide-again               | post-merge: GitHub GET /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1: HTTP 500 |
        | a review run refused                   | nothing | none  | resolve decide-again               | post-merge: GitHub GET /repos/o/r/actions/runs/12: HTTP 500                                                                                      |
        | a gate receipt that did not come       | nothing | none  | resolve decide-again               | post-merge: the words of the network                                                                                                             |
        | a check run whose post is not answered | success | none  | resolve verdict decide-again       | verdict: GitHub POST /repos/o/r/check-runs: HTTP 502                                                                                             |
        | a merge whose answer is lost           | success | #7    | resolve verdict merge decide-again | merge: GitHub PUT /repos/o/r/pulls/7/merge: HTTP 502                                                                                             |
        | a merge that GitHub refuses for now    | success | #7    | resolve verdict merge decide-again | merge: GitHub PUT /repos/o/r/pulls/7/merge: HTTP 405                                                                                             |

    Scenario: a merge that GitHub refuses is red, and no new run asks for it
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "a merge that GitHub refuses"
      Then it posts "success", merges "#7", runs the jobs "resolve verdict merge decide-again", starts "none" and ends saying 'merge: GitHub PUT /repos/o/r/pulls/7/merge: HTTP 405'

    Scenario: a merge that was made though its answer was lost is tested by the new run
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "a merge whose answer is lost"
      Then it posts "success", merges "#7", runs the jobs "resolve verdict merge decide-again", starts "run 50 after 1 min" and ends saying 'merge: GitHub PUT /repos/o/r/pulls/7/merge: HTTP 502'
      When the chain runs on "a merge of a run before this one"
      Then it posts "nothing", merges "none", runs the jobs "resolve test close-issues", starts "none" and ends saying 'PR #7: merged by a run before this one, left to test: 3333333333333333333333333333333333333333'
      And the job test is given "3333333333333333333333333333333333333333" and the job close-issues "7"

    Scenario: a merge that is not in GitHub's answers yet when the new run begins is tested, and its issues are closed
      The answer to the merge of the first run is lost, and GitHub makes that merge once the new run looked for it.
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "a merge whose answer is lost"
      Then it posts "success", merges "#7", runs the jobs "resolve verdict merge decide-again", starts "run 50 after 1 min" and ends saying 'merge: GitHub PUT /repos/o/r/pulls/7/merge: HTTP 502'
      When the chain runs on "the number of the gate run", and "a merge made meanwhile" comes before its job merge
      Then it posts "success", merges "none", runs the jobs "resolve verdict merge test close-issues", starts "none" and ends saying 'PR #7: PR merged since the decision; SHA 3333333333333333333333333333333333333333'
      And the job test is given "3333333333333333333333333333333333333333" and the job close-issues "7"

    Scenario Outline: a job without a machine, or pushed out of the queue of the merges, starts a new run: <job>
      GitHub keeps a hundred merges in the queue and cancels the next one (docs/design/journal/430.md).
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "the base", and GitHub cancels its job <job>
      Then it posts "<posts>", merges "<merges>", runs the jobs "<jobs that run>", starts "run 50 after 1 min" and ends saying '<says>'

      Examples:
        | job          | posts   | merges | jobs that run                                        | says                                                                                                                      |
        | resolve      | nothing | none   | resolve decide-again                                 |                                                                                                                           |
        | verdict      | nothing | none   | resolve verdict decide-again                         | PR #7: Claude approves this head: the check of the verdict, then the merge; head 1111111111111111111111111111111111111111 |
        | merge        | success | none   | resolve verdict merge decide-again                   | posted check run 900 by app 6125816: success                                                                              |
        | test         | success | #7     | resolve verdict merge test close-issues decide-again | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                            |
        | close-issues | success | #7     | resolve verdict merge test close-issues decide-again | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                            |

    Scenario Outline: a merge that waited while what decides changed is decided again by a new run, whatever woke the first: <wake>
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "another merge changed what decides, and this one was judged with it + <wake>"
      Then it posts "success", merges "none", runs the jobs "resolve verdict merge decide-again", starts "run <number> at once" and ends saying '::notice title=Merge not made::merge held: main moved since this run began; a new run decides with what main has now'
      When the chain runs on "<case>"
      Then it posts "success", merges "#7", runs the jobs "resolve verdict merge test close-issues", starts "none" and ends saying 'PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333'

      Examples:
        | wake                            | number | case                                     |
        | an approval woken by its review | 12     | the number of the review run             |
        | the approval of the owner       | 70     | the number of the notice of the approval |
        | the number of the gate run      | 50     | the number of the gate run               |

    Scenario: a run by hand on another branch decides nothing
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "the number of the gate run, on another branch"
      Then it posts "nothing", merges "none", runs the jobs "", starts "none" and ends saying ''

    Scenario: a review that ends on a superseded head is a wait
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "a review woken on a superseded head"
      Then it posts "nothing", merges "none", runs the jobs "resolve", starts "none" and ends saying '::notice title=Merge not made::PR head advanced after testing'

    Scenario: a success posted before the owner approves is followed by the merge once they do
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "no approval"
      Then it posts "success", merges "none", runs the jobs "resolve verdict", starts "none" and ends saying 'posted check run 900 by app 6125816: success'
      When the chain runs on "the approval of the owner"
      Then it posts "success", merges "#7", runs the jobs "resolve verdict merge test close-issues", starts "none" and ends saying 'PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333'

  Rule: each pull request of a commit rests on the last gate of its own, and keeps no other from its merge

    A commit can be the head of several pull requests, and GitHub keeps every gate run with the commit (journal/445.md).
    What each history comes to, call by call, is in tools/workflow-programs/features/shared-commit.feature; here, what the
    jobs after the resolver do with it.

    Scenario Outline: on <situation>, the chain merges <merges>, and hands on what the jobs after it need
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "<situation>"
      Then it posts "<posts>", merges "<merges>", runs the jobs "<jobs that run>", starts "<starts>" and ends saying '<says>'
      And the job test is given "<tests>" and the job close-issues "<closes>"

      Examples:
        | situation                                                                     | posts   | merges | jobs that run                                        | starts             | tests                                                                             | closes | says                                                                                                                                                                                                                                                                          |
        | opened again, its newer gate failed                                           | nothing | none   | resolve                                              | none               | none                                                                              | none   | ::notice title=Merge not made::merge held: the gate run 51 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit                                                                                                          |
        | opened again, its newer gate running                                          | nothing | none   | resolve                                              | none               | none                                                                              | none   | ::notice title=Merge not made::merge held: the gate run 51 attempt 1 has not ended, and its end wakes the resolver                                                                                                                                                            |
        | two open pull requests                                                        | success | #7     | resolve verdict merge test close-issues decide-again | run 50 at once     | 3333333333333333333333333333333333333333                                          | 7      | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                |
        | two open pull requests, the first a draft                                     | success | #8     | resolve verdict merge test close-issues              | none               | eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee                                          | 8      | PR #8: Test the confirmed protected merge commit; SHA eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee                                                                                                                                                                                |
        | two open pull requests, the gate of the first failed                          | success | #8     | resolve verdict merge test close-issues              | none               | eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee                                          | 8      | PR #8: Test the confirmed protected merge commit; SHA eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee                                                                                                                                                                                |
        | two open pull requests, the first held by a person                            | success | #8     | resolve verdict merge test close-issues              | none               | eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee                                          | 8      | PR #8: Test the confirmed protected merge commit; SHA eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee                                                                                                                                                                                |
        | two open pull requests on a blocked commit                                    | failure | none   | resolve verdict                                      | none               | none                                                                              | none   | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                  |
        | two open pull requests, neither with its gate                                 | nothing | none   | resolve                                              | none               | none                                                                              | none   | ::notice title=Merge not made::merge held: #7: merge held: the gate run 50 attempt 1 ended in failure, and an older success does not stand in for it: run it again, or push a commit; #8: merge held: the gate run 60 attempt 1 has not ended, and its end wakes the resolver |
        | a merge of a run before this one, beside an open pull request                 | success | #8     | resolve verdict merge test close-issues              | none               | 3333333333333333333333333333333333333333 eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee | 7 8    | PR #8: Test the confirmed protected merge commit; SHA eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee                                                                                                                                                                                |
        | a merge of a run before this one, beside an open pull request whose gate runs | nothing | none   | resolve test close-issues                            | none               | 3333333333333333333333333333333333333333                                          | 7      | ::notice title=Merge not made::merge held: the gate run 60 attempt 1 has not ended, and its end wakes the resolver                                                                                                                                                            |
        | a merge of a run before this one, beside an open pull request not answered    | nothing | none   | resolve test close-issues decide-again               | run 50 after 1 min | 3333333333333333333333333333333333333333                                          | 7      | post-merge: GitHub GET /repos/o/r/actions/runs/60/jobs?filter=all&per_page=100&page=1: HTTP 502                                                                                                                                                                               |

    Scenario: the pull request that is left after a merge has its turn in the new run
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "two open pull requests"
      Then it posts "success", merges "#7", runs the jobs "resolve verdict merge test close-issues decide-again", starts "run 50 at once" and ends saying 'PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333'
      When the chain runs on "a merge of a run before this one, already tested on main, beside an open pull request"
      Then it posts "success", merges "#8", runs the jobs "resolve verdict merge test close-issues", starts "none" and ends saying 'PR #8: Test the confirmed protected merge commit; SHA eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
      And the job test is given "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" and the job close-issues "7 8"

    Scenario Outline: a pull request that got no answer in the job merge has its turn in a new run, <case>
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "two open pull requests", and "<meanwhile>" comes before its job merge
      Then it posts "success", merges "<merges>", runs the jobs "resolve verdict merge test close-issues decide-again", starts "run 50 at once" and ends saying 'PR #8: <reason>; SHA eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
      And the job test is given "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" and the job close-issues "8"

      Examples:
        | case                              | meanwhile                                                         | merges | reason                                    |
        | and the next one is merged        | an answer about #7 that is lost                                   | #8     | Test the confirmed protected merge commit |
        | and somebody merged the next one  | an answer about #7 that is lost, and #8 that somebody merged      | none   | PR merged since the decision              |

  Rule: a run acts on its decision only while the review it judged is the latest verdict of the head

    The decision names the run and the attempt of the review it judged, and the jobs verdict and merge read the reviews
    of the head again just before they act: without that, a run could decide on a review, a newer one block the head and
    have its failure posted, and the first run then post its success last and merge. A failure is posted unless a newer
    review approved the head. What is left is the time between that last read and the write, in one process.

    Scenario Outline: on <situation>, then <meanwhile> before the job <job>, the chain posts <posts>
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "<situation>", and "<meanwhile>" comes before its job <job>
      Then it posts "<posts>", merges "none", runs the jobs "<jobs that run>", starts "<starts>" and ends saying '<says>'

      Examples:
        | situation | meanwhile                       | job     | posts   | jobs that run                      | starts             | says                                                                                                                                                                                      |
        | the base  | a newer block over the approval | verdict | nothing | resolve verdict                    | none               | ::notice title=Check not posted::merge held: a newer review of this head decides                                                                                                          |
        | the base  | a newer review running          | verdict | nothing | resolve verdict                    | none               | ::notice title=Check not posted::merge held: a newer review of this head is running, or ran again without a verdict                                                                       |
        | the base  | a review list refused           | verdict | nothing | resolve verdict decide-again       | run 50 after 1 min | verdict: GitHub GET /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1: HTTP 500                                             |
        | the base  | a newer block over the approval | merge   | success | resolve verdict merge              | none               | ::notice title=Merge not made::merge held: a newer review of this head decides                                                                                                            |
        | the base  | a newer review running          | merge   | success | resolve verdict merge              | none               | ::notice title=Merge not made::merge held: a newer review of this head is running, or ran again without a verdict                                                                         |
        | the base  | a review list refused           | merge   | success | resolve verdict merge decide-again | run 50 after 1 min | merge: GitHub GET /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1: HTTP 500                                               |
        | the base  | an approval, then dismissed     | merge   | success | resolve verdict merge              | none               | ::notice title=Merge not made::merge held: the owner has not approved this head                                                                                                           |
        | the base  | a draft                         | merge   | success | resolve verdict merge              | none               | ::notice title=Merge not made::merge held: PR is a draft                                                                                                                                  |
        | the base  | a label that holds the merge    | merge   | success | resolve verdict merge decide-again | none               | merge: PR label holds merge                                                                                                                                                               |
        | the base  | a head that moved               | merge   | success | resolve verdict merge              | none               | ::notice title=Merge not made::PR head advanced after testing                                                                                                                             |
        | a block   | a newer approval over the block | verdict | nothing | resolve verdict                    | none               | ::notice title=Check not posted::merge held: a newer review of this head decides                                                                                                          |
        | a block   | a review list refused           | verdict | failure | resolve verdict decide-again       | run 50 after 1 min | verdict: the failure is posted, but its read failed: GitHub GET /repos/o/r/actions/artifacts?name=claude-review-of-1111111111111111111111111111111111111111&per_page=100&page=1: HTTP 500 |
        | a block   | a review run without a verdict  | verdict | failure | resolve verdict                    | none               | posted check run 900 by app 6125816: failure                                                                                                                                              |

  Rule: an event wakes the chain when a review, a gate or an approval of the head completes

    Scenario: the events of a pull request that wake the resolver again
      A lifted hold is judged by a new run of this file, at its first attempt. Marking a draft ready asks for its review,
      whose completion wakes the resolver. No event of a label or of a title wakes it: after a hold label or a hold
      title is lifted, the operator runs "Re-run all jobs" on the gate run of the head, whose completion wakes it (the
      activity `completed` of a workflow_run occurs for a re-run too; "Events that trigger workflows", docs.github.com).
      Given the committed workflow "pipeline-after-merge.yml"
      Then the events of a pull request that wake the resolver again are:
        | claude-review-request.yml | pull_request        | opened synchronize reopened ready_for_review |
        | gate.yml                  | pull_request        | opened synchronize reopened                  |
        | owner-approval.yml        | pull_request_review | submitted                                    |
