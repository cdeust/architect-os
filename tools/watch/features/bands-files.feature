Feature: The files of the control bands are read strictly, and a faulty copy is refused by name (journal §406)

  Scenario: the committed bands have the shape of the playbook
    Then the committed bands of "ci_test_failure_rate" over 30 days are:
      | 1sigma | log      |                                |                                      |
      | 2sigma | diagnose | Read,Grep,Bash(gh run view *)  |                                      |
      | 3sigma | propose  | Read,Grep,Bash(gh run view *)  | pull_request runbook:rollback-deploy |
    And the committed metric loads and every part of its intent is a part of the form of the Plan
    And the committed ledger of the triage loads and its specimens are in the eval suite

  Scenario Outline: a dismissal may tune the bands: <change>
    Then a copy of the bands with "<text>" replaced by "<other>" loads

    Examples:
      | change                          | text                                                                                             | other           |
      | the longest baseline            | rolling_30d                                                                                      | rolling_90d     |
      | 2 sigma only logs               | { action: diagnose, tools: 'Read,Grep,Bash(gh run view *)' }                                     | { action: log } |
      | 3 sigma only logs               | action: propose\n    tools: 'Read,Grep,Bash(gh run view *)'\n    routes: [pull_request, 'runbook:rollback-deploy'] | action: log |
      | 3 sigma diagnoses, and proposes nothing | propose\n    tools: 'Read,Grep,Bash(gh run view *)'\n    routes: [pull_request, 'runbook:rollback-deploy'] | diagnose\n    tools: 'Read,Grep,Bash(gh run view *)' |
      | 3 sigma proposes, and rolls nothing back | [pull_request, 'runbook:rollback-deploy']                                              | [pull_request]  |

  Scenario Outline: a baseline of <days> days is one a dismissal may choose
    Then a copy of the bands over <days> days loads with that baseline

    Examples:
      | days |
      | 31   |
      | 45   |
      | 89   |

  Scenario Outline: a copy with <fault> is refused
    Then a copy of the bands with "<text>" replaced by "<other>" is refused as "<refusal>"

    Examples:
      | fault                                | text                       | other                                        | refusal                                             |
      | another metric                       | metric: ci_test            | metric: ci_other                             | BANDS_REFUSED: metric                               |
      | a baseline under 30 days             | rolling_30d                | rolling_29d                                  | BANDS_REFUSED: baseline                             |
      | a baseline over 90 days              | rolling_30d                | rolling_91d                                  | BANDS_REFUSED: baseline                             |
      | words before the baseline            | rolling_30d                | x_rolling_30d                                | BANDS_REFUSED: baseline                             |
      | words after the baseline             | rolling_30d                | rolling_30days                               | BANDS_REFUSED: baseline                             |
      | other rules                          | western_electric           | nelson                                       | BANDS_REFUSED: rules                                |
      | a first tier that diagnoses          | { action: log }            | { action: diagnose }                         | BANDS_REFUSED: tiers.1sigma.action                  |
      | a second tier that proposes          | action: diagnose           | action: propose                              | BANDS_REFUSED: tiers.2sigma.action                  |
      | a wider shell                        | gh run view *)' }          | gh *)' }                                     | BANDS_REFUSED: tiers.2sigma.tools                   |
      | a tool that writes                   | routes:                    | tools2: Write\n    routes:                   | BANDS_REFUSED: tiers.3sigma                         |
      | another second route                 | 'runbook:rollback-deploy'  | merge                                        | BANDS_REFUSED: tiers.3sigma.routes                  |
      | a third route                        | 'runbook:rollback-deploy'  | 'runbook:rollback-deploy', merge             | BANDS_REFUSED: tiers.3sigma.routes                  |
      | a rollback without a pull request    | [pull_request,             | [                                            | BANDS_REFUSED: tiers.3sigma.routes                  |
      | no route                             | [pull_request, 'runbook:rollback-deploy'] | []                            | BANDS_REFUSED: tiers.3sigma.routes                  |
      | a missing tier                       | 1sigma: { action: log }    | # none                                       | BANDS_REFUSED: tiers.1sigma                         |
      | a key the schema does not know       | rules:                     | owner: me\nrules:                            | BANDS_REFUSED: root                                 |
      | a key written twice                  | rules:                     | rules: nelson\nrules:                        | BANDS_NOT_YAML                                      |
      | a text that is not YAML              | tiers:                     | tiers: [                                     | BANDS_NOT_YAML                                      |

  Scenario Outline: a copy of the metric with <fault> is refused
    Then a copy of the metric with "<path>" set to <value> is refused as "<refusal>"

    Examples:
      | fault                                | path                      | value              | refusal                                    |
      | another workflow                     | workflow                  | "gate.yml"         | METRIC_REFUSED: workflow                   |
      | another branch                       | branch                    | "other"            | METRIC_REFUSED: branch                     |
      | another repository                   | repository                | "other/fork"       | METRIC_REFUSED: repository                 |
      | another event of the gate            | events.0                  | "pull_request"     | METRIC_REFUSED: events.0                   |
      | another event of the bands           | diagnoses.events.0        | "pull_request"     | METRIC_REFUSED: diagnoses.events.0         |
      | no step that refuses                 | refusals                  | []                 | METRIC_REFUSED: refusals                   |
      | no derived step                      | derived                   | []                 | METRIC_REFUSED: derived                    |
      | no minimum of points                 | minimumPoints             | 0                  | METRIC_REFUSED: minimumPoints              |
      | half a day to look back              | lookBackDays              | 0.5                | METRIC_REFUSED: lookBackDays               |
      | an unbounded breach                  | diagnoses.perBreach       | 0                  | METRIC_REFUSED: diagnoses.perBreach        |
      | another workflow to count            | diagnoses.workflow        | "watch.yml"        | METRIC_REFUSED: diagnoses.workflow         |
      | markup in the title                  | intent.title              | "A <b>title</b>"   | METRIC_REFUSED: intent.title               |
      | a title that opens with a mark       | intent.title              | "- title"          | METRIC_REFUSED: intent.title               |
      | a title of two lines                 | intent.title              | "One\\ntwo"         | METRIC_REFUSED: intent.title               |
      | an answer quoted nowhere             | intent.answers.questions  | "Notes"            | METRIC_REFUSED: intent.answers             |
      | evidence shown nowhere               | intent.evidence           | "Notes"            | METRIC_REFUSED: intent.answers             |
      | an unknown key                       | other                     | 1                  | METRIC_REFUSED: root                       |

  Scenario Outline: what a job hands to the next is read again: <fault>
    Then <document> with "<path>" set to <value> is refused as "<refusal>"

    Examples:
      | fault                             | document    | path               | value                                   | refusal                                 |
      | a breach that is a path           | an alert    | breach             | "../main"                               | ALERT_REFUSED: breach                   |
      | a breach of the first tier        | an alert    | breach             | "ci_test_failure_rate-2026-03-30-1sigma" | ALERT_REFUSED: breach                  |
      | words after the breach            | an alert    | breach             | "ci_test_failure_rate-2026-03-30-3sigmas" | ALERT_REFUSED: breach                 |
      | words before the breach           | an alert    | breach             | "x-ci_test_failure_rate-2026-03-30-3sigma" | ALERT_REFUSED: breach                 |
      | a letter before the run           | an alert    | commits.0.run      | "x1"                                    | ALERT_REFUSED: commits.0.run            |
      | a letter before the commit        | an alert    | commits.0.sha      | "xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" | ALERT_REFUSED: commits.0.sha         |
      | a letter after the commit         | an alert    | commits.0.sha      | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaax" | ALERT_REFUSED: commits.0.sha         |
      | a tier that never diagnoses       | an alert    | tier               | "1sigma"                                | ALERT_REFUSED: tier                     |
      | an action that only logs          | an alert    | action             | "log"                                   | ALERT_REFUSED: action                   |
      | a route nobody declared           | an alert    | routes             | ["merge"]                               | ALERT_REFUSED: routes                   |
      | a time that is not one            | an alert    | breachedAt         | "yesterday"                             | ALERT_REFUSED: breachedAt               |
      | no refused commit                 | an alert    | failures           | []                                      | ALERT_REFUSED: failures                 |
      | no commit                         | an alert    | commits            | []                                      | ALERT_REFUSED: commits                  |
      | a short commit                    | an alert    | commits.0.sha      | "abc"                                   | ALERT_REFUSED: commits.0.sha            |
      | a run that is not a number        | an alert    | commits.0.run      | "1; id"                                 | ALERT_REFUSED: commits.0.run            |
      | an empty cause                    | a diagnosis | cause              | " \\n "                                  | DIAGNOSIS_REFUSED: cause                |
      | a missing question                | a diagnosis | questions          | null                                    | DIAGNOSIS_REFUSED: questions            |
      | a revert that is no commit        | a diagnosis | revert             | "HEAD"                                  | DIAGNOSIS_REFUSED: revert               |
      | a field nobody asked for          | a diagnosis | verdict            | "approve"                               | DIAGNOSIS_REFUSED: root                 |
      | a character nobody can read       | a diagnosis | outcome            | "Fix\u200b it."                         | DIAGNOSIS_UNREADABLE: outcome           |
      | an escape of the terminal         | a diagnosis | cause              | "\u001b[2J"                             | DIAGNOSIS_UNREADABLE: cause             |
      | a claim without its source        | a diagnosis | claims.0           | {"claim":"It failed."}                  | DIAGNOSIS_REFUSED: claims.0.source      |
      | a claim that says nothing         | a diagnosis | claims.0.claim     | " "                                     | DIAGNOSIS_REFUSED: claims.0.claim       |
      | a source without an end           | a diagnosis | claims.0.source    | ""                                      | DIAGNOSIS_REFUSED: claims.0.source      |
      | a claim nobody can read           | a diagnosis | claims.0.claim     | "It\u200b failed."                      | DIAGNOSIS_UNREADABLE: claims            |
      | a source that hides a comment     | a diagnosis | claims.0.source    | "run 12 <!-- x"                         | DIAGNOSIS_HIDDEN_TEXT: claims           |
      | an HTML comment                   | a diagnosis | affected           | "a <!-- hidden"                         | DIAGNOSIS_HIDDEN_TEXT: affected         |
      | the end of an HTML comment        | a diagnosis | affected           | "hidden --> b"                          | DIAGNOSIS_HIDDEN_TEXT: affected         |
      | a finding of an unknown run       | a finding   | run                | "0"                                     | TRIAGE_FINDING_REFUSED: run             |
      | a finding held at no time         | a finding   | heldAt             | ""                                      | TRIAGE_FINDING_REFUSED: heldAt          |
      | a ledger of another version       | a ledger    | version            | 2                                       | TRIAGE_LEDGER_REFUSED: version          |
      | a decision outside the three      | a ledger    | triage.0.decision  | "ignore"                                | TRIAGE_LEDGER_REFUSED: triage.0.decision |
      | a decision without its time       | a ledger    | triage.0.decidedAt | null                                    | TRIAGE_LEDGER_REFUSED: triage.0.decidedAt |
      | a decision without a reason       | a ledger    | triage.0.reason    | ""                                      | TRIAGE_LEDGER_REFUSED: triage.0.reason  |
      | a fix without a pull request      | a ledger    | triage.0.shipped.pullRequest | 0                             | TRIAGE_LEDGER_REFUSED: triage.0.shipped.pullRequest |
      | a dismissal that shipped          | a ledger    | triage.0.decision  | "dismiss"                               | TRIAGE_LEDGER_REFUSED: triage.shipped   |
      | a specimen without a name         | the eval suite | specimens.0.id  | null                                    | TRIAGE_SPECIMENS_REFUSED: specimens.0.id |

  Scenario: the longest answer is accepted, one character more is refused, and the shape given to the model says the same
    Then a diagnosis whose cause has 4000 characters loads and one of 4001 is refused as "DIAGNOSIS_REFUSED: cause"
    And a diagnosis with 12 claims of 600 characters, each with a source of 300, loads
    And one claim more, or one character more in either, is refused
    And the shape given to the model asks for the same fields and the same bounds

  Scenario: the shape of a credential in an answer is refused without repeating it
    Then a diagnosis that quotes a credential is refused as "DIAGNOSIS_CREDENTIAL: cause"

  Scenario: a document that is not JSON is refused, and a breach is decided once
    Then a metric that is not JSON is refused as "METRIC_REFUSED: not JSON"
    And a ledger that decides one breach twice is refused as "TRIAGE_LEDGER_REFUSED: triage"
