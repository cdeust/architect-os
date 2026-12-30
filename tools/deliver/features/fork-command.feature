Feature: The delivery command for a target that names a fork (tools/deliver/src/main.ts)
  The real adapters over throwaway repositories: a maintainer's one, a fork of it, and the worktree of a reviewed step
  (docs/design/journal/506.md). The client of the forge is scripted and nothing reaches a network. The one push reaches
  the fork; the pull request is asked of the maintainer's repository.

  Background:
    Given a step reviewed on a clone of the maintainer's repository, and a target that names the operator's fork

  Rule: a delivery from a fork publishes one commit, there and nowhere else

    Scenario: the whole command
      When the operator types "publish" and runs the fork delivery "step --text <text>"
      Then the fork delivery exited 0
      And the fork holds the branch "deliver/step" alone, one commit after the maintainer's, that changes "src/fix.ts, test/fix.test.ts"
      And the repository of the maintainer is as it was
      And the fork delivery showed its phases, the published commit, the text and the question
      And the standard output of the fork delivery is one line that names the pull request, without the report of the step
      And the private log keeps the report of the step beside the published commit
      And the check of the target was replayed once, in the worktree at the published commit
      And the worktree of the fork delivery is back at the reviewed commit

    Scenario: until its checks, nobody has to be at a terminal and nothing is sent
      Given the fork delivery is started without a terminal on its input
      When the operator types "" and runs the fork delivery "step --until ci --text <text>"
      Then the fork delivery exited 0
      And the fork has no branch, and no pull request was asked

    Scenario: a check that fails on the published commit
      Given the replayed check of the fork delivery fails
      When the operator types "publish" and runs the fork delivery "step --text <text>"
      Then the fork delivery exited 1 and said "stopped at contrôles: un contrôle a échoué sur le commit publié"
      And the fork has no branch, and no pull request was asked

    Scenario: an operator who types another word
      When the operator types "yes" and runs the fork delivery "step --text <text>"
      Then the fork delivery exited 1 and said "stopped at accord: l'opérateur n'a pas confirmé la publication"
      And the fork has no branch, and no pull request was asked

    Scenario: a branch of the fork with other content is never moved
      Given the fork already has the branch "deliver/step" at another commit
      When the operator types "publish" and runs the fork delivery "step --text <text>"
      Then the fork delivery exited 1 and said "stopped at préalables: cette branche existe déjà sur le dépôt de tête avec un autre contenu"
      And the branch "deliver/step" of the fork is where it was

  Rule: the text comes from the operator, who is there

    Scenario: without a text
      When the operator types "publish" and runs the fork delivery "step"
      Then the fork delivery exited 2 and said "architect-os deliver: this target publishes from a fork: give --text <file>, the title and the body the operator wrote for the maintainer"
      And the fork has no branch, and no pull request was asked

    Scenario Outline: without a terminal on its <side>
      Given the fork delivery is started without a terminal on its <side>
      When the operator types "publish" and runs the fork delivery "step --text <text>"
      Then the fork delivery exited 2 and said "architect-os deliver: a publication from a fork is confirmed at a terminal"
      And the fork has no branch, and no pull request was asked

      Examples:
        | side         |
        | input        |
        | error output |

    Scenario: a text the host cannot send as written
      Given the text of the fork delivery has no title
      When the operator types "publish" and runs the fork delivery "step --text <text>"
      Then the fork delivery exited 2 and said "architect-os deliver: the text for the maintainer is refused: its first line is the title, and is empty or starts or ends with a space"

    Scenario: a target that names no fork writes its own body
      Given the target of the fork delivery names no publication
      When the operator types "publish" and runs the fork delivery "step --text <text>"
      Then the fork delivery exited 2 and said "architect-os deliver: --text is for a target that names a publication: this delivery writes its own body"

  Rule: a token of the host serves the fork alone, and is shown nowhere

    Scenario: git gets the token for the fork by its environment, and never for the maintainer's repository
      Given the host of the fork delivery gives a token to the client of the forge
      When the operator types "publish" and runs the fork delivery "step --text <text>"
      Then the fork delivery exited 0
      And git received the token for "https://github.com/operator/project" with every call to the fork, and with no other
      And the token is in no argument, no output, no log and no file of the fork delivery

    Scenario: without a token git keeps the credentials of the operator
      When the operator types "publish" and runs the fork delivery "step --text <text>"
      Then the fork delivery exited 0
      And git received no token

  Rule: the access to both repositories is asked before the first model call, and nothing is written

    Scenario: both repositories answer
      When the operator types "" and runs the fork delivery "--access step <target>"
      Then the fork delivery exited 0 and printed nothing
      And the fork has no branch, and no pull request was asked

    Scenario Outline: <case>
      Given <state>
      When the operator types "" and runs the fork delivery "--access step <target>"
      Then the fork delivery exited 1, said "stopped at préalables: <reason>" and how to give the token
      And the fork has no branch, and no pull request was asked

      Examples:
        | case                                    | state                                                            | reason                                                      |
        | the client of the forge has no account  | the client of the forge cannot read the fork                     | le client de la forge ne peut pas lire le dépôt de tête     |
        | git has no credential for the fork      | git cannot reach the fork                                        | git n'a pas pu s'authentifier auprès du dépôt de tête       |
        | the remote of the fork is another one   | the remote of the fork is "https://github.com/operator/other"    | le distant de tête ne désigne pas le dépôt de tête de la cible |

    Scenario Outline: the arguments "<arguments>"
      When the operator types "" and runs the fork delivery "<arguments>"
      Then the fork delivery exited 2 and said "architect-os deliver: usage: deliver --access <name> <target>"

      Examples:
        | arguments                        |
        | --access                         |
        | --access step                    |
        | --access Step <target>           |
        | --access step target.json        |
        | --access step <target> <target>  |

    Scenario Outline: <case>: refused
      Given <state>
      When the operator types "" and runs the fork delivery "--access step <target>"
      Then the fork delivery exited <code> and said 'architect-os deliver: <reason>'

      Examples:
        | case                                  | state                                               | code | reason                                                                    |
        | a target that names no fork           | the target of the fork delivery names no publication | 2    | the target names no publication                                           |
        | a target that cannot be read          | the target of the fork delivery is missing          | 2    | the target description cannot be read                                     |
        | a descriptive file that is missing    | the descriptive file of the fork delivery is missing | 2    | the descriptive file cannot be read                                       |
        | a configuration handed over malformed | the configuration handed to the fork delivery is malformed | 2 | ARCHITECT_OS_HOST_XDG_CONFIG_HOME is neither "unset" nor "set:<value>" |
        | a git that cannot be run              | the git of the fork delivery cannot be run          | 3    | git could not be run to its end                                           |
