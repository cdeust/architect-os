Feature: the workflow that prepares the branch for a maintainer keeps the code of the project away from what can write
  Journal §506. A target calls .github/workflows/upstream-branch.yml, pinned to a commit, on a push of its default branch.
  The code of the project runs in the job `check` alone, which holds no secret and a token that can only read; the job
  `push` can write and runs none of that code. Each rule has a broken copy refused, and the command of `push` is played in
  a shell with a real git; the one of `check` is in features/repository/upstream-worktree.feature.

  Scenario: the committed workflow holds every rule
    Then upstream-branch.yml holds every rule of the branch for a maintainer

  Scenario Outline: a copy of upstream-branch.yml <kind> is refused: "<refusal>"
    Then a copy of upstream-branch.yml <kind> is refused with "<refusal>"

    Examples:
      | kind                                                       | refusal                                                   |
      | started by a push of this repository too                   | it is started by a call alone, and is given no secret     |
      | that takes a call without its commit                       | it is started by a call alone, and is given no secret     |
      | whose decision does not judge the call                     | a call that is not frozen stops the run before its decision |
      | whose decision judges the call by its own commit           | a call that is not frozen stops the run before its decision |
      | that takes a secret                                        | it is started by a call alone, and is given no secret     |
      | whose job takes an environment                             | a job names an environment                                |
      | whose decision runs on any event                           | the decision is of a push of the default branch           |
      | whose decision runs on any branch                          | the decision is of a push of the default branch           |
      | whose workflow has permissions                             | the permissions of the jobs                               |
      | whose checks can write                                     | the permissions of the jobs                               |
      | whose checks have the permissions of the caller            | the permissions of the jobs                               |
      | whose push can write the workflows                         | the permissions of the jobs                               |
      | whose checks are given the token                           | the token is given to the decision and to the push alone  |
      | whose token is given to a whole job                        | the token is given to the decision and to the push alone  |
      | whose launcher is the code of the target                   | the launcher is this repository at the commit of the file |
      | whose launcher is the last commit of a branch              | the launcher is this repository at the commit of the file |
      | whose target takes the place of the launcher               | the target is apart from the launcher, with its history   |
      | whose target has no history                                | the target is apart from the launcher, with its history   |
      | whose push prepares the project                            | the commands of the job push                              |
      | whose push plays the checks                                | the commands of the job push                              |
      | whose push goes on when the checks failed                  | the push waits for the checks                             |
      | whose push does not wait for the checks                    | the push waits for the checks                             |
      | whose checks run for a push that is no Build               | the checks are of a merged Build                          |
      | whose checkout reads the attributes of the target          | no Git reads the attributes of the target                 |
      | whose push reads the attributes of the target              | no Git reads the attributes of the target                 |
      | whose worktree is made by the Git of the machine           | no Git reads the attributes of the target                 |
      | that stops the preparation of a large target               | no job sets a limit of time                               |

  Scenario: the command of the job push works in the checkout of the target, from the launcher
    When the shell of the job push plays its command over a checkout of a target
    Then the launcher was asked, in the checkout of the target, for "create demo <before> <after> 7 <base> <commit>"
