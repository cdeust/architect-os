Feature: the merge chain posts the verdict as a check of the GitHub App, then merges
  Built in three times (docs/design/journal/407.md). The job resolve of pipeline-after-merge.yml decides and writes
  nothing to GitHub: approve, block, already merged, or a wait, which writes no output. The job verdict posts the check
  run aos-verdict on the head with the token of the GitHub App aos-verdict-cdeust, whose key only the environment
  verdict holds: success for an approval, failure for a block. The job merge merges, its head pinned, after that check
  is posted; test and close-issues follow it. When the merge before it changed what decides, the job merge takes nothing
  that this run decided, and decide-again starts a new run, given the run that woke this one (journal/430.md). The check states the gate and the review: a draft, a title, a label or an
  approval of the owner that is missing hold the merge alone. The ruleset of main (docs/design/ruleset-main.json)
  requires it from that App alone (journal/419.md). Nothing here reaches GitHub: the conditions of the jobs are decided
  as GitHub decides them, and the programs the jobs start run in process, each with what its YAML hands it, over a
  GitHub in memory that records the token of each call (features/support/merge-chain.ts).

  Rule: the jobs that decide, post and merge run the programs of the commit GitHub serves the workflow from

    Each checks out github.sha, for a workflow_run the commit of main, three paths of it, no credentials left on the
    disk, and starts its program with plain Node: no install, and never a file of a pull request. The job of the key
    mints its token once the program is in place, for the write of checks alone, and hands it to the next step alone.

    Scenario: the three jobs that run a program, and the one that starts a new run, are as decided, to the letter
      Given the committed workflow "pipeline-after-merge.yml"
      Then its jobs resolve, verdict, merge and decide-again are as journal 407 decided them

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
        | merge        | passes on the head as the tested commit                  |
        | resolve      | checks out no table of the decisions                     |
        | merge        | checks out no table of the decisions                     |
        | merge        | merges on no proof                                       |
        | merge        | merges beside another merge                              |
        | merge        | loses its place to a later merge                         |
        | merge        | takes the proved decisions for those of main             |
        | merge        | merges what the gate proved, whatever git makes of it    |
        | merge        | makes the merge in reach of the modules of its directory |
        | merge        | goes on when git does not make the merge                 |
        | merge        | takes the decisions of main for its own                  |
        | merge        | does not say that a new run decides                      |
        | decide-again | starts the file of another branch                        |
        | decide-again | starts another file                                      |
        | decide-again | takes the number unchecked                               |
        | decide-again | gives its own number                                     |
        | decide-again | loses the number that a run before it was given          |
        | decide-again | may merge too                                            |
        | decide-again | has no time limit                                        |
        | merge        | reads no review                                          |

  Rule: the jobs after the resolver run on what it decided, and only a first attempt posts or merges

    A re-run replays the file of its first attempt with the key, so only a first attempt posts. A re-run of failed jobs
    runs them and the jobs that need them, and the jobs it does not run keep their outputs ("Re-running workflows and
    jobs", docs.github.com). The job merge runs on any re-run that decided, whichever job had failed; its program merges
    nothing: it passes on the commit an attempt merged before it failed, or is red
    (tools/workflow-programs/features/programs.feature). Skipped, it would leave that commit without a test, or a head
    without its check, under a green run. In these tables a job that runs is taken as ending in success. A pull request
    already merged is passed on at any attempt. GitHub adds success() to a condition with no function of status over the whole chain
    of needs: verdict, skipped for a pull request already merged, would skip test and close-issues, which name only
    merge (actions/runner#2205). The job verdict says it posted only once its check is posted: a stale decision ends in
    success and posts nothing, and a job that fails or is cancelled after its post says it posted; the merge needs both.

    Scenario: after the resolver, the jobs that run
      Given the committed workflow "pipeline-after-merge.yml"
      Then after the resolver, the jobs that run are:
        | resolve ends | decision       | merge | attempt | kept from the attempt before                       | verdict ends             | tests | jobs that run                   |
        | success      | approve        | true  | 1       |                                                    | success                  | true  | verdict merge test close-issues |
        | success      | approve        | true  | 1       |                                                    | success                  | again | verdict merge decide-again      |
        | success      | approve        | true  | 2       | verdict:success merge:success                      |                          | again | decide-again                    |
        | success      | approve        | false | 1       |                                                    | success                  |       | verdict                         |
        | success      | approve        | true  | 1       |                                                    | failure                  | true  | verdict                         |
        | success      | approve        | true  | 1       |                                                    | cancelled                | true  | verdict                         |
        | success      | approve        | true  | 1       |                                                    | success, posting nothing | true  | verdict                         |
        | success      | approve        | true  | 1       |                                                    | failure, after posting   | true  | verdict                         |
        | success      | approve        | true  | 1       |                                                    | cancelled, after posting | true  | verdict                         |
        | success      | block          |       | 1       |                                                    | success                  |       | verdict                         |
        | success      | approve        | true  | 2       |                                                    | success                  | true  | merge test close-issues         |
        | success      | approve        | false | 2       |                                                    | success                  |       | merge close-issues              |
        | success      | block          |       | 2       |                                                    | success                  |       | merge close-issues              |
        | success      | approve        | true  | 2       | verdict:success                                    |                          | true  | merge test close-issues         |
        | success      | approve        | true  | 2       | verdict:success merge:success close-issues:success |                          | true  | test                            |
        | success      | already-merged |       | 1       |                                                    |                          | true  | merge test close-issues         |
        | success      | already-merged |       | 1       |                                                    |                          | false | merge close-issues              |
        | success      | already-merged |       | 2       |                                                    |                          | true  | merge test close-issues         |
        | success      | already-merged |       | 2       | verdict:skipped merge:success close-issues:success |                          | true  | test                            |
        | success      | none (a wait)  |       | 1       |                                                    |                          |       | none                            |
        | success      | none (a wait)  |       | 2       |                                                    |                          |       | none                            |
        | failure      | approve        | true  | 1       |                                                    | success                  | true  | none                            |
        | failure      | already-merged |       | 1       |                                                    |                          | true  | none                            |
        | failure      | approve        | true  | 2       |                                                    |                          | true  | none                            |

    Scenario Outline: a copy <kind> does not run the jobs the committed one runs
      Given the committed workflow "pipeline-after-merge.yml"
      Then a copy "<kind>" does not run the jobs the committed one runs:
        | resolve ends | decision       | merge | attempt | kept from the attempt before | verdict ends             | tests | jobs that run                   |
        | success      | approve        | true  | 1       |                              | success                  | true  | verdict merge test close-issues |
        | success      | approve        | true  | 1       |                              | success                  | again | verdict merge decide-again      |
        | success      | approve        | false | 1       |                              | success                  |       | verdict                         |
        | success      | approve        | true  | 1       |                              | failure                  | true  | verdict                         |
        | success      | approve        | true  | 1       |                              | cancelled                | true  | verdict                         |
        | success      | approve        | true  | 1       |                              | success, posting nothing | true  | verdict                         |
        | success      | approve        | true  | 1       |                              | failure, after posting   | true  | verdict                         |
        | success      | approve        | true  | 1       |                              | cancelled, after posting | true  | verdict                         |
        | success      | block          |       | 1       |                              | success                  |       | verdict                         |
        | success      | approve        | true  | 2       |                              | success                  | true  | merge test close-issues         |
        | success      | block          |       | 2       |                              | success                  |       | merge close-issues              |
        | success      | none (a wait)  |       | 2       |                              |                          |       | none                            |
        | success      | approve        | true  | 2       | verdict:success              |                          | true  | merge test close-issues         |
        | success      | already-merged |       | 1       |                              |                          | true  | merge test close-issues         |
        | success      | none (a wait)  |       | 1       |                              |                          |       | none                            |
        | failure      | approve        | true  | 1       |                              | success                  | true  | none                            |
        | failure      | already-merged |       | 1       |                              |                          | true  | none                            |

      Examples:
        | kind                                              |
        | whose verdict posts on a re-run                   |
        | whose verdict posts on any decision               |
        | whose verdict posts nothing while the merge waits |
        | whose verdict runs whatever the resolver ended    |
        | whose merge does not wait for the verdict         |
        | whose merge runs on a block                       |
        | whose merge runs while the merge waits            |
        | whose merge is skipped on a re-run                |
        | whose merge runs on a re-run of a wait            |
        | whose merge runs on a re-run of an approval alone |
        | whose merge runs unless the verdict failed        |
        | whose merge runs though nothing was posted        |
        | whose merge runs whatever the verdict ended       |
        | whose merge runs whatever the resolver ended      |
        | whose merge needs the resolver alone              |
        | whose merge has no function of status             |
        | whose close-issues follows the resolver           |
        | whose decide-again runs after any merge           |
        | whose decide-again follows the resolver           |
        | whose test has no function of status              |
        | whose close-issues has no function of status      |

  Rule: the check says what the gate and the review say, whatever holds the merge

    A run of the chain, from the event that wakes it to the merge. A block is posted from the review alone, so that the
    success of an earlier review cannot stay on a blocked head; an approval is posted while the merge waits, so the
    owner sees a complete state before they approve, and the check can be required of a pull request they have not
    approved yet. What waits (a draft, the approval of the owner) starts no job merge and is green. What decides on main
    after the merge is read by the job merge itself, when its turn comes: a head that must be proved again with main waits
    there, green too. What is no wait (a hold a person put, a closed pull request) is said by the job merge, which is red.
    Each situation and each change is a case, or several joined by a plus, of
    tools/workflow-programs/features/steps/fixtures.ts.

    Scenario Outline: on <situation>, the chain posts <posts> and merges: <merges>
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "<situation>"
      Then it posts "<posts>", merges "<merges>", runs the jobs "<jobs that run>" and ends saying '<says>'

      Examples:
        | situation                                       | posts   | merges | jobs that run                           | says                                                                                                                                                                                                                                                                                             |
        | the base                                        | success | yes    | resolve verdict merge test close-issues | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | an approval woken by its review                 | success | yes    | resolve verdict merge test close-issues | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | the approval of the owner                       | success | yes    | resolve verdict merge test close-issues | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | no approval                                     | success | no     | resolve verdict                         | posted check run 900 by app 6125816: success                                                                                                                                                                                                                                                     |
        | an approval of an older head                    | success | no     | resolve verdict                         | posted check run 900 by app 6125816: success                                                                                                                                                                                                                                                     |
        | a pull request the owner opened                 | success | no     | resolve verdict                         | posted check run 900 by app 6125816: success                                                                                                                                                                                                                                                     |
        | a draft                                         | success | no     | resolve verdict                         | posted check run 900 by app 6125816: success                                                                                                                                                                                                                                                     |
        | decisions changed here alone                    | success | yes    | resolve verdict merge test close-issues | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | decisions changed on main alone                 | success | yes    | resolve verdict merge test close-issues | PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | decisions changed here and on main              | success | no     | resolve verdict merge                   | ::notice title=Merge not made::merge held: with main as it is now, what decides (rattle/surface.json) is neither what the gate of this head proved nor what main has; merge main into its branch: the gate of that new head proves both together, and with its review and its approval it merges |
        | a head that conflicts with main                 | success | no     | resolve verdict merge                   | ::notice title=Merge not made::merge held: this head conflicts with main as it is now; merge main into its branch                                                                                                                                                                                |
        | a label that holds the merge                    | success | no     | resolve verdict merge                   | merge: PR label holds merge                                                                                                                                                                                                                                                                      |
        | a title that holds the merge                    | success | no     | resolve verdict merge                   | merge: PR title holds merge                                                                                                                                                                                                                                                                      |
        | a closed pull request                           | success | no     | resolve verdict merge                   | merge: PR is closed                                                                                                                                                                                                                                                                              |
        | the approvals refused                           | success | no     | resolve verdict merge                   | merge: GitHub GET /repos/o/r/pulls/7/reviews?per_page=100&page=1: HTTP 403                                                                                                                                                                                                                       |
        | a block                                         | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block woken by its review                     | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block + no approval                           | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block + a draft                               | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block + a label that holds the merge          | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block + a title that holds the merge          | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block + a closed pull request                 | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | the approval of the owner on a blocked head     | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a newer block over the approval                 | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block whose gate run is refused               | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a block whose required receipt is refused       | failure | no     | resolve verdict                         | posted check run 900 by app 6125816: failure                                                                                                                                                                                                                                                     |
        | a review receipt required and refused           | nothing | no     | resolve                                 | post-merge: the review run 12 has no receipt signed by .github/workflows/claude-review.yml of the default branch: no receipt of the review binds this run, attempt, pull request and head                                                                                                        |
        | a gate run without a receipt                    | nothing | no     | resolve                                 | post-merge: the gate run 50 attempt 1 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names the proof of its decisions: no verified receipt                                                                                                                   |
        | no review run                                   | nothing | no     | resolve                                 | ::notice title=Merge not made::merge held: no Claude review ran on this head                                                                                                                                                                                                                     |
        | a newer review running                          | nothing | no     | resolve                                 | ::notice title=Merge not made::merge held: a newer review of this head is running, or ran again without a verdict                                                                                                                                                                                |
        | an approval that came before the gate succeeded | nothing | no     | resolve                                 | ::notice title=Merge not made::merge held: Pipeline has not succeeded on this head                                                                                                                                                                                                               |
        | a merged pull request                           | nothing | no     | resolve merge test close-issues         | PR #7: Already merged, confirmed by the resolver; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |
        | a merged pull request already tested on main    | nothing | no     | resolve merge close-issues              | PR #7: Already merged, confirmed by the resolver; SHA 3333333333333333333333333333333333333333                                                                                                                                                                                                   |

    Scenario Outline: on a re-run of <situation>, the chain posts nothing, merges nothing and is red
      What the first attempt failed to post stays to be posted by a new run of the workflow; the run says which.
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "<situation> + a re-run on a pull request still open"
      Then it posts "nothing", merges "no", runs the jobs "resolve merge" and ends saying 'merge: a re-run posts no check and merges nothing: start pipeline-after-merge.yml on main with the number of the run that woke it, or approve the head again'

      Examples:
        | situation   |
        | the base    |
        | no approval |
        | a block     |

    Scenario Outline: a merge that GitHub cancelled in its queue is made by a new run of the chain, not by its re-run: <wake>
      GitHub keeps a hundred merges in the queue and cancels the next one (docs/design/journal/430.md). A re-run merges
      nothing, whatever the job that it runs again, and says what does.
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "the base", and GitHub cancels its job merge
      Then it posts "success", merges "no", runs the jobs "resolve verdict merge" and ends saying 'posted check run 900 by app 6125816: success'
      When the chain runs on "the base + a re-run on a pull request still open"
      Then it posts "nothing", merges "no", runs the jobs "resolve merge" and ends saying 'merge: a re-run posts no check and merges nothing: start pipeline-after-merge.yml on main with the number of the run that woke it, or approve the head again'
      When the chain runs on "<wake>"
      Then it posts "success", merges "yes", runs the jobs "resolve verdict merge test close-issues" and ends saying 'PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333'

      Examples:
        | wake                            |
        | the base                        |
        | an approval woken by its review |
        | the approval of the owner       |

    Scenario Outline: a merge that waited while what decides changed is decided again by a new run, whatever woke the first: <wake>
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "another merge changed what decides, and this one was judged with it + <wake>"
      Then it posts "success", merges "no", runs the jobs "resolve verdict merge decide-again" and ends saying '::notice title=Merge not made::merge held: what decides (rattle/surface.json) changed on main since this run decided; a new run decides with what main has now'
      And its job decide-again starts the file of main with the number "<number>"
      When the chain runs on "<case>"
      Then it posts "success", merges "yes", runs the jobs "resolve verdict merge test close-issues" and ends saying 'PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333'

      Examples:
        | wake                            | number | case                                     |
        | an approval woken by its review | 12     | the number of the review run             |
        | the approval of the owner       | 70     | the number of the notice of the approval |
        | the number of the gate run      | 50     | the number of the gate run               |

    Scenario: a run by hand on another branch decides nothing
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "the number of the gate run, on another branch"
      Then it posts "nothing", merges "no", runs the jobs "" and ends saying ''

    Scenario: a review that ends on a superseded head is a wait
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "a review woken on a superseded head"
      Then it posts "nothing", merges "no", runs the jobs "resolve" and ends saying '::notice title=Merge not made::PR head advanced after testing'

    Scenario: a success posted before the owner approves is followed by the merge once they do
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "no approval"
      Then it posts "success", merges "no", runs the jobs "resolve verdict" and ends saying 'posted check run 900 by app 6125816: success'
      When the chain runs on "the approval of the owner"
      Then it posts "success", merges "yes", runs the jobs "resolve verdict merge test close-issues" and ends saying 'PR #7: Test the confirmed protected merge commit; SHA 3333333333333333333333333333333333333333'

  Rule: a run acts on its decision only while the review it judged is the latest verdict of the head

    The decision names the run and the attempt of the review it judged, and the jobs verdict and merge read the reviews
    of the head again just before they act: without that, a run could decide on a review, a newer one block the head and
    have its failure posted, and the first run then post its success last and merge. A failure is posted unless a newer
    review approved the head. What is left is the time between that last read and the write, in one process.

    Scenario Outline: on <situation>, then <meanwhile> before the job <job>, the chain posts <posts>
      Given the committed workflow "pipeline-after-merge.yml"
      When the chain runs on "<situation>", and "<meanwhile>" comes before its job <job>
      Then it posts "<posts>", merges "no", runs the jobs "<jobs that run>" and ends saying '<says>'

      Examples:
        | situation | meanwhile                       | job     | posts   | jobs that run         | says                                                                                                                                                                                                                |
        | the base  | a newer block over the approval | verdict | nothing | resolve verdict       | ::notice title=Check not posted::merge held: a newer review of this head decides                                                                                                                                    |
        | the base  | a newer review running          | verdict | nothing | resolve verdict       | ::notice title=Check not posted::merge held: a newer review of this head is running, or ran again without a verdict                                                                                                 |
        | the base  | a review list refused           | verdict | nothing | resolve verdict       | verdict: GitHub GET /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1: HTTP 500                                             |
        | the base  | a newer block over the approval | merge   | success | resolve verdict merge | ::notice title=Merge not made::merge held: a newer review of this head decides                                                                                                                                      |
        | the base  | a newer review running          | merge   | success | resolve verdict merge | ::notice title=Merge not made::merge held: a newer review of this head is running, or ran again without a verdict                                                                                                   |
        | the base  | a review list refused           | merge   | success | resolve verdict merge | merge: GitHub GET /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1: HTTP 500                                               |
        | the base  | an approval, then dismissed     | merge   | success | resolve verdict merge | ::notice title=Merge not made::merge held: the owner has not approved this head                                                                                                                                     |
        | the base  | a draft                         | merge   | success | resolve verdict merge | ::notice title=Merge not made::merge held: PR is a draft                                                                                                                                                            |
        | the base  | a label that holds the merge    | merge   | success | resolve verdict merge | merge: PR label holds merge                                                                                                                                                                                         |
        | the base  | a head that moved               | merge   | success | resolve verdict merge | ::notice title=Merge not made::PR head advanced after testing                                                                                                                                                       |
        | the base  | a merge made meanwhile          | merge   | success | resolve verdict merge | ::notice title=Merge not made::PR merged since the decision                                                                                                                                                         |
        | a block   | a newer approval over the block | verdict | nothing | resolve verdict       | ::notice title=Check not posted::merge held: a newer review of this head decides                                                                                                                                    |
        | a block   | a review list refused           | verdict | failure | resolve verdict       | verdict: the failure is posted, but its read failed: GitHub GET /repos/o/r/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z&per_page=100&page=1: HTTP 500 |
        | a block   | a review run without a verdict  | verdict | failure | resolve verdict       | posted check run 900 by app 6125816: failure                                                                                                                                                                        |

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
