Feature: what the srt adapter gives the shell of a session
  What a session needs from its shell depends on the way srt isolates on the platform, so the committed profile cannot
  say it. The fake srt of these scenarios answers the canary as an isolation that holds, then runs the command as it is:
  the command plays bubblewrap, and creates the empty files and folders it leaves on the disk of the host. The real engine
  and the real srt play the same rules in features/sandbox/session-shell.feature and features/sandbox/spawn.feature.

  Scenario Outline: on <platform>, <who> keeps the token out of the commands of the <profile> profile
    Given a fake srt that passes its canary, on "<platform>"
    When profile "<profile>" runs a command that tells its environment
    Then its CLAUDE_CODE_SUBPROCESS_ENV_SCRUB is "<scrub>"
    And the file read before each command says "<file>"
    And its GIT_CONFIG_COUNT is "<git>"

    Examples:
      | platform | profile  | scrub | file                    | git  | who                        |
      | linux    | builder  | 0     | unset ANTHROPIC_API_KEY | 1    | the file of the host       |
      | linux    | reviewer | 0     | unset ANTHROPIC_API_KEY | none | the file of the host       |
      | linux    | worker   | 0     | unset ANTHROPIC_API_KEY | none | the file of the host       |
      | darwin   | builder  | 1     | none                    | none | Claude Code                |
      | darwin   | reviewer | 1     | none                    | none | Claude Code                |
      | darwin   | worker   | 1     | none                    | none | Claude Code                |
      | linux    | checker  | none  | none                    | none | nobody, there is no token, |

  Scenario Outline: the folder of the files of the host is open for reading, beside <what>
    Given the settings of a session open "<open>" for reading
    When the adapter prepares its shell with the folder "host"
    Then the settings open "<after>" for reading

    Examples:
      | open      | after           | what                    |
      | /one,/two | /one,/two,/host | what the profile opens  |
      | nothing   | /host           | nothing else            |

  Scenario: the git of a build session does not show the mount points of srt, and shows all the rest
    Given a fake srt that passes its canary, on "linux"
    When profile "builder" runs "touch .bashrc steps added.txt; git status --short"
    Then the session printed "?? added.txt"

  Scenario: a mount point below the folder the session starts from is not shown either
    Given a fake srt that passes its canary, on "linux"
    And the session starts from the folder "a [b]*c" of the worktree
    When profile "builder" runs "touch .bashrc added.txt; git status --short --untracked-files=all ."
    Then the session printed "?? added.txt"

  Scenario: a repository whose path holds the special characters of a git pattern is told from any other
    Given a fake srt that passes its canary, on "linux", over a repository in the folder "a [b]*c"
    When profile "builder" runs "touch steps added.txt; git status --short"
    Then the session printed "?? added.txt"

  Scenario: in another repository, the git of the session shows a file of the same name
    Given a fake srt that passes its canary, on "linux"
    When profile "builder" runs "git init -q $TMPDIR/other && cd $TMPDIR/other && touch steps && git status --short"
    Then the session printed "?? steps"

  Scenario: what was there before the session is shown, and stays
    Given a fake srt that passes its canary, on "linux"
    And the worktree holds the empty file ".gitmodules" and the empty folder ".vscode"
    When profile "builder" runs "git status --short"
    Then the session printed "?? .gitmodules"
    And the worktree still holds ".gitmodules, .vscode"

  Scenario Outline: on <platform>, srt makes no mount point in the worktree for the <profile> profile, so git hides nothing
    Given a fake srt that passes its canary, on "<platform>"
    When profile "<profile>" runs "touch .bashrc; git status --short"
    Then the session printed "?? .bashrc"
    And the worktree still holds ".bashrc"

    Examples:
      | platform | profile  |
      | darwin   | builder  |
      | linux    | reviewer |

  Scenario: the host removes the empty mount points srt left, and nothing that has a content
    Given a fake srt that passes its canary, on "linux"
    When profile "builder" runs "touch .bashrc steps; mkdir .claude .idea .vscode; echo set > .vscode/settings.json; echo '{}' > .mcp.json; ln -s nowhere .profile"
    Then the worktree still holds ".vscode, .mcp.json, .profile"
    And the worktree does not hold ".bashrc, steps, .claude, .idea"

  Scenario: the host removes the mount points of a canary it had to kill
    Given a fake srt that makes ".bashrc" in its working directory, then never answers, on "linux"
    When I try to start profile "builder" with command "true"
    Then it is refused with "ISOLATION_UNAVAILABLE: canari sans verdict : srt absent ou en échec"
    And the worktree does not hold ".bashrc"
