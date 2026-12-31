Feature: the checks of the commit for a maintainer are played on the bytes Git stores (§510)
  A project can say in its .gitattributes that Git writes a file with other line ends than the ones it stores. The host
  compares the files with what is stored: a worktree written otherwise would hold a change nobody made, and the branch
  would be refused after a whole Build was paid. The command of the job `check` runs here in a shell, with the program of
  the launcher and a real git; what it asks at its end is then played over the worktree it made, with a scripted check.

  Background:
    Given a target worked by the loop, a fork of "maintainer/project", whose merged Build changes "src/fix.ts"
    And the project writes "make.bat" with the line ends of Windows, by "*.bat text eol=crlf"
    And the target is prepared by a command that leaves its files alone

  Scenario: the maintainer has not moved
    When the job check of upstream-branch.yml runs on the merge of the Build
    Then the checkout of the job and its worktree hold "make.bat" as Git stores it
    And the launcher was asked for a check, in the linked worktree at the merge, on no branch
    And the upstream command exited 0
    And the check "test" was played where "src/fix.ts" is fixed, "theirs.md" is there and no path of the loop is

  Scenario: the maintainer changed that very file
    Given the maintainer changed "make.bat" too
    When the job check of upstream-branch.yml runs on the merge of the Build
    Then the upstream command exited 0
    And the check "test" was played where "src/fix.ts" is fixed, "theirs.md" is there and no path of the loop is

  Scenario Outline: the worktree cannot be made: <case>
    When the program that makes the worktree is given <case>
    Then it stops with "UPSTREAM_WORKTREE_FAILED" alone

    Examples:
      | case                         |
      | no folder                    |
      | a folder that is no checkout |
