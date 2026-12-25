Feature: specimens.yml reads a branch from the checkout of main, and adds to it what was played
  Journal 433. Each command of scripts/hosted-specimens.mjs runs here in a checkout of `main` whose remote holds the
  branch. What is played, refused and kept is decided in packages/sandbox/features/hosted-specimens.feature; the sessions
  are played in features/sandbox/hosted-specimens.feature.

  Scenario Outline: The plan of a branch where <what>
    Given a checkout of main whose remote has a branch where <what>
    When the command "plan" runs for the branch
    Then it exits <status> and the log says <log>
    And its matrix starts <jobs>, at the head of the branch

    Examples:
      | what                                              | status | log                                                                                                                            | jobs                                              |
      | nothing changes                                   | 0      | every specimen of the branch is settled                                                                                        | nothing                                           |
      | the prompt of the reviews changes                 | 0      | owed: review-anchor claude-opus-5-5, 3 to play                                                                                 | 1 review-anchor, 2 review-anchor, 3 review-anchor |
      | a scout missed                                    | 1      | refused: scout-anchor claude-sonnet-5-5: below-threshold (3/4, 1 échec(s))                                                     | nothing                                           |
      | the reviews start from a commit that main has not | 1      | refused: review-anchor claude-opus-5-5: stale (cases_sha256); ffffffffffffffffffffffffffffffffffffffff is not a commit of main | nothing                                           |

  Scenario: More sessions than a run has jobs share them, and none is left out
    A run starts at most 256 jobs from one matrix.
    Given a checkout of main whose remote has a branch where the reviews ask for 300 replays
    When the command "plan" runs for the branch
    Then its matrix starts 256 jobs, which play 300 sessions, two at most in each

  Scenario Outline: A branch that cannot be read is refused by name: <what>
    Given a checkout of main whose remote has a branch where nothing changes
    When the command "plan" runs for <what>
    Then it exits 2 and says only "architect-os specimens: <refusal>"

    Examples:
      | what                             | refusal                      |
      | the branch named "main"          | SPECIMEN_BRANCH_INVALID      |
      | the branch named "a..b"          | SPECIMEN_BRANCH_INVALID      |
      | the branch named "-x"            | SPECIMEN_BRANCH_INVALID      |
      | the branch named ""              | SPECIMEN_BRANCH_INVALID      |
      | the branch named "gone"          | SPECIMEN_BRANCH_ABSENT       |
      | the branch without a token       | SPECIMEN_ENVIRONMENT_INVALID |
      | the branch of a remote that left | SPECIMEN_REMOTE_UNREAD       |

  # Journal 445: a silence says nothing of the branch, and the line is what job-retry.yml starts a job again for.
  Scenario Outline: A plan that GitHub ends with the status <status> <says>
    Given a checkout of main whose remote has a branch where the prompt of the reviews changes
    When the command "plan" runs for the branch, and GitHub answers with the status <status>
    Then it exits 2 with the refusal of the forge for the status <status>, and <says>

    Examples:
      | status | says                       |
      | 502    | writes that no answer came |
      | 403    | writes nothing more        |

  Scenario Outline: A command that is not one of the four says which they are: <command>
    Given a checkout of main whose remote has a branch where nothing changes
    When the command "<command>" runs for the branch
    Then it exits 2 and says only "architect-os specimens: SPECIMENS_USAGE plan | claude-code | replay <index> | deliver"

    Examples:
      | command     |
      | check       |
      | constructor |
      | plan again  |
      | replay      |

  Scenario: The Claude Code of the branch is installed as a package of its own, from the registry of npm
    Its version and the digest of its archive are the branch's; where it comes from and what comes with it are not.
    Given a checkout of main whose remote has a branch where another Claude Code is pinned
    When the command "claude-code" runs for the branch
    Then the folder it leaves installs the version 9.8.7 alone, from the registry, with the digest of the branch

  Scenario Outline: What the branch pins is a version of that package or is refused: <what>
    Given a checkout of main whose remote has a branch where <what>
    When the command "claude-code" runs for the branch
    Then it exits 2 and says only "architect-os specimens: SPECIMEN_CLAUDE_CODE_UNPINNED"

    Examples:
      | what                                                   |
      | the Claude Code pinned is not the one its SDK asks for |
      | the Claude Code pinned is another package              |
      | no Claude Code is pinned                               |

  Scenario: What the jobs played is one commit of the branch
    Given a checkout of main whose remote has a branch where the scouts and the reviews have no replay
    And the jobs left 3 reviews and 3 scouts that held
    When the command "deliver" runs for the branch
    Then it exits 0 and the log says Added 6 replays to fix/prompt
    And the branch has one commit more, which adds these 6 lines and their evidence and changes nothing else
    And 0 specimens are owed by the branch, so the job ends green

  Scenario: What is still owed is said once what was played is kept
    Given a checkout of main whose remote has a branch where the scouts and the reviews have no replay
    And the jobs left 2 reviews that held and 1 scout that missed
    When the command "deliver" runs for the branch
    Then it exits 0 and the log says still owed: review-anchor claude-opus-5-5, 1 to play
    And it exits 0 and the log says refused: scout-anchor claude-sonnet-5-5: below-threshold (0/1, 1 échec(s))
    And the branch has one commit more, which adds these 3 lines and their evidence and changes nothing else
    And 2 specimens are owed by the branch, so the job ends red

  Scenario: Jobs that played nothing leave the branch as it is
    Given a checkout of main whose remote has a branch where the scouts and the reviews have no replay
    When the command "deliver" runs for the branch
    Then it exits 0 and the log says still owed: scout-anchor claude-sonnet-5-5, 3 to play
    And 2 specimens are owed by the branch, so the job ends red
    And the branch is where it was

  Scenario: A commit that somebody pushes meanwhile is kept, and the replays come after it
    Given a checkout of main whose remote has a branch where the scouts and the reviews have no replay
    And the jobs left 3 reviews and 3 scouts that held
    And somebody pushes a commit to the branch while the first push runs
    When the command "deliver" runs for the branch
    Then it exits 0 and the log says Added 6 replays to fix/prompt
    And the branch has that commit, then one more, which adds these 6 lines and their evidence and changes nothing else

  Scenario: A remote that refuses the push stops the delivery
    Given a checkout of main whose remote has a branch where the scouts and the reviews have no replay
    And the jobs left 3 reviews and 3 scouts that held
    And the remote refuses every push
    When the command "deliver" runs for the branch
    Then it exits 2 and says only "architect-os specimens: SPECIMEN_PUSH_FAILED"
    And the branch is where it was

  Scenario: A line that its evidence does not give back stops the delivery before any push
    Given a checkout of main whose remote has a branch where the scouts and the reviews have no replay
    And the jobs left a review whose evidence was changed
    When the command "deliver" runs for the branch
    Then it exits 2 and its error begins with "architect-os specimens: SPECIMEN_LINE_REFUSED"
    And the branch is where it was
