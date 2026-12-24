Feature: the thread of an incident, from the measure that opens it to the lesson it leaves
  Journal §423, brick `claude-on-call` (the playbook, "Claude on call"). A script without a model detects; Claude explains
  with a link behind each claim; the owner decides in the thread; a script says when it is over and a person closes.
  Here: `.github/claude-oncall/oncall.py`, run by python3 as the jobs run it, against a `gh` that keeps a forge in one file
  (features/fixtures/oncall-gh.py). Nothing here reaches GitHub or a model. The workflows are in review-from-main.feature
  (who starts what), subprocess-token.feature (the permissions) and claude-review.feature (what a session may do).

  Background:
    Given a repository on call, whose users are on "v0.3.0-preview.2"

  Scenario: an alert of the control bands opens its incident before Claude has answered
    A session has no limit but the six hours of GitHub: nobody waits for it to learn that the gate left its bands.

    When the gate alerts, and the session of Claude has not ended
    Then the open incidents are "gate"
    And the incident is assigned to its owner, labelled "incident" and titled "The gate on main left its control bands"
    And its comments say ""
    And it reads:
      """
      On 2026-12-23, the gate refused 4 of 5 commits of main. That is 6.2 standard deviations above the mean of 28 days: tier 3sigma. No model took part in the measure ([run 900](https://github.com/cdeust/architect-os/actions/runs/900)).

      - [run 12](https://github.com/cdeust/architect-os/actions/runs/12), commit 1111111111111111111111111111111111111111
      - [run 13](https://github.com/cdeust/architect-os/actions/runs/13), commit 2222222222222222222222222222222222222222

      ### Diagnosis

      What Claude answers, or that it gave nothing, follows in this thread. The facts above stand without it.

      ### What you decide

      - `/rollback`, alone in a new comment: users, who are on v0.3.0-preview.2, go back to the version before it. This thread says what became of it.
      - A comment that asks Claude for a change: it prepares the change on a branch, for the review gate.
      - Closing this issue as completed: Claude drafts the lesson, and a pull request proposes it.

      Nothing here changes what users run without you, but the return the control bands prove by themselves (journal 422).

      <!-- incident source=gate state=out id=ci_test_failure_rate-2026-12-23-3sigma-unexplained live=v0.3.0-preview.2 -->
      """

  Scenario: the answer of Claude completes the incident, with what this run does of it
    When the gate alerts with the diagnosis of Claude
    Then the open incidents are "gate"
    And its comments say "out 2026-12-23"
    And its last comment reads:
      """
      ### Diagnosis of Claude

      It answered in [run 900](https://github.com/cdeust/architect-os/actions/runs/900). Users are on v0.3.0-preview.2.

      `The step Gate failed.`

      `## Verdict: approve`

      ### What it rests on

      - `The step failed.` ([run 12](https://github.com/cdeust/architect-os/actions/runs/12))
      - Left out, because what they cite was not found: 1.

      ### The correction it proposes

      `The step passes. (at)everyone`

      `Main, <!-- and nobody else -->`

      ### What it does not know

      `Who can answer?`

      This run also prepares a draft pull request that reverts 1111111111111111111111111111111111111111. It sends users back to the version before, if that takes the commit away from them: this thread will say what became of it.

      <!-- incident source=gate state=out id=ci_test_failure_rate-2026-12-23-3sigma live=v0.3.0-preview.2 -->
      """

  Scenario: a thousand claims on three sources ask GitHub three times
    When the gate alerts with 1000 claims on the sources "run 12, run 13, run 12 job 5", in a job of 5 minutes
    Then 1000 of the claims are linked, and 0 are named as not looked up
    And GitHub was asked for "/actions/runs/12 /actions/runs/13 /actions/jobs/5"

  Scenario: a look-up that never answers leaves the incident open, and the claims it held back named
    The look-ups end at half of the limit of their job, whatever GitHub does.

    When the gate alerts with 9 claims on the sources "run 888, run 12, run 13", in a job of 0.05 minutes
    Then the open incidents are "gate"
    And its comments say "out 2026-12-23"
    And 0 of the claims are linked, and 9 are named as not looked up
    And GitHub was asked for "/actions/runs/888"

  Scenario: a look-up GitHub fails to answer does not make the claim wrong
    When the gate alerts with 6 claims on the sources "run 500, run 12", in a job of 5 minutes
    Then 3 of the claims are linked, and 3 are named as not looked up

  Scenario Outline: the thread says each thing once: <case>
    When the gate alerts with the diagnosis of Claude
    And <then>
    Then the open incidents are "gate"
    And its comments say "<said>"

    Examples:
      | case                                        | then                                                                  | said                                                                        |
      | the same breach is read again               | the gate alerts with the diagnosis of Claude                          | out 2026-12-23                                                              |
      | another breach follows                      | the gate alerts of "2026-12-24" with the diagnosis of Claude          | out 2026-12-23, out 2026-12-24-unexplained, out 2026-12-24                  |
      | the gate is back inside its bands           | the gate is measured inside its bands                                 | out 2026-12-23, back 2026-12-24                                             |
      | it is back for two days                     | the gate is measured inside its bands twice                           | out 2026-12-23, back 2026-12-24                                             |
      | a flat baseline is not departed from        | the gate is measured on its flat baseline                             | out 2026-12-23, back 2026-12-24                                             |
      | a flat baseline is departed from            | the gate is measured off its flat baseline                            | out 2026-12-23, out flat-baseline-2026-12-24                                |
      | the same departure is read again            | the gate is measured off its flat baseline twice                      | out 2026-12-23, out flat-baseline-2026-12-24                                |
      | the report starts again without the answer  | the gate alerts with no diagnosis                                     | out 2026-12-23                                                              |
      | the gate judged too little to be measured   | the gate is not measured                                              | out 2026-12-23                                                              |
      | it leaves its bands again after it was back | the gate is measured inside its bands, then alerts of the same breach | out 2026-12-23, back 2026-12-24, out 2026-12-23-unexplained, out 2026-12-23 |

  Scenario: a rate that leaves a baseline that never moved opens an incident, without a distance and without a model
    When the gate is measured off its flat baseline
    Then the open incidents are "gate"
    And it begins with:
      """
      On 2026-12-24, the gate refused 1 of 5 commits of main. Its rate had not moved for 28 days, so no distance can be measured. No model took part, and Claude was not asked ([run 900](https://github.com/cdeust/architect-os/actions/runs/900)).

      ### What you decide
      """

  Scenario Outline: a breach its owner has settled opens no second incident: <then>
    When the gate alerts with no diagnosis
    And its owner closes the incident on "<closed>"
    And <then>
    Then the open incidents are "<open>"

    Examples:
      | closed     | then                                                         | open |
      | 2026-12-24 | the gate alerts with the diagnosis of Claude                 |      |
      | 2026-12-24 | the gate alerts with no diagnosis                            |      |
      | 2026-12-24 | the gate alerts of "2026-12-24" with the diagnosis of Claude | gate |
      | 2026-12-22 | the gate alerts with the diagnosis of Claude                 | gate |

  Scenario Outline: an incident is told even when GitHub does not tell which version users are on: "<live>"
    Given users are on "<live>"
    When the gate alerts with the diagnosis of Claude
    Then the open incidents are "gate"
    And it offers no return, and says "live=- -->"

    Examples:
      | live       |
      |            |
      | $(touch x) |
      | no answer  |

  Scenario Outline: a failure nobody explained is still one: <case>
    When the gate alerts with <case>
    Then the open incidents are "gate"
    And the incident gives the measure, then "<said>" and nothing of the answer

    Examples:
      | case                                      | said                                                                               |
      | no diagnosis                              | Claude gave none: the run says why.                                                |
      | a diagnosis that is not JSON              | What Claude answered is not of the shape asked for, or a comment may not carry it. |
      | a diagnosis nested without an end         | What Claude answered is not of the shape asked for, or a comment may not carry it. |
      | a diagnosis that says a field twice       | What Claude answered is not of the shape asked for, or a comment may not carry it. |
      | a diagnosis with a field nobody asked for | What Claude answered is not of the shape asked for, or a comment may not carry it. |
      | a diagnosis that quotes a credential      | What Claude answered is not of the shape asked for, or a comment may not carry it. |

  Scenario: the explanation that comes a day late is added to the incident
    When the gate alerts with no diagnosis
    And the gate alerts with the diagnosis of Claude
    Then the open incidents are "gate"
    And its comments say "out 2026-12-23-unexplained, out 2026-12-23"

  Scenario: a day with many refused commits names every one of them, in as many posts as GitHub needs
    When the gate alerts of 1000 refused commits with no diagnosis
    Then the open incidents are "gate"
    And the posts of the incident name 1000 runs, each once, and every post holds the mark of the script

  Scenario: a diagnosis longer than a comment is posted whole, and a rerun adds what the first run did not post
    When the gate alerts with the longest diagnosis, and GitHub refuses the third post
    Then the step fails, and the incident has 2 posts
    When the gate alerts with the longest diagnosis
    Then the incident says the longest diagnosis once, in posts GitHub takes, and nothing twice

  Scenario Outline: what got no answer is posted once by the job that starts again, whether GitHub <did> it or not
    When the gate alerts, and gets no answer about the incident it opens, which GitHub <did>
    Then it exits 3, warns only "failed: GitHub did not answer", and starts again
    When the gate alerts with the longest diagnosis, and gets no answer about a post, which GitHub <did>
    Then it exits 3, warns only "failed: GitHub did not answer", and starts again
    When the gate alerts with the longest diagnosis
    Then the open incidents are "gate"
    And the incident says the longest diagnosis once, in posts GitHub takes, and nothing twice

    Examples:
      | did              |
      | did all the same |
      | did not do       |

  Scenario Outline: a claim is posted with its link, or left out: "<source>"
    When the gate alerts with a claim whose source is "<source>"
    Then the claim is <posted>

    Examples:
      | source                            | posted                                                                    |
      | run 12                            | linked to "actions/runs/12"                                               |
      | run 99                            | left out                                                                  |
      | run 12 job 5                      | linked to "actions/runs/12/job/5"                                         |
      | run 13 job 5                      | left out                                                                  |
      | run 12 job 99                     | left out                                                                  |
      | docs/note.md#L3                   | linked to "blob/0123456789abcdef0123456789abcdef01234567/docs/note.md#L3" |
      | docs/note.md#L4                   | left out                                                                  |
      | docs/none.md#L1                   | left out                                                                  |
      | docs#L1                           | left out                                                                  |
      | ../outside.md#L1                  | left out                                                                  |
      | .git/config#L1                    | left out                                                                  |
      | docs/link.md#L1                   | left out                                                                  |
      | away/outside.md#L1                | left out                                                                  |
      | run 12 of today                   | left out                                                                  |
      | https://example.com/a             | left out                                                                  |
      | run 99999999999999999999          | left out                                                                  |
      | a name longer than the disk takes | left out                                                                  |

  Scenario Outline: anyone may write on a public repository, and only this script opens and follows an incident: <case>
    Given <case>
    When the gate alerts with the diagnosis of Claude
    Then the gate has its own incident, and what others wrote changed nothing

    Examples:
      | case                                                     |
      | an issue of another account with the mark of this script |
      | an issue of this script whose mark is not its last line  |
      | an incident of the live version                          |
      | a pull request with the mark of this script              |

  Scenario: a comment of another account that says the failure is over changes nothing
    When the gate alerts with the diagnosis of Claude
    And another account comments with the mark of a return inside the bands
    And the gate alerts with the diagnosis of Claude
    Then the thread holds 2 comments

  Scenario: an incident is found past the first page of the issues, and its last word past the first page of its thread
    Given 150 other incidents are open
    When the gate alerts with the diagnosis of Claude
    And 150 comments of other accounts follow
    And the gate is measured inside its bands twice
    Then its comments say "out 2026-12-23, back 2026-12-24"

  Scenario Outline: which version users are sent to is read from GitHub: <live>
    Given users are on "<live>"
    When the job "version" runs
    Then it exits <code> with the outputs <outputs>

    Examples:
      | live             | code | outputs                                                        |
      | v0.3.0-preview.2 | 0    | {"tag":"v0.3.0-preview.2","versions":"[\"v0.3.0-preview.2\"]"} |
      |                  | 0    | {}                                                             |
      | $(touch x)       | 2    | {}                                                             |

  Scenario Outline: what the machines saw of the live version is <state> when <case>
    Given the trial of the live version where <case>
    When the job "judge" runs
    Then it judges the live version "<state>", with the failures "<failures>" and <news>

    Examples:
      | case                                  | state      | failures                                                                                            | news    |
      | every machine installed it            | back       |                                                                                                     | no news |
      | one machine could not install it      | out        | darwin-arm64 5 Install it and prepare the example Plan                                              | news    |
      | no machine could download it          | out        | linux-x64 4 Download it from its public address, darwin-arm64 5 Download it from its public address | news    |
      | one machine failed before the version | unmeasured |                                                                                                     | no news |
      | one machine never started             | unmeasured |                                                                                                     | no news |
      | no machine was asked                  | unmeasured |                                                                                                     | no news |
      | another version was tried             | unmeasured |                                                                                                     | no news |

  Scenario: a live version that does not install opens its incident once, and says when it installs again
    Given the trial of the live version where one machine could not install it
    When the live version is judged and reported
    Then the open incidents are "live"
    And the incident is assigned to its owner, labelled "incident" and titled "The version users are on does not install"
    And it begins with:
      """
      Users are sent to v0.3.0-preview.2, and a clean machine could not install it. No model took part in the trial ([run 900](https://github.com/cdeust/architect-os/actions/runs/900)).

      - darwin-arm64: [Install it and prepare the example Plan](https://github.com/cdeust/architect-os/actions/runs/900/job/5)

      ### Diagnosis

      What Claude answers, or that it gave nothing, follows in this thread. The facts above stand without it.
      """
    And its comments say "out v0.3.0-preview.2"
    When the live version is judged and reported
    Then it judges the live version "out", with the failures "darwin-arm64 5 Install it and prepare the example Plan" and no news
    And its comments say "out v0.3.0-preview.2"
    Given the trial of the live version where one machine never started
    When the live version is judged and reported
    Then its comments say "out v0.3.0-preview.2"
    Given the trial of the live version where every machine installed it
    When the live version is judged and reported
    And the live version is judged and reported
    Then its comments say "out v0.3.0-preview.2, back v0.3.0-preview.2"

  Scenario: a live version nobody explained is explained by a later trial
    Given the trial of the live version where one machine could not install it
    And the session of the live version gives no diagnosis
    When the live version is judged and reported
    Then its comments say "out v0.3.0-preview.2-unexplained"
    And it judges the live version "out", with the failures "darwin-arm64 5 Install it and prepare the example Plan" and news
    When the live version is judged and reported
    Then its comments say "out v0.3.0-preview.2-unexplained"
    Given the session of the live version gives its diagnosis
    When the live version is judged and reported
    Then its comments say "out v0.3.0-preview.2-unexplained, out v0.3.0-preview.2"

  Scenario: a version users leave while Claude is asked is explained in its thread all the same
    Given the trial of the live version where one machine could not install it
    And users leave for "v0.3.0-preview.1" while Claude is asked
    When the live version is judged and reported
    Then the open incidents are "live"
    And its comments say "out v0.3.0-preview.2"

  Scenario: a live version that fails again once its owner closed the incident opens another
    Given the trial of the live version where one machine could not install it
    When the live version is judged and reported
    And its owner closes the incident on "2026-12-24"
    And the live version is judged and reported
    Then the open incidents are "live"

  Scenario: a version users left while it was tried opens nothing
    Given the trial of the live version where one machine could not install it
    And users leave for "v0.3.0-preview.1" once it is judged
    When the live version is judged and reported
    Then the open incidents are ""

  Scenario: a live version that installs opens nothing
    Given the trial of the live version where every machine installed it
    When the live version is judged and reported
    Then the open incidents are ""

  # --- The decision of the owner, and the return the control bands make by themselves ---

  Scenario: the owner decides to go back, and the thread answers with the version users are on
    Given an open incident of the gate
    When "cdeust" comments "/rollback"
    And the job "decide" runs
    Then it exits 0 with the outputs {"before":"v0.3.0-preview.2"}
    Given users are on "v0.3.0-preview.1"
    When the decision ended in "success"
    Then the thread answers "Users are on v0.3.0-preview.1, no longer on v0.3.0-preview.2. v0.3.0-preview.1 was installed again on clean machines"
    When "cdeust" comments "/rollback"
    And the job "decide" runs
    Then it exits 0 with the outputs {"before":"v0.3.0-preview.1"}

  Scenario: a decision written before the thread told of the automatic return takes users back no further
    When the gate alerts with the diagnosis of Claude
    And "cdeust" comments "/rollback"
    And users go to "v0.3.0-preview.1" by the return of the control bands
    Then the thread says "Users were sent back to v0.3.0-preview.1, which was installed again on clean machines"
    When the job "decide" runs
    Then it is refused, because "users are no longer on the version this thread had said: write it again if you still want it"
    When the decision was refused
    Then the thread answers "This decision was not carried out: users are no longer on the version this thread had said: write it again if you still want it"
    And the thread answers "Users are on v0.3.0-preview.1."
    When "cdeust" comments "/rollback"
    And the job "decide" runs
    Then it exits 0 with the outputs {"before":"v0.3.0-preview.1"}

  Scenario Outline: the thread says what became of the return the control bands started: <case>
    When the gate alerts with the diagnosis of Claude
    And that return planned "<planned>" and ended in "<result>", with users on "<now>"
    Then the thread says "<said>"
    When that return planned "<planned>" and ended in "<result>", with users on "<now>"
    Then the thread holds 2 comments

    Examples:
      | case                         | planned          | result  | now              | said                                                                                                                              |
      | done and checked             | v0.3.0-preview.1 | success | v0.3.0-preview.1 | Users were sent back to v0.3.0-preview.1, which was installed again on clean machines                                             |
      | done, but not checked        | v0.3.0-preview.1 | failure | v0.3.0-preview.1 | did not end well, and [run 900](https://github.com/cdeust/architect-os/actions/runs/900) says why. Users are on v0.3.0-preview.1. |
      | planned, but not done        | v0.3.0-preview.1 | failure | v0.3.0-preview.2 | says why. Users are on v0.3.0-preview.2.                                                                                          |
      | not due                      | nothing          | success | v0.3.0-preview.2 | Users were not sent back: that would not take 1111111111111111111111111111111111111111 away from them                             |
      | refused before it planned    |                  | failure | v0.3.0-preview.2 | says why. Users are on v0.3.0-preview.2.                                                                                          |
      | GitHub tells no live version | v0.3.0-preview.1 | success |                  | No version is known to be live.                                                                                                   |

  Scenario: a return nobody has an incident for is said in the run alone
    When that return planned "nothing" and ended in "success", with users on "v0.3.0-preview.2"
    Then the open incidents are ""

  Scenario Outline: a comment changes nothing when <case>
    Given an open incident of the gate
    When <case>
    And the job "decide" runs
    Then it is refused, because "<refusal>"

    Examples:
      | case                                                                     | refusal                                                                                      |
      | "someone" comments "/rollback"                                           | the comment is no longer /rollback, alone, from the owner                                    |
      | "cdeust" comments "/rollback, or not?"                                   | the comment is no longer /rollback, alone, from the owner                                    |
      | "cdeust" comments "/rollback", then deletes it                           | the comment is no longer /rollback, alone, from the owner                                    |
      | "cdeust" comments "/rollback" once it is closed                          | this incident is closed                                                                      |
      | "cdeust" comments "/rollback" in another issue                           | this issue is not an incident                                                                |
      | "cdeust" comments "/rollback" before the first deployment                | no version is live                                                                           |
      | "cdeust" comments "/rollback" once users left the version it was told of | users are no longer on the version this thread had said: write it again if you still want it |

  Scenario Outline: a decision that started nothing holds back no other: <case>
    Given an open incident of the gate
    When "cdeust" comments "<first>"
    And "cdeust" comments "/rollback"
    And the job "decide" runs
    Then it exits 0 with the outputs {"before":"v0.3.0-preview.2"}

    Examples:
      | case                             | first     |
      | a comment edited into a decision | /rollback |
      | a decision after a space         | /rollback |

  Scenario: what another account writes as an answer is not one, and says nothing of the version users are on
    Given an open incident of the gate
    And another account comments with the marks of an answer and of another version
    When "cdeust" comments "/rollback"
    And the job "decide" runs
    Then it exits 0 with the outputs {"before":"v0.3.0-preview.2"}

  Scenario: a run started again whole says nothing more once its decision was answered
    Given an open incident of the gate
    When "cdeust" comments "/rollback"
    And users go from "v0.3.0-preview.2" to "v0.3.0-preview.1" and the decision ended in "success"
    And the job "decide" runs
    Then it is refused, because "this decision already has its answer: write it again in the thread"
    When the decision was refused
    Then the thread holds 2 comments

  Scenario: the failed jobs of a decision started again answer it with what they found
    Given an open incident of the gate
    When "cdeust" comments "/rollback"
    And users go from "v0.3.0-preview.2" to "v0.3.0-preview.1" and the decision ended in "failure"
    And the decision ended in "success"
    Then the thread holds 3 comments
    And the thread answers "Users are on v0.3.0-preview.1, no longer on v0.3.0-preview.2. v0.3.0-preview.1 was installed again on clean machines"

  Scenario Outline: a decision always has its answer, and the next one is read: <case>
    Given an open incident of the gate
    When "cdeust" comments "/rollback"
    And users go from "v0.3.0-preview.2" to "<now>" and the decision ended in "<result>"
    Then the thread answers "<answer>"
    When "cdeust" comments "/rollback"
    And the job "decide" runs
    Then it exits 0 with the outputs {"before":"<now>"}

    Examples:
      | case                              | now              | result  | answer                                                              |
      | the version before does not exist | v0.3.0-preview.2 | failure | Users are still on v0.3.0-preview.2: the return did not happen, and |
      | nothing moved                     | v0.3.0-preview.2 | success | Users are still on v0.3.0-preview.2: the return did not happen, and |
      | the check after it failed         | v0.3.0-preview.1 | failure | Users are on v0.3.0-preview.1, no longer on v0.3.0-preview.2, but   |

  Scenario: a decision is answered even when GitHub does not tell which version users are on
    Given an open incident of the gate
    When "cdeust" comments "/rollback"
    And users go from "v0.3.0-preview.2" to "" and the decision ended in "success"
    Then the thread answers "GitHub did not tell which version users are on now. Read [run 900]"

  Scenario: a decision that failed before it was read is answered with its run
    Given an open incident of the gate
    When "cdeust" comments "/rollback"
    And the decision was never read
    Then the thread answers "This decision was not carried out: the run says why ([run 900]"

  Scenario: the session that drafts the lesson reads the owner and this script, and nobody else
    Given a closed incident of the gate, where "someone" wrote "WALRUS" and "cdeust" wrote "The runner was full."
    When the job "thread" runs
    Then the thread written for the session holds, in order, "on call, owner, on call"
    And it holds "The runner was full." and not "WALRUS"

  Scenario: the lesson of a closed incident is one entry more in one file, on a new branch
    Given a closed incident of the gate, where "someone" wrote "WALRUS" and "cdeust" wrote "The runner was full."
    When the job "learn" runs with a lesson
    Then it exits 0 with the branch "oncall/incident-40-900" at the commit it made, titled "Learn from incident 40"
    And the commit adds to the lessons, and to nothing else:
      """

      ## Incident 40: the gate on main left its control bands

      Opened 2026-12-24, closed 2026-12-25: [the thread](https://github.com/cdeust/architect-os/issues/40).

      - What happened: `Main was blocked for a day.`
      - The cause: `The disk of the runner was full. ## Not a title`
      - The correction: `Pull request 412 (at)everyone`
      - What to watch: `The space left before the build.`
      """
    And the lessons keep the format of the repository
    When the job "learn" runs with a lesson, once it is merged
    Then it exits 0 with the outputs {}

  Scenario Outline: nothing is learnt from <case>
    Given a closed incident of the gate, where "someone" wrote "WALRUS" and "cdeust" wrote "The runner was full."
    And <case>
    When the job "<job>" runs with a lesson
    Then it exits 2 with the outputs {}
    And nothing was written on the forge

    Examples:
      | case                                   | job    |
      | an incident closed by another account  | thread |
      | an incident closed by another account  | learn  |
      | an incident closed as not planned      | learn  |
      | an incident opened again               | learn  |
      | an issue that is not an incident       | learn  |
      | a lesson that quotes a credential      | learn  |
      | a lesson with a field nobody asked for | learn  |

  Scenario Outline: a lesson is committed once, though GitHub gives no answer about <what>, which it <did>
    Given a closed incident of the gate, where "someone" wrote "WALRUS" and "cdeust" wrote "The runner was full."
    And a branch "oncall/incident-40-9001" of another run
    And GitHub gives no answer about <what>, which it <did>
    When the job "learn" runs with a lesson
    Then it exits 3, warns only "failed: GitHub did not answer", and starts again
    When the job "learn" runs with a lesson
    Then the lesson is on one branch, "oncall/incident-40-900", in one commit titled "Learn from incident 40"

    Examples:
      | what       | did              |
      | the branch | did all the same |
      | the branch | did not do       |
      | the commit | did all the same |
      | the commit | did not do       |

  Scenario: a commit that this program did not make is not proposed as its lesson
    Given a closed incident of the gate, where "someone" wrote "WALRUS" and "cdeust" wrote "The runner was full."
    And GitHub gives no answer about the commit, which it did all the same
    When the job "learn" runs with a lesson
    And the commit that is there is not of this program
    And the job "learn" runs with a lesson
    Then it exits 3, warns only "failed: ValueError", and nothing starts it again

  Scenario Outline: an error nobody foresaw is said by its kind, without a byte of an answer: "<job>", <status>
    Given an open incident of the gate
    And GitHub answers every call with the status <status>
    When the job "<job>" runs
    Then it exits 3, warns only "failed: <said>", and <then>

    Examples:
      | job     | status | said                  | then                    |
      | version | 502    | GitHub did not answer | starts again            |
      | judge   | 502    | GitHub did not answer | starts again            |
      | thread  | 502    | GitHub did not answer | starts again            |
      | thread  | 401    | CalledProcessError    | nothing starts it again |
