Feature: The ports of a delivery from a fork, and their adapters (tools/deliver/src/domain/fork-ports.ts)
  Each contract runs on every adapter, the in-memory one included (docs/design/journal/506.md). Git is the real one, on
  throwaway repositories; the client of the forge is scripted; nothing reaches a network.

  Rule: the assembly writes the reviewed tree without the folders of the host, on the maintainer's commit

    Scenario Outline: the assembled commit holds everything but the folders left out (<adapter>)
      Given the <adapter> assembly over a commit "base", then a commit "reviewed" that adds "src/fix.ts, steps/step/report.md, reflection/errors.json, stepsister/a.txt, docs/steps/b.md"
      Then the root of the assembled commit's source "reviewed" holds "docs, reflection, src, steps, stepsister"
      When the tree of "reviewed" without "steps, reflection" is committed on "base"
      Then the assembled commit follows "base" alone
      And the assembled commit differs from "reviewed" by "reflection/errors.json, steps/step/report.md"
      And the assembled commit adds to "base" "docs/steps/b.md, src/fix.ts, stepsister/a.txt"
      And the same request writes the same commit

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario: git writes the operator as author and committer, at the date of the reviewed commit, and touches nothing else
      Given the git assembly over a commit "base", then a commit "reviewed" that adds "steps/step/report.md"
      And the configuration of the repository names another identity and signs every commit
      When the tree of "reviewed" without "steps, reflection" is committed on "base"
      Then git reads the assembled commit as written and committed by "Ada Lovelace <ada@example.invalid>" at the date of "reviewed", saying "Fix the parser"
      And the worktree, its index and its branches are as they were

    Scenario: git keeps the mode of an executable file and a link
      Given the git assembly over a commit "base", then a commit "reviewed" with an executable "run.sh" and a link "latest"
      When the tree of "reviewed" without "steps, reflection" is committed on "base"
      Then the assembled commit differs from "reviewed" by ""
      And git reads the modes of the assembled commit as "120000 latest, 100755 run.sh"

    Scenario: git refuses a name it cannot repeat byte for byte
      Given the git assembly over a commit "base", then a commit "reviewed" whose tree holds a name that is not UTF-8
      Then the assembly of that commit throws "The encoded data was not valid for encoding utf-8"

    Scenario: a commit git does not know is a failure that quotes nothing of git
      Given the git assembly over a commit "base", then a commit "reviewed" that adds "src/fix.ts"
      Then the assembly of an unknown commit throws "git ls-tree did not write the commit to publish"

    Scenario: a git that cannot be run is a failure
      Then the assembly by a program that does not exist throws "git ls-tree did not write the commit to publish"

  Rule: the push is rehearsed with the credentials of the push, and writes nothing

    Scenario Outline: the rehearsed push of a branch that is <state> (<adapter>)
      Given the <adapter> head remote of a commit "base", then a commit "published" that adds "src/fix.ts"
      And the branch "deliver/step" of the head remote is <state>
      Then the rehearsed push of "published" to "deliver/step" is "<answer>"
      And the branch "deliver/step" of the head remote is still <state>

      Examples:
        | adapter   | state          | answer   |
        | in-memory | absent         | pushable |
        | in-memory | at "published" | pushable |
        | in-memory | at "base"      | taken    |
        | git       | absent         | pushable |
        | git       | at "published" | pushable |
        | git       | at "base"      | taken    |

    Scenario Outline: a remote that does not answer the push (<adapter>)
      Given the <adapter> head remote of a commit "base", then a commit "published" that adds "src/fix.ts"
      And the head remote does not answer
      Then the rehearsed push of "published" to "deliver/step" is "unreachable"

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario: the push to the fork sends the published commit alone: no tag, and no object of the reviewed one
      Given the git head remote of a commit "base", then a commit "reviewed" that adds "src/fix.ts, steps/step/report.md"
      And the operator asks git to push the tags that a commit carries, and "base" carries one
      When the published commit of "reviewed" is pushed to "deliver/step"
      Then the head remote holds "deliver/step" at the published commit, and no other reference
      And the head remote does not have the commit "reviewed", nor any file under "steps"

  Rule: the addresses a remote is read from are asked apart from those it is pushed to

    Scenario Outline: the two addresses of one remote (<adapter>)
      Given the <adapter> destination remote is read from "https://github.com/maintainer/project.git" and pushed to "disabled"
      Then the destination remote reports it is read from "https://github.com/maintainer/project.git" and pushed to "disabled"

      Examples:
        | adapter   |
        | in-memory |
        | git       |

  Rule: the start of a step is read from the texts the delivered commit holds, each at the digest the one before names

    Scenario Outline: a step of <passes> passes
      Given a delivered commit whose step took <passes> passes
      Then the step started where its first pass did

      Examples:
        | passes |
        | 1      |
        | 2      |
        | 3      |

    Scenario Outline: <case>
      Given a delivered commit whose step took 2 passes
      And <state>
      Then the start of the step is unknown

      Examples:
        | case                                         | state                                             |
        | the record of the delivered pass is missing  | the commit lacks the "record.json" of pass 2      |
        | its step file is missing                     | the commit lacks the "step.json" of pass 2        |
        | its step file is not the one the record names | the "step.json" of pass 2 is another one         |
        | the record of the first pass is missing      | the commit lacks the "record.json" of pass 1      |
        | that record is not the one the step names    | the "record.json" of pass 1 is another one        |

  Rule: the forge says what the head repository is, and what this account may do there

    Scenario Outline: a fork the account may push to (<adapter>)
      Given the <adapter> forge of "maintainer/project" knows the fork "operator/project" of "maintainer/project", where the account may push
      Then the forge says the head repository is "operator/project", a fork of "maintainer/project", where it may push

      Examples:
        | adapter   |
        | in-memory |
        | gh        |

    Scenario Outline: a head the client cannot read (<adapter>)
      Given the <adapter> forge of "maintainer/project" cannot read the head repository
      Then the forge says nothing of the head repository

      Examples:
        | adapter   |
        | in-memory |
        | gh        |

    Scenario Outline: the forge answers for the head '<answer>'
      Given the gh forge of "maintainer/project" answers for the head repository '<answer>'
      Then the forge says '<facts>' of the head repository

      Examples:
        | answer                                                                                                                                                | facts                                                                              |
        | {"full_name":"operator/project"}                                                                                                                      | {"name":"operator/project","forkOf":[],"push":false}                               |
        | {"full_name":"operator/project","parent":{"full_name":"a/project"},"source":{"full_name":"maintainer/project"},"permissions":{"push":true}}           | {"name":"operator/project","forkOf":["a/project","maintainer/project"],"push":true} |
        | {"full_name":"operator/project","parent":{"full_name":"maintainer/project"},"permissions":{"push":false}}                                             | {"name":"operator/project","forkOf":["maintainer/project"],"push":false}           |

    Scenario: an answer that is no repository is a failure that quotes nothing of it
      Given the gh forge of "maintainer/project" answers for the head repository '{"message":"secret"}'
      Then the question about the head repository throws "the forge did not answer: head repository"

  Rule: a pull request from a fork is opened by "owner:branch", then read back

    Scenario Outline: the pull request is opened, then found again (<adapter>)
      Given the <adapter> forge of "maintainer/project" sees the branch "deliver/step" of "operator/project" at the published commit
      When the pull request from the fork is asked
      Then the pull request from the fork is number 1 of "maintainer/project", created
      When the pull request from the fork is asked
      Then the pull request from the fork is number 1 of "maintainer/project", found

      Examples:
        | adapter   |
        | in-memory |
        | gh        |

    Scenario: the client is asked for the head of the fork, and the text of the operator is sent as it is
      Given the gh forge of "maintainer/project" sees the branch "deliver/step" of "operator/project" at the published commit
      When the pull request from the fork is asked
      Then the client received these calls, in order:
        """
        repos/operator/project/git/matching-refs/heads/deliver/step
        --paginate --slurp repos/maintainer/project/pulls?head=operator%3Adeliver%2Fstep&base=main&state=open&per_page=30
        --method POST repos/maintainer/project/pulls -f head=operator:deliver/step -f base=main -f title=Fix @the parser -f body=fixes #12 -F draft=false
        repos/maintainer/project/pulls/1
        """

    Scenario Outline: the pull request read back has another <field>
      Given the gh forge of "maintainer/project" sees the branch "deliver/step" of "operator/project" at the published commit
      And the pull request of the forge has '<value>' as its "<field>"
      When the pull request from the fork is asked
      Then the pull request from the fork is refused as "<reason>"

      Examples:
        | field               | value                                            | reason                                                          |
        | head.repo.full_name | "maintainer/project"                             | la pull request ouverte n'est pas celle qui a été demandée      |
        | head.repo           | null                                             | la pull request ouverte n'est pas celle qui a été demandée      |
        | head.ref            | "main"                                           | la pull request ouverte n'est pas celle qui a été demandée      |
        | base.ref            | "develop"                                        | la pull request ouverte n'est pas celle qui a été demandée      |
        | html_url            | "https://github.com/operator/project/pull/1"     | la pull request ouverte n'est pas celle qui a été demandée      |
        | state               | "closed"                                         | la pull request ouverte n'est pas celle qui a été demandée      |
        | title               | "Another title"                                  | la pull request ouverte n'est pas celle qui a été demandée      |
        | head.sha            | "ffffffffffffffffffffffffffffffffffffffff"       | la tête de la branche de travail n'est pas le commit livré      |
        | body                | "fixes #12 and more"                             | le corps de la pull request diffère du texte demandé            |
        | body                | null                                             | le corps de la pull request diffère du texte demandé            |
        | draft               | true                                             | une pull request en brouillon est ouverte pour cette tête       |

    Scenario Outline: the pull request that was opened cannot be read back: <answer>, exit code <exit>
      Given the gh forge of "maintainer/project" sees the branch "deliver/step" of "operator/project" at the published commit
      And the client of the forge answers <answer> with exit code <exit> for the pull request it opened
      Then the request of the pull request from the fork throws "<message>"

      Examples:
        | answer        | exit | message                                                 |
        | {"private":1} | 1    | the forge did not answer: pull request (exit code 1)    |
        | {"private":1} | 0    | the forge did not answer: pull request                  |

  Rule: the operator confirms by one word, at a terminal

    Scenario Outline: the operator types <typed> (<adapter>)
      Given the <adapter> operator who types <typed>
      Then the operator, shown a page, confirms: <confirmed>

      Examples:
        | adapter   | typed      | confirmed |
        | in-memory | "publish"  | yes       |
        | in-memory | "no"       | no        |
        | terminal  | "publish"  | yes       |
        | terminal  | "no"       | no        |
        | terminal  | "Publish"  | no        |
        | terminal  | ""         | no        |
        | terminal  | nothing    | no        |

    Scenario: the terminal shows the page whole, then says what the word does
      Given the terminal operator who types "publish"
      Then the operator, shown a page, confirms: yes
      And the terminal showed the page, then "Type publish to send exactly this: "

    Scenario Outline: a terminal is one on both sides: input <input>, output <output>
      Then an input that is <input> and an output that is <output> are a terminal: <terminal>

      Examples:
        | input      | output     | terminal |
        | a terminal | a terminal | yes      |
        | a pipe     | a terminal | no       |
        | a terminal | a pipe     | no       |

  Rule: the checks are replayed in the worktree put at the published commit, which then goes back where it was

    Scenario Outline: the checks of the published commit (<adapter>)
      Given the <adapter> replay of a published commit without "steps/step/report.md", on a branch
      When the checks "one, two" are replayed
      Then the replayed checks are "one passed, two passed"

      Examples:
        | adapter   |
        | in-memory |
        | worktree  |

    Scenario Outline: a check that fails (<adapter>)
      Given the <adapter> replay of a published commit without "steps/step/report.md", on a branch
      And the replayed check "one" fails
      When the checks "one, two" are replayed
      Then the replayed checks are "one failed, two passed"

      Examples:
        | adapter   |
        | in-memory |
        | worktree  |

    Scenario Outline: the worktree <place> sees the published commit, keeps its ignored dependencies, then goes back
      Given the worktree replay of a published commit without "steps/step/report.md", <place>
      And the worktree holds the ignored file "node_modules/dep/index.js"
      When the checks "one" are replayed
      Then the check saw the worktree at the published commit, with "node_modules/dep/index.js" and without "steps/step/report.md"
      And the worktree is back <place>, clean, with "steps/step/report.md"

      Examples:
        | place            |
        | on a branch      |
        | on no branch     |

    Scenario: the end of what a failed check printed is shown, escaped
      Given the worktree replay of a published commit without "steps/step/report.md", on a branch
      And the replayed check "one" fails
      When the checks "one" are replayed
      Then the operator was told 'one: "red \u001b[31mline"'

    Scenario: a check that cannot be played still puts the worktree back
      Given the worktree replay of a published commit without "steps/step/report.md", on a branch
      And the replayed check "one" cannot be played
      Then the replay of "one" throws "no sandbox"
      And the worktree is back on a branch, clean, with "steps/step/report.md"

    Scenario: a check past its limit is stopped
      Given the worktree replay of a published commit without "steps/step/report.md", on a branch
      And the replayed check "one" lasts until its limit
      When the checks "one, two" are replayed
      Then the replayed checks are "one stopped, two passed"

    Scenario Outline: an interruption by <signal> ends the running check, plays no other, and puts the worktree back
      Given the worktree replay of a published commit without "steps/step/report.md", on a branch
      And the operator interrupts by <signal> during the check "one"
      When the checks "one, two" are replayed
      Then the replayed checks are "one stopped, two stopped"
      And the check "one" alone was played
      And the worktree is back on a branch, clean, with "steps/step/report.md"
      And no handler of an interruption is left

      Examples:
        | signal  |
        | SIGINT  |
        | SIGTERM |

    Scenario Outline: ignored files left under <folder> would be read by a check and never published
      Given the worktree replay of a published commit without "steps/step/report.md", on a branch
      And the worktree holds the ignored file "<folder>/local.log"
      Then the replay of "one" throws "the worktree keeps ignored files under <folder>/: remove them, they are not published"
      And the worktree is back on a branch, clean, with "steps/step/report.md"

      Examples:
        | folder     |
        | steps      |
        | reflection |

    Scenario: a commit git cannot check out
      Given the worktree replay of a published commit without "steps/step/report.md", on a branch
      Then the replay of "one" on an unknown commit throws "git checkout exited with code 128: the worktree may be left at the published commit"

    Scenario: a git that cannot be run
      Then a replay by a program that does not exist throws "git could not be run to its end"
