Feature: The two jobs that follow a merge run again without doing anything twice (application and composition root)
  The programs `test` and `close` are the jobs test and close-issues of pipeline-after-merge.yml. A merge with the token of
  a workflow starts no run and closes no issue, so they do both. A run of the chain that lost an answer starts a new one,
  which hands them the same merges again (docs/design/journal/445.md): what was done stays, what was not said is said, and
  an issue that somebody opened again since the merge stays open. A refusal of GitHub is written as settled, a silence is
  not. GitHub is held in memory behind the client of its API, each address exact, each list filtered as GitHub filters it.

  Rule: the issues of each pull request that was merged are closed once

    Scenario: each issue is closed, then said to be, in the order of the pull requests
      Given the resolver merged #7, which names the issues 12 and 13, and #8, which names 14
      When the job that closes the issues runs for "7 8"
      Then the job ends well, saying:
        | #12 closed by #7 |
        | #13 closed by #7 |
        | #14 closed by #8 |
      And GitHub was asked to write, in this order:
        | PATCH /repos/o/r/issues/12 {"state":"closed","state_reason":"completed"}                                                                                |
        | POST /repos/o/r/issues/12/comments {"body":"Closed by #7, merged by the resolver (its GITHUB_TOKEN merge does not trigger GitHub's closing keywords)."} |
        | PATCH /repos/o/r/issues/13 {"state":"closed","state_reason":"completed"}                                                                                |
        | POST /repos/o/r/issues/13/comments {"body":"Closed by #7, merged by the resolver (its GITHUB_TOKEN merge does not trigger GitHub's closing keywords)."} |
        | PATCH /repos/o/r/issues/14 {"state":"closed","state_reason":"completed"}                                                                                |
        | POST /repos/o/r/issues/14/comments {"body":"Closed by #8, merged by the resolver (its GITHUB_TOKEN merge does not trigger GitHub's closing keywords)."} |
      When it runs again for "7 8"
      Then the job ends well, saying:
        | #12 is closed already |
        | #13 is closed already |
        | #14 is closed already |
      And GitHub was asked to write nothing

    Scenario: an issue is read no more than it takes, and closed before it is said to be
      Given the resolver merged #7, which names the issue 12, open, with a hundred labels
      When the job that closes the issues runs for "7"
      Then GitHub was asked, in this order:
        | POST /graphql #7 null                               |
        | GET /repos/o/r/issues/12/events?per_page=100&page=1 |
        | PATCH /repos/o/r/issues/12                          |
        | POST /repos/o/r/issues/12/comments                  |

    Scenario Outline: an issue <what> is closed
      Given the resolver merged #7, which names the issue 12, <what>
      When the job that closes the issues runs for "7"
      Then the job ends well, saying:
        | #12 closed by #7 |
      And GitHub was asked to write, in this order:
        | PATCH /repos/o/r/issues/12 {"state":"closed","state_reason":"completed"}                                                                                |
        | POST /repos/o/r/issues/12/comments {"body":"Closed by #7, merged by the resolver (its GITHUB_TOKEN merge does not trigger GitHub's closing keywords)."} |

      Examples:
        | what                                |
        | open                                |
        | open, with a hundred labels         |
        | open, with a hundred and one labels |
        | opened again before the merge       |
        | labeled after the merge             |

    Scenario Outline: an issue <what> is left as it is
      Given the resolver merged #7, which names the issue 12, <what>
      When the job that closes the issues runs for "7"
      Then the job ends well, saying:
        | <said> |
      And GitHub was asked to write nothing

      Examples:
        | what                                                            | said                                                  |
        | an incident                                                     | #12 is an incident: a person closes it                |
        | an incident under a hundred other labels                        | #12 is an incident: a person closes it                |
        | that of another repository                                      | o/another#12: another repository, left alone          |
        | closed by a person                                              | #12 is closed already                                 |
        | closed by an account that is gone                               | #12 is closed already                                 |
        | closed by this account, which said why                          | #12 is closed already                                 |
        | closed by this account, which said why under a hundred comments | #12 is closed already                                 |
        | opened again at the second of the merge                         | #12 was opened again after the merge of #7: left open |
        | opened again after the merge                                    | #12 was opened again after the merge of #7: left open |
        | opened again after the merge and a hundred events               | #12 was opened again after the merge of #7: left open |

    Scenario Outline: an issue <what> is told why
      Given the resolver merged #7, which names the issue 12, <what>
      When the job that closes the issues runs for "7"
      Then the job ends well, saying:
        | #12 closed by #7 |
      And GitHub was asked to write, in this order:
        | POST /repos/o/r/issues/12/comments {"body":"Closed by #7, merged by the resolver (its GITHUB_TOKEN merge does not trigger GitHub's closing keywords)."} |

      Examples:
        | what                                                            |
        | closed by this account, which said nothing                      |
        | closed by this account, which said another thing                |
        | closed by this account, whose words somebody else wrote         |
        | closed by this account, which said why of an earlier time alone |

    Scenario Outline: the answer about "<call>" is lost, <how>
      Given the resolver merged #7, which names the issue 12, open
      And GitHub answers "<call>" with 502 once<did>
      When the job that closes the issues runs for "7"
      Then the job is lost with "close-issues: GitHub <call>: HTTP 502"
      When it runs again for "7"
      Then the issue 12 is closed, and said once to be, by "Closed by #7, merged by the resolver (its GITHUB_TOKEN merge does not trigger GitHub's closing keywords)."

      Examples:
        | call                               | how                         | did                 |
        | PATCH /repos/o/r/issues/12         | and GitHub closed it        | , though it does it |
        | PATCH /repos/o/r/issues/12         | and GitHub did not close it |                     |
        | POST /repos/o/r/issues/12/comments | and GitHub wrote it         | , though it does it |
        | POST /repos/o/r/issues/12/comments | and GitHub did not write it |                     |

    Scenario Outline: a pull request that a person merged is left to GitHub
      Given "<login>" merged #7, which names the issue 12
      When the job that closes the issues runs for "7"
      Then the job ends well, saying:
        | PR #7 merged by <login>: GitHub closes its issues |
      And GitHub was asked to write nothing

      Examples:
        | login                     |
        | o                         |
        | github-actions-of-another |

  Rule: a refusal is said once and keeps no other issue open, a silence ends the job

    Scenario: an issue that GitHub refuses to close keeps no other open
      Given the resolver merged #7, which names the issues 12 and 13, and #8, which names 14
      And GitHub answers "PATCH /repos/o/r/issues/12" with 410
      And GitHub answers "PATCH /repos/o/r/issues/14" with 403
      When the job that closes the issues runs for "7 8"
      Then the job refuses with "close-issues: #12: GitHub PATCH /repos/o/r/issues/12: HTTP 410; #14: GitHub PATCH /repos/o/r/issues/14: HTTP 403"
      And GitHub was asked to write, in this order:
        | PATCH /repos/o/r/issues/12 {"state":"closed","state_reason":"completed"}                                                                                |
        | PATCH /repos/o/r/issues/13 {"state":"closed","state_reason":"completed"}                                                                                |
        | POST /repos/o/r/issues/13/comments {"body":"Closed by #7, merged by the resolver (its GITHUB_TOKEN merge does not trigger GitHub's closing keywords)."} |
        | PATCH /repos/o/r/issues/14 {"state":"closed","state_reason":"completed"}                                                                                |

    Scenario: a pull request that GitHub does not know keeps no issue of another open
      Given the resolver merged #7, which names the issues 12 and 13, and #8, which names 14
      And GitHub does not know #7
      When the job that closes the issues runs for "7 8"
      Then the job refuses with "close-issues: #7: GitHub POST /graphql: the answer holds errors"
      And GitHub was asked to write, in this order:
        | PATCH /repos/o/r/issues/14 {"state":"closed","state_reason":"completed"}                                                                                |
        | POST /repos/o/r/issues/14/comments {"body":"Closed by #8, merged by the resolver (its GITHUB_TOKEN merge does not trigger GitHub's closing keywords)."} |

    Scenario: an issue without an answer ends the job, and the next ones wait for the new run
      Given the resolver merged #7, which names the issues 12 and 13, and #8, which names 14
      And GitHub answers "PATCH /repos/o/r/issues/12" with 502
      When the job that closes the issues runs for "7 8"
      Then the job is lost with "close-issues: GitHub PATCH /repos/o/r/issues/12: HTTP 502"
      And GitHub was asked to write, in this order:
        | PATCH /repos/o/r/issues/12 {"state":"closed","state_reason":"completed"} |

    Scenario: a pull request that GitHub does not say yet to be merged is read again by a new run
      Given the resolver merged #7, which names the issue 12, open
      And GitHub does not say yet that #7 is merged
      When the job that closes the issues runs for "7"
      Then the job is lost with "close-issues: GitHub does not say yet that #7 is merged"
      And GitHub was asked to write nothing

    Scenario: a pull request that GitHub gives in part is read again by a new run
      What each part left out does is in features/descriptive/oncall-workflow.feature.
      Given the resolver merged #7, which names the issue 12, open
      And GitHub leaves out who merged #7
      When the job that closes the issues runs for "7"
      Then the job is lost with "close-issues: GitHub did not give the whole of what #7 closes"
      And GitHub was asked to write nothing

    Scenario Outline: the pull requests "<given>" are refused before GitHub is asked anything
      Given the resolver merged #7, which names the issue 12, open
      When the job that closes the issues runs for "<given>"
      Then the job refuses with "close-issues: invalid PR numbers"
      And GitHub was asked to write nothing

      Examples:
        | given  |
        | (none) |
        | 7 x    |
        | 07     |

    Scenario: the pull requests come from two jobs, one of which may give none
      Given the resolver merged #7, which names the issue 12, closed by a person
      When the job that closes the issues runs for " 7"
      Then the job ends well, saying:
        | #12 is closed already |
      When it runs again for "7 "
      Then the job ends well, saying:
        | #12 is closed already |

  Rule: the gate runs once on each merge commit

    Scenario: the gate is started on each commit that has no run of it
      Given the push entry of the gate "has no run" on the commit "<a>"
      And the push entry of the gate "was asked for another commit, and refused it" on the commit "<b>"
      And the push entry of the gate "succeeded on another branch" on the commit "<c>"
      And the push entry of the gate "was asked for another commit, and runs" on the commit "<d>"
      When the job that tests the merges runs for "<a> <b> <c> <d>"
      Then the job ends well, saying:
        | <a>: its gate is started |
        | <b>: its gate is started |
        | <c>: its gate is started |
        | <d>: its gate is started |
      And GitHub was asked to write, in this order:
        | POST /repos/o/r/actions/workflows/gate-push.yml/dispatches {"ref":"main","inputs":{"sha":"<a>"}} |
        | POST /repos/o/r/actions/workflows/gate-push.yml/dispatches {"ref":"main","inputs":{"sha":"<b>"}} |
        | POST /repos/o/r/actions/workflows/gate-push.yml/dispatches {"ref":"main","inputs":{"sha":"<c>"}} |
        | POST /repos/o/r/actions/workflows/gate-push.yml/dispatches {"ref":"main","inputs":{"sha":"<d>"}} |

    Scenario Outline: a commit whose gate <how> is left, and the next one is not
      Given the push entry of the gate "<how>" on the commit "<a>"
      When the job that tests the merges runs for "<a> <b>"
      Then the job ends well, saying:
        | <a>: its gate runs already |
        | <b>: its gate is started   |
      And GitHub was asked to write, in this order:
        | POST /repos/o/r/actions/workflows/gate-push.yml/dispatches {"ref":"main","inputs":{"sha":"<b>"}} |

      Examples:
        | how                                        |
        | runs                                       |
        | succeeded, under a hundred runs of nothing |
        | failed                                     |

    Scenario Outline: GitHub that answers the start of a gate with <status> <came>
      Given the push entry of the gate "has no run" on the commit "<a>"
      And GitHub answers "POST /repos/o/r/actions/workflows/gate-push.yml/dispatches" with <status>
      When the job that tests the merges runs for "<a>"
      Then the job <came> with "test: GitHub POST /repos/o/r/actions/workflows/gate-push.yml/dispatches: HTTP <status>"

      Examples:
        | status | came    |
        | 502    | is lost |
        | 422    | refuses |

    Scenario Outline: the commits "<given>" are refused before GitHub is asked anything
      Given the push entry of the gate "has no run" on the commit "<a>"
      When the job that tests the merges runs for "<given>"
      Then the job refuses with "test: invalid merge commits"
      And GitHub was asked to write nothing

      Examples:
        | given    |
        | (none)   |
        | main     |
        | <a> main |
