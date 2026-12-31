Feature: The checks replayed on the commit proposed to a maintainer (tools/deliver/src/infrastructure/worktree-replay.ts)
  The worktree is one of a real repository; the check is scripted. How a check is isolated is in
  features/repository/target-check-player.feature (docs/design/journal/506.md).

  Rule: the checks are replayed in the worktree put at the commit to propose, which then goes back where it was

    Scenario Outline: the checks of the commit to propose (<adapter>)
      Given the <adapter> replay of a commit to propose without "steps/step/report.md", on a branch
      When the checks "one, two" are replayed
      Then the replayed checks are "one passed, two passed"

      Examples:
        | adapter   |
        | in-memory |
        | worktree  |

    Scenario Outline: a check that fails (<adapter>)
      Given the <adapter> replay of a commit to propose without "steps/step/report.md", on a branch
      And the replayed check "one" fails
      When the checks "one, two" are replayed
      Then the replayed checks are "one failed, two passed"

      Examples:
        | adapter   |
        | in-memory |
        | worktree  |

    Scenario Outline: the worktree <place> sees the commit to propose, keeps its ignored dependencies, then goes back
      Given the worktree replay of a commit to propose without "steps/step/report.md", <place>
      And the worktree holds the ignored file "node_modules/dep/index.js"
      When the checks "one" are replayed
      Then the check saw the worktree at the commit to propose, with "node_modules/dep/index.js" and without "steps/step/report.md"
      And the worktree is back <place>, clean, with "steps/step/report.md"

      Examples:
        | place            |
        | on a branch      |
        | on no branch     |

    Scenario: the end of what a failed check printed is shown, escaped
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the replayed check "one" fails
      When the checks "one" are replayed
      Then the log was told 'one: "red \u001b[31mline"'

    Scenario: a check that cannot be played still puts the worktree back
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the replayed check "one" cannot be played
      Then the replay of "one" throws "no sandbox"
      And the worktree is back on a branch, clean, with "steps/step/report.md"

    Scenario: a check past its limit is stopped
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the replayed check "one" lasts until its limit
      When the checks "one, two" are replayed
      Then the replayed checks are "one stopped, two passed"

    Scenario Outline: an interruption by <signal> ends the running check, plays no other, and puts the worktree back
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the process is interrupted by <signal> during the check "one"
      When the checks "one, two" are replayed
      Then the replayed checks are "one stopped, two stopped"
      And the check "one" alone was played
      And the worktree is back on a branch, clean, with "steps/step/report.md"
      And no handler of an interruption is left
      And the log was told nothing

      Examples:
        | signal  |
        | SIGINT  |
        | SIGTERM |
        | SIGHUP  |

    Scenario: an interruption while the sandbox of a check starts ends that check as soon as it can end
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the process is interrupted by SIGINT before the check "one" can end
      When the checks "one, two" are replayed
      Then the replayed checks are "one stopped, two stopped"
      And the check "one" alone was played

    Scenario: the interruptions are heard from before the worktree moves until it is back
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      When the checks "one" are replayed, the scenario noting where the worktree is when the host starts and stops listening
      Then the host listened from the branch to the branch

    Scenario: a tag that bears the name of the branch does not leave the worktree on no branch
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And a tag bears the name of that branch
      When the checks "one" are replayed
      Then the worktree is back on a branch, clean, with "steps/step/report.md"

    Scenario Outline: an ignored file left at <path> would be read by a check and never proposed
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the worktree holds the ignored file "<path>"
      Then the replay of "one" throws "the worktree keeps ignored files at <owned>: remove them, they are not proposed"
      And the worktree is back on a branch, clean, with "steps/step/report.md"

      Examples:
        | path                             | owned                            |
        | steps/local.log                  | steps/                           |
        | reflection/local.log             | reflection/                      |
        | .github/workflows/loop-stage.yml | .github/workflows/loop-stage.yml |

    Scenario: an ignored file of the project beside the workflows of the loop is left to the checks
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the worktree holds the ignored file ".github/workflows/theirs.yml"
      When the checks "one" are replayed
      Then the replayed checks are "one passed"

    Scenario: a commit git cannot check out
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      Then the replay of "one" on an unknown commit throws "git checkout exited with code 128: the worktree may be left at the commit to propose"

    Scenario: a git that cannot be run
      Then a replay by a program that does not exist throws "git could not be run to its end"

  Rule: the project is prepared at the commit to propose, before its checks

    Scenario: the commands run in their order at the commit, told nothing of the host, and nothing is left in the project
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the project is prepared by "test ! -e steps && mkdir ENVIRONMENT && env > ENVIRONMENT/told"
      And the project is prepared by "grep -q '^CI=true$' ENVIRONMENT/told && touch -t 203001010000 README.md && echo built > built.txt"
      When the checks "one" are replayed
      Then the replayed checks are "one passed"
      And the commands were told a new home, a new temporary folder, the programs of the machine, LANG and CI alone
      And the worktree is back on a branch, with "steps/step/report.md"

    Scenario: what a command said is shown, on one line that orders nothing to a terminal or to a runner
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the project is prepared by "mkdir ENVIRONMENT; printf '::add-mask::a\n x ##[add-mask]b \033[31mred' >&2"
      When the checks "one" are replayed
      Then the log was told:
        """
        {"command":["sh","-c","mkdir ENVIRONMENT; printf '::add-mask::a\\n x ##\u005badd-mask]b \\033[31mred' >&2"],"status":0,"said":"::add-mask::a\n x ##\u005badd-mask]b \u001b[31mred"}
        """

    Scenario Outline: the replay ends when <case>, and no check is played
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the project is prepared by "<command>"
      And the project is prepared by "touch ENVIRONMENT/next"
      Then the replay of "one" throws "<refusal>"
      And no check was played on it
      And the worktree is back on a branch, with "steps/step/report.md"

      Examples:
        | case                                       | command                                    | refusal                          |
        | a command fails                            | mkdir ENVIRONMENT; exit 3                  | TARGET_PREPARATION_FAILED        |
        | a command cannot be found                  | /no/such/program                           | TARGET_PREPARATION_FAILED        |
        | a command changes a file of the project    | mkdir ENVIRONMENT; echo changed >> README.md | TARGET_PREPARATION_CHANGED_FILES |
        | a command removes a file of the project    | mkdir ENVIRONMENT; rm README.md            | TARGET_PREPARATION_CHANGED_FILES |
        | a command commits the change it makes      | mkdir ENVIRONMENT; echo changed >> README.md; COMMIT -a | TARGET_PREPARATION_CHANGED_FILES |
        | a command commits a file it adds           | mkdir ENVIRONMENT; echo new > new.md; git add new.md; COMMIT | TARGET_PREPARATION_CHANGED_FILES |
        | a command hides its change from the index  | mkdir ENVIRONMENT; git update-index --assume-unchanged README.md; echo changed >> README.md | TARGET_PREPARATION_CHANGED_FILES |

    Scenario: a submodule the commands bring at its commit, and build in, is not a change
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And that commit has a submodule "sub" at "proposed"
      And the project is prepared by "mkdir ENVIRONMENT; git init -q sub; git -C sub fetch -q REMOTE commit-proposed; git -C sub checkout -q FETCH_HEAD; echo built > sub/built"
      When the checks "one" are replayed
      Then the replayed checks are "one passed"

    Scenario: a submodule the commands put at another commit is a change
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And that commit has a submodule "sub" at "proposed"
      And the project is prepared by "mkdir ENVIRONMENT; git init -q sub; git -C sub fetch -q REMOTE commit-merged; git -C sub checkout -q FETCH_HEAD"
      Then the replay of "one" throws "TARGET_PREPARATION_CHANGED_FILES"
      And no check was played on it

    Scenario: a command after one that failed is not played
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the project is prepared by "mkdir ENVIRONMENT; exit 3"
      And the project is prepared by "touch ENVIRONMENT/next"
      Then the replay of "one" throws "TARGET_PREPARATION_FAILED"
      And the environment holds nothing

    Scenario Outline: the replay ends when the commands left <what> where they declare their environment
      Given the worktree replay of a commit to propose without "steps/step/report.md", on a branch
      And the project is prepared by "<command>"
      Then the replay of "one" throws "TARGET_ENVIRONMENT_ABSENT"
      And no check was played on it

      Examples:
        | what    | command                  |
        | nothing | true                     |
        | a file  | touch ENVIRONMENT        |
        | a link  | ln -s /tmp ENVIRONMENT   |

    Scenario Outline: nothing is prepared when git cannot say where the project is: <case>
      Then the preparation of <case> throws "TARGET_CHECKOUT_UNREADABLE"

      Examples:
        | case                                         |
        | a folder that is no checkout                 |
        | a checkout by a program that does not exist  |
