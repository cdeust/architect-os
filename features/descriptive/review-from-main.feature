Feature: the Claude reviews run from the files of the default branch
  Journal §201. On `pull_request` GitHub runs the workflow file of the pull request's merge commit, so everything a
  review held for sure was written by what it reviewed. The reviews now run on `workflow_run`, which GitHub serves
  from the default branch with the default branch's commit: the rule below is a closed list of what a workflow that
  holds a credential may be started by and may check out, not a list of what it may not. One reader says what a run
  of a review is and what it reviewed; the workflows, the scripts and the resolver are held equal to it. The pull
  request reaches the reviewer as data written by one script, under names the script makes. The model of each session
  is one descriptive file. Each rule has a broken copy refused.

  Scenario: every workflow that names a secret or asks for an identity token is started by the events written for it
    A model is paid by the token of the owner's subscription (journal §420): a secret of the environment claude-bot,
    which GitHub gives to a job of main alone, named once by each of the eight model jobs and by no other. The main-only delivery environment grants
    each publisher a token for one repository. Only the witness may request write access to contents.
    The key of the App that posts the check of the verdict (journal §407) is named once, by the pinned action that
    mints its token, in the job verdict of pipeline-after-merge.yml: a file that workflow_run starts, or a dispatch of
    main with the number of a run (§430), in the
    environment that holds the key, with no write of GITHUB_TOKEN and nothing on disk but the commit of main GitHub
    serves the file from; any other place or shape of that key is refused.
    The reviews and the loop (§350) each require workflow_run. The control bands (§406) start from their schedule or
    by hand, on main alone, and hand the delivery key to the session's entry to the App for a draft.
    The recurring scan (§421) starts as the bands do, in codebase-scan.yml, which reads no secret: it declares the token
    to the file it calls, as GitHub asks, and its rule compares that call whole. The findings reach the file that
    confirms and publishes them as a secret, which GitHub masks in the public logs, and in no other way.
    loop-stage.yml starts on a run of the default branch here. Another repository calls it (§510): its jobs then run in
    that repository, with the secrets of that repository, and take their code from this one at a frozen commit.
    The @claude bot accepts only issue_comment and issues. GitHub serves those events
    from the default branch, and its action follows a step that refuses a pull request whose base is not the default
    branch, since the action takes the configuration of a trusted author's pull request from that base.
    broker-live.yml names the four identifiers of its own rule and nothing else: its own scenario holds it to main
    (features/descriptive/workflows.feature). The three files of the gate name no secret: they ask for the identity
    token of the run to sign its receipt (journal §206), on a pull request too, where GitHub runs the entry of the
    pull request and, called from it, the jobs of the default branch (journal §218). That token exchanges nothing: the
    certificate it obtains names the file that ran and the reference it was called at, the resolver accepts
    gate-run.yml at refs/heads/main alone, and the rule of the broker at Anthropic is pinned by its owner to its own
    workflow of the default branch. A pull request could already ask for it in a file of its own.
    Then the workflows that name a secret or ask for an identity token, and the events that start each, are exactly:
      | bands.yml                  | schedule workflow_dispatch      |
      | broker-live.yml            | push schedule workflow_dispatch |
      | claude-review.yml          | workflow_run                    |
      | claude-security-review.yml | workflow_run                    |
      | claude.yml                 | issue_comment issues            |
      | codebase-scan-part.yml     | workflow_call                   |
      | codebase-scan-publish.yml  | workflow_call                   |
      | codebase-scan-report.yml   | workflow_call                   |
      | delivery-witness.yml       | workflow_dispatch               |
      | gate-push.yml              | push workflow_dispatch          |
      | gate-run.yml               | workflow_call                   |
      | gate.yml                   | pull_request                    |
      | intent-delivery.yml        | workflow_dispatch               |
      | stage-delivery.yml         | workflow_call                   |
      | build-delivery.yml         | workflow_call                   |
      | loop-stage.yml             | workflow_call workflow_run      |
      | openai-qualification.yml   | workflow_dispatch               |
      | pipeline-after-merge.yml   | workflow_dispatch workflow_run  |
      | pull-request-delivery.yml  | workflow_call workflow_dispatch |

  Scenario: the drawing of the credentials is held to the jobs that receive the subscription
    docs/pictures.md shows it (docs/diagrams/explain/credentials.svg): a job added to the list above is added to it.
    Then the drawing of the credentials names each job that holds the subscription, and counts them

  Scenario Outline: a drawing of the credentials with <change> is refused
    Then a drawing of the credentials with <change> is refused

    Examples:
      | change                           |
      | one job fewer                    |
      | a count typed by hand            |
      | a file it does not name          |
      | a job that holds no subscription |

  Scenario: only the named jobs may ask for an identity token
    The broker exchanges an identity under its own rule. Only the OpenAI jobs on main may exchange one for the API.
    No Claude model job asks for it. The Claude review signs its receipt separately (journal §219), and the
    gate signs its own and exchanges nothing (journal §206): the job of gate.yml and of gate-push.yml that calls
    gate-run.yml, and the two jobs of gate-run.yml that sign. A job replaces the permissions of its workflow, and `write-all` grants
    the token too.
    Then the jobs that ask for an identity token are exactly:
      | broker-live.yml   | broker-live            |
      | claude-review.yml | attest                 |
      | gate-push.yml     | gate                   |
      | gate-run.yml      | gate-linux-record sign |
      | gate.yml          | gate                   |
      | loop-stage.yml    | build-openai generate-openai |
      | openai-qualification.yml | qualify |

  Scenario Outline: a copy of "<file>" <kind> is refused by the list of the jobs
    Then a copy of "<file>" <kind> is refused by the list of the jobs

    Examples:
      | file                       | kind                                              |
      | claude.yml                 | with a second job that asks for an identity token |
      | claude-review.yml          | whose first job asks for an identity token too    |
      | loop-stage.yml             | whose first job asks for an identity token too    |
      | openai-qualification.yml   | with a second job that asks for an identity token |
      | claude-security-review.yml | whose first job asks for an identity token too    |
      | claude-review.yml          | whose first job is granted every permission       |
      | gate.yml                   | whose workflow asks for an identity token         |
      | gate-run.yml               | whose workflow asks for an identity token         |
      | gate-push.yml              | whose workflow asks for an identity token         |

  Scenario Outline: a copy of "<file>" <kind> is refused by the rule of the default branch
    Then a copy of "<file>" <kind> is refused by the rule of the default branch

    Examples:
      | file                       | kind                                                    |
      | openai-qualification.yml   | started by a pull request event too                     |
      | openai-qualification.yml   | that prepares a different commit                        |
      | openai-qualification.yml   | that can publish from a tag                             |
      | loop-entry.yml             | whose entry takes the OpenAI environment                |
      | loop-entry.yml             | whose entry chooses a model environment dynamically     |
      | loop-entry.yml             | whose entry copies a Codex session                      |
      | loop-entry.yml             | whose entry sets an OpenAI admin key                    |
      | loop-entry.yml             | whose entry sets an OpenAI key                          |
      | loop-stage.yml             | whose OpenAI job names no environment                   |
      | loop-stage.yml             | whose OpenAI job takes the subscription environment     |
      | openai-qualification.yml   | that qualifies with a different actor                   |
      | openai-qualification.yml   | that allows a non-owner to trigger qualification        |
      | openai-qualification.yml   | that allows a qualification retry                       |
      | openai-qualification.yml   | that defaults to charged inference                      |
      | openai-qualification.yml   | that changes the qualification slots                    |
      | openai-qualification.yml   | that uploads the entire runtime                         |
      | openai-qualification.yml   | that can publish with the qualification token           |
      | openai-qualification.yml   | whose OpenAI job names no environment                   |
      | openai-qualification.yml   | whose OpenAI job takes the subscription environment     |
      | openai-qualification.yml   | that runs a qualification with a static key             |
      | stage-delivery.yml         | whose Intent checks the wrong OpenAI account            |
      | stage-delivery.yml         | whose Intent can request an identity token              |
      | stage-delivery.yml         | that drops the grant preflight on Intent                |
      | openai-qualification.yml   | that cancels a running qualification                    |
      | delivery-witness.yml       | started by a pull request event too                     |
      | delivery-witness.yml       | that requests every installed repository                |
      | delivery-witness.yml       | that requests check publication                         |
      | delivery-witness.yml       | with a different target                                 |
      | delivery-witness.yml       | without the delivery environment                        |
      | delivery-witness.yml       | that can publish from a tag                             |
      | delivery-witness.yml       | without the owner condition                             |
      | delivery-witness.yml       | that exposes the delivery key to the shell              |
      | intent-delivery.yml        | started by a pull request event too                     |
      | stage-delivery.yml         | without the delivery environment                        |
      | stage-delivery.yml         | that any repository can call without a launcher         |
      | stage-delivery.yml         | that delivers from another branch than the default one  |
      | stage-delivery.yml         | that opens the pull requests of its repository in this one |
      | stage-delivery.yml         | that asks for a token without looking for its application |
      | stage-delivery.yml         | that delivers a target nothing placed                   |
      | intent-delivery.yml        | that can publish from a tag                             |
      | intent-delivery.yml        | without the owner condition                             |
      | stage-delivery.yml         | that exposes the delivery key to the shell              |
      | stage-delivery.yml         | that grants content writes to the stage App             |
      | stage-delivery.yml         | that prepares a different commit                        |
      | stage-delivery.yml         | that accepts a different caller                         |
      | stage-delivery.yml         | that changes the downloaded artifact                    |
      | stage-delivery.yml         | that bypasses the file digest                           |
      | stage-delivery.yml         | that prepares the wrong reviewed stage                  |
      | stage-delivery.yml         | started by a pull request event too                     |
      | stage-delivery.yml         | without the owner condition                             |
      | build-delivery.yml         | without the delivery environment                        |
      | build-delivery.yml         | that any repository can call without a launcher         |
      | build-delivery.yml         | that delivers from another branch than the default one  |
      | build-delivery.yml         | that opens the pull requests of its repository in this one |
      | build-delivery.yml         | that asks for a token without looking for its application |
      | build-delivery.yml         | that delivers a target nothing placed                   |
      | build-delivery.yml         | that exposes the delivery key to the shell              |
      | build-delivery.yml         | that gives the App key to the artifact check            |
      | build-delivery.yml         | that accepts a different caller                         |
      | build-delivery.yml         | that prepares a different commit                        |
      | build-delivery.yml         | that changes the downloaded artifact                    |
      | build-delivery.yml         | whose publisher substitutes another provider            |
      | build-delivery.yml         | that ignores the Build digest                           |
      | build-delivery.yml         | that publishes a Build that failed                      |
      | build-delivery.yml         | that publishes without waiting for the trial            |
      | build-delivery.yml         | that hides which attempt built                          |
      | build-delivery.yml         | that refuses a job started again                        |
      | build-delivery.yml         | that plays the Gate itself                              |
      | build-delivery.yml         | started by a pull request event too                     |
      | pull-request-delivery.yml  | started by a pull request event too                     |
      | pull-request-delivery.yml  | without the delivery environment                        |
      | pull-request-delivery.yml  | that can publish from a tag                             |
      | pull-request-delivery.yml  | without the owner condition                             |
      | pull-request-delivery.yml  | without the condition on who runs it again              |
      | pull-request-delivery.yml  | that any workflow of main may call                      |
      | pull-request-delivery.yml  | that a called workflow may use for a request ready to merge |
      | bands.yml                  | started by a push too                                   |
      | bands.yml                  | that runs on another branch                             |
      | bands.yml                  | that diagnoses without a breach                         |
      | bands.yml                  | that asks the model again when its failed jobs alone are run again |
      | bands.yml                  | whose diagnosis names another environment              |
      | bands.yml                  | that checks out the default branch by its name          |
      | bands.yml                  | that proposes a request ready to merge                  |
      | bands.yml                  | that proposes a title of the model                      |
      | bands.yml                  | that hands the delivery key to a job of its own         |
      | bands.yml                  | that names the subscription token                       |
      | codebase-scan.yml          | started by a push too                                   |
      | codebase-scan.yml          | that scans another branch                               |
      | codebase-scan.yml          | that scans when no part is due                          |
      | codebase-scan.yml          | that reads the parts one after the other                |
      | codebase-scan.yml          | whose failed part stops the others                      |
      | codebase-scan.yml          | whose rerun of one part reads the list of another attempt |
      | codebase-scan.yml          | whose rerun of all its jobs may read an old commit      |
      | codebase-scan.yml          | that names the subscription token                       |
      | codebase-scan-part.yml     | started by a pull request event too                     |
      | codebase-scan-part.yml     | that any workflow of main may ask for                   |
      | codebase-scan-part.yml     | that puts the findings in the environment of a step     |
      | codebase-scan-part.yml     | that puts every output of the scan in the environment of a step |
      | codebase-scan-part.yml     | that decides a job on the findings                      |
      | codebase-scan-part.yml     | that gives the findings as an input                     |
      | codebase-scan-part.yml     | that forgets what a pass left out                       |
      | codebase-scan-part.yml     | that counts a part as read whole after a job that failed |
      | codebase-scan-part.yml     | that counts a part as read whole though something new was found |
      | codebase-scan-part.yml     | that ends green with a flaw in no alert                 |
      | codebase-scan-part.yml     | that says a flaw is in no alert only when none was published |
      | codebase-scan-part.yml     | that asks the model again though another run read the part |
      | codebase-scan-part.yml     | that may leave out the question whether another run read the part |
      | codebase-scan-part.yml     | that holds an intent when nothing was published         |
      | codebase-scan-part.yml     | that checks out the default branch by its name          |
      | codebase-scan-report.yml   | started by a pull request event too                     |
      | codebase-scan-report.yml   | that any workflow of main may ask for                   |
      | codebase-scan-report.yml   | that takes the findings as an input                     |
      | codebase-scan-report.yml   | whose verdicts leave with the findings                  |
      | codebase-scan-report.yml   | that puts the verdicts in the environment of a step     |
      | codebase-scan-report.yml   | that puts every output of the judge in the environment of a step |
      | codebase-scan-report.yml   | that gives the verdicts as an input                     |
      | codebase-scan-report.yml   | that asks the model again though another run read the part |
      | codebase-scan-report.yml   | that may leave out the question whether another run read the part |
      | codebase-scan-report.yml   | that publishes without a verdict                        |
      | codebase-scan-report.yml   | that asks the second session about nothing              |
      | codebase-scan-report.yml   | that waits for an answer when there is nothing to judge |
      | codebase-scan-publish.yml  | started by a pull request event too                     |
      | codebase-scan-publish.yml  | that any workflow of main may ask for                   |
      | codebase-scan-publish.yml  | that takes the findings as an input                     |
      | codebase-scan-publish.yml  | that takes the verdicts as an input                     |
      | codebase-scan-publish.yml  | that publishes two parts of an area at once             |
      | codebase-scan-publish.yml  | that drops a part that waits to be published            |
      | pull-request-delivery.yml  | that exposes the delivery key to the shell              |
      | pull-request-delivery.yml  | that grants content writes to the stage App             |
      | pull-request-delivery.yml  | that covers every installed repository                  |
      | pull-request-delivery.yml  | that writes an input into its shell                     |
      | owner-approval.yml         | that asks for the delivery key elsewhere                |
      | watch.yml                  | that asks for the delivery key elsewhere                |
      | claude-review.yml          | started by a pull request event too                     |
      | loop-stage.yml             | started by a pull request event too                     |
      | claude-security-review.yml | started by a pull request event too                     |
      | claude.yml                 | started by a review of a pull request too               |
      | claude.yml                 | started by a comment of a review too                    |
      | claude.yml                 | started by a pull request event too                     |
      | claude.yml                 | started by hand too                                     |
      | claude-review.yml          | started by pull_request_target                          |
      | claude-review.yml          | started by hand too                                     |
      | claude-review.yml          | that checks out the default branch by its name          |
      | claude-review.yml          | that checks out the head commit of the request          |
      | claude-security-review.yml | that checks out the head branch of the request          |
      | claude-review-retry.yml    | that checks out the default branch by its name          |
      | claude.yml                 | that checks out the default branch by its name          |
      | claude-review.yml          | whose model job names another environment               |
      | claude-security-review.yml | whose model job names another environment               |
      | claude.yml                 | whose model job names another environment               |
      | loop-stage.yml             | whose model job names another environment               |
      | bands.yml                  | whose model job names another environment               |
      | codebase-scan-part.yml     | whose model job names another environment               |
      | codebase-scan-report.yml   | whose model job names another environment               |
      | claude-review.yml          | whose model job names no environment                    |
      | claude-security-review.yml | whose model job names no environment                    |
      | claude.yml                 | whose model job names no environment                    |
      | loop-stage.yml             | whose model job names no environment                    |
      | bands.yml                  | whose model job names no environment                    |
      | codebase-scan-part.yml     | whose model job names no environment                    |
      | codebase-scan-report.yml   | whose model job names no environment                    |
      | claude-review.yml          | whose model job asks for an identity token              |
      | claude-security-review.yml | whose model job asks for an identity token              |
      | claude.yml                 | whose model job asks for an identity token              |
      | loop-stage.yml             | whose model job asks for an identity token              |
      | bands.yml                  | whose model job asks for an identity token              |
      | codebase-scan-part.yml     | whose model job asks for an identity token              |
      | codebase-scan-report.yml   | whose model job asks for an identity token              |
      | claude-review.yml          | whose model is paid by a token of a variable            |
      | claude-security-review.yml | whose model is paid by a token of a variable            |
      | claude.yml                 | whose model is paid by a token of a variable            |
      | loop-stage.yml             | whose model is paid by a token of a variable            |
      | bands.yml                  | whose model is paid by a token of a variable            |
      | codebase-scan-report.yml   | whose model is paid by a token of a variable            |
      | claude-review.yml          | whose job without a model names the environment of the subscription |
      | loop-stage.yml             | whose job without a model names the environment of the subscription |
      | watch.yml                  | whose job without a model names the environment of the subscription |
      | claude-review.yml          | that exchanges under a federation rule beside the subscription |
      | claude.yml                 | that exchanges under a federation rule beside the subscription |
      | claude-review.yml          | that names the subscription token                       |
      | loop-stage.yml             | that names the subscription token                       |
      | claude-review.yml          | whose action asks for the token of the Claude app       |
      | claude.yml                 | whose action asks for the token of the Claude app       |
      | watch.yml                  | that names the subscription token                       |
      | gate.yml                   | that names the subscription token                       |
      | claude.yml                 | that names the subscription token                       |
      | claude.yml                 | that names an API key of the model                      |
      | claude-review.yml          | that names an API key of the model                      |
      | gate.yml                   | that names the subscription token between square brackets |
      | gate.yml                   | that names the subscription token between square brackets and double quotes |
      | claude.yml                 | that names the subscription token in other capitals     |
      | gate.yml                   | that reads every secret at once                         |
      | claude.yml                 | that reads a secret by a name it computes               |
      | claude.yml                 | that names the subscription token in a condition without markers |
      | gate.yml                   | whose called workflow inherits every secret             |
      | gate-push.yml              | whose called workflow inherits every secret             |
      | gate-run.yml               | whose called workflow inherits every secret             |
      | claude.yml                 | that gives the action a credential of the model from a variable |
      | claude.yml                 | that sets a credential of the model in its environment  |
      | claude.yml                 | without the guard of the base of the pull request       |
      | claude.yml                 | whose guard of the base runs for no pull request        |
      | claude.yml                 | whose guard of the base may fail                        |
      | claude.yml                 | whose guard of the base does not compare it             |
      | claude.yml                 | whose guard of the base is followed by a step no rule reads |
      | watch.yml                  | that exchanges under the rule of the reviews            |
      | watch.yml                  | that exchanges under the rule of the bot                |
      | claude-review.yml          | that exchanges under the rule of the bot                |
      | pipeline-after-merge.yml   | started by a pull request event too                     |
      | pipeline-after-merge.yml   | started by a review of a pull request too               |
      | pipeline-after-merge.yml   | started by pull_request_target                                                |
      | pipeline-after-merge.yml   | whose run by hand decides on any branch                                       |
      | pipeline-after-merge.yml   | whose run by hand is known by the event alone, on a second path               |
      | pipeline-after-merge.yml   | whose run by hand takes another input                                         |
      | pipeline-after-merge.yml   | whose job of a merge needs no decision                                        |
      | pipeline-after-merge.yml   | whose job with the key of the verdict names no environment |
      | pipeline-after-merge.yml   | whose job with the key of the verdict may write checks itself |
      | pipeline-after-merge.yml   | whose job with the key of the verdict holds every permission |
      | pipeline-after-merge.yml   | whose job with the key of the verdict checks out the head of the pull request |
      | pipeline-after-merge.yml   | whose job with the key of the verdict names no commit to check out            |
      | pipeline-after-merge.yml   | whose job with the key of the verdict leaves the credential of its checkout   |
      | pipeline-after-merge.yml   | whose job with the key of the verdict installs packages                       |
      | pipeline-after-merge.yml   | that gives the key of the verdict to the action at a tag                      |
      | pipeline-after-merge.yml   | that asks for every permission of the App of the verdict                      |
      | pipeline-after-merge.yml   | that gives the key of the verdict to the program too                          |
      | pipeline-after-merge.yml   | that gives the key of the verdict to the program instead                      |
      | pipeline-after-merge.yml   | whose resolver names an environment                                           |
      | pipeline-after-merge.yml   | that asks for the delivery key elsewhere                                      |
      | pipeline-after-merge.yml   | that checks out the default branch by its name                                |
      | claude-review.yml          | that asks for the key of the verdict elsewhere                                |
      | owner-approval.yml         | that asks for the key of the verdict elsewhere                                |

  Scenario: the request is the one file of the reviews that GitHub takes from the pull request, and it holds nothing
    Then the request of the reviews holds no permission, no secret, no checkout and no action, and both reviews wait for it alone

  Scenario Outline: a request of the reviews <kind> is refused
    Then a request of the reviews <kind> is refused

    Examples:
      | kind                        |
      | with a permission           |
      | that names a secret         |
      | with a checkout             |
      | under another name          |
      | started by a pull request target |

  Scenario: what a run of a review is, is written once, and the workflows and the resolver say the same
    scripts/ci_review_runs.py holds the title, the job, the step and the cap of each review, and the job and the steps
    of the verdict. The budget and the retry import it; the resolver, a program in TypeScript, repeats its words.
    Then the two review workflows write the title, the job and the step the reader of the review runs names
    And the resolver of the merge chain reads a review run by the words of that reader

  Scenario Outline: a copy <kind> is refused by the rule of the one reader
    Then a copy <kind> is refused by the rule of the one reader

    Examples:
      | kind                                                          |
      | of claude-review.yml whose title does not name the head       |
      | of claude-review.yml whose title names the head before the branch |
      | of claude-review.yml whose model job has another name         |
      | of claude-security-review.yml whose model step has another name |
      | of claude-review.yml whose verdict job has another name       |
      | of claude-review.yml whose step of approval has another name  |

  Scenario Outline: a resolver that <kind> is refused by the rule of the one reader
    Then a resolver that <kind> is refused by the rule of the one reader

    Examples:
      | kind                                              |
      | reads another title                               |
      | reads a part of the title                         |
      | reads a run of another file                       |
      | reads a run another event started                 |
      | reads a run on another branch                     |
      | reads the verdict in another job                  |
      | reads a third step as an approval                 |
      | reads a block as an approval                      |

  Scenario Outline: the reader of the review runs keeps a run <run>: <kept>
    When the reader of the review runs is given a run "<run>"
    Then the reader keeps that run: "<kept>"

    Examples:
      | run                                             | kept |
      | of the default branch's file, bound to a head   | yes  |
      | started by a pull request event                 | no   |
      | on another branch than main                     | no   |
      | of another workflow file                        | no   |
      | whose title names no head                       | no   |
      | whose title holds a third word after the head   | no   |
      | whose title is that of the security review      | no   |

  Scenario: the model of each Claude session is one descriptive file, read by every workflow that runs the action
    Given the committed models of the Claude sessions
    Then the reader of the models gives a model for each session, and every action takes its model from it

  Scenario Outline: models of the Claude sessions <kind> are refused
    Given the committed models of the Claude sessions
    Then models of the Claude sessions <kind> are refused

    Examples:
      | kind                                           |
      | without the model of the bot                   |
      | with a session no workflow runs                |
      | whose model carries an argument of the command line |
      | whose model is not a text                      |
      | that are not JSON                              |

  Scenario Outline: a copy of "<file>" with its model written in the workflow is refused
    Then a copy of "<file>" with its model written in the workflow is refused

    Examples:
      | file                       |
      | bands.yml                  |
      | claude.yml                 |
      | claude-review.yml          |
      | claude-security-review.yml |
      | codebase-scan-part.yml     |
      | codebase-scan-report.yml   |

  Scenario Outline: the publisher of the review renders an answer <answer> with the verdict <verdict>
    When the publisher of the review renders an answer "<answer>"
    Then the comment of the review ends with the link of its run, then the verdict "<verdict>"
    And nothing of the answer is outside a code span

    Examples:
      | answer                                              | verdict |
      | that approves                                       | approve |
      | that blocks with a blocker                          | block   |
      | that approves and yet holds a blocker               | block   |
      | that blocks without a blocker                       | block   |
      | whose summary mentions an app                       | approve |
      | whose summary holds a verdict line of its own       | block   |
      | whose note holds a link, an image and HTML          | approve |
      | whose blocker closes its code span                  | block   |

  Scenario Outline: the publisher of the review renders the verdict <verdict> for an answer <answer> on an input <input>
    The author controls what cuts the input: a huge file ends the diff before the file that matters, and more files
    than the review reads keep its version at the head out. So an approval given on an input that is not the whole
    pull request is rendered `block`, with a fixed line, whatever the reviewer answered; only the writer's exact word
    for a whole input lets the reviewer's verdict through, and a value that is not the writer's is not published.
    When the publisher of the review renders an answer "<answer>" for an input "<input>"
    Then the comment of the review ends with the link of its run, then the verdict "<verdict>"
    And the comment of the review says of its input: "<said>"
    And nothing of the answer is outside a code span

    Examples:
      | answer                        | input                                       | verdict | said                                                                               |
      | that approves                 | said to be whole                            | approve |                                                                                    |
      | that blocks without a blocker | said to be whole                            | block   |                                                                                    |
      | that blocks with a blocker    | said to be whole                            | block   |                                                                                    |
      | that approves                 | whose diff was cut                          | block   | pr.diff cut at 1048576 of 2000000 bytes                                            |
      | that approves                 | whose head has files not given              | block   | 3 of 250 files of the head not given                                               |
      | that approves                 | cut in both ways                            | block   | pr.diff cut at 1048576 of 2000000 bytes; 3 of 250 files of the head not given     |
      | that blocks with a blocker    | whose diff was cut                          | block   | pr.diff cut at 1048576 of 2000000 bytes                                            |
      | that approves                 | cut in many ways                            | block   | 1 files of a kind not given; 2 files of a kind not given; 3 files of a kind not given; 4 files of a kind not given; 5 files of a kind not given; 6 files of a kind not given; 7 files of a kind not given; 8 files of a kind not given |
      | that approves                 | the writer said nothing of                  | block   | the writer of the input did not say that it is complete                            |
      | that approves                 | the writer left empty                       | block   | the writer of the input did not say that it is complete                            |
      | that approves                 | said to be whole by another word            | block   | the writer of the input did not say that it is complete                            |
      | that approves                 | said to be whole and cut at once            | block   | the writer of the input did not say that it is complete                            |
      | that approves                 | said to be cut without what was cut         | block   | the writer of the input did not say that it is complete                            |
      | that approves                 | whose cut is not in the words of the writer | block   | the writer of the input did not say that it is complete                            |
      | that approves                 | whose cut names an account                  | block   | the writer of the input did not say that it is complete                            |

  Scenario Outline: a copy of the publisher <kind> gives no block
    Then a copy of the publisher <kind> gives no block for an input "<input>"

    Examples:
      | kind                                                                 | input                            |
      | that ignores what the writer said of the input                       | whose diff was cut               |
      | that takes an input the writer said nothing of for a whole one       | the writer said nothing of       |
      | that takes any word of the writer for a whole input                  | said to be whole by another word |
      | that takes an input said to be whole and cut at once for a whole one | said to be whole and cut at once |

  Scenario: an approval of a cut input is posted as a block, and the summary of the job says what was cut
    When the publisher of the review posts an answer when "the answer approves an input whose diff was cut"
    Then the comment posted and the summary of the job say of the input: "pr.diff cut at 1048576 of 2000000 bytes"

  Scenario Outline: the publisher of the review refuses an answer <answer>
    When the publisher of the review renders an answer "<answer>"
    Then the publisher of the review refuses it and prints nothing

    Examples:
      | answer                                  |
      | that is not JSON                        |
      | without a verdict                       |
      | with a verdict that is neither          |
      | with four notes                         |
      | with a key the shape does not hold      |
      | that holds the shape of a credential    |
      | that holds a credential cut by a zero-width space |

  Scenario Outline: the publisher of the review, when <situation>, writes the verdict "<verdict>" and exits <code>
    The verdict is written for the workflow only once the comment is posted: a verdict no reader can see merges nothing.
    When the publisher of the review posts an answer when "<situation>"
    Then the publisher of the review exits <code>, having written the verdict "<verdict>"

    Examples:
      | situation                                   | verdict | code |
      | the answer approves                         | approve | 0    |
      | the answer blocks                           | block   | 0    |
      | the answer is refused                       |         | 0    |
      | gh fails                                    |         | 3    |
      | the number of the pull request is not one   |         | 2    |
      | the head is not what the workflow writes    |         | 0    |
      | the head is not a commit                    |         | 0    |
      | the answer approves an input whose diff was cut    | block | 0 |
      | the answer approves an input that carries terminal control bytes | block | 0 |
      | the input was refused for its terminal control bytes | block | 0 |
      | the answer approves an input the writer left empty | block | 0 |
      | every part of three approves                | approve | 0    |
      | the last part of three alone blocks         | block   | 0    |
      | the first part of two alone holds a blocker | block   | 0    |
      | the last part of two has no answer          |         | 0    |
      | one part of two blocks and the other has no answer |  | 0    |
      | one part of two has an answer that is refused |       | 0    |
      | a part has no answer on an input whose diff was cut | | 0    |
      | a session that approved is started again and gives no answer | | 0 |
      | a session that found a blocker is started again and gives no answer | | 0 |
      | the one session found a blocker, then nothing that can be read | | 0 |
      | a session that approved is started again and its machine is lost | | 0 |
      | a session that found a blocker is started again and fails | | 0 |
      | the job is not told how the sessions ended | | 0 |
      | the input could not be written              |         | 0    |
      | the job of the input got no machine         |         | 0    |
      | a session started again gives the answer it had not given | approve | 0 |
      | the last of ten attempts of a session approves | approve | 0 |
      | a session started again does not name the blocker of its first attempt | block | 0 |

  Scenario Outline: a copy of the publisher <kind> approves what the committed one does not
    What the facts lead to is proved (rattle/pull_review); that the publisher gives them is shown here.
    Then a copy of the publisher <kind> approves when "<situation>"

    Examples:
      | kind                                  | situation                                   |
      | that forgets a part without an answer | the last part of two has no answer          |
      | that hears the first part alone       | the last part of three alone blocks         |
      | that takes a blocker for a remark     | the first part of two alone holds a blocker |
      | that forgets what an attempt before found | a session started again does not name the blocker of its first attempt |
      | that does not ask how the sessions ended | a session that approved is started again and its machine is lost |

  Scenario Outline: a review without a verdict says why when <situation>
    A session started again that fails hands nothing over: the answer of its attempt before is still there, and is no
    word of the session that failed.
    When the publisher of the review posts an answer when "<situation>"
    Then the comment posted when "<situation>" says what is missing, what was found and where to start again

    Examples:
      | situation                                                           |
      | one part of three holds a blocker and the two others have no answer |
      | the session of a pull request of one part has no answer             |
      | a session that approved is started again and its machine is lost    |
      | a session that found a blocker is started again and fails           |
      | a session that found a blocker is started again and gives no answer |
      | the one session found a blocker, then nothing that can be read      |
      | the input could not be written                                      |
      | the job of the input got no machine                                 |

  Scenario: a blocker that a session found stays open when the session is started again and does not name it
    A session started again has the input it had, and nobody tells it what its first attempt found: its silence says
    nothing of it.
    When the publisher of the review posts an answer when "a session started again does not name the blocker of its first attempt"
    Then the comment posted lists the blocker as one that an attempt before found, and as no other

  Scenario: a refused answer of the review is replaced by a fixed notice, and nothing of it is published
    When the publisher of the review posts an answer when "the answer is refused"
    Then the comment posted is the fixed notice of a refused review, without a verdict

  Scenario: the shape of the review is a schema its publisher checks and the command line can carry
    Then the shape of the review holds a verdict, a summary, bounded blockers and at most three notes
