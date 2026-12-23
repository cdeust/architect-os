Feature: GitHub workflows
  Every workflow pins its actions by commit SHA, installs without lifecycle scripts and checks out without
  credentials; every workflow file found in the directory runs each job on an image named with its version; the two entries of the gate, gate.yml for pull requests and gate-push.yml for pushes
  (docs/design/platform-v3-srt.md §7), have the narrow trigger, permission and secret rules of the CI gate, call gate-run.yml, which holds its jobs and signs the receipt of the run, and keep one job per required check; broker-live.yml (T-04R) is the only one that reaches the real upstream: it stores no credential, exchanges the identity token of its run for a short-lived access token, runs on main only, and takes the four identifiers of the owner's rule from the secret store so that the public log of a run masks them. The Examples
  list the committed workflows: a new file in .github/workflows adds its row.

  Scenario Outline: workflow <file> pins its actions, installs without scripts and checks out without credentials
    Given the committed workflow "<file>"
    Then every action it uses is pinned by a commit SHA
    And every npm ci in it has --ignore-scripts
    And every checkout in it has persist-credentials false

    Examples:
      | file                       |
      | bands.yml                  |
      | codebase-scan.yml          |
      | codebase-scan-part.yml     |
      | codebase-scan-report.yml   |
      | bench-sandbox.yml          |
      | broker-live.yml            |
      | claude-review.yml          |
      | job-retry.yml              |
      | claude-security-review.yml |
      | claude.yml                 |
      | delivery-witness.yml       |
      | intent-delivery.yml        |
      | stage-delivery.yml         |
      | build-delivery.yml         |
      | gate.yml                   |
      | gate-push.yml              |
      | gate-run.yml               |
      | gate-lane.yml              |
      | owner-approval.yml         |
      | pipeline-after-merge.yml   |
      | preview-bundle.yml         |
      | pull-request-delivery.yml  |
      | release.yml                |
      | release-try.yml            |
      | live.yml                   |
      | oncall.yml                 |
      | watch.yml                  |

  Scenario: the native lane preserves separate runner jobs and permissions
    Given the committed workflow "gate-lane.yml"
    Then it satisfies the native lane workflow rules
    And Gate jobs reject explicit secrets and permissions

  Scenario Outline: a copy of gate-lane.yml with <fault> is refused
    Given the committed workflow "gate-lane.yml"
    Then a copy of gate-lane.yml with "<fault>" is refused by the rules of the native lane

    Examples:
      | fault                             |
      | one more input                    |
      | a number its caller may omit      |
      | a number that is a text           |
      | its work done twice               |
      | no download of what it works from |
      | no time limit                     |
      | a limit of its own                |
      | a condition on its work           |
      | no commit in what it leaves       |

  Scenario: gate-run.yml, which holds the jobs of the gate, follows the rules of the CI gate
    Given the committed workflow "gate-run.yml"
    Then it satisfies the gate workflow rules
    And Gate jobs reject explicit secrets and permissions

  Scenario: gate.yml, the pull-request entry, follows the rules of an entry of the CI gate
    Given the committed workflow "gate.yml"
    Then it satisfies the gate workflow rules

  Scenario: gate-push.yml, the push entry, follows the rules of an entry of the CI gate
    Given the committed workflow "gate-push.yml"
    Then it satisfies the gate workflow rules

  # An entry holds the call of gate-run.yml, as the default branch holds it (docs/design/journal/218.md: a pull request
  # cannot change what the gate runs by editing its copy; the call of the first time, of the copy of the judged commit,
  # is refused, and so is every other reference, repository or file), and one job per required check: a job of a called workflow reports as
  # `<caller job> / <job>`, and the ruleset of main requires gate-linux and gate-macos. A required job that is skipped
  # counts as passed, so each of the two always runs, and is green only for the word success.
  Scenario Outline: a copy of <file> <kind> is rejected: "<refusal>"
    Given the committed workflow "<file>"
    Then a copy of the entry of the gate <kind> is rejected: "<refusal>"

    Examples:
      | file          | kind                                                   | refusal                                                                                  |
      | gate.yml      | that calls another file                                | the job gate of gate.yml does not call gate-run.yml                                      |
      | gate.yml      | that calls the file of another repository              | the job gate of gate.yml does not call gate-run.yml                                      |
      | gate.yml      | that calls another file of the default branch          | the job gate of gate.yml does not call gate-run.yml                                      |
      | gate.yml      | that calls the file of the default branch              | the job gate of gate.yml does not call gate-run.yml                                      |
      | gate.yml      | that calls the file of another branch                  | the job gate of gate.yml does not call gate-run.yml                                      |
      | gate.yml      | that calls the file of one commit                      | the job gate of gate.yml does not call gate-run.yml                                      |
      | gate.yml      | that calls the file of a tag                           | the job gate of gate.yml does not call gate-run.yml                                      |
      | gate.yml      | that names the default branch by its full reference    | the job gate of gate.yml does not call gate-run.yml                                      |
      | gate.yml      | that names the repository in other capitals            | the job gate of gate.yml does not call gate-run.yml                                      |
      | gate.yml      | that gives the called file an input                    | the job gate of gate.yml gives gate-run.yml an input or a secret                         |
      | gate.yml      | that gives the called file its secrets                 | the job gate of gate.yml gives gate-run.yml an input or a secret                         |
      | gate.yml      | whose call is conditional                              | the job gate of gate.yml is conditional, waits for another job or is a matrix            |
      | gate.yml      | whose call is a matrix                                 | the job gate of gate.yml is conditional, waits for another job or is a matrix            |
      | gate.yml      | whose call holds one more right                        | the job gate of gate.yml does not hold exactly the rights of the gate and of its receipt |
      | gate.yml      | whose call may not ask for the identity token          | the job gate of gate.yml does not hold exactly the rights of the gate and of its receipt |
      | gate.yml      | whose call takes another name                          | the job gate of gate.yml has another name                                                |
      | gate.yml      | with a job of its own beside the call                  | the jobs of gate.yml are not the call of the gate and its two verdicts                   |
      | gate.yml      | without the job of one required check                  | the jobs of gate.yml are not the call of the gate and its two verdicts                   |
      | gate.yml      | whose Linux verdict is skipped with the call           | the job gate-linux of gate.yml does not always run                                       |
      | gate.yml      | whose macOS verdict runs only when the call succeeds   | the job gate-macos of gate.yml does not always run                                       |
      | gate.yml      | whose Linux verdict does not wait for the call         | the job gate-linux of gate.yml does not wait for the called gate alone                   |
      | gate.yml      | whose Linux verdict reads the macOS result             | the job gate-linux of gate.yml does not repeat its verdict of the called gate            |
      | gate.yml      | whose macOS verdict is written in the file             | the job gate-macos of gate.yml does not repeat its verdict of the called gate            |
      | gate.yml      | whose Linux verdict reads an output of the called file | the job gate-linux of gate.yml does not repeat its verdict of the called gate            |
      | gate.yml      | whose Linux verdict reads another attempt              | the job gate-linux of gate.yml does not repeat its verdict of the called gate            |
      | gate.yml      | whose Linux verdict accepts every result but failure   | the job gate-linux of gate.yml does not repeat its verdict of the called gate            |
      | gate.yml      | whose Linux verdict has a second step                  | the job gate-linux of gate.yml does not repeat its verdict of the called gate            |
      | gate.yml      | whose Linux verdict may fail unseen                    | gate.yml must not let a job or a step fail unseen                                        |
      | gate-push.yml | that calls another file                                | the job gate of gate-push.yml does not call gate-run.yml                                 |
      | gate-push.yml | that calls the file of the default branch              | the job gate of gate-push.yml does not call gate-run.yml                                 |
      | gate-push.yml | whose Linux verdict is skipped with the call           | the job gate-linux of gate-push.yml does not always run                                  |

  Scenario Outline: the <check> verdict of <file> is <outcome> when the called job ended in "<result>", whatever the other did
    Given the committed workflow "<file>"
    Then its job "<check>", given that the called job ended in "<result>", exits "<outcome>"

    Examples:
      | file          | check      | result           | outcome |
      | gate.yml      | gate-linux | success, success | red     |
      | gate.yml      | gate-linux | success          | green   |
      | gate.yml      | gate-linux | failure          | red     |
      | gate.yml      | gate-linux | cancelled        | red     |
      | gate.yml      | gate-linux | skipped          | red     |
      | gate.yml      | gate-linux |                  | red     |
      | gate.yml      | gate-macos | success          | green   |
      | gate.yml      | gate-macos | skipped          | red     |
      | gate.yml      | gate-macos |                  | red     |
      | gate-push.yml | gate-linux | success          | green   |
      | gate-push.yml | gate-macos |                  | red     |

  # The job that signs the receipt is the only one with the identity token of the run. It runs no file of the judged
  # tree: what it signs is what GitHub records of the run of this file.
  Scenario Outline: a copy of gate-run.yml <kind> is rejected: "<refusal>"
    Given the committed workflow "gate-run.yml"
    Then a copy of the jobs of the gate <kind> is rejected: "<refusal>"

    Examples:
      | kind                                                                          | refusal                                                                                                       |
      | that takes an input from its caller                                           | gate-run.yml takes something from its caller, or gives it something                                           |
      | that takes a secret from its caller                                           | gate-run.yml takes something from its caller, or gives it something                                           |
      | that is also triggered by pull_request                                        | gate-run.yml is triggered by workflow_call alone                                                              |
      | that gives its caller an output                                               | gate-run.yml takes something from its caller, or gives it something                                           |
      | whose refusal of a dispatch reads an input                                    | gate-run.yml reads an input                                                                                   |
      | without the job that signs the receipt                                        | the jobs of gate-run.yml are not the jobs of the gate and the job that signs its receipt                 |
      | where a job that judges may ask for the identity token                        | the identity token of the run is named outside the permissions of the job sign                                |
      | where every job may ask for the identity token                                | the permissions of gate-run.yml are not contents: read and actions: read                                      |
      | whose signing job holds one more right                                        | the job sign does not hold exactly the identity token of the run and the right to record an attestation       |
      | whose signing job needs one verdict job only                                  | the job sign does not need the two verdict jobs                                                               |
      | whose signing job runs only when the verdicts are green                       | the job sign does not run for every run that is not cancelled                                                 |
      | whose signing job checks out the judged tree                                  | the job sign has other steps than the writing of the receipt, its attestation and the report of its failure   |
      | whose signing job downloads an artifact                                       | the job sign has other steps than the writing of the receipt, its attestation and the report of its failure   |
      | whose receipt is written from a result written in the file                    | the receipt is not written from the results of the two verdict jobs and the head and base of the pull request |
      | whose receipt reads the result of the plan job                                | the receipt is not written from the results of the two verdict jobs and the head and base of the pull request |
      | whose receipt is written by a file of the judged tree                         | the receipt is not written by the script of the job sign                                                      |
      | whose receipt is attested by an action named by a tag                         | the receipt is not attested by the pinned action                                                              |
      | whose attestation has another subject                                         | the attestation is not that of the receipt, as subject and as predicate, under its type                       |
      | whose attestation has another type                                            | the attestation is not that of the receipt, as subject and as predicate, under its type                       |
      | whose attestation is conditional                                              | a step of the job sign is an action it does not name, or has a condition                                      |
      | whose signing job may fail unseen                                             | gate-run.yml must not let a job or a step fail unseen                                                         |
      | whose receipt may fail to be written unseen                                   | gate-run.yml must not let a job or a step fail unseen                                                         |
      | whose attestation may fail unseen by an expression                            | gate-run.yml must not let a job or a step fail unseen                                                         |
      | whose attestation may fail, and nothing reports it                            | the job sign has other steps than the writing of the receipt, its attestation and the report of its failure   |
      | whose attestation has a time limit of its own                                 | the attestation is named attest and bounded to five minutes of its own exactly while its failure is isolated  |
      | whose attestation is named attest                                             | the attestation is named attest and bounded to five minutes of its own exactly while its failure is isolated  |
      | whose signing job has no time limit                                           | the job sign is not bounded to ten minutes                                                                    |
      | whose signing job waits an hour                                               | the job sign is not bounded to ten minutes                                                                    |
      | with the report of a failed attestation after it                              | the job sign has other steps than the writing of the receipt, its attestation and the report of its failure   |
      | with a step after the attestation                                             | the job sign has other steps than the writing of the receipt, its attestation and the report of its failure   |
      | in the form that isolates its attestation, without a time limit of its own    | the attestation is named attest and bounded to five minutes of its own exactly while its failure is isolated  |
      | in the form that isolates its attestation, whose report is conditional        | a step of the job sign is an action it does not name, or has a condition                                      |
      | in the form that isolates its attestation, whose report reads another outcome | the job sign does not report an attestation that failed                                                       |
      | in the form that isolates its attestation, whose report fails the job         | the job sign does not report an attestation that failed                                                       |
      | in the form that isolates its attestation, with a step after the report       | the job sign has other steps than the writing of the receipt, its attestation and the report of its failure   |

  # The receipt is required (the third time of three, docs/design/journal/259.md): the step that attests is no longer
  # isolated, and a run without a receipt is red at the job sign. The form of the first two times, where the receipt
  # was observed and the verdict of the gate did not depend on the signing service, is still read by the same rule,
  # paired with a resolver that only observes (features/descriptive/gate-receipt.feature holds the pair): the step
  # that attests may fail without failing the job, and the step after it says so on the run, every outcome but success
  # a warning, the step itself never failing.
  Scenario Outline: in the form that isolates its attestation, the job sign, after an attestation whose outcome is "<outcome>", stays green and prints "<printed>"
    Given the committed workflow "gate-run.yml"
    Then in the form that isolates its attestation, the step of its job sign that reports it, given the outcome "<outcome>", exits 0 and prints "<printed>"

    Examples:
      | outcome   | printed                                                                                                                                                            |
      | success   |                                                                                                                                                                    |
      | failure   | ::warning title=Gate receipt::the receipt of this run was not attested (outcome: failure); observed, not required: the verdict of the gate does not depend on it   |
      | cancelled | ::warning title=Gate receipt::the receipt of this run was not attested (outcome: cancelled); observed, not required: the verdict of the gate does not depend on it |
      | skipped   | ::warning title=Gate receipt::the receipt of this run was not attested (outcome: skipped); observed, not required: the verdict of the gate does not depend on it   |
      |           | ::warning title=Gate receipt::the receipt of this run was not attested (outcome: none); observed, not required: the verdict of the gate does not depend on it      |

  Scenario: gate-run.yml in the form of the first two times, where a failed attestation is isolated and reported, keeps every other rule of the gate
    Given the committed workflow "gate-run.yml"
    Then the jobs of the gate still satisfy the gate rules once the attestation is isolated

  Scenario: broker-live.yml stores no credential, asks for the identity token of its run, keeps it to main, and names nothing the log would print
    Given the committed workflow "broker-live.yml"
    Then it satisfies the live workflow rules

  Scenario: the workflows that exchange an identity token at Anthropic, and the identifiers each names, are a closed table
    The live test of the broker calls the API directly, under its own rule: a subscription token pays for Claude Code
    alone. Every model job is paid by the subscription (journal §420). No other workflow names an identifier of a rule,
    asks the runner for the token itself or calls the exchange.
    Then the workflows that exchange an identity token at Anthropic name exactly these identifiers:
      | broker-live.yml            | ANTHROPIC_FEDERATION_RULE_ID ANTHROPIC_ORGANIZATION_ID ANTHROPIC_SERVICE_ACCOUNT_ID ANTHROPIC_WORKSPACE_ID                   |

  Scenario: the workflows that may ask GitHub for an identity token are a closed list
    The broker needs it for its rule, and the Claude review for the receipt it signs in a job without a model. No model
    job asks for it (journal §420).
    The three of the gate name it for the receipt of a run: each entry gives it to the one job that calls gate-run.yml,
    and gate-run.yml gives it to its job sign alone, which runs no file of the judged tree. The certificate it obtains
    names gate-run.yml and the reference it was called at; it exchanges nothing at Anthropic.
    Then the workflows that ask for the identity token of a run are exactly:
      | broker-live.yml            |
      | claude-review.yml          |
      | gate.yml                   |
      | gate-push.yml              |
      | gate-run.yml               |

  Scenario Outline: a line that exchanges an identity token or names the rule is seen: <line>
    Then a line that exchanges an identity token or names the rule is seen: <line>

    Examples:
      | line                                              |
      | curl $ACTIONS_ID_TOKEN_REQUEST_URL                |
      | RULE: ${{ secrets.ANTHROPIC_FEDERATION_RULE_ID }} |
      | ORG: ${{ secrets.ANTHROPIC_ORGANIZATION_ID }}     |
      | ACCOUNT: ${{ vars.ANTHROPIC_SERVICE_ACCOUNT_ID }} |
      | SPACE: ${{ secrets.ANTHROPIC_WORKSPACE_ID }}      |
      | RULE: ${{ secrets.CLAUDE_REVIEW_FEDERATION_RULE_ID }} |
      | anthropic_workspace_id: ${{ vars.ANYTHING_WORKSPACE_ID }} |
      | curl https://api.anthropic.com/v1/oauth/token     |

  Scenario Outline: a line that does neither is not seen: <line>
    Then a line that does neither is not seen: <line>

    Examples:
      | line                                                          |
      | id-token: write                                               |
      | claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }} |
      | curl https://api.anthropic.com/v1/messages                    |

  Scenario Outline: a live workflow <kind> is rejected
    Given the committed workflow "broker-live.yml"
    Then a live workflow <kind> is rejected

    Examples:
      | kind                                               |
      | triggered by pull_request                          |
      | pushed from another branch                         |
      | with an environment                                |
      | without its main-only condition                    |
      | with broader permissions                           |
      | with one more permission                           |
      | with a stored secret                               |
      | with an identifier read from a repository variable |
      | with an identifier written into a command          |
      | with another context in an expression              |
      | with an identifier named twice                     |
      | with a traced run line                             |

  Scenario: a workflow with an unpinned action is rejected
    Given the committed workflow "gate-run.yml"
    Then a workflow with an unpinned action is rejected

  Scenario: a workflow with an npm ci without --ignore-scripts is rejected
    Given the committed workflow "gate-run.yml"
    Then a workflow with an npm ci without --ignore-scripts is rejected

  Scenario: a workflow with a checkout that keeps its credentials is rejected
    Given the committed workflow "gate-run.yml"
    Then a workflow with a checkout that keeps its credentials is rejected

  Scenario Outline: a copy of <file> whose job calls <called> is rejected
    A job calls a workflow of a list closed by file: the jobs of the gate from the two entries and from them alone; the
    lane, of the same commit, from those jobs and from them alone.
    Given the committed workflow "<file>"
    Then a copy of the workflow whose job calls "<called>" is rejected

    Examples:
      | file          | called                                                     |
      | gate.yml      | ./.github/workflows/other.yml                              |
      | gate.yml      | cdeust/architect-os/.github/workflows/gate-run.yml@main    |
      | gate.yml      | ./.github/workflows/gate-lane.yml                          |
      | gate.yml      | cdeust/architect-os/.github/workflows/gate-run.yml@feat/x  |
      | gate.yml      | someone/else/.github/workflows/gate-run.yml@main           |
      | gate-push.yml | cdeust/architect-os/.github/workflows/gate-run.yml@main    |
      | gate-push.yml | ./.github/workflows/gate-lane.yml                          |
      | gate-run.yml  | ./.github/workflows/other.yml                              |
      | gate-run.yml  | ./.github/workflows/gate-run.yml                           |
      | gate-run.yml  | cdeust/architect-os/.github/workflows/gate-run.yml@main    |
      | gate-run.yml  | cdeust/architect-os/.github/workflows/gate-lane.yml@feat/x |

  Scenario Outline: the divisions of <workflow> are those its own jobs derive, and its judge derives the plan again
    Given the committed workflow "<workflow>"
    Then a gate workflow that starts or judges lanes outside the plan it derives is rejected

    Examples:
      | workflow     |
      | gate-run.yml |

  Scenario Outline: the Linux verdict is <outcome> at its admission when every job before it succeeded but for "<others>"
    The units alone may be skipped, and only when the job that cuts them announced none.
    Given the committed workflow "gate-run.yml"
    Then its Linux admission step, every job before the judge ending in success but for "<others>", exits "<outcome>"

    Examples:
      | others                                                                                         | outcome |
      |                                                                                                | green   |
      | UNIT_RESULT=skipped, UNITS=[]                                                                  | green   |
      | UNIT_RESULT=skipped                                                                            | red     |
      | UNIT_RESULT=skipped, UNITS=                                                                    | red     |
      | UNIT_RESULT=failure                                                                            | red     |
      | UNIT_RESULT=cancelled, UNITS=[]                                                                | red     |
      | UNIT_RESULT=                                                                                   | red     |
      | PLAN_RESULT=failure                                                                            | red     |
      | PLAN_RESULT=cancelled, CUCUMBER_RESULT=skipped, FIRST_RESULT=skipped, EVIDENCE_RESULT=skipped, LANES_RESULT=skipped, UNITS_RESULT=skipped, UNIT_RESULT=skipped, UNITS= | red |
      | CUCUMBER_RESULT=failure                                                                        | red     |
      | FIRST_RESULT=failure                                                                           | red     |
      | EVIDENCE_RESULT=cancelled                                                                      | red     |
      | LANES_RESULT=failure                                                                           | red     |
      | LANES_RESULT=skipped                                                                           | red     |
      | UNITS_RESULT=failure                                                                           | red     |
      | UNITS_RESULT=                                                                                  | red     |

  Scenario: every job of every workflow file runs on an image named with its version
    The files are found in their directory: a new workflow needs no row here to be judged.
    Then every job of every workflow file runs on an image named with its version
    And a new workflow file whose job runs on ubuntu-latest is refused by its name

  Scenario: an include of a matrix that sets no runner adds no label
    Given the committed workflow "bench-sandbox.yml"
    Then a copy of the workflow whose matrix includes a key that is not its runner is accepted

  Scenario Outline: a workflow whose job runs <kind> is rejected
    A label such as ubuntu-latest moves to another image without a commit of this repository, and what a job finds
    installed moves with it (docs/infrastructure.md, "Bubblewrap before the scrub").
    Given the committed workflow "<file>"
    Then a copy of the workflow whose job runs <kind> is rejected

    Examples:
      | file                     | kind                                            |
      | gate.yml                 | on ubuntu-latest                                |
      | claude.yml               | on ubuntu-latest                                |
      | pipeline-after-merge.yml | on ubuntu-latest                                |
      | gate.yml                 | on macos-latest                                 |
      | gate.yml                 | on an image this repository does not name       |
      | gate.yml                 | on a label taken from an input                  |
      | gate.yml                 | on a list of labels                             |
      | gate.yml                 | without a runner                                |
      | gate-run.yml             | on ubuntu-latest                                |
      | gate-run.yml             | on macos-latest                                 |
      | bench-sandbox.yml        | with a floating label in its matrix             |
      | bench-sandbox.yml        | with a label added by the include of its matrix |

  Scenario: a gate workflow triggered by pull_request_target is rejected
    Given the committed workflow "gate.yml"
    Then a gate workflow triggered by pull_request_target is rejected

  Scenario: a gate workflow that uses a secret is rejected
    Given the committed workflow "gate-run.yml"
    Then a gate workflow that uses a secret is rejected

  Scenario: a gate workflow with a cache is rejected
    Given the committed workflow "gate-run.yml"
    Then a gate workflow with a cache is rejected

  Scenario Outline: a copy of <file> with broader permissions is rejected
    Given the committed workflow "<file>"
    Then a gate workflow with broader permissions is rejected

    Examples:
      | file          |
      | gate.yml      |
      | gate-push.yml |
      | gate-run.yml  |

  Scenario Outline: a copy of <file> that names a secret is rejected
    Given the committed workflow "<file>"
    Then a copy of the entry of the gate that names a secret is rejected: "<file> must not use a secret"

    Examples:
      | file          |
      | gate.yml      |
      | gate-push.yml |

  Scenario Outline: a push entry of the gate <kind> is rejected
    Given the committed workflow "gate-push.yml"
    Then a push entry of the gate <kind> is rejected

    Examples:
      | kind                                       |
      | triggered by pull_request too              |
      | triggered by pull_request_target           |
      | dispatched without the commit it judges    |
      | dispatched with the commit optional        |
      | dispatched with a second input             |
      | dispatched no more                         |
      | pushed from every branch                   |
      | pushed from another branch                 |
      | without the trial branches of the delivery |
      | without main                               |

  # The resolver merges with GITHUB_TOKEN, which starts no push run; it dispatches gate-push.yml on main with the merge
  # commit (pipeline-after-merge.yml, job test). GitHub gives a dispatched run the head of main when it starts, so each
  # job of the gate refuses unless that head is the commit named: a green check is never given to another commit.
  # The jobs are those of gate-run.yml, which reads the commit named from the event of the run.
  Scenario Outline: a copy of <file> <kind> is rejected
    Given the committed workflow "<file>"
    Then a copy of the gate <kind> is rejected

    Examples:
      | file         | kind                                                     |
      | gate-run.yml | without the refusal of a dispatch in one job             |
      | gate-run.yml | whose refusal of a dispatch does not compare the commit  |
      | gate-run.yml | whose refusal of a dispatch accepts another branch       |
      | gate-run.yml | whose refusal of a dispatch is skipped                   |
      | gate-run.yml | whose refusal of a dispatch reads another input          |

  Scenario Outline: the refusal of a dispatch of the jobs gate-push.yml calls, for <event> on <ref> naming <named> while the head is <head>, ends <outcome>
    Given the committed workflow "gate-run.yml"
    Then its refusal of a dispatch, for the event "<event>" on "<ref>" naming "<named>" at "<head>", ends "<outcome>"

    Examples:
      | event             | ref                   | named | head  | outcome |
      | workflow_dispatch | refs/heads/main       | HEAD  | HEAD  | green   |
      | workflow_dispatch | refs/heads/main       | other | HEAD  | red     |
      | workflow_dispatch | refs/heads/main       | other | other | red     |
      | workflow_dispatch | refs/heads/feat/x     | HEAD  | HEAD  | red     |
      | workflow_dispatch | refs/heads/main       |       | HEAD  | red     |
      | push              | refs/heads/main       |       | HEAD  | green   |
      | pull_request      | refs/pull/7/merge     |       | HEAD  | green   |

  # What the programs of the merge chain decide on each answer of GitHub, and every wait and failure they can raise, is
  # judged by tools/workflow-programs/features; when each job runs, by verdict-check.feature (journal §407).
  Scenario: the jobs test and close-issues of pipeline-after-merge.yml follow the merge, on what it wrote
    Given the committed workflow "pipeline-after-merge.yml"
    Then its jobs after the merge run on what the merge wrote, and on nothing else

  # The merge rule of main: the gate green and the Claude verdict of the exact head. The verdict is read from the review
  # run of the default branch's file (its path, the event workflow_run, the branch main, a title that names the head),
  # in the step its publisher ended in success: no comment, whoever writes it, is a verdict (journal §201). No Codex
  # verdict is read: Codex binds no approval to a commit (docs/infrastructure.md, "The Codex verdict").
  Scenario Outline: the chain of pipeline-after-merge.yml holds the merge, and posts <posts>, when <situation>
    Given the committed workflow "pipeline-after-merge.yml"
    When its chain meets a pull request where "<situation>"
    Then the resolver waits with the notice "<notice>"
    And the chain posts "<posts>" and merges nothing

    Examples:
      | situation                                                                       | notice                                               | posts   |
      | Claude blocks this head                                                         | merge held: Claude review verdict is block           | failure |
      | Claude approved this head, then blocks it in a later review                     | merge held: Claude review verdict is block           | failure |
      | Claude approves in a run of an older head                                       | merge held: no Claude review ran on this head        | nothing |
      | a run of the review file started by a pull request event approves this head     | merge held: no Claude review ran on this head        | nothing |
      | a run of the review file on another branch approves this head                   | merge held: no Claude review ran on this head        | nothing |
      | a run of another workflow file with the title of a review approves this head    | merge held: no Claude review ran on this head        | nothing |
      | a review run of this head ends both steps of the verdict in success             | merge held: Claude has given no verdict on this head | nothing |
      | the review of this head published no verdict                                    | merge held: Claude has given no verdict on this head | nothing |
      | another job of the review run of this head ends the step of approval in success | merge held: Claude has given no verdict on this head | nothing |

  # The approval of the code owner, which the ruleset of main requires (docs/design/journal/404.md). The chain reads it
  # before it asks for the merge, so that a missing one is a wait, and the notice of a later one wakes it again. The
  # check of the verdict states the gate and the review: its success is posted while the merge waits (journal §407).
  Scenario Outline: the chain of pipeline-after-merge.yml waits for the approval of the owner when <situation>
    Given the committed workflow "pipeline-after-merge.yml"
    When its chain meets a pull request where "<situation>"
    Then the resolver waits with the notice "<notice>"
    And the chain posts "success" and merges nothing

    Examples:
      | situation                                            | notice                                           |
      | nobody reviewed on GitHub                            | merge held: the owner has not approved this head |
      | the owner approved an older head                     | merge held: the owner has not approved this head |
      | the approval of the owner was dismissed              | merge held: the owner has not approved this head |
      | the owner approved this head, then asked for changes | merge held: the owner has not approved this head |
      | the owner asked for changes after a hundred reviews  | merge held: the owner has not approved this head |
      | the owner only commented on this head                | merge held: the owner has not approved this head |
      | another account approved this head                   | merge held: the owner has not approved this head |
      | a bot under the name of the owner approved this head | merge held: the owner has not approved this head |
      | a deleted account approved this head                 | merge held: the owner has not approved this head |
      | the owner opened it                                  | merge held: the owner cannot approve their own pull request, open it with pull-request-delivery.yml |

  Scenario Outline: the chain of pipeline-after-merge.yml merges with the head pinned when <situation>, and asks for the test of the merge commit
    Given the committed workflow "pipeline-after-merge.yml"
    When its chain meets a pull request where "<situation>"
    Then the chain merges with the head it checked pinned, and asks for the test of the merge commit

    Examples:
      | situation                                                       |
      | Claude approves this head                                       |
      | the owner approved an older head, then this one, then commented |
      | the delivery App opened it, and the owner approved this head    |

  # What wakes the resolver (docs/design/journal/209.md). GitHub gives a run of a file that has a `run-name` that
  # text as its name: a review run is named by its title, never `PR Review`. The condition of the job and the reader
  # of the source run tell a review run by the event that started it; its file, its branch and its title are then
  # checked on the run read again by its number. Every completed review run wakes it, whatever it ended in: a block counts
  # once its step is marked, so a review that blocks and then fails must wake the run that posts it (journal §407).
  Scenario Outline: the job resolve of pipeline-after-merge.yml, on <run>, runs: <runs>
    Given the committed workflow "pipeline-after-merge.yml"
    Then its job resolve, on <run>, runs: "<runs>"

    Examples:
      | run                                                 | runs  |
      | a successful run of the gate on a pull request      | true  |
      | a successful run of the review, named by its title  | true  |
      | a failed run of the gate on a pull request          | false |
      | a failed run of the review, named by its title      | true  |
      | a cancelled run of the review, named by its title   | true  |
      | a successful run started by a push                  | false |
      | a notice of the owner's approval                    | true  |
      | a notice skipped, of a review that approves nothing | false |

  Scenario: no condition of pipeline-after-merge.yml reads the name or the title of a run
    Given the committed workflow "pipeline-after-merge.yml"
    Then no condition of its jobs reads the name or the title of a run

  Scenario Outline: a copy of pipeline-after-merge.yml whose job resolve <kind> is rejected
    Given the committed workflow "pipeline-after-merge.yml"
    Then a copy of pipeline-after-merge.yml whose job resolve <kind> is refused by the rule of the names

    Examples:
      | kind                            |
      | tells a review run by its name  |
      | tells a review run by its title |

  Scenario: a copy of pipeline-after-merge.yml that tells a review run by its name skips every review
    Given the committed workflow "pipeline-after-merge.yml"
    Then a copy of pipeline-after-merge.yml whose job resolve tells a review run by its name skips it

  # A merge made with GITHUB_TOKEN starts no push run: the resolver asks for the test of the merge commit unless a run
  # of the push entry, pushed or dispatched, already judges it; the job test dispatches gate-push.yml on main.
  Scenario Outline: the chain of pipeline-after-merge.yml meets <situation>, and asks for its test: <wanted>
    Given the committed workflow "pipeline-after-merge.yml"
    When its chain meets a pull request where "<situation>"
    Then the chain of the merged pull request asks for the test of its commit: "<wanted>"

    Examples:
      | situation                                                           | wanted |
      | a merged pull request whose commit no gate run judged               | true   |
      | a merged pull request whose commit a dispatched gate run judged     | false  |
      | a merged pull request whose commit a pushed gate run judged         | false  |
      | a merged pull request whose commit a pushed gate run judged red     | false  |
      | a merged pull request whose only dispatched gate run failed         | true   |
      | a merged pull request whose dispatched gate run is in progress      | false  |
      | a merged pull request whose commit only a run of another file judged | true  |

  Scenario: the job test of pipeline-after-merge.yml dispatches the push entry of the gate on the merge commit
    Given the committed workflow "pipeline-after-merge.yml"
    Then its job test dispatches the push entry of the gate on the merge commit, with no other permission

  Scenario Outline: a copy of pipeline-after-merge.yml <kind> is rejected
    Given the committed workflow "pipeline-after-merge.yml"
    Then a copy of pipeline-after-merge.yml <kind> is rejected

    Examples:
      | kind                                        |
      | without the job test                        |
      | whose test runs whatever the resolver wrote |
      | whose test dispatches the pull-request entry |
      | whose test dispatches another branch        |
      | whose test can write the contents           |
      | whose test takes the commit unchecked       |

  Scenario: the reviewer of claude-review.yml returns its verdict, and the job that publishes ends with the steps of the verdict
    Given the committed workflow "claude-review.yml"
    Then its reviewer returns the verdict, and the job that publishes ends with the two steps of the verdict

  Scenario Outline: a claude-review.yml <kind> is rejected
    Given the committed workflow "claude-review.yml"
    Then a review workflow <kind> is rejected by the rule of the verdict

    Examples:
      | kind                                                     |
      | whose step of approval runs whatever the publisher wrote |
      | whose step of approval reads the answer of the reviewer  |
      | with a step after the steps of the verdict               |
      | whose reviewer is given the comment tool                 |
      | whose prompt asks for a verdict in a comment             |

  Scenario Outline: every hosted package job admits its own project commands in <file>
    Given the committed workflow "<file>"
    Then each hosted package job provisions its root before setup and admits its project commands

    Examples:
      | file              |
      | gate.yml          |
      | gate-push.yml     |
      | gate-run.yml      |
      | gate-lane.yml     |
      | broker-live.yml   |
      | bands.yml         |
      | codebase-scan.yml |
      | codebase-scan-part.yml |
      | codebase-scan-report.yml |
      | release.yml       |
      | release-try.yml   |
      | live.yml          |
      | oncall.yml        |
      | watch.yml         |
      | bench-sandbox.yml |
      | stage-delivery.yml |
      | build-delivery.yml |

  Scenario Outline: <file> builds before each Stryker run, since the configuration of Stryker loads helpers from the build
    Given the committed workflow "<file>"
    Then each Stryker run of the workflow follows a build in its job
    And a copy of the workflow without the build before Stryker is refused

    Examples:
      | file              |
      | gate-lane.yml     |

  Scenario Outline: the independent advisory runner refuses <fault>
    Given the committed workflow "watch.yml"
    Then a copy with "<fault>" is refused by hosted admission policy

    Examples:
      | fault                   |
      | a late marker           |
      | a bare audit            |
      | a raised severity       |
      | a bare audit interpreter |
      | a cached setup          |
      | a bare operational Node |
      | an unguarded npx        |

  Scenario Outline: every job of <file> that runs the gate points its destination first at the first parent of its head, the reference of gate.json from env
    Given the committed workflow "<file>"
    Then every job that runs the gate points the destination of gate.json before it
    And a copy of the workflow without-the-fetch is refused
    And a copy of the workflow with-the-fetch-after-the-gate is refused
    And a copy of the workflow with-the-branch-written-into-the-command is refused
    And a copy of the workflow with-another-branch is refused
    And a copy of the workflow with-the-live-branch-fetched is refused

    Examples:
      | file          |
      | gate-run.yml  |
      | gate-lane.yml |

  Scenario: Linux host installers run before each real server probe
    Then the Linux package jobs use their shared host installer

  Scenario: A disabled installer with trailing whitespace fails the host package contract
    Then a disabled package installer with trailing whitespace is rejected

  Scenario Outline: The host requests postgresql-common before using its package-managed PGDG key
    What reads the network is stopped after 240 seconds without an end, and asked three times in all: an archive that
    stopped answering held a job of the gate for 360 minutes (run 51032414070). `silent-2` answers the third time.

    Then the <mode> package install with <failure> failure uses only its required archives

    Examples:
      | mode  | failure        |
      | gate  | none           |
      | bench | none           |
      | gate  | ubuntu-update  |
      | gate  | ubuntu-install |
      | gate  | pgdg-update    |
      | gate  | pgdg-install   |
      | gate  | silent-1       |
      | gate  | silent-2       |
      | bench | silent-3       |
