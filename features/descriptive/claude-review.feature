Feature: The Claude review
  claude-review.yml runs anthropics/claude-code-action from the files of the default branch (`workflow_run`, journal
  §201), with its model paid by the token of the owner's subscription, and keeps this repository's
  stricter rules (docs/infrastructure.md, "The Claude review"): managed settings that deny the shell, the web, writes,
  reads of .git and outside the checkout, installed by a trusted step from the commit of the run; a diff and the
  files of the head written as data by a trusted script; a reviewer that publishes nothing, whose answer a job
  without a model checks, guards and posts; one session that applies the passes of the policy itself and reads the
  whole diff before it answers, never the review agents of /review-pr (journal §223); one pin of the action for the
  eight workflows that use it. Each guard has
  a broken copy refused.

  Scenario: the review job holds the guards of the Claude review
    Given the committed review workflow
    Then the review job holds the guards of the Claude review

  Scenario: every review reads the whole pull request, and is told nothing of an earlier one
    In agent mode the pinned action gives the reviewer its prompt alone, no comment of the pull request: a later review
    cannot know the Blockers of an earlier one. Told to read only the change since the earlier review, it would approve
    a commit pushed beside a Blocker, and the resolver would merge on that approval. So no round is narrowed: the
    budget gives the round and the cap and nothing of what was read, the writer of the diff is given the head alone,
    and the prompt names the whole diff and no other (journal §201, § 4).
    Given the committed review workflow
    Then every review reads the whole pull request, and nothing of the workflow names an earlier review

  Scenario: whether the reviewer was given the whole pull request reaches the verdict from the writer of the input alone
    A diff above the bound is cut and a file of the head may not be given: an author who adds a huge file and many
    small ones could hide the file that matters from the reviewer. The writer of the input says to the job whether the
    input is the whole pull request, the model job hands its two outputs on, and the one step that publishes is given
    them and nothing in their place: the publisher then renders `block` for a cut, whatever the reviewer answered
    (features/descriptive/review-from-main.feature; journal §201, § 4).
    Given the committed review workflow
    Then the completeness of the input reaches the publisher from the writer of the input alone

  Scenario: one pin of the action for every workflow that uses it
    Then the eight workflows that use the action pin it to one commit

  Scenario Outline: a review workflow <kind> is rejected
    Given the committed review workflow
    Then a review workflow <kind> is rejected by the guards of the Claude review

    Examples:
      | kind                                                        |
      | that allows Bash                                            |
      | in auto mode                                                |
      | that loads other MCP servers                                |
      | without the restriction                                     |
      | that gives the reviewer a tool to comment                   |
      | with the restriction taken from the working directory       |
      | that keeps the review files in the checkout                 |
      | that checks out the review files in cone mode               |
      | that checks out the head of the PR as the working directory |
      | that checks out a branch by its name as the working directory |
      | with a secret for the diff                                  |
      | that writes the diff with commands of its own               |
      | that takes the number of the pull request from the request  |
      | with the diff after the action                              |
      | with an action on a branch                                  |
      | with the older pin                                          |
      | that prints the full output                                 |
      | that asks for the token of the Claude app                   |
      | on the federation of the runs                               |
      | on a token of a variable                                    |
      | outside the environment of the subscription                 |
      | that asks for gh pr comment                                 |
      | with an event expression in a command                       |
      | with broader contents                                       |
      | whose model job writes to the pull request                  |
      | whose model job runs whatever the budget says               |
      | whose budget tells which commit an earlier review read      |
      | whose budget tells a round and a cap again                  |
      | that tells the reviewer its round of a cap                  |
      | whose publisher is told a round and a cap                   |
      | that gives the writer of the diff the commit of an earlier review |
      | that does not ask the writer of the input for the policy    |
      | that tells the reviewer to read the policy in its working directory |
      | that tells the reviewer to read the policy among the files of the head |
      | that does not give the reviewer the policy                  |
      | that asks for the review agents again                       |
      | that runs /review-pr                                        |
      | that hands the passes to a Task                             |
      | that lets the reviewer answer before reading the whole diff |
      | that tells a later review to read only the change since the earlier one |
      | that names to a later review a diff since the earlier one   |
      | that names to the reviewer the commit of an earlier review  |
      | whose model job does not say whether its input is complete  |
      | whose model job takes the completeness of its input from the reviewer |
      | whose publisher is not told whether the input is complete   |
      | whose publisher is told the input is complete whatever the writer said |
      | whose publisher is not told what was cut                    |
      | whose publisher runs another command                        |

  Scenario: the managed settings of the Claude review deny, and turn every hook off
    Given the committed managed settings of the Claude review
    Then they deny the shell, the web, writes and .git, and turn every hook off

  Scenario Outline: managed settings of the Claude review <kind> are rejected
    Given the committed managed settings of the Claude review
    Then the review's managed settings <kind> are rejected

    Examples:
      | kind                                         |
      | that allow Bash                              |
      | that let Claude read .git                    |
      | that allow reads outside the checkout        |
      | that allow auto mode                         |
      | that let a hook run                          |
      | that add a hook                              |
      | that set an environment                      |

  Scenario: every workflow that runs the action fixes its permission mode and forbids auto and bypass
    A new pin of the action cannot change the mode in silence because all input keys and values, except the nonempty text of a prompt, are compared with
    the ones written for its file, chosen by the name of the file (the action keeps the last mode it is given, in either spelling), and each installs
    managed settings that forbid auto and bypass, block reads outside the checkout and deny by name what a credential
    of the runner sits behind, from a sparse checkout of the commit of the run, before the action.
    Then every workflow that runs the action fixes its mode and forbids auto and bypass:
      | bands.yml                  |
      | claude.yml                 |
      | claude-review.yml          |
      | claude-security-review.yml |
      | codebase-scan-part.yml     |
      | codebase-scan-report.yml   |
      | live.yml                   |
      | oncall.yml                 |

  Scenario Outline: "<file>" <kind> is rejected
    Then "<file>" <kind> is rejected by the rule of the permission mode

    Examples:
      | file                       | kind                                          |
      | claude.yml                 | in auto mode                                  |
      | bands.yml                  | in auto mode                                  |
      | bands.yml                  | without the scrub of its subprocesses         |
      | bands.yml                  | without a mode                                |
      | bands.yml                  | with two modes                                |
      | bands.yml                  | without its managed settings                  |
      | bands.yml                  | with managed settings from the default branch |
      | bands.yml                  | with its settings checked out in cone mode    |
      | bands.yml                  | without the guard of its one command          |
      | codebase-scan-part.yml     | in auto mode                                  |
      | codebase-scan-part.yml     | with managed settings from the default branch |
      | codebase-scan-report.yml   | in auto mode                                  |
      | codebase-scan-report.yml   | without the scrub of its subprocesses         |
      | codebase-scan-report.yml   | without its managed settings                  |
      | live.yml                   | in auto mode                                  |
      | live.yml                   | without its managed settings                  |
      | oncall.yml                 | in auto mode                                  |
      | oncall.yml                 | with managed settings from the default branch |
      | oncall.yml                 | without the scrub of its subprocesses         |
      | claude.yml                 | without the scrub of its subprocesses         |
      | claude-review.yml          | without the scrub of its subprocesses         |
      | claude-security-review.yml | without the scrub of its subprocesses         |
      | claude.yml                 | without a mode                                |
      | claude.yml                 | with two modes                                |
      | claude.yml                 | without its managed settings                  |
      | claude.yml                 | with managed settings from the default branch |
      | claude.yml                 | with its settings checked out in cone mode    |
      | claude.yml                 | without the guard of what the bot writes      |
      | claude-review.yml          | in auto mode                                  |
      | claude-review.yml          | without a mode                                |
      | claude-review.yml          | without its managed settings                  |
      | claude-security-review.yml | in auto mode                                  |
      | claude-security-review.yml | without a mode                                |
      | claude-security-review.yml | without its managed settings                  |
      | claude-security-review.yml | with managed settings from the default branch |
      | claude.yml | with a prompt that is not a text |
      | claude.yml | without its prompt |
      | claude.yml | with an empty prompt |
      | claude.yml | with commit signing in the model job |
      | claude.yml | with progress tracking in the model job |
      | claude-review.yml | without its prompt |
      | claude-security-review.yml | without its prompt |
      | claude-review.yml | with a prompt that is not a text |
      | claude-security-review.yml | with an empty prompt |
      | claude.yml | with the contents of claude-review.yml |
      | claude-review.yml | with the contents of claude.yml |
      | claude-security-review.yml | with the contents of claude-review.yml, whose condition differs |
      | claude.yml | with the inputs written for the action of claude-review.yml |
      | claude-review.yml | with the inputs written for the action of claude.yml |
      | claude-review.yml | with another list of allowed bots |
      | claude-security-review.yml | with another list of allowed bots |
      | claude.yml | with a second permission mode, in the equals spelling, after the canonical one |
      | claude-review.yml | with a second permission mode, in the equals spelling, after the canonical one |
      | claude-security-review.yml | with a second permission mode, in the equals spelling, after the canonical one |
      | claude.yml | with its permission mode in the equals spelling alone |
      | claude-review.yml | with its permission mode in the equals spelling alone |
      | claude-security-review.yml | with its permission mode in the equals spelling alone |
      | claude.yml | without its built-in tool list |
      | claude.yml | with a wider built-in tool list |
      | claude.yml | with a tool added to its arguments |
      | claude.yml | with an input the rule does not know |
      | claude.yml | with another secret as the credential of the action |
      | claude.yml | with an environment on the installer of the managed settings |
      | claude.yml | with an action that does not wait for its managed settings |
      | claude-review.yml | with an action that does not wait for its managed settings |
      | claude-security-review.yml | with an action that does not wait for its managed settings |
      | claude.yml | with an installer of the managed settings that ends before it installs |
      | claude-review.yml | with an installer of the managed settings that ends before it installs |
      | claude-security-review.yml | with an installer of the managed settings that ends before it installs |
      | claude.yml | with managed settings whose installation may fail |
      | claude-security-review.yml | with managed settings installed after the action |
      | claude-review.yml | with an installer of the managed settings on a condition of its own |
      | claude-review.yml | with a second job that runs the action in other capitals |

  Scenario Outline: managed settings that do not forbid <mode> are rejected
    Then managed settings that do not forbid <mode> are rejected by the rule of the permission mode

    Examples:
      | mode                       |
      | auto mode                  |
      | bypass mode                |
      | reads outside the checkout |
      | .git/**                    |
      | //proc/**                  |
      | ~/.claude/**               |
      | ~/.config/gh/**            |
      | ~/.git-credentials         |
      | ~/.gitconfig               |
      | //home/runner/work/_temp/  |

  Scenario: every action is in the one shape the rule accepts
    Claude Code refuses to start under the scrub on Linux without bubblewrap (run 45771449067 of the security review),
    and the action installs it only for allowed_non_write_users, in a step that may fail. The rule accepts one shape
    and refuses every other: the action in the steps of a job and nowhere else, one per job, on the exact condition
    that waits for the step `settings` and the step `bubblewrap`; the proof just before it, to the letter; the
    installer of the managed settings, to the letter. The workflow files are found in their directory, not listed.
    It is a net for an honest edit, not a boundary (docs/infrastructure.md, "Bubblewrap before the scrub").
    Then every action of every workflow file waits for the proof of bubblewrap and for its managed settings, and the files that run one are exactly:
      | bands.yml                  |
      | claude-review.yml          |
      | claude-security-review.yml |
      | claude.yml                 |
      | codebase-scan-part.yml     |
      | codebase-scan-report.yml   |
      | live.yml                   |
      | oncall.yml                 |

  Scenario Outline: "<file>" <kind> is refused
    Then "<file>" <kind> is rejected by the rule of bubblewrap

    Examples:
      | file                       | kind                                                                                                   |
      | claude.yml                 | without the proof of bubblewrap                                                                        |
      | bands.yml                  | without the proof of bubblewrap                                                                        |
      | bands.yml                  | with an action that does not wait for the proof of bubblewrap                                          |
      | codebase-scan-part.yml     | without the proof of bubblewrap                                                                        |
      | codebase-scan-report.yml   | with an action that does not wait for the proof of bubblewrap                                          |
      | live.yml                   | with an action that does not wait for the proof of bubblewrap                                          |
      | oncall.yml                 | without the proof of bubblewrap                                                                        |
      | claude-review.yml          | without the proof of bubblewrap                                                                        |
      | claude-security-review.yml | without the proof of bubblewrap                                                                        |
      | claude.yml                 | with the proof of bubblewrap after the action                                                          |
      | claude-review.yml          | with the proof of bubblewrap after the action                                                          |
      | claude-security-review.yml | with the proof of bubblewrap after the action                                                          |
      | claude-review.yml          | with a step between the proof of bubblewrap and the action                                             |
      | claude.yml                 | with a proof of bubblewrap on another condition                                                        |
      | claude-security-review.yml | with a proof of bubblewrap on another condition                                                        |
      | claude.yml                 | whose proof updates unrelated image repositories                                                            |
      | claude.yml                 | that installs bubblewrap without proving it                                                            |
      | claude-review.yml          | that reads the version of bubblewrap and creates no namespace                                          |
      | claude-security-review.yml | that reads the version of bubblewrap and creates no namespace                                          |
      | claude-security-review.yml | that leaves user namespaces restricted                                                                 |
      | claude.yml                 | whose proof of bubblewrap goes on after a failure                                                      |
      | claude-review.yml          | whose proof of bubblewrap ends before its first line                                                   |
      | claude-review.yml          | with a proof of bubblewrap that may fail                                                               |
      | claude-security-review.yml | with a shell on the proof of bubblewrap that only checks its syntax                                    |
      | claude.yml                 | with an action that does not wait for the proof of bubblewrap                                          |
      | claude-review.yml          | with an action that does not wait for the proof of bubblewrap                                          |
      | claude-security-review.yml | with an action that does not wait for the proof of bubblewrap                                          |
      | claude.yml                 | with an action that has no condition                                                                   |
      | claude.yml                 | with the condition of another file and its steps gated to match                                        |
      | claude-review.yml          | with the condition of another file and its steps gated to match                                        |
      | claude-security-review.yml | with the condition of another file and its steps gated to match                                        |
      | claude-review.yml          | with an action that waits for the proof of bubblewrap or for anything else                             |
      | claude-security-review.yml | with an action that waits for the proof of bubblewrap or for anything else                             |
      | claude.yml                 | with the condition of the action between expression markers                                            |
      | claude.yml                 | with a space before the expression markers of the condition, which makes it a text that is always true |
      | claude-review.yml          | with a space before the expression markers of the condition, which makes it a text that is always true |
      | claude-security-review.yml | with a space before the expression markers of the condition, which makes it a text that is always true |
      | claude-review.yml          | with the condition of the action written without spaces                                                |
      | claude-security-review.yml | with the condition of the action in other capitals                                                     |
      | claude.yml                 | with the proof of bubblewrap named between square brackets in the condition                            |
      | claude-review.yml          | with a second action in the job of the first                                                           |
      | claude.yml                 | with a second action inside a group of parallel steps                                                  |
      | claude-review.yml          | with a second action inside a group of parallel steps                                                  |
      | claude-security-review.yml | with a second action inside a group of parallel steps                                                  |
      | claude.yml                 | with a group of parallel steps in the job of the action                                                |
      | claude.yml                 | with a default shell of the job that only checks the syntax                                            |
      | claude-review.yml          | with a default shell of the workflow that only checks the syntax                                       |
      | claude-security-review.yml | with a PATH of the job that the proof of bubblewrap would search                                       |
      | claude.yml                 | with a BASH_ENV of the workflow that the proof of bubblewrap would read                                |
      | claude-review.yml          | in a container                                                                                         |
      | claude.yml                 | with the scrub in the environment of the job                                                           |
      | claude-review.yml          | with the action in a second job that proves nothing                                                    |
      | claude-security-review.yml | with the base action in a second job                                                                   |
      | claude.yml                 | that calls a workflow of another repository                                                            |
      | gate.yml                   | that calls a workflow of another repository                                                            |
      | gate-push.yml              | that calls a workflow of another repository                                                            |
      | claude.yml                 | that calls the jobs of the gate as the default branch holds them                                       |
      | gate-run.yml               | that calls the jobs of the gate as the default branch holds them                                       |
      | watch.yml                  | that calls the jobs of the gate as the default branch holds them                                       |
      | claude-review.yml          | with a local action before its first step                                                              |
      | claude.yml                 | on a floating runner label                                                                             |
      | claude-review.yml          | on a floating runner label                                                                             |
      | claude-security-review.yml | on a floating runner label                                                                             |
      | claude-review.yml          | on an image the proof of bubblewrap is not written for                                                 |
      | watch.yml                  | with an action inside a group of parallel steps of its first job                                       |
      | gate-run.yml               | with an action inside a group of parallel steps of its first job                                       |
      | watch.yml                  | with a scrubbed action added to its first job                                                          |
      | watch.yml                  | with a command that sets the scrub without the action                                                  |
      | pipeline-after-merge.yml   | with a command that sets the scrub without the action                                                  |

  Scenario Outline: a copy of "<file>" <kind> is found in the directory and refused
    A file outside the table is judged like the four: the rule reads the directory.
    Then a copy of "<file>" <kind> is refused among the workflow files, by its name

    Examples:
      | file              | kind                                                             |
      | watch.yml         | with an action inside a group of parallel steps of its first job |
      | watch.yml         | with a scrubbed action added to its first job                    |
      | bench-sandbox.yml | with a command that sets the scrub without the action            |
      | gate-lane.yml     | with a command that sets the scrub without the action            |
      | claude.yml        | without the proof of bubblewrap                                  |

  Scenario Outline: no change of one key of the steps the rule holds to the letter passes in "<file>"
    A property over the committed file, not a list of cases: for the checkout of the managed settings, their installer,
    the proof and the action, every key and every key inside their mappings is deleted, replaced by false, by an empty
    text, by "x", and, for a text, given one character more; one unknown key is added to each of these steps, to each of their
    mappings, to the job and to the workflow. Each change is refused. The one exception is written: a prompt replaced by another text that
    is not empty, since the rule holds the presence of a prompt and not its text. The numbers are what the committed
    file gives: a step that gains or loses a key changes them here.
    Then each of the <changes> changes of one key of the four steps of "<file>" is refused, but <prompts> that give its prompt another text

    Examples:
      | file                       | changes | prompts |
      | bands.yml                  | 131     | 2       |
      | codebase-scan-part.yml     | 131     | 2       |
      | codebase-scan-report.yml   | 131     | 2       |
      | live.yml                   | 131     | 2       |
      | oncall.yml                 | 131     | 2       |
      | claude.yml                 | 131     | 2       |
      | claude-review.yml          | 136     | 2       |
      | claude-security-review.yml | 146     | 2       |

  Scenario: the bot reads the forge while a separate job publishes the validated data
    Journal §248. The bot keeps only the existing exchange for the model. The publisher reads a bound proposal
    from the preceding job and runs only control files of the default branch, never any proposed file.
    Then only the publisher of the bot may write and no job of it asks for an identity token
    And the job of the @claude bot runs for a comment or an issue of the owner alone
    And the managed settings of the @claude bot deny the shell and the web and block writes outside the checkout
