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
      | bench-sandbox.yml          |
      | broker-live.yml            |
      | claude-review.yml          |
      | claude-review-retry.yml    |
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
      | mutation-full.yml          |
      | owner-approval.yml         |
      | pipeline-after-merge.yml   |
      | preview-bundle.yml         |
      | pull-request-delivery.yml  |
      | watch.yml                |

  Scenario: the native lane preserves separate runner jobs and permissions
    Given the committed workflow "gate-lane.yml"
    Then it satisfies the native lane workflow rules
    And Gate jobs reject explicit secrets and permissions

  Scenario Outline: a copy of gate-lane.yml with <fault> is refused
    Given the committed workflow "gate-lane.yml"
    Then a copy of gate-lane.yml with "<fault>" is refused by the rules of the native lane

    Examples:
      | fault                              |
      | a scope that defaults to full      |
      | a scope its caller must give       |
      | no scope                           |
      | a mutation producer under no scope |
      | a replay under no scope            |
      | a download under the scope full    |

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
      | file          | kind                                                 | refusal                                                                              |
      | gate.yml      | that calls another file                              | the job gate of gate.yml does not call gate-run.yml                                  |
      | gate.yml      | that calls the file of another repository            | the job gate of gate.yml does not call gate-run.yml                                  |
      | gate.yml      | that calls another file of the default branch        | the job gate of gate.yml does not call gate-run.yml                                  |
      | gate.yml      | that calls the copy of the commit it judges          | the job gate of gate.yml does not call gate-run.yml                                  |
      | gate.yml      | that calls the file of another branch                | the job gate of gate.yml does not call gate-run.yml                                  |
      | gate.yml      | that calls the file of one commit                    | the job gate of gate.yml does not call gate-run.yml                                  |
      | gate.yml      | that calls the file of a tag                         | the job gate of gate.yml does not call gate-run.yml                                  |
      | gate.yml      | that names the default branch by its full reference  | the job gate of gate.yml does not call gate-run.yml                                  |
      | gate.yml      | that names the repository in other capitals          | the job gate of gate.yml does not call gate-run.yml                                  |
      | gate.yml      | that gives the called file an input                  | the job gate of gate.yml gives gate-run.yml an input or a secret                     |
      | gate.yml      | that gives the called file its secrets               | the job gate of gate.yml gives gate-run.yml an input or a secret                     |
      | gate.yml      | whose call is conditional                            | the job gate of gate.yml is conditional, waits for another job or is a matrix        |
      | gate.yml      | whose call is a matrix                               | the job gate of gate.yml is conditional, waits for another job or is a matrix        |
      | gate.yml      | whose call holds one more right                      | the job gate of gate.yml does not hold exactly the rights of the gate and of its receipt |
      | gate.yml      | whose call may not ask for the identity token        | the job gate of gate.yml does not hold exactly the rights of the gate and of its receipt |
      | gate.yml      | whose call takes another name                        | the job gate of gate.yml has another name                                            |
      | gate.yml      | with a job of its own beside the call                | the jobs of gate.yml are not the call of the gate and its two verdicts               |
      | gate.yml      | without the job of one required check                | the jobs of gate.yml are not the call of the gate and its two verdicts               |
      | gate.yml      | whose Linux verdict is skipped with the call         | the job gate-linux of gate.yml does not always run                                   |
      | gate.yml      | whose macOS verdict runs only when the call succeeds | the job gate-macos of gate.yml does not always run                                   |
      | gate.yml      | whose Linux verdict does not wait for the call       | the job gate-linux of gate.yml does not wait for the called gate alone               |
      | gate.yml      | whose Linux verdict reads the macOS result           | the job gate-linux of gate.yml does not repeat the linux verdict of the called gate  |
      | gate.yml      | whose macOS verdict is written in the file           | the job gate-macos of gate.yml does not repeat the macos verdict of the called gate  |
      | gate.yml      | whose Linux verdict accepts every result but failure | the job gate-linux of gate.yml does not repeat the linux verdict of the called gate  |
      | gate.yml      | whose Linux verdict has a second step                | the job gate-linux of gate.yml does not repeat the linux verdict of the called gate  |
      | gate.yml      | whose Linux verdict may fail unseen                  | gate.yml must not let a job or a step fail unseen                                    |
      | gate-push.yml | that calls another file                              | the job gate of gate-push.yml does not call gate-run.yml                             |
      | gate-push.yml | that calls the copy of the commit it judges          | the job gate of gate-push.yml does not call gate-run.yml                             |
      | gate-push.yml | whose Linux verdict is skipped with the call         | the job gate-linux of gate-push.yml does not always run                              |

  Scenario Outline: the <check> verdict of <file> is <outcome> when the called gate says "<result>"
    Given the committed workflow "<file>"
    Then its job "<check>", given the result "<result>" of the called gate, exits "<outcome>"

    Examples:
      | file          | check      | result    | outcome |
      | gate.yml      | gate-linux | success   | green   |
      | gate.yml      | gate-linux | failure   | red     |
      | gate.yml      | gate-linux | cancelled | red     |
      | gate.yml      | gate-linux | skipped   | red     |
      | gate.yml      | gate-linux |           | red     |
      | gate.yml      | gate-macos | success   | green   |
      | gate.yml      | gate-macos | skipped   | red     |
      | gate.yml      | gate-macos |           | red     |
      | gate-push.yml | gate-linux | success   | green   |
      | gate-push.yml | gate-macos |           | red     |

  # The job that signs the receipt is the only one with the identity token of the run. It runs no file of the judged
  # tree: what it signs is what GitHub records of the run of this file.
  Scenario Outline: a copy of gate-run.yml <kind> is rejected: "<refusal>"
    Given the committed workflow "gate-run.yml"
    Then a copy of the jobs of the gate <kind> is rejected: "<refusal>"

    Examples:
      | kind                                                                          | refusal                                                                                                       |
      | that takes an input from its caller                                           | gate-run.yml takes an input or a secret from its caller                                                       |
      | that takes a secret from its caller                                           | gate-run.yml takes an input or a secret from its caller                                                       |
      | that is also triggered by pull_request                                        | gate-run.yml is triggered by workflow_call alone                                                              |
      | that gives its caller a result written in the file                            | gate-run.yml does not give its caller the results of its two verdict jobs                                     |
      | that gives its caller the result of another job                               | gate-run.yml does not give its caller the results of its two verdict jobs                                     |
      | whose refusal of a dispatch reads an input                                    | gate-run.yml reads an input                                                                                   |
      | without the job that signs the receipt                                        | the jobs of gate-run.yml are not the five jobs of the gate and the job that signs its receipt                 |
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
    The broker has its rule; the two reviews share another, which accepts their two files on the default branch alone
    (journal §185, §5); the @claude bot has a third, which accepts claude.yml there for a comment or an issue
    (journal §211). Spec verifies a fourth rule in its own job (§350). The organization is the same. No other workflow names an identifier of a rule, asks the
    runner for the token itself or calls the exchange.
    Then the workflows that exchange an identity token at Anthropic name exactly these identifiers:
      | broker-live.yml            | ANTHROPIC_FEDERATION_RULE_ID ANTHROPIC_ORGANIZATION_ID ANTHROPIC_SERVICE_ACCOUNT_ID ANTHROPIC_WORKSPACE_ID                   |
      | claude-review.yml          | ANTHROPIC_ORGANIZATION_ID CLAUDE_REVIEW_FEDERATION_RULE_ID CLAUDE_REVIEW_SERVICE_ACCOUNT_ID CLAUDE_REVIEW_WORKSPACE_ID |
      | claude-security-review.yml | ANTHROPIC_ORGANIZATION_ID CLAUDE_REVIEW_FEDERATION_RULE_ID CLAUDE_REVIEW_SERVICE_ACCOUNT_ID CLAUDE_REVIEW_WORKSPACE_ID |
      | claude.yml                 | ANTHROPIC_ORGANIZATION_ID CLAUDE_BOT_FEDERATION_RULE_ID CLAUDE_BOT_SERVICE_ACCOUNT_ID CLAUDE_BOT_WORKSPACE_ID |
      | loop-stage.yml             | ANTHROPIC_ORGANIZATION_ID CLAUDE_SPEC_FEDERATION_RULE_ID CLAUDE_SPEC_SERVICE_ACCOUNT_ID CLAUDE_SPEC_WORKSPACE_ID |

  Scenario: the workflows that may ask GitHub for an identity token are a closed list
    The two reviews need the token for the model, under their rule, and the @claude bot under its own (journal §211):
    each action is given the token of its job, so none exchanges the identity token for a token of the Claude app.
    What keeps the token of one file from the rule of another is the workflow_ref claim the owner pinned on each.
    The three of the gate name it for the receipt of a run: each entry gives it to the one job that calls gate-run.yml,
    and gate-run.yml gives it to its job sign alone, which runs no file of the judged tree. The certificate it obtains
    names gate-run.yml and the reference it was called at; it exchanges nothing at Anthropic.
    Then the workflows that ask for the identity token of a run are exactly:
      | broker-live.yml            |
      | claude-review.yml          |
      | claude-security-review.yml |
      | claude.yml                 |
      | gate.yml                   |
      | gate-push.yml              |
      | gate-run.yml               |
      | loop-stage.yml             |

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
    A job calls a workflow of a list closed by file: the jobs of the gate, as the default branch holds them, from the
    two entries and from them alone; the lane, of the same commit, from those jobs and from them alone.
    Given the committed workflow "<file>"
    Then a copy of the workflow whose job calls "<called>" is rejected

    Examples:
      | file          | called                                                     |
      | gate.yml      | ./.github/workflows/other.yml                              |
      | gate.yml      | ./.github/workflows/gate-run.yml                           |
      | gate.yml      | ./.github/workflows/gate-lane.yml                          |
      | gate.yml      | cdeust/architect-os/.github/workflows/gate-run.yml@feat/x  |
      | gate.yml      | someone/else/.github/workflows/gate-run.yml@main           |
      | gate-push.yml | ./.github/workflows/gate-run.yml                           |
      | gate-push.yml | ./.github/workflows/gate-lane.yml                          |
      | gate-run.yml  | ./.github/workflows/other.yml                              |
      | gate-run.yml  | ./.github/workflows/gate-run.yml                           |
      | gate-run.yml  | cdeust/architect-os/.github/workflows/gate-run.yml@main    |
      | gate-run.yml  | cdeust/architect-os/.github/workflows/gate-lane.yml@feat/x |

  Scenario Outline: the lanes of <workflow> are the plan its plan job derives, and its judge derives that plan again
    Given the committed workflow "<workflow>"
    Then a gate workflow that starts or judges lanes outside the plan it derives is rejected

    Examples:
      | workflow     |
      | gate-run.yml |

  Scenario Outline: the Linux verdict of <workflow> is <outcome> at its admission when cucumber is <cucumber>, the plan <plan> and the lanes <lanes>
    Given the committed workflow "<workflow>"
    Then its Linux admission step, given the results "<cucumber>", "<plan>" and "<lanes>", exits "<outcome>"

    Examples:
      | workflow     | cucumber | plan      | lanes     | outcome |
      | gate-run.yml | success  | success   | success   | green   |
      | gate-run.yml | success  | failure   | skipped   | red     |
      | gate-run.yml | success  | cancelled | skipped   | red     |
      | gate-run.yml | success  | skipped   | skipped   | red     |
      | gate-run.yml | success  | cancelled | cancelled | red     |
      | gate-run.yml | success  | success   | skipped   | red     |
      | gate-run.yml | success  | success   | failure   | red     |
      | gate-run.yml | success  | success   | cancelled | red     |
      | gate-run.yml | success  | failure   | success   | red     |
      | gate-run.yml | failure  | success   | success   | red     |
      | gate-run.yml | success  |           |           | red     |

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

  Scenario Outline: a merge that waits ends the resolver of pipeline-after-merge.yml green: <refusal>
    Given the committed workflow "pipeline-after-merge.yml"
    When its resolver is refused "<refusal>"
    Then the resolver ends green with the notice of the refusal, and writes no output

    Examples:
      | refusal                                                  |
      | merge held: Pipeline has not succeeded on this head      |
      | merge held: no Claude review ran on this head            |
      | merge held: Claude has given no verdict on this head     |
      | merge held: the review that woke the resolver is not a completed run of the default branch's file |
      | merge held: Claude review verdict is block               |
      | PR head advanced after testing                           |

  Scenario Outline: a refusal that is not a wait still fails the resolver of pipeline-after-merge.yml: <refusal>
    Given the committed workflow "pipeline-after-merge.yml"
    When its resolver is refused "<refusal>"
    Then the resolver fails with the refusal on its error stream, and writes no output

    Examples:
      | refusal                                  |
      | PR label holds merge                     |
      | GitHub did not confirm a completed merge |
      | PR is closed                             |

  # A draft waits: marking it ready runs its review (claude-review.yml, ready_for_review), whose completion wakes the
  # resolver again. A closed pull request that is not merged has nothing that would wake it to merge: it fails.
  Scenario Outline: the resolver of pipeline-after-merge.yml waits for a draft to be marked ready: <pull request>
    Given the committed workflow "pipeline-after-merge.yml"
    When its resolver meets the pull request '<pull request>'
    Then the resolver of that pull request waits with the notice "merge held: PR is a draft"

    Examples:
      | pull request                                                   |
      | {"state": "open", "draft": true}                               |
      | {"state": "open", "draft": true, "labels": [{"name": "hold"}]} |

  Scenario Outline: the resolver of pipeline-after-merge.yml fails on a pull request it cannot wait for: <pull request>
    Given the committed workflow "pipeline-after-merge.yml"
    When its resolver meets the pull request '<pull request>'
    Then the resolver of that pull request fails with "<refusal>"

    Examples:
      | pull request                                                    | refusal                                |
      | {"state": "closed", "draft": false}                             | PR is closed                           |
      | {"state": "closed", "draft": true}                              | PR is closed                           |
      | {"state": "open"}                                               | PR draft state is not a boolean        |
      | {"state": "open", "draft": null}                                | PR draft state is not a boolean        |
      | {"state": "open", "draft": "true"}                              | PR draft state is not a boolean        |
      | {"state": "open", "draft": false, "created_at": "2026-12-01T09:00:00Z"} | the scenario answers no call of GitHub |
      | {"state": "open", "draft": false}                               | invalid PR creation date               |
      | {"state": "open", "draft": false, "created_at": "2026&x=1"}     | invalid PR creation date               |
      | {"state": "open", "draft": false, "labels": [{"name": "hold"}]} | PR label holds merge                   |

  Scenario: the waits proven are every held merge the resolver of pipeline-after-merge.yml can raise
    Given the committed workflow "pipeline-after-merge.yml"
    Then the held merges its resolver can raise are:
      | merge held: Pipeline has not succeeded on this head      |
      | merge held: no Claude review ran on this head            |
      | merge held: Claude has given no verdict on this head     |
      | merge held: the review that woke the resolver is not a completed run of the default branch's file |
      | merge held: Claude review verdict is block               |
      | merge held: PR is a draft                                |
      | merge held: the owner has not approved this head         |
      | merge held: the owner cannot approve their own pull request, open it with pull-request-delivery.yml |
      | merge held: the run that woke the resolver is not a completed notice of an approval |
      | merge held: the pull request goes to another branch than main |
      | merge held: the head is a branch of another repository, which the owner merges by hand |

  Scenario: no job of pipeline-after-merge.yml runs after a resolver that waits
    Given the committed workflow "pipeline-after-merge.yml"
    Then its jobs after the resolver run on what the resolver wrote, and on nothing else

  # The merge rule of main: the gate green and the Claude verdict of the exact head. The verdict is read from the review
  # run of the default branch's file (its path, the event workflow_run, the branch main, a title that names the head),
  # in the step its publisher ended in success: no comment, whoever writes it, is a verdict (journal §201). No Codex
  # verdict is read: Codex binds no approval to a commit (docs/infrastructure.md, "The Codex verdict").
  Scenario Outline: the resolver of pipeline-after-merge.yml holds the merge when <situation>
    Given the committed workflow "pipeline-after-merge.yml"
    When its resolver meets a pull request where "<situation>"
    Then the resolver of that pull request waits with the notice "<notice>"
    And the resolver merges nothing

    Examples:
      | situation                                                                       | notice                                               |
      | Claude blocks this head                                                         | merge held: Claude review verdict is block           |
      | Claude approved this head, then blocks it in a later review                     | merge held: Claude review verdict is block           |
      | Claude approves in a run of an older head                                       | merge held: no Claude review ran on this head        |
      | a run of the review file started by a pull request event approves this head     | merge held: no Claude review ran on this head        |
      | a run of the review file on another branch approves this head                   | merge held: no Claude review ran on this head        |
      | a run of another workflow file with the title of a review approves this head    | merge held: no Claude review ran on this head        |
      | a review run of this head ends both steps of the verdict in success             | merge held: Claude has given no verdict on this head |
      | the review of this head published no verdict                                    | merge held: Claude has given no verdict on this head |
      | another job of the review run of this head ends the step of approval in success | merge held: Claude has given no verdict on this head |

  # The approval of the code owner, which the ruleset of main requires (docs/design/journal/404.md). The resolver reads
  # it before it asks for the merge, so that a missing one is a wait, and the notice of a later one wakes it again.
  Scenario Outline: the resolver of pipeline-after-merge.yml waits for the approval of the owner when <situation>
    Given the committed workflow "pipeline-after-merge.yml"
    When its resolver meets a pull request where "<situation>"
    Then the resolver of that pull request waits with the notice "<notice>"
    And the resolver merges nothing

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

  Scenario Outline: the resolver of pipeline-after-merge.yml merges with the head pinned when <situation>, and asks for the test of the merge commit
    Given the committed workflow "pipeline-after-merge.yml"
    When its resolver meets a pull request where "<situation>"
    Then the resolver merges with the head it checked pinned, and asks for the test of the merge commit

    Examples:
      | situation                                                       |
      | Claude approves this head                                       |
      | the owner approved an older head, then this one, then commented |
      | the delivery App opened it, and the owner approved this head    |

  Scenario: a copy of pipeline-after-merge.yml whose merge does not pin the head is rejected
    Given the committed workflow "pipeline-after-merge.yml"
    Then a copy of its resolver whose merge does not pin the head is rejected

  Scenario Outline: a copy of the resolver of pipeline-after-merge.yml <kind> is rejected
    Given the committed workflow "pipeline-after-merge.yml"
    Then a copy of its resolver "<kind>" does not end as the committed one does

    Examples:
      | kind                                               |
      | that reads a review run whatever its event         |
      | that reads a review run whatever its branch        |
      | that reads a review run whatever its file          |
      | that reads the step of approval in any job         |
      | that takes the first verdict instead of the latest |
      | that asks for no approval of the owner's           |
      | that takes an approval of any head                 |
      | that takes the approval of any account             |
      | that takes a bot for the owner                     |
      | that reads the first page of a list alone          |
      | that takes the first decision of the owner instead of the last |
      | that takes a comment for the last decision of the owner |

  # What wakes the resolver (docs/design/journal/209.md). GitHub gives a run of a file that has a `run-name` that
  # text as its name: a review run is named by its title, never `PR Review`. The condition of the job and the reader
  # of the source run tell a review run by the event that started it; its file, its branch and its title are then
  # checked on the run read again by its number.
  Scenario Outline: the job resolve of pipeline-after-merge.yml, on <run>, runs: <runs>
    Given the committed workflow "pipeline-after-merge.yml"
    Then its job resolve, on <run>, runs: "<runs>"

    Examples:
      | run                                                | runs  |
      | a successful run of the gate on a pull request     | true  |
      | a successful run of the review, named by its title | true  |
      | a failed run of the gate on a pull request         | false |
      | a failed run of the review, named by its title     | false |
      | a successful run started by a push                 | false |
      | a notice of the owner's approval                   | true  |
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

  Scenario Outline: the resolver of pipeline-after-merge.yml woken by <woken> reads its source
    Given the committed workflow "pipeline-after-merge.yml"
    When its resolver is woken by "<woken>"
    Then the resolver reads as its source: "<source>"

    Examples:
      | woken                                         | source                                                                                            |
      | the gate run of a pull request                | [31, false]                                                                                       |
      | a review run named by its title               | [31, true]                                                                                        |
      | a review run whose event carries no title     | [31, true]                                                                                        |
      | a run of another file started by workflow_run | merge held: the review that woke the resolver is not a completed run of the default branch's file |
      | a notice of the owner's approval              | [31, true]                                                                                        |
      | a notice of an approval, before the gate succeeded | merge held: Pipeline has not succeeded on this head                                          |
      | a run of another file started by a review     | merge held: the run that woke the resolver is not a completed notice of an approval               |
      | a notice that did not succeed                 | merge held: the run that woke the resolver is not a completed notice of an approval               |
      | a notice from another repository's branch     | merge held: the head is a branch of another repository, which the owner merges by hand |
      | the gate run of a pull request from a fork    | merge held: the head is a branch of another repository, which the owner merges by hand |
      | the gate run of a pull request into main      | [31, false]                                                                                       |
      | the gate run of a pull request into a branch of the loop | merge held: the pull request goes to another branch than main                          |
      | the gate run of two pull requests, one into main | [31, false]                                                                                    |

  Scenario Outline: a copy of the resolver of pipeline-after-merge.yml <kind> reads another source
    Given the committed workflow "pipeline-after-merge.yml"
    Then a copy of its resolver "<kind>" does not read the source the committed one reads

    Examples:
      | kind                                          |
      | that tells a review run by its name           |
      | that reads the title of a review in the event |
      | that takes an approval for a gate run         |

  # A merge made with GITHUB_TOKEN starts no push run: the resolver asks for the test of the merge commit unless a run
  # of the push entry, pushed or dispatched, already judges it; the job test dispatches gate-push.yml on main.
  Scenario Outline: the resolver of pipeline-after-merge.yml meets <situation>, and asks for its test: <wanted>
    Given the committed workflow "pipeline-after-merge.yml"
    When its resolver meets a pull request where "<situation>"
    Then the resolver of the merged pull request asks for the test of its commit: "<wanted>"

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
      | that looks up pipeline.yml                  |

  Scenario: a copy of pipeline-after-merge.yml where a held merge is a failure is rejected
    Given the committed workflow "pipeline-after-merge.yml"
    Then a copy whose resolver waits for nothing fails when refused "merge held: Pipeline has not succeeded on this head"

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
      | mutation-full.yml |
      | broker-live.yml   |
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

  # docs/design/journal/268.md: the full pass is the gate's lots under the scope full, never one Stryker in one job.
  Scenario: mutation-full.yml runs the full pass as a campaign of the gate lanes
    Given the committed workflow "mutation-full.yml"
    Then it runs the full pass as a campaign of the gate lanes under the scope full

  # Each copy breaks one property and is refused by the check of that property, by its own words.
  Scenario Outline: a copy of mutation-full.yml with <fault> is refused
    Given the committed workflow "mutation-full.yml"
    Then a copy of mutation-full.yml with "<fault>" is refused by the rules of the full pass, saying "<refusal>"

    Examples:
      | fault                                  | refusal                                                                      |
      | a lane under no scope                  | the lanes do not run under the scope full                                    |
      | a lane under the scope diff            | the lanes do not run under the scope full                                    |
      | lanes that are not the announced ones  | the matrix is not the announced lanes                                        |
      | no bound on the lanes at once          | the lanes at once are not the free jobs of the throughput of the full pass   |
      | every simultaneous job of the account  | the lanes at once are not the free jobs of the throughput of the full pass   |
      | a failed lane that cancels the others  | a failed lane cancels the others                                             |
      | lanes named apart from their download  | the name of the producers of the download                                    |
      | a plan under no scope                  | mutation-full-plan does not run under the scope full                         |
      | a judge under no scope                 | mutation-full does not run under the scope full                              |
      | a judge skipped when a lane fails      | the judge does not run whatever the lanes did, short of a cancellation       |
      | a judge that runs after a cancellation | the judge does not run whatever the lanes did, short of a cancellation       |
      | a judge that waits for no lane         | the judge does not wait for the plan and every lane                          |
      | a judge without its admission          | the judge does not first require every producer green                        |
      | an admission that takes a failed lane  | the judge does not first require every producer green                        |
      | the announced lanes inside the command | the announced lanes reach the collect otherwise than through the environment |
      | a judge that trusts the announced plan | the judge does not derive the plan again                                     |
      | a judge that downloads before it plans | the judge does not download after it derives the plan again                  |
      | a judge that downloads nothing         | the judge does not download after it derives the plan again                  |
      | a judge that collects before it downloads | the judge does not collect after it downloads                             |
      | a judge that mutates                   | the judge runs a mutation or a replay of its own                             |
      | a judge that replays with the gate     | the judge runs a mutation or a replay of its own                             |
      | a judge that takes the inventory of a lane | the judge runs a mutation or a replay of its own                         |
      | a judge that verifies a lane           | the judge runs a mutation or a replay of its own                             |
      | a judge that replays a lane            | the judge runs a mutation or a replay of its own                             |
      | no concurrency group                   | the full pass declares no concurrency group at workflow level                |
      | a running pass cancelled by the next   | a running pass is not kept: cancel-in-progress is not false                  |
      | no word on cancelling in progress      | a running pass is not kept: cancel-in-progress is not false                  |
      | a group per run                        | the group of the full pass is not the literal mutation-full                  |
      | a group per branch                     | the group of the full pass is not the literal mutation-full                  |
      | no queue                               | a waiting pass is cancelled by the next: the queue of the group is not max   |
      | a queue of one                         | a waiting pass is cancelled by the next: the queue of the group is not max   |
      | another key in the group               | the concurrency of the full pass holds another key                           |
      | a group on the lanes                   | the job mutation-full-lane declares a concurrency key                        |
      | a campaign with a job of its own       | the jobs of the campaign                                                     |
      | a plan that gives the matrix no lanes  | the plan job does not give the matrix the lanes it announced                 |
      | a plan that hides its refusal          | the plan job does not give the matrix the lanes it announced                 |
      | lanes behind a refused plan            | the lanes start behind a plan its estimate refused                           |
      | an admission that takes skipped lanes  | the judge does not first require every producer green                        |
      | a judge that does not name a refusal   | the judge does not name a refusal by estimate right after it derives the plan |
      | a judge with a shallow checkout        | the judge cannot tell whether what decides a refusal changed: its checkout is shallow |
      | a daily schedule                       | the full pass is not scheduled once a week, the period its refusal is held by |
      | no schedule                            | the full pass is not scheduled once a week, the period its refusal is held by |
      | a plan that does not derive the lanes  | the plan job does not derive the lanes                                       |
      | a plan that announces underived lanes  | the plan job does not announce the lanes right after deriving them           |
      | lanes that call another workflow       | the lanes do not call gate-lane.yml                                          |
      | lanes that do not wait for the plan    | the lanes do not wait for the plan                                           |
      | lanes that may write the contents      | the lanes may do more than read the contents and the runs                    |
      | another key in the lane strategy       | the strategy of the lanes holds another key                                  |
      | a judge that may write the contents    | the judge may do more than read the contents and the runs                    |
      | a download under a stored token        | the download does not read the runs with the token of this run               |
      | a collect without the announced lanes  | the collect does not compare its plan with the lanes the plan job announced  |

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
    Then the <mode> package install with <failure> failure uses only its required archives

    Examples:
      | mode  | failure        |
      | gate  | none           |
      | bench | none           |
      | gate  | ubuntu-update  |
      | gate  | ubuntu-install |
      | gate  | pgdg-update    |
      | gate  | pgdg-install   |
