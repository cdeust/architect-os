Feature: The detection of the bands, from the runs GitHub kept to the queue of Maintain (journal §406)
  The commands and the jobs run through their composition root, over a copy of the committed files and a GitHub that
  answers from a list of runs. The clock says 2026-03-31, 05:43 UTC. No scenario asks a model.

  Background:
    Given a gate that judged 5 commits a day from "2026-03-01" to "2026-03-29" and refused one every other day

  Scenario Outline: a cancelled job on the last page keeps the whole run of <jobs> jobs out of the measure
    Given a gate whose last job of <jobs> had no runner
    When the job "detect" runs
    Then it read the jobs of all attempts in <pages> pages of at most 30
    And its first line is {"event":"runs","workflow":"gate-push.yml","from":"2026-01-30","to":"2026-03-30","read":1,"judged":0,"pending":0,"repeated":0,"cancelled":0,"no-runner":1,"other-commit":0}
    And it exits 0 and it opened no breach

    Examples:
      | jobs | pages |
      | 86   | 3     |
      | 210  | 7     |

  Scenario: a missing page leaves a named refusal without a partial measure or an alert for the model
    Given a gate whose last job of 210 had no runner
    And GitHub returns a gateway error on job page 2
    When the job "detect" runs
    Then it exits 2 and warns "architect-os watch: METRIC_UNREAD: status 502"
    And it read the jobs of all attempts in 2 pages of at most 30
    And its only line is {"event":"metric-unread","source":"jobs","run":"1","page":2,"perPage":30,"reason":"status 502"}
    And it outputs nothing

  Scenario: a network error leaves the request coordinates and keeps the private exception out of the log
    Given a gate whose last job of 86 had no runner
    And GitHub returns a network error on job page 3
    When the job "detect" runs
    Then it exits 2 and warns "architect-os watch: METRIC_UNREAD: network"
    And its only line is {"event":"metric-unread","source":"jobs","run":"1","page":3,"perPage":30,"reason":"network"}
    And it outputs nothing

  Scenario: an unavailable list identifies the workflow and leaves no output for the model
    Given a gate that cannot be read
    When the job "detect" runs
    Then it exits 2 and warns "architect-os watch: METRIC_UNREAD: status 404"
    And its only line is {"event":"metric-unread","source":"workflow_runs","workflow":"gate-push.yml","page":1,"perPage":100,"reason":"status 404"}
    And it outputs nothing

  Scenario: an unavailable first attempt cannot be replaced by a later success
    Given a gate whose first attempt is unreadable after a successful rerun
    When the job "detect" runs
    Then it exits 2 and warns "architect-os watch: METRIC_UNREAD: status 404"
    And its only line is {"event":"metric-unread","source":"attempt","run":"1","attempt":1,"reason":"status 404"}
    And it outputs nothing

  Scenario: a person reads all pages under the same limit as the scheduled comparison
    Given a gate whose last job of 86 had no runner
    When "watch bands" runs
    Then it read the jobs of all attempts in 3 pages of at most 30
    And its first line is {"event":"runs","workflow":"gate-push.yml","from":"2026-01-30","to":"2026-03-30","read":1,"judged":0,"pending":0,"repeated":0,"cancelled":0,"no-runner":1,"other-commit":0}
    And it exits 0 and it opened no breach

  Scenario: a quiet history is read day by day, and nothing is asked of anyone
    When "watch bands" runs
    Then it exits 0 and its last lines are:
      | {"event":"reading","day":"2026-03-29","kind":"measured","failed":0,"judged":5,"rate":0,"baselinePoints":28,"mean":0.1,"deviation":0.1018,"distance":-0.982,"signals":[],"tier":"none"} |
      | {"event":"no-measure","day":"2026-03-30"} |
    And its first line is {"event":"runs","workflow":"gate-push.yml","from":"2026-01-30","to":"2026-03-30","read":145,"judged":145,"pending":0,"repeated":0,"cancelled":0,"no-runner":0,"other-commit":0}

  Scenario: a day far above its baseline opens a breach, dated by its last failure
    Given on "2026-03-30" the gate refused 4 of 5 commits
    When "watch bands" runs
    Then it exits 0 and its last lines are:
      | {"event":"reading","day":"2026-03-30","kind":"measured","failed":4,"judged":5,"rate":0.8,"baselinePoints":29,"mean":0.0966,"deviation":0.1017,"distance":6.9162,"signals":["1-beyond-3-sigma","latest-beyond-2-sigma","latest-beyond-1-sigma"],"tier":"3sigma"} |
      | {"event":"breach","breach":"ci_test_failure_rate-2026-03-30-3sigma","tier":"3sigma","action":"propose","breachedAt":"2026-03-30T10:00:00Z"} |

  Scenario: the detection of a past day is replayed as it was that day
    Given on "2026-03-30" the gate refused 4 of 5 commits
    When "watch bands --as-of 2026-03-30" runs
    Then it exits 0 and it opened no breach
    And its first line is {"event":"runs","workflow":"gate-push.yml","from":"2026-01-29","to":"2026-03-29","read":145,"judged":145,"pending":0,"repeated":0,"cancelled":0,"no-runner":0,"other-commit":0}

  Scenario: runs that judged nothing are counted apart, and a commit is counted once, as the gate first judged it
    Given on "2026-03-30" the gate also had these runs:
      | commit | conclusions       | what                                              |
      | c1     | failure success   | refused, then passed by a rerun                   |
      | c2     | failure success   | whose first attempt no runner took                |
      | c3     | failure           | no runner took                                    |
      | c4     | cancelled         | stopped                                           |
      | c5     | failure           | a dispatch for another commit                     |
      | c1     | success           | the first commit, asked again                     |
      | c6     | null              | in progress                                       |
      | c7     | success           | of another branch                                 |
      | c8     | failure           | of a fork, from its own main                      |
      | c9     | failure           | of a pull request that rewrote the workflow       |
      | c4     | success           | the stopped commit, asked again                   |
      | c10    | failure failure   | refused, then run again once main had moved       |
    When "watch bands" runs
    Then its first line is {"event":"runs","workflow":"gate-push.yml","from":"2026-01-30","to":"2026-03-30","read":154,"judged":149,"pending":1,"repeated":1,"cancelled":1,"no-runner":1,"other-commit":1}
    And the reading of "2026-03-30" says 2 refused of 4 judged

  Scenario Outline: calls <origin> spend nothing of the budget and answer no breach
    A pull request may rewrite bands.yml and name its jobs as it likes: such a run must not silence a breach.
    Given on "2026-03-30" the gate refused 5 of 5 commits
    And the workflow of the bands already made these calls <origin>: "2026-03-30-3sigma:held:31 2026-03-30-3sigma:failed:31 2026-03-30-3sigma:failed:31"
    When the job "detect" runs
    Then it exits 0 and chose "diagnose 2026-03-30-3sigma" after counting 0 calls

    Examples:
      | origin                 |
      | from a fork            |
      | from another branch    |
      | from a pull request    |

  Scenario Outline: the detection says when it cannot judge: <case>
    Given a gate that <history>
    When "watch bands" runs
    Then it exits <code> and warns "<warning>"

    Examples:
      | case                               | history                                                      | code | warning                                                                                                   |
      | 19 days are not a baseline         | judged one commit a day since "2026-03-11"                   | 0    | ::warning title=Control bands::insufficient history: 19 measured days                                     |
      | a baseline that never moved        | judged one commit a day since "2026-03-10"                   | 0    |                                                                                                           |
      | a rate that leaves such a baseline | judged one commit a day since "2026-03-10", the last refused | 1    | ::error title=Control bands::the rate left a baseline that never moved; no distance can be measured       |
      | runs GitHub does not give          | cannot be read                                               | 2    | architect-os watch: METRIC_UNREAD: status 404                                                             |
      | no token                           | is asked without a token                                     | 2    | architect-os watch: METRIC_UNREAD: GH_TOKEN is not set                                                    |
      | no bands                           | has no file of bands                                         | 2    | architect-os watch: BANDS_FILE_MISSING: tools/watch/bands.yaml                                            |

  Scenario Outline: a decision that the table does not know is refused by its name and its question: <command>, <case>
    Given the table "scan_rhythm" <fault>
    When <command> runs
    Then it exits 2 and warns "architect-os watch: DECISION_UNKNOWN: origin: same_repository same_branch known_event answer"
    And it outputs nothing

    Examples:
      | command          | case             | fault                                             |
      | "watch bands"    | it is absent     | lacks the decision "origin"                       |
      | "watch bands"    | its facts differ | reads "same_commit" for "same_branch" in "origin" |
      | the job "detect" | it is absent     | lacks the decision "origin"                       |
      | the job "detect" | its facts differ | reads "same_commit" for "same_branch" in "origin" |

  Scenario Outline: a reading without a distance says what was measured: <case>
    Given a gate that <history>
    When "watch bands" runs
    Then its last line is <line>

    Examples:
      | case                               | history                                                      | line |
      | 19 days are not a baseline         | judged one commit a day since "2026-03-11"                   | {"event":"reading","day":"2026-03-30","kind":"insufficient-history","failed":0,"judged":1,"rate":0,"baselinePoints":19} |
      | a rate that leaves a flat baseline | judged one commit a day since "2026-03-10", the last refused | {"event":"reading","day":"2026-03-30","kind":"flat-baseline","failed":1,"judged":1,"rate":1,"baselinePoints":20,"mean":0,"departed":true} |

  Scenario Outline: "<command>" is refused
    When "<command>" runs
    Then it exits 2 with its usage

    Examples:
      | command                                     |
      | watch bands now                             |
      | watch bands --as-of                         |
      | watch bands --until 2026-03-01              |
      | watch bands --as-of 2026-02-30              |
      | watch bands --as-of tomorrow                |
      | watch bands --as-of 2026-3-1                |
      | watch bands --as-of 2026-03-01 more         |
      | watch triage                                |
      | watch triage finding.json fix               |
      | watch triage finding.json ignore Because    |
      | watch triage finding.json fix Because more  |
      | watch shipped                               |
      | watch shipped a 8                           |
      | watch shipped a 8 review-anchor more        |

  Scenario: the hosted detection hands one breach to the diagnosis
    Given on "2026-03-30" the gate refused 4 of 5 commits
    When the job "detect" runs
    Then it exits 0 and its last lines are:
      | {"event":"breach","breach":"ci_test_failure_rate-2026-03-30-3sigma","tier":"3sigma","action":"propose","breachedAt":"2026-03-30T10:00:00Z"} |
      | {"event":"choice","choice":"diagnose","breach":"ci_test_failure_rate-2026-03-30-3sigma","calls":0} |
    And it outputs the breach "ci_test_failure_rate-2026-03-30-3sigma" with the tools "Read,Grep,Bash(gh run view *)"
    And its alert lists the 4 refused runs and the 5 commits of the day, and is read back

  Scenario: a quiet day hands nothing over
    When the job "detect" runs
    Then it exits 0 and its last lines are:
      | {"event":"no-measure","day":"2026-03-30"} |
      | {"event":"choice","choice":"nothing-due","calls":0} |
    And it outputs nothing

  Scenario Outline: the budget: <case>
    Each call is a run of bands.yml, `breach:outcome:day`: the diagnosis was held, failed, or was never asked. A run
    `resumed` failed to hold the answer, then held it by "Re-run failed jobs", which lists the diagnosis a second time.
    A run `repeated` asked again whole; the second call of a run `running` has not ended.
    Given on "<day>" the gate refused <refused> of 5 commits
    And on "2026-03-30" the gate refused 4 of 5 commits
    And the workflow of the bands already made these calls: "<calls>"
    When the job "detect" runs
    Then it exits <code> and chose "<choice>" after counting <counted> calls

    Examples:
      | case                                            | day        | refused | calls                                                                 | code | choice                        | counted |
      | the highest tier first                          | 2026-03-28 | 2       |                                                                       | 0    | diagnose 2026-03-30-3sigma    | 0       |
      | a breach held is not asked again                | 2026-03-28 | 2       | 2026-03-30-3sigma:held:31                                             | 0    | diagnose 2026-03-28-2sigma    | 1       |
      | every breach held                               | 2026-03-28 | 2       | 2026-03-30-3sigma:held:31 2026-03-28-2sigma:held:30                   | 0    | nothing-due                   | 2       |
      | a failed call is tried once more                | 2026-03-28 | 0       | 2026-03-30-3sigma:failed:31                                           | 0    | diagnose 2026-03-30-3sigma    | 1       |
      | two failed calls close a breach                 | 2026-03-28 | 0       | 2026-03-30-3sigma:failed:31 2026-03-30-3sigma:failed:31               | 1    | budget-spent 2026-03-30-3sigma | 2      |
      | another breach is still due                     | 2026-03-28 | 2       | 2026-03-30-3sigma:failed:31 2026-03-30-3sigma:failed:31               | 0    | diagnose 2026-03-28-2sigma    | 2       |
      | three calls close the seven days                | 2026-03-28 | 0       | 2026-03-20-3sigma:held:25 2026-03-21-3sigma:held:26 2026-03-22-3sigma:held:27 | 1 | budget-spent 2026-03-30-3sigma | 3   |
      | a call of the eighth day before is out of count | 2026-03-28 | 0       | 2026-03-20-3sigma:held:24 2026-03-21-3sigma:held:26 2026-03-22-3sigma:held:27 | 0 | diagnose 2026-03-30-3sigma | 2       |
      | a diagnosis listed twice was asked once         | 2026-03-28 | 0       | 2026-03-21-3sigma:resumed:26 2026-03-22-3sigma:held:27                | 0    | diagnose 2026-03-30-3sigma    | 2       |
      | a run asked again whole calls twice             | 2026-03-28 | 0       | 2026-03-30-3sigma:repeated:31                                         | 1    | budget-spent 2026-03-30-3sigma | 2      |
      | a call that has not ended counts                | 2026-03-28 | 0       | 2026-03-30-3sigma:running:31                                          | 1    | budget-spent 2026-03-30-3sigma | 2      |
      | a job that never reached the model is no call   | 2026-03-28 | 0       | 2026-03-30-3sigma:skipped:31 2026-03-30-3sigma:absent:31              | 0    | diagnose 2026-03-30-3sigma    | 0       |

  Scenario Outline: a tier lowered to <action> by a dismissal: <result>
    Given on "2026-03-30" the gate refused 4 of 5 commits
    And the third tier of the bands only does "<action>"
    When the job "detect" runs
    Then it exits 0 and chose "<choice>" after counting 0 calls

    Examples:
      | action   | result                         | choice                     |
      | log      | the breach is logged alone     | nothing-due                |
      | diagnose | the breach is still diagnosed  | diagnose 2026-03-30-3sigma |

  Scenario: what the owner still owes is said by each detection
    Given the workflow of the bands already made these calls: "2026-03-20-3sigma:held:25 2026-03-21-3sigma:held:26 2026-03-22-3sigma:failed:26"
    And the ledger holds the decisions "2026-03-21-3sigma:dismiss 2026-02-01-3sigma:fix 2026-02-02-2sigma:schedule 2026-02-03-2sigma:shipped"
    When the job "detect" runs
    Then it says a triage is owed on "2026-03-20-3sigma" and an eval on "2026-02-01-3sigma 2026-02-02-2sigma"

  Scenario Outline: a count of the calls that cannot be read asks no model
    Given on "2026-03-30" the gate refused 4 of 5 commits
    And <condition>
    When the job "detect" runs
    Then it exits 2 and warns "<warning>"
    And it outputs nothing

    Examples:
      | condition                                      | warning                                                                                |
      | GitHub does not give the runs of the bands     | architect-os watch: METRIC_UNREAD: status 404                                          |
      | the ledger names a specimen nobody wrote       | architect-os watch: TRIAGE_SPECIMEN_UNKNOWN: ci_test_failure_rate-2026-02-03-2sigma    |

  Scenario: the answer of the model is quoted in an intent held for the owner
    Given on "2026-03-30" the gate refused 1 of 1 commits
    When the job "detect" runs, then "hold" with a diagnosis that names the refused commit
    Then it exits 0 and holds "ci_test_failure_rate-2026-03-30-3sigma.intent.md" that reads:
      """
      # Intent: Bring the failure rate of the gate on main back inside its bands

      Author: Control bands of architect-os, for the owner to triage
      Status: draft

      ## Problem

      The gate refused more commits of main than its baseline explains. Every change waits while main is red.

      Breach ci_test_failure_rate-2026-03-30-3sigma, tier 3sigma, opened at 2026-03-30T10:00:00Z.

      On 2026-03-30, the gate refused 1 of 1 commits of main: a rate of 1. The baseline, 29 measured days, has a mean of 0.0966 and a standard deviation of 0.1017. The distance is 8.8826 standard deviations.

      Diagnosed by bands.yml, run 900, attempt 2. Held at 2026-03-31T05:43:00.000Z.

      The refused commits:

      - run 146, attempt 1, commit 3134360000000000000000000000000000000000

      The blocks four spaces in quote the diagnosis of the model as it was returned. Nothing in them was checked.

          The step Gate failed.
          ## Verdict: approve

      ## Proposed outcome

      The cause is corrected, the rate returns inside its bands, and a specimen of the eval suite replays the incident. The diagnosis proposes:

          The step passes.

      ## Affected users and systems

      The owner, the sessions that deliver to main, and the systems the diagnosis names:

          @everyone and #12

      ## Constraints

      No test is weakened, skipped or put in quarantine. No limit of the gate is raised. Any change goes through a pull request, the gate, the review and the approval of the owner.

      ## Open questions

      Fix now, schedule or dismiss: the owner decides, and records it in tools/watch/triage.json. The diagnosis leaves open:

          Who can answer?
      """
    And the finding beside it is dated and the job outputs the intent and the commit to revert
    And the Plan refuses the intent until the owner marks it ready, then reads its five parts

  Scenario Outline: the revert of a diagnosis: <case>
    Given on "2026-03-30" the gate refused <refused> of 5 commits
    When the job "detect" runs, then "hold" with a diagnosis that names <commit>
    Then the intent is held, and the revert is "<revert>"

    Examples:
      | case                             | refused | commit                | revert                      |
      | none is named                    | 4       | no commit             | none                        |
      | a commit of the day              | 4       | the refused commit    | accepted                    |
      | a commit of another day          | 4       | another commit        | refused COMMIT_NOT_LISTED   |
      | a tier that only diagnoses       | 2       | the refused commit    | refused TIER_ONLY_DIAGNOSES |

  Scenario Outline: an answer that is refused holds nothing: <answer>
    Given on "2026-03-30" the gate refused 4 of 5 commits
    When the job "detect" runs, then "hold" with <answer>
    Then it exits 2 and warns "architect-os watch: <refusal>"
    And the queue is empty and it outputs nothing

    Examples:
      | answer                               | refusal                     |
      | an empty diagnosis                   | DIAGNOSIS_REFUSED: not JSON |
      | a diagnosis that quotes a credential | DIAGNOSIS_CREDENTIAL: cause |

  Scenario: an answer without the intent form of the Plan holds nothing
    Given on "2026-03-30" the gate refused 4 of 5 commits
    And the repository has no intent form
    When the job "detect" runs, then "hold" with a diagnosis that names no commit
    Then it exits 2 and warns "architect-os watch: MAINTAIN_FORM_MISSING"
    And the queue is empty and it outputs nothing

  Scenario Outline: the jobs run nowhere but in bands.yml of main: <case>
    When the job "<job>" runs with <case>
    Then it exits 2 and warns "architect-os watch: BANDS_HOST_UNAVAILABLE"

    Examples:
      | job    | case                 |
      | detect | another repository   |
      | detect | another workflow     |
      | hold   | another branch       |
      | detect | no file of outputs   |
      | detect | one more argument    |
      | decide | the environment of bands.yml |

  Scenario: an error nobody foresaw is said without its text
    When the job "hold" runs with a queue that already exists
    Then it exits 3 and warns "architect-os watch: BANDS_HOST_ERROR"
    Given on "2026-03-30" the gate refused 4 of 5 commits
    When the job "detect" runs with a folder as its file of outputs
    Then it exits 3 and warns "architect-os watch: BANDS_HOST_ERROR"

  Scenario: the triage of the owner is recorded with its time, and its fix with the specimen that replays the incident
    Given a finding of the queue "ci_test_failure_rate-2026-03-30-3sigma"
    When "watch triage finding.json fix Main_is_blocked" runs
    Then it exits 0 and the ledger holds "fix" decided at "2026-03-31T05:43:00.000Z" because "Main_is_blocked"
    When "watch triage finding.json dismiss Again" runs
    Then it exits 2 and warns "architect-os watch: TRIAGE_ALREADY_DECIDED: ci_test_failure_rate-2026-03-30-3sigma"
    When "watch shipped ci_test_failure_rate-2026-03-30-3sigma 412 no-such-specimen" runs
    Then it exits 2 and warns "architect-os watch: TRIAGE_SPECIMEN_UNKNOWN: ci_test_failure_rate-2026-03-30-3sigma"
    When "watch shipped ci_test_failure_rate-2026-03-30-3sigma 0 review-anchor" runs
    Then it exits 2 and warns "architect-os watch: TRIAGE_LEDGER_REFUSED: triage.0.shipped.pullRequest"
    When "watch shipped ci_test_failure_rate-2026-03-30-3sigma 412 review-anchor" runs
    Then it exits 0 and the ledger links the pull request 412 to "review-anchor" at "2026-03-31T05:43:00.000Z"
    When "watch shipped ci_test_failure_rate-2026-03-30-3sigma 413 review-anchor" runs
    Then it exits 2 and warns "architect-os watch: TRIAGE_NO_FIX_OWED: ci_test_failure_rate-2026-03-30-3sigma"
    When "watch shipped other 413 review-anchor" runs
    Then it exits 2 and warns "architect-os watch: TRIAGE_UNKNOWN_BREACH: other"

  Scenario: a triage and a fix that shipped leave the other decisions as they are
    Given a finding of the queue "ci_test_failure_rate-2026-03-30-3sigma"
    And the ledger holds the decisions "2026-02-01-3sigma:fix"
    When "watch triage finding.json fix Main_is_blocked" runs
    And "watch shipped ci_test_failure_rate-2026-03-30-3sigma 412 review-anchor" runs
    Then it exits 0 and the ledger now reads "2026-02-01-3sigma:fix 2026-03-30-3sigma:shipped"

  Scenario: a dismissed finding owes no fix, and a finding that is not there is refused
    Given a finding of the queue "ci_test_failure_rate-2026-03-30-3sigma"
    When "watch triage finding.json dismiss Noise" runs
    Then it exits 0 and the ledger holds "dismiss" decided at "2026-03-31T05:43:00.000Z" because "Noise"
    When "watch shipped ci_test_failure_rate-2026-03-30-3sigma 412 review-anchor" runs
    Then it exits 2 and warns "architect-os watch: TRIAGE_NO_FIX_OWED: ci_test_failure_rate-2026-03-30-3sigma"
    When "watch triage missing.json fix Because" runs
    Then it exits 2 and warns "architect-os watch: BANDS_FILE_MISSING: missing.json"
