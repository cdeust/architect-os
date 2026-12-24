Feature: what a branch owes is played by the launcher of main, on the bytes of its commit
  Journal 433. A branch that changes a prompt, a tool, a profile or a case owes new sessions of the specimens that hold
  it. The launcher of `main` reads the files of the branch from its commit, says which sessions to play, refuses a branch
  that opens what bounds a session, and adds to the register what the sessions left. The decisions are those that
  `rattle/specimen_replay` proves; here they are taken on real files.

  Scenario: What a branch holds is read from its commit, never from the disk
    Given a branch that holds its specimens
    When every file of its checkout is written over
    Then its specimens read as they were committed

  # Each line of the register asks for the files of its specimen again, and each reading starts git.
  Scenario: A file of a branch is read from the repository once
    Given a branch that holds its specimens
    When its brief is read, and its repository is then gone
    Then its brief reads as it was committed

  Scenario Outline: The evidence and the files of a branch are its ordinary files: <what>
    Given a branch where <what>
    Then reading its evidence and its brief gives <evidence> and <brief>

    Examples:
      | what                                      | evidence | brief                                                                                  |
      | nothing changes                           | the text | the text                                                                               |
      | an evidence file and a brief are removed  | nothing  | SPECIMEN_FILE_ABSENT packages/sandbox/specimens/review-anchor/brief.md                 |
      | an evidence file and a brief are links    | nothing  | SPECIMEN_FILE_ABSENT packages/sandbox/specimens/review-anchor/brief.md                 |
      | an evidence file and a brief are no UTF-8 | an error | an error                                                                               |

  Scenario Outline: What a key opens is told from what it is: <key>, <main> then <branch>
    Then the key <key> that is <main> on main and <branch> on the branch opens <opened>

    Examples: What a session is told is the branch's to change
      | key                | main           | branch         | opened  |
      | description        | "a"            | "b"            | nothing |
      | launcherPromptFile | "prompts/a.md" | "prompts/b.md" | nothing |
      | launcherPromptFile | "prompts/a.md" | absent         | nothing |

    Examples: The command keeps its program and each of its words, in their order
      | key     | main                   | branch                        | opened  |
      | command | ["claude", "-a", "-b"] | ["claude", "-a", "-b"]        | nothing |
      | command | ["claude", "-a", "-b"] | ["claude", "-c", "-a", "-b"]  | nothing |
      | command | ["claude", "-a", "-b"] | ["claude", "-b", "-a"]        | itself  |
      | command | ["claude", "-a", "-b"] | ["claude", "-a"]              | itself  |
      | command | ["claude", "-a", "-b"] | ["sh", "claude", "-a", "-b"]  | itself  |
      | command | ["claude"]             | absent                        | itself  |

    Examples: A list of what is allowed gains nothing
      | key                                                   | main       | branch     | opened  |
      | srt > network > allowedDomains                        | ["a"]      | ["b", "a"] | itself  |
      | srt > network > allowedDomains                        | ["a", "b"] | ["b"]      | nothing |
      | srt > filesystem > allowRead                          | ["a"]      | ["a", "b"] | itself  |
      | srt > filesystem > allowWrite                         | ["a"]      | ["a", "b"] | itself  |
      | srt > filesystem > allowRead                          | ["a", "b"] | ["b"]      | nothing |
      | srt > filesystem > allowWrite                         | ["a", "b"] | ["b"]      | nothing |
      | env > pass                                            | absent     | ["a"]      | itself  |
      | env > pass                                            | ["a", "b"] | ["b"]      | nothing |
      | files > ${config}/settings.json > permissions > allow | ["a"]      | ["a", "b"] | itself  |
      | files > ${config}/settings.json > permissions > allow | ["a"]      | absent     | nothing |
      | permissions > allow                                   | absent     | ["a"]      | itself  |
      | permissions > allow                                   | ["a", "b"] | ["b"]      | nothing |

    Examples: A list of what is denied loses nothing
      | key                                                  | main       | branch     | opened  |
      | srt > network > deniedDomains                        | ["a", "b"] | ["b"]      | itself  |
      | srt > network > deniedDomains                        | ["a"]      | ["b", "a"] | nothing |
      | srt > filesystem > denyRead                          | ["a", "b"] | ["a"]      | itself  |
      | srt > filesystem > denyRead                          | ["a"]      | ["b", "a"] | nothing |
      | srt > filesystem > denyWrite                         | ["a"]      | absent     | itself  |
      | srt > filesystem > denyWrite                         | absent     | ["a"]      | nothing |
      | env > unset                                          | ["a"]      | []         | itself  |
      | env > unset                                          | ["a"]      | ["a", "b"] | nothing |
      | files > ${config}/settings.json > permissions > deny | ["a"]      | []         | itself  |
      | files > ${config}/settings.json > permissions > deny | ["a"]      | ["b", "a"] | nothing |
      | permissions > deny                                   | ["a"]      | []         | itself  |
      | permissions > deny                                   | ["a"]      | ["a", "b"] | nothing |

    Examples: A value that is not of the shape of its key is the one of main
      | key                                                  | main       | branch      | opened  |
      | description                                          | "a"        | ["a"]       | itself  |
      | description                                          | "a"        | {"a": "b"}  | itself  |
      | description                                          | ["a"]      | "a"         | itself  |
      | command                                              | ["claude"] | "claude -a" | itself  |
      | permissions > allow                                  | ["a"]      | "b"         | itself  |
      | permissions > allow                                  | "a"        | []          | itself  |
      | env > pass                                           | ["a"]      | {"a": "b"}  | itself  |
      | files > ${config}/settings.json > permissions > deny | ["a"]      | "a"         | itself  |
      | permissions > deny                                   | "a"        | "a"         | nothing |

    Examples: Every other key is the one of main
      | key                                                 | main        | branch      | opened  |
      | profile                                             | "reviewer"  | "builder"   | itself  |
      | authProxy > upstream                                | "https://a" | "https://b" | itself  |
      | authProxy > upstream                                | "https://a" | "https://a" | nothing |
      | env > set > A                                       | absent      | "1"         | itself  |
      | env > set > A                                       | "1"         | absent      | itself  |
      | env > set > A                                       | null        | "1"         | itself  |
      | env > set > A                                       | {"a": 1}    | null        | itself  |
      | srt                                                 | {"a": true} | true        | itself  |
      | srt                                                 | true        | {"a": true} | itself  |
      | files > ${config}/settings.json > sandbox > enabled | true        | false       | itself  |
      | files > ${config}/settings.json                     | {"a": {}}   | {"a": {}}   | nothing |

  Scenario Outline: A text of the review of CI that was "<main>" and is "<branch>" opens <opened>
    Given a text of the review of CI that is "<main>" on main and "<branch>" on the branch
    When main reads what it owes
    Then the branch opens <opened> of this text

    Examples: What instructs is the branch's
      | main                          | branch                        | opened  |
      | Read.                         | Read all.                     | nothing |
      | absent                        | Read `it`, now!               | nothing |
      | Read.\n---\nAll.              | Read.\n---\nMore.             | nothing |
      | ---\ntools: Read\n---\nRead.  | ---\ntools: Read\n---\nMore.  | nothing |
      | --- \na: 1\n--- \nA.\n---\nB. | --- \na: 1\n--- \nC.\n---\nB. | nothing |
      | Run !`id`.                    | Run !`id`.                    | nothing |
      | Say `!now`.                   | Say `!then`.                  | nothing |

    Examples: What gives tools, hooks or a command is the one of main
      | main                           | branch                         | opened         |
      | ---\ntools: Read\n---\nRead.   | ---\ntools: Bash\n---\nRead.   | front matter   |
      | absent                         | ---\ntools: Bash\n---\nRead.   | front matter   |
      | Read.                          | \n ---\nhooks: {}\n---\nRead.  | front matter   |
      | Read.                          | ---\ntools: Bash               | front matter   |
      | ---\ntools: Read               | ---\ntools: Bash               | front matter   |
      | ---\na: 1\n---b\nc: 1\n---\nA. | ---\na: 1\n---b\nc: 2\n---\nA. | front matter   |
      | Run it.                        | Run !`id`.                     | shell commands |
      | Run !`id`.                     | Run !`env`.                    | shell commands |
      | ```!\nid\n```                  | ```!\nenv\n```                 | shell commands |
      | absent                         | ``` !\nid\n```                 | shell commands |

  Scenario: A file of main that cannot be read is no file that main has not
    Given a branch whose review of CI takes a file that is no UTF-8 on main
    When main reads what it owes
    Then main stops at that file, which no answer stands in for

  Scenario Outline: A branch where <what> gets <plays>
    Given a branch where <what>
    When main reads what it owes
    Then it gets <plays>
    And it is refused <refused>

    Examples:
      | what                                                           | plays                                                                                                | refused                                                                                                                                                                                                                                                                            |
      | nothing changes                                                | no session                                                                                           | nothing                                                                                                                                                                                                                                                                            |
      | the prompt of the reviews changes                              | 3 sessions of review-anchor claude-opus-5-5                                                          | nothing                                                                                                                                                                                                                                                                            |
      | the fresh reads answer in another shape                        | 3 sessions of fresh-anchor claude-sonnet-5-5                                                         | nothing                                                                                                                                                                                                                                                                            |
      | the reviews of CI answer in another shape                      | 1 session of ci-review-clean-2 claude-sonnet-5-5 + 1 session of ci-review-defect-2 claude-sonnet-5-5 | nothing                                                                                                                                                                                                                                                                            |
      | a scout has one replay fewer                                   | 1 session of scout-anchor claude-sonnet-5-5                                                          | nothing                                                                                                                                                                                                                                                                            |
      | a scout missed                                                 | no session                                                                                           | scout-anchor claude-sonnet-5-5: below-threshold (3/4, 1 échec(s))                                                                                                                                                                                                                  |
      | a replay lost its evidence                                     | no session                                                                                           | review-anchor claude-opus-5-5: unverified (3/3, 1 sans preuve sur cet hôte)                                                                                                                                                                                                        |
      | the profile of the builds opens the network                    | no session                                                                                           | build-anchor claude-sonnet-5-5: stale (profile_sha256); profiles/builder.json: srt > network > allowedDomains                                                                                                                                                                      |
      | the settings of the review of CI let Bash through              | no session                                                                                           | ci-review-clean-2 claude-sonnet-5-5: stale (profile_sha256); repository/.github/claude-review/managed-settings.json: permissions > deny + ci-review-defect-2 claude-sonnet-5-5: stale (profile_sha256); repository/.github/claude-review/managed-settings.json: permissions > deny |
      | the profile of the builds closes a folder more                 | 3 sessions of build-anchor claude-sonnet-5-5                                                         | nothing                                                                                                                                                                                                                                                                            |
      | the builds take a profile of their own                         | no session                                                                                           | build-anchor claude-sonnet-5-5: stale (tool_sha256,profile_sha256); code.json: profile; profiles/own.json                                                                                                                                                                          |
      | a review of CI takes a program of main                         | 1 session of ci-review-clean-2 claude-sonnet-5-5                                                     | nothing                                                                                                                                                                                                                                                                            |
      | a review of CI takes a program of main that the branch changes | no session                                                                                           | ci-review-clean-2 claude-sonnet-5-5: stale (prompt_sha256); repository/.claude/hooks/check.sh                                                                                                                                                                                      |
      | a review of CI takes settings that main has not                | no session                                                                                           | ci-review-clean-2 claude-sonnet-5-5: stale (prompt_sha256); repository/.claude/settings.local.json; repository/.mcp.json                                                                                                                                                           |
      | the reviews start from a commit that main has not              | no session                                                                                           | review-anchor claude-opus-5-5: stale (cases_sha256); ffffffffffffffffffffffffffffffffffffffff is not a commit of main                                                                                                                                                              |

  Scenario: What the sessions left is added to the register in its order, a miss as well as a hold
    Given a branch where the scouts and the reviews have no replay
    When the sessions left a review that held, a scout that missed and a review that held
    Then the register gains these three lines, and their evidence beside it
    And once they are delivered the branch owes 1 session of review-anchor claude-opus-5-5, and is refused scout-anchor claude-sonnet-5-5: below-threshold (0/1, 1 échec(s))

  Scenario: A job that ran again brings nothing twice
    Given a branch where the scouts and the reviews have no replay
    And the sessions left a review that held, a scout that missed and a review that held
    When what they left was delivered already
    Then the register gains no line

  Scenario Outline: A line that <what> stops the delivery
    Given a branch where the scouts and the reviews have no replay
    When the sessions left a replay whose line <what>
    Then the delivery stops at that line, for <reason>

    Examples:
      | what                                                     | reason                                                                              |
      | names a cost its evidence does not                       | SPECIMENS_EVIDENCE_MISMATCH review-anchor claude-opus-5-5 2026-11-26T09:00:00.000Z  |
      | says that it held where its evidence says that it missed | SPECIMENS_EVIDENCE_MISMATCH scout-anchor claude-sonnet-5-5 2026-11-26T09:00:00.000Z |
      | is of a prompt that the branch has left                  | SPECIMENS_EVIDENCE_MISMATCH review-anchor claude-opus-5-5 2026-11-26T09:00:00.000Z  |
      | is no line of the register                               | SPECIMEN_NOT_A_LINE                                                                 |
      | is of a specimen that is not there                       | SPECIMENS_RECORD_UNKNOWN no-such claude-opus-5-5                                    |
      | says that a session is owed                              | SPECIMEN_NOT_PLAYED review-anchor claude-opus-5-5                                   |
