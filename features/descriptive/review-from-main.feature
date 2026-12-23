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
    which GitHub gives to a job of main alone, named once by each of the ten model jobs and by no other. The main-only delivery environment grants
    each publisher a token for one repository. Only the witness may request write access to contents.
    The key of the App that posts the check of the verdict (journal §407) is named once, by the pinned action that
    mints its token, in the job verdict of pipeline-after-merge.yml: a file workflow_run alone starts, in the
    environment that holds the key, with no write of GITHUB_TOKEN and nothing on disk but the commit of main GitHub
    serves the file from; any other place or shape of that key is refused.
    The reviews and the loop (§350) each require workflow_run. The control bands (§406) start from their schedule or
    by hand, on main alone, and hand the delivery key to the session's entry to the App for a draft.
    The recurring scan (§421) starts as the bands do, in codebase-scan.yml, which reads no secret: it declares the token
    to the file it calls, as GitHub asks, and its rule compares that call whole. The findings reach the file that
    confirms and publishes them as a secret, which GitHub masks in the public logs, and in no other way.
    The trial of the live version (§423) starts as the bands do. The thread of an incident starts from a comment of the
    owner or from the owner closing it, and hands the delivery key to the session's entry to the App for a lesson.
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
      | codebase-scan-report.yml   | workflow_call                   |
      | delivery-witness.yml       | workflow_dispatch               |
      | gate-push.yml              | push workflow_dispatch          |
      | gate-run.yml               | workflow_call                   |
      | gate.yml                   | pull_request                    |
      | intent-delivery.yml        | workflow_dispatch               |
      | live.yml                   | schedule workflow_dispatch      |
      | oncall.yml                 | issue_comment issues            |
      | stage-delivery.yml         | workflow_call                   |
      | build-delivery.yml         | workflow_call                   |
      | loop-stage.yml             | workflow_run                    |
      | pipeline-after-merge.yml   | workflow_run                    |
      | pull-request-delivery.yml  | workflow_call workflow_dispatch |

  Scenario: the drawing of the credentials is held to the jobs that receive the subscription
    README.md shows it (docs/diagrams/explain/credentials.svg): a job added to the list above is added to it.
    Then the drawing of the credentials names each job that holds the subscription, and counts them

  Scenario Outline: a drawing of the credentials with <change> is refused
    Then a drawing of the credentials with <change> is refused

    Examples:
      | change                  |
      | one job fewer           |
      | the count of before     |
      | a file it does not name |

  Scenario: only the named jobs may ask for an identity token
    An identity token in a job is what a federation rule exchanges: the job of the broker alone. No model job asks for
    it (journal §420). The Claude review signs its receipt with it in a job without a model (journal §219), and the
    gate signs its own and exchanges nothing (journal §206): the job of gate.yml and of gate-push.yml that calls
    gate-run.yml, and the one job of gate-run.yml that signs. A job replaces the permissions of its workflow, and `write-all` grants
    the token too.
    Then the jobs that ask for an identity token are exactly:
      | broker-live.yml            | broker-live     |
      | claude-review.yml          | attest          |
      | gate-push.yml              | gate            |
      | gate-run.yml               | sign            |
      | gate.yml                   | gate            |

  Scenario Outline: a copy of "<file>" <kind> is refused by the list of the jobs
    Then a copy of "<file>" <kind> is refused by the list of the jobs

    Examples:
      | file                       | kind                                              |
      | claude.yml                 | with a second job that asks for an identity token |
      | claude-review.yml          | whose first job asks for an identity token too    |
      | loop-stage.yml             | whose first job asks for an identity token too    |
      | claude-security-review.yml | whose first job asks for an identity token too    |
      | claude-review.yml          | whose first job is granted every permission       |
      | gate.yml                   | whose workflow asks for an identity token         |
      | gate-run.yml               | whose workflow asks for an identity token         |
      | gate-push.yml              | whose workflow asks for an identity token         |

  Scenario Outline: a copy of "<file>" <kind> is refused by the rule of the default branch
    Then a copy of "<file>" <kind> is refused by the rule of the default branch

    Examples:
      | file                       | kind                                                    |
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
      | build-delivery.yml         | that exposes the delivery key to the shell              |
      | build-delivery.yml         | that delegates the App key to the Gate                  |
      | build-delivery.yml         | that accepts a different caller                         |
      | build-delivery.yml         | that prepares a different commit                        |
      | build-delivery.yml         | that changes the downloaded artifact                    |
      | build-delivery.yml         | that ignores the Build digest                           |
      | build-delivery.yml         | that skips the Build Gate                               |
      | build-delivery.yml         | that mixes Build attempts                               |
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
      | bands.yml                  | that never asks again about a breach the model did not answer |
      | bands.yml                  | whose diagnosis names another environment              |
      | bands.yml                  | that checks out the default branch by its name          |
      | bands.yml                  | that proposes a request ready to merge                  |
      | bands.yml                  | that proposes a title of the model                      |
      | bands.yml                  | that hands the delivery key to a job of its own         |
      | bands.yml                  | that deploys what a diagnosis asks for                  |
      | bands.yml                  | that goes back whatever the live version holds          |
      | bands.yml                  | that tells of an alert once the model answered          |
      | bands.yml                  | that goes back without a word in the thread             |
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
      | codebase-scan-part.yml     | that asks the model again though another run read the part |
      | codebase-scan-part.yml     | that may leave out the question whether another run read the part |
      | codebase-scan-part.yml     | that holds an intent when nothing was published         |
      | codebase-scan-part.yml     | that checks out the default branch by its name          |
      | codebase-scan-report.yml   | started by a pull request event too                     |
      | codebase-scan-report.yml   | that any workflow of main may ask for                   |
      | codebase-scan-report.yml   | that takes the findings as an input                     |
      | codebase-scan-report.yml   | whose verdicts leave with the findings                  |
      | codebase-scan-report.yml   | that publishes two parts of an area at once             |
      | codebase-scan-report.yml   | that drops a part that waits to be published            |
      | codebase-scan-report.yml   | that asks the model again though another run read the part |
      | codebase-scan-report.yml   | that may leave out the question whether another run read the part |
      | codebase-scan-report.yml   | that publishes without a verdict                        |
      | live.yml                   | started by a push too                                   |
      | live.yml                   | that tries the live version from another branch         |
      | live.yml                   | that asks the model about a failure already said        |
      | live.yml                   | whose session may write in the thread                   |
      | live.yml                   | that tells of a failure once the model answered         |
      | live.yml                   | that opens the incident twice                           |
      | live.yml                   | that names the subscription token                       |
      | live.yml                   | that checks out the default branch by its name          |
      | live.yml                   | whose model job names another environment               |
      | oncall.yml                 | started by a pull request event too                     |
      | oncall.yml                 | that carries out the decision of anyone                 |
      | oncall.yml                 | that reads a decision in any issue                      |
      | oncall.yml                 | that deploys on a decision to go back                   |
      | oncall.yml                 | that goes back from a version the owner did not name    |
      | oncall.yml                 | that leaves a refused decision without an answer        |
      | oncall.yml                 | that may drop a decision                                |
      | oncall.yml                 | that learns from an incident anyone closed              |
      | oncall.yml                 | that learns from an issue anyone opened                 |
      | oncall.yml                 | that proposes a text of the model as the title          |
      | oncall.yml                 | that names the subscription token                       |
      | oncall.yml                 | that checks out the default branch by its name          |
      | oncall.yml                 | whose model job names another environment               |
      | pull-request-delivery.yml  | that anyone who starts the thread of an incident may ask for |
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
      | job-retry.yml           | that checks out the default branch by its name          |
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
      | pipeline-after-merge.yml   | started by hand too                                     |
      | pipeline-after-merge.yml   | whose job with the key of the verdict names no environment |
      | pipeline-after-merge.yml   | whose job with the key of the verdict may write checks itself |
      | pipeline-after-merge.yml   | whose job with the key of the verdict holds every permission |
      | pipeline-after-merge.yml   | whose job with the key of the verdict checks out the head of the pull request |
      | pipeline-after-merge.yml   | whose job with the key of the verdict names no commit to check out |
      | pipeline-after-merge.yml   | whose job with the key of the verdict leaves the credential of its checkout |
      | pipeline-after-merge.yml   | whose job with the key of the verdict installs packages |
      | pipeline-after-merge.yml   | that gives the key of the verdict to the action at a tag |
      | pipeline-after-merge.yml   | that asks for every permission of the App of the verdict |
      | pipeline-after-merge.yml   | that gives the key of the verdict to the program too    |
      | pipeline-after-merge.yml   | that gives the key of the verdict to the program instead |
      | pipeline-after-merge.yml   | whose resolver names an environment                     |
      | pipeline-after-merge.yml   | that asks for the delivery key elsewhere                |
      | pipeline-after-merge.yml   | that checks out the default branch by its name          |
      | claude-review.yml          | that asks for the key of the verdict elsewhere          |
      | owner-approval.yml         | that asks for the key of the verdict elsewhere          |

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

  Scenario: the input of a review is written from the head commit asked for, the diff bounded
    When the input of a review is written for a pull request that "changes two files"
    Then the input holds the diff as GitHub gives it, the paths it changes, and no file of the head
    And the writer says to the job that the input is "complete"
    When the input of a review is written for a pull request that "has a diff above the bound"
    Then the diff of the input keeps its first bytes behind a line that says what was cut

  Scenario Outline: the writer says to the job that the input of a pull request that <situation> is "<said>"
    Whether the reviewer was given the whole pull request is computed by the writer, by a closed rule that asks
    nothing of the model: the diff not cut, the list of the files below the number GitHub stops at, and every file the
    pull request leaves in the tree given under head/. A removed file has no version at the head; a binary below the
    bound is given as its bytes. A cut is said in the writer's fixed words and numbers, never with a path.
    When the input of a review is written for a pull request that "<situation>"
    Then the writer says to the job that the input is "<said>"

    Examples:
      | situation                                                          | said                                                             |
      | adds one file and removes another                                  | complete                                                         |
      | adds a binary file below the bound                                 | complete                                                         |
      | changes two files                                                  | complete                                                         |
      | has a diff above the bound                                         | pr.diff cut at 10 of 46 bytes                                    |
      | hides z.ts behind a huge file and more files than the review reads | pr.diff cut at 10 of 46 bytes; 1 of 3 files of the head not given |
      | changes a file above the bound of one file                         | 1 of 2 files of the head not given                               |
      | changes files above the bound of the whole head                    | 1 of 2 files of the head not given                               |
      | changes a file GitHub does not give                                | 1 of 1 files of the head not given                               |
      | changes files Claude Code would load by their name                 | 2 of 8 files of the head not given                               |
      | changes as many files as GitHub lists                              | the list of the files stops at 2                                 |
      | writes Czech, a symbol and CJK in its diff                         | complete                                                         |
      | adds a binary file whose bytes hold 0x1B and 0x9B                  | complete                                                         |

  Scenario Outline: a copy of the writer <kind> does not pass
    Then a copy of the writer <kind> does not pass for the pull request that "<situation>"

    Examples:
      | kind                                                   | situation                                                          |
      | that says nothing to the job                           | has a diff above the bound                                         |
      | that always says the input is complete                 | hides z.ts behind a huge file and more files than the review reads |
      | that does not count a cut diff                         | has a diff above the bound                                         |
      | that does not count a file of the head it did not give | changes a file above the bound of one file                         |
      | that counts a file as given once it is listed          | hides z.ts behind a huge file and more files than the review reads |

  Scenario: the writer of the input fails when the job gives it no file for its outputs
    When the input of a review is written for a pull request that "is written where the job reads no output"
    Then the writer of the input fails with "GITHUB_OUTPUT is not set: the job could not be told whether the input is complete"

  Scenario: the input of a later review is the whole pull request again
    The reviewer is given nothing of an earlier review, so a diff narrowed to the last push would hide the commit an
    earlier Blocker sits in. The writer reads no commit of an earlier review, even one its environment names: the
    table that stands for `gh` has no answer for a comparison of two commits, and none is asked.
    When the input of a review is written for a pull request that "was reviewed before"
    Then the input holds the whole diff of the pull request again, and no diff since an earlier review

  Scenario: no file of the head is written under a name the pull request chose
    A CLAUDE.md, a .claude directory, a .mcp.json, a path that climbs out: Claude Code loads some by their name, and a
    list of the names to refuse would be open. The names are made by the script; the index says which path each holds.
    When the input of a review is written, with the files of the head, for a pull request that "changes files Claude Code would load by their name"
    Then every file of the input is one the script names, and the index gives the path of each file of the head
    And a file the pull request removes, one GitHub does not give and one above the bound are in the index without a file, each with its reason

  Scenario: a pull request that rewrites the review policy is given the policy of the default branch
    The action restores CLAUDE.md and the .claude directory from the base of a pull request, and not REVIEW.md
    (src/github/operations/restore-config.ts at the pinned commit): read in a tree of the head, the policy would be
    the one the author of the pull request wrote. The writer copies REVIEW.md from the checkout it runs in, which is
    the default branch's commit of the run, before it asks anything of the pull request, and never asks the API for
    it. The REVIEW.md of the head is one of the files under head/, to review like any other (journal §210).
    When the input of a review is written, with the files of the head, for a pull request that "rewrites the review policy"
    Then the policy of the input is the one of the default branch, and the one the pull request wrote is a file of its head
    And the writer says to the job that the input is "complete"
    When the input of a review is written, with the files of the head, for a pull request that "changes files Claude Code would load by their name"
    Then no policy is written for a review that does not ask for one

  Scenario Outline: no review input is written when the default branch <holds> its policy
    Without a whole policy the step fails and no review runs: the copy of the head is never a fallback.
    When the input of a review is written for a pull request that "rewrites the policy of a default branch <holds>"
    Then the writer of the input fails for want of a policy, and nothing of the pull request was asked for

    Examples:
      | holds                       |
      | that holds none             |
      | where it is a link          |
      | where it is a directory     |
      | where it is above its bound |
      | where it is not UTF-8       |

  Scenario Outline: a copy of the writer <kind> gives a policy the default branch does not hold
    Then a copy of the writer <kind> writes another policy, or one where none is due, for the pull request that "<situation>"

    Examples:
      | kind                                                             | situation                                                           |
      | that takes the policy from the head of the pull request          | rewrites the review policy                                          |
      | that follows a link at the name of the policy                    | rewrites the policy of a default branch where it is a link          |
      | that goes on without a policy when the default branch holds none | rewrites the policy of a default branch that holds none             |
      | that takes a policy above its bound                              | rewrites the policy of a default branch where it is above its bound |
      | that takes a policy that is not UTF-8                            | rewrites the policy of a default branch where it is not UTF-8       |

  Scenario Outline: the writer refuses a pull request that <situation>, by name, and gives nothing of it
    Terminal control bytes in a pull request are refused, never let through (gh 2.101 refuses them by itself, and the
    writer never passes --allow-escape-sequences): the reviewer is given one fixed line, the job the cut that says
    why, and the publisher renders block with it (journal §232).
    When the input of a review is written for a pull request that "<situation>"
    Then the writer gives nothing of that pull request, says why, and the job is told it is refused

    Examples:
      | situation                                               |
      | carries terminal control bytes in its diff              |
      | carries the C1 control CSI, U+009B, in its diff         |
      | has a diff gh refuses for its terminal escape sequences |
      | carries terminal control bytes in a file of its head    |
      | names a file with a terminal control byte               |

  Scenario: the writer stops with a named line when GitHub fails to give the diff
    When the input of a review is written for a pull request that "has a diff GitHub fails to give"
    Then the writer stops with one named line and no traceback

  Scenario Outline: the input of a review is not written for a pull request that <situation>
    When the input of a review is written for a pull request that "<situation>"
    Then the writer of the input fails with "<refusal>"

    Examples:
      | situation                              | refusal                                                                            |
      | has another head than the one asked for | the head of the pull request is no longer the commit this review was asked for    |
      | moves its head while the diff is written | the head of the pull request moved while its diff was written                    |
      | is named by something else than a number | PR is not a number or HEAD_SHA is not a commit                                   |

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

  Scenario Outline: the review shows at most three notes and says how many there are: an answer <answer>
    REVIEW.md caps the nits and has the rest given as a count: the count is a field of the answer, so no note is lost
    without a word, and the title of the notes gives the shown and the total.
    When the publisher of the review renders an answer "<answer>"
    Then the comment of the review shows <shown> notes under the title "<title>"

    Examples:
      | answer                                 | shown | title                                              |
      | that approves                          | 0     |                                                    |
      | with three notes and no other          | 3     | **Notes, no action before merge**                  |
      | with three notes of twelve             | 3     | **Notes, no action before merge, 3 of 12 shown**   |
      | with one note of two                   | 1     | **Notes, no action before merge, 1 of 2 shown**    |
      | with a count of notes and none of them | 0     | **Notes, no action before merge, 0 of 5 shown**    |

  Scenario: a review is published whole, however many defects it found and however long it says them
    When the publisher of the review renders 150 blockers of 5000 characters, each on a path of 400 and a title of 300
    Then the comment of the review holds its summary, its note and each of these blockers, whole

  Scenario Outline: the publisher of the review refuses an answer <answer>
    When the publisher of the review renders an answer "<answer>"
    Then the publisher of the review refuses it and prints nothing

    Examples:
      | answer                                  |
      | that is not JSON                        |
      | without a verdict                       |
      | with a verdict that is neither          |
      | with four notes                         |
      | without the count of the other notes    |
      | with a negative count of other notes    |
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

  Scenario: a refused answer of the review is replaced by a fixed notice, and nothing of it is published
    When the publisher of the review posts an answer when "the answer is refused"
    Then the comment posted is the fixed notice of a refused review, without a verdict

  Scenario: the shape of the review is a schema its publisher checks and the command line can carry
    Then the shape of the review holds a verdict, a summary, every blocker, and at most three notes with the count of the others
