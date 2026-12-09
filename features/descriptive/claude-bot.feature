Feature: The @claude bot cannot weigh on a verdict and never runs the file of a pull request
  .github/workflows/claude.yml (journal §192, after Spec's claude.yml). GitHub serves a comment and an issue event from
  the default branch, a review and a review comment from the pull request's merge commit: the bot is started by the
  first two only. Three jobs. The job of the request holds no credential of the model: it alone reaches for the commit
  the request targets, fetches it as data and hands it on as one archive. The model runs in the one job that names the
  subscription token and its environment, which reads the files of the bot and nothing more, has no identity token and
  checks out nothing of the request; its session gets the file tools on the unpacked target and an environment written
  whole by .github/claude/prepare.py. The publisher runs no model and no code of the request: the guard of the comments
  of claude[bot] (.github/claude-review/comment-guard.py, tool claude_mention_answer) reads the reply before any token
  of the Claude app exists, and a refused reply publishes nothing (features/descriptive/comment-guard.feature). Each
  rule has a broken copy refused.

  Scenario: the workflow of the @claude bot holds its rules
    Then the workflow of the @claude bot holds its rules

  Scenario Outline: a workflow of the @claude bot <kind> is refused
    Then a workflow of the @claude bot <kind> is refused

    Examples:
      | kind                                                                  |
      | started by a review                                                   |
      | started by a review comment                                           |
      | started by a pull request target                                      |
      | with an identity token in the model job                               |
      | with a model job that can write the contents                          |
      | with a model job that reads the pull requests                         |
      | with the job token given to the model                                 |
      | with the secret given to the publisher                                |
      | with the model run by the publisher                                   |
      | with the files of the bot taken from the request                      |
      | with a publisher that checks out the request                          |
      | with the target of the request checked out by the model job           |
      | with the target of the request checked out by the job of the request  |
      | with the target of the request fetched by the model job               |
      | with the subscription token named by the job that fetches the target  |
      | with an identity token in the job of the request                      |
      | with a job of the request that can write the contents                 |
      | with a job of the request in the environment of the token             |
      | with a publisher in the environment of the token                      |
      | with a model job outside the environment of the token                 |
      | with a model job in another environment                               |
      | with a model job that does not wait for the request                   |
      | with the request kept as its files, not as one archive                |
      | with a model job that does not unpack the request by request.py       |
      | without the managed settings before the model                         |
      | with a model step that may fail                                       |
      | with a publisher that runs whatever the model concluded               |
      | with the job token given to the model job by its environment          |
      | with the secret given to the model job by its environment             |
      | with the job token given by the environment of the workflow           |
      | with the secret given by the environment of the workflow              |
      | with an empty environment on the model job                            |
      | with a proof of bubblewrap that differs from the reviews              |
      | with the secret given to the resolver of the request by an index      |
      | with every secret given to the step that records the edits            |
      | with the job token given to the publisher by an index                 |
      | with the secret handed to the publisher by an output of the model job |
      | with the secret given to the upload of the proposal by an index       |
      | with a job of the request that runs on another condition              |
      | with a record that starts a git of its own                            |
      | with a git before the record                                          |
      | without the closed git among the files of the job of the request      |
      | without the closed git among the files of the model job               |
      | without the reader of the closed git among the files of the publisher |

  # The rules compare every value of the workflow with one they write, and search for no text: a secret or the token of
  # the job has no place to be named, in any form of expression, that no assertion reads. Played on every value and
  # every map of the committed file.
  Scenario: no value and no map of the workflow of the @claude bot can name a secret unread
    Then every copy of the workflow of the @claude bot that names a secret in one of its values, or under a key added to one of its maps, is refused

  Scenario: the session of the @claude bot is given the file tools and an environment written whole
    Then the session of the @claude bot is given the file tools and an environment written whole

  Scenario Outline: the model step of the @claude bot given <token> starts no session
    Then the model step of the @claude bot given <token> starts no session and says why

    Examples:
      | token                         |
      | no token                      |
      | an empty token                |
      | a token padded with a newline |

  # The model of the session is the one .github/claude/models.json gives for the bot, read by the one reader of that
  # file (journal §201): a second file changes the argument, a step that writes its model itself does not follow it,
  # and a file the reader refuses starts no session.
  Scenario: the session of the @claude bot is started with the model of the descriptive file
    Then the session of the @claude bot is started with the model of the bot of the committed models, and with that of a second file beside it
    And a model step of the @claude bot that writes its model itself keeps it beside a second file

  Scenario Outline: the model step of the @claude bot beside <models> starts no session
    Then the model step of the @claude bot beside <models> starts no session and names the models

    Examples:
      | models                                                                 |
      | no models                                                              |
      | models that are not JSON                                               |
      | models without that of the bot                                         |
      | models whose model of the bot carries an argument of the command line |

  # The two rules that allow carry the path of the checkout as it is: a path that could end a rule or widen one starts
  # no session.
  Scenario Outline: the model step of the @claude bot refuses a checkout whose path <path>
    Then the model step of the @claude bot refuses a checkout whose path <path>

    Examples:
      | path                                     |
      | holds a comma                            |
      | holds a star                             |
      | holds a parenthesis                      |
      | holds a space                            |
      | is not absolute                          |
      | ends with a slash                        |
      | holds two dots that a real path does not |

  # What the session is told never to write is the label the guard refuses, read by the guard's own reader of
  # verdict.json: a second file changes the word the session is told, and a file the guard refuses starts no session.
  Scenario: the session of the @claude bot is told the word the guard refuses before a colon
    Then the session of the @claude bot is told the label of the committed line of a verdict, and the label of a second line beside a second file

  Scenario Outline: the model step of the @claude bot beside <verdict> starts no session
    Then the model step of the @claude bot beside <verdict> starts no session and says why

    Examples:
      | verdict                                       |
      | no line of a verdict                          |
      | a line of a verdict that is not JSON          |
      | a line of a verdict whose label holds a space |

  Scenario: the managed settings of the @claude bot deny the shell, the web and what a credential sits behind
    Then the committed managed settings of the @claude bot deny the shell, the web and what a credential sits behind

  Scenario Outline: managed settings of the @claude bot <kind> are refused
    Then managed settings of the @claude bot <kind> are refused

    Examples:
      | kind                                        |
      | that allow a shell                          |
      | that allow the web                          |
      | that allow a search of the web              |
      | that allow a notebook edit                  |
      | that let Claude read .git                   |
      | that let Claude read /proc                  |
      | that let Claude read the temp of the runner |
      | that allow auto mode                        |
      | that allow bypass mode                      |
      | that allow reads outside the checkout       |
      | that allow writes outside the checkout      |
      | that let the checkout add hooks             |
      | that set an environment                     |
      | that allow a tool                           |

  Scenario Outline: the publisher of the @claude bot targets <target> for <request>
    Then the publisher of the @claude bot targets "<target>" for <request>

    Examples:
      | request                                                     | target                   |
      | an issue of the owner                                       | claude/issue-3-9 a False |
      | a pull request of the owner from a branch of the repository | feat/x b True            |

  Scenario Outline: the publisher of the @claude bot refuses <request>
    Then the publisher of the @claude bot refuses <request>

    Examples:
      | request                                         |
      | a request sent by another account               |
      | an issue opened by another account              |
      | a closed issue                                  |
      | an event of another repository                  |
      | a pull request from a fork                      |
      | a pull request whose fork was deleted           |
      | a pull request whose head is the default branch |
      | a closed pull request                           |
      | a pull request whose head is not a commit       |

  # The guard is called by the publisher, not by a hook: its place is held here. A refused reply ends the job before the
  # identity token is asked for, so no token of the Claude app ever exists for it; a copy that asks first is caught.
  Scenario Outline: the publisher of the @claude bot refuses a reply with <reply> before any token of the app
    When the publisher of the @claude bot is given a reply with <reply>
    Then it fails with the fixed reason of the guard, and no token of the app was asked for

    Examples:
      | reply           |
      | a verdict line  |
      | a link to a run |

  Scenario: a publisher of the @claude bot that asks for the token before the guard is caught
    Then a publisher that asks for the token of the app before the guard reaches the identity token with a refused reply

  # The publisher lets a reply through on one answer of the guard alone: nothing written, exit 0. The committed guard
  # gives that or its refusal; every other answer is played here with a stand-in in its place, and publishes nothing.
  Scenario Outline: the publisher of the @claude bot publishes nothing when its guard <answer>
    When the publisher of the @claude bot is given a verdict line and a guard that <answer>
    Then it fails with the reason the publisher holds for that answer, and no token of the app was asked for

    Examples:
      | answer                                  |
      | allows the call in words                |
      | asks                                    |
      | refuses in another case                 |
      | refuses without a reason                |
      | refuses with a reason that is not text  |
      | refuses with a blank reason             |
      | writes text that is not JSON            |
      | writes a list                           |
      | writes an empty object                  |
      | writes a decision that is not an object |
      | writes bytes that are not UTF-8         |
      | ends with 1 after writing nothing       |
      | is not there                            |

  Scenario: the publisher of the @claude bot prints the reason of a guard that refuses
    Then a guard that refuses with a reason of its own has that reason printed by the publisher

  Scenario: the publisher of the @claude bot goes on when its guard writes nothing and ends with 0
    Then a guard that writes nothing and ends with 0 lets the publisher reach the identity token
