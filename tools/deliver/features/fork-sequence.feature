Feature: A delivery from a fork, over the in-memory ports (tools/deliver/src/application/deliver-from-fork.ts)
  To a repository the operator does not own, a delivery assembles one commit from the reviewed one, proves it, plays its
  checks again, shows the operator everything that leaves, and only then pushes to the fork and opens the pull request
  on the destination (docs/design/journal/506.md). The merge is the maintainer's.

  The maintainer's commit is "base". The host added its ledger ("ledger"), then the step its pass ("reviewed").

  Background:
    Given a step reviewed on a clone of a repository the operator does not own, whose pull request comes from a fork

  Rule: one commit is published, on the fork alone, once everything holds

    Scenario: the whole delivery
      When the step is delivered from the fork
      Then the delivery from the fork ends "delivered"
      And the acts of the delivery from the fork are:
        """
        commit base
        rehearsePush published deliver/step
        replay published test
        confirms
        push published deliver/step
        pullRequest deliver/step main published
        """
      And the phases of the delivery from the fork are "préalables, contrôles, accord, publication"
      And the log holds, before each act, the intent to push "deliver/step" and the one to ask for its pull request
      And the published commit follows "base" and holds "README.md, src/fix.ts, test/fix.test.ts"
      And the published commit is written by "Ada Lovelace" at "ada@example.invalid", dated as "reviewed", with the message "Fix the parser"
      And the pull request asks for the text of the operator, byte for byte
      And the operator was shown the text, both repositories, the branch, the commits, the author and the files "src/fix.ts, test/fix.test.ts"
      And the log links the published commit to the reviewed one, to the report of the step and to the checks "test"

    Scenario: a step that started from the maintainer's commit itself, without a ledger, publishes on it
      Given the step started from "base"
      When the step is delivered from the fork
      Then the delivery from the fork ends "delivered"
      And the published commit follows "base" and holds "README.md, src/fix.ts, test/fix.test.ts"

    Scenario: a restarted pass publishes the change of every pass of the step
      Given a pass refused before the reviewed one, which changed "src/first.ts"
      When the step is delivered from the fork
      Then the delivery from the fork ends "delivered"
      And the published commit follows "base" and holds "README.md, src/first.ts, src/fix.ts, test/fix.test.ts"

    Scenario: the same delivery writes the same commit
      When the step is delivered from the fork until its checks
      And the step is delivered from the fork
      Then the delivery from the fork ends "delivered"
      And both runs wrote one published commit

    Scenario: a draft asks for a draft
      When the step is delivered from the fork as a draft
      Then the delivery from the fork ends "delivered"
      And the pull request asked for is a draft, and the operator was told so

    Scenario: a delivery until its checks sends nothing and asks nobody
      When the step is delivered from the fork until its checks
      Then the delivery from the fork ends "ready"
      And the acts of the delivery from the fork are:
        """
        commit base
        rehearsePush published deliver/step
        replay published test
        """
      And the fork has no branch and the destination has no pull request

    Scenario: a silent remote is asked again
      Given the destination remote is silent once, and the fork remote twice
      When the step is delivered from the fork
      Then the delivery from the fork ends "delivered"
      And the delivery from the fork waited 3 times

  Rule: what is not the declared repository is refused before anything is written

    Scenario Outline: <case>
      Given <state>
      When the step is delivered from the fork
      Then the delivery from the fork is refused as "<reason>"
      And the fork has no branch and the destination has no pull request
      And nothing of the delivery from the fork is logged

      Examples:
        | case                                                     | state                                                                       | reason                                                                 |
        | the remote of the destination is another repository      | the destination remote is read from "https://github.com/other/project.git"  | le distant ne désigne pas le dépôt de la cible                         |
        | the forge knows the destination under another name       | the forge names the destination "maintainer/renamed"                        | la forge ne connaît pas le dépôt de la cible sous ce nom               |
        | the remote of the fork is the destination itself         | the fork remote is pushed to "https://github.com/maintainer/project.git"    | le distant de tête ne désigne pas le dépôt de tête de la cible         |
        | the remote of the fork is the repository of someone else | the fork remote is pushed to "https://github.com/other/project.git"         | le distant de tête ne désigne pas le dépôt de tête de la cible         |
        | the client cannot read the fork                          | the forge knows no fork                                                     | le client de la forge ne peut pas lire le dépôt de tête                |
        | the fork was renamed                                     | the forge says the fork is "operator/renamed" of "maintainer/project"       | la forge connaît le dépôt de tête sous un autre nom                    |
        | the head is a fork of another project                    | the forge says the fork is "operator/project" of "other/project"            | le dépôt de tête n'est pas un fork de la destination                   |
        | the account may only read the fork                       | the account cannot push to the fork                                         | ce compte ne peut pas écrire dans le dépôt de tête                     |
        | git is not authenticated for the fork                    | git reaches no fork that authenticates it                                   | git n'a pas pu s'authentifier auprès du dépôt de tête                  |
        | the destination branch is gone                           | the destination has no branch "main"                                        | la destination est introuvable sur son distant                         |
        | the branch of the fork holds something else              | the branch "deliver/step" of the fork is at another commit                  | cette branche existe déjà sur le dépôt de tête avec un autre contenu   |

  Rule: the published tree is the reviewed one without our folders, on the maintainer's commit, or nothing is published

    Scenario Outline: <case>
      Given <state>
      When the step is delivered from the fork
      Then the delivery from the fork is refused as "<reason>"
      And the fork has no branch and the destination has no pull request

      Examples:
        | case                                                      | state                                                      | reason                                                             |
        | a folder steps of the maintainer would be lost            | the maintainer's commit holds "steps/deploy.md"            | le commit du mainteneur contient déjà un dossier steps             |
        | a folder of theirs under another case too                 | the maintainer's commit holds "Steps/deploy.md"            | le commit du mainteneur contient déjà un dossier steps             |
        | a folder reflection of the maintainer would be lost       | the maintainer's commit holds "reflection/errors.json"     | le commit du mainteneur contient déjà un dossier reflection        |
        | a file of theirs that bears the name of our folder        | the maintainer's commit holds "steps"                      | le commit du mainteneur contient déjà un dossier steps             |
        | the assembled tree holds a file nobody reviewed           | the assembly adds "src/unreviewed.ts"                      | le commit publié n'est pas le commit relu sans nos dossiers        |
        | the assembled tree keeps a private file                   | the assembly adds "steps/step/report.md"                   | le commit publié n'est pas le commit relu sans nos dossiers        |
        | the assembled commit also follows another one             | the assembly also follows "other"                          | le commit publié n'est pas le commit relu sans nos dossiers        |
        | the step wrote under one of our folders in another case   | the step also wrote "Steps/private.md"                     | le commit publié n'est pas le commit relu sans nos dossiers        |
        | the step changed only our folders                         | the step changed nothing outside our folders               | l'étape ne change rien hors de nos dossiers                        |
        | a commit nobody reviewed lies under the ledger            | the ledger commit also changes "src/unreviewed.ts"         | le commit du mainteneur d'où part l'étape est introuvable          |
        | the ledger is a merge                                     | the ledger commit also follows "other"                     | le commit du mainteneur d'où part l'étape est introuvable          |
        | the step descends from no commit of the destination       | the destination does not hold the maintainer's commit      | le commit du mainteneur d'où part l'étape est introuvable          |
        | the first pass of the step is not found                   | the start of the step is not found                         | le début des passes de cette étape est introuvable                 |
        | the report is not the one the record binds                | the report of the step was changed                         | rapport d'étape refusé                                             |
        | the worktree is not clean                                 | the worktree of the step changed                           | arbre non propre                                                   |

  Rule: a failed check, or an operator who does not confirm, stops everything before the push

    Scenario: a check that needs one of our folders fails on the published commit
      Given the check "test" fails on the published commit
      When the step is delivered from the fork
      Then the delivery from the fork stops at "contrôles" as "un contrôle a échoué sur le commit publié"
      And the fork has no branch and the destination has no pull request
      And the operator was asked nothing

    Scenario: the operator does not type the word
      Given the operator does not confirm
      When the step is delivered from the fork
      Then the delivery from the fork stops at "accord" as "l'opérateur n'a pas confirmé la publication"
      And the fork has no branch and the destination has no pull request

    Scenario: the remote of the fork changes while the operator reads
      Given the fork remote is pushed to "https://github.com/maintainer/project.git" once the operator confirms
      When the step is delivered from the fork
      Then the delivery from the fork stops at "publication" as "le distant de tête ne désigne pas le dépôt de tête de la cible"
      And the fork has no branch and the destination has no pull request

    Scenario: someone creates the branch while the operator reads, and it is not moved
      Given the branch "deliver/step" of the fork is created at another commit once the operator confirms
      When the step is delivered from the fork
      Then the delivery from the fork stops at "publication" as "push refusé"
      And the branch "deliver/step" of the fork is still at that commit

    Scenario: the forge refuses the pull request
      Given the forge of the destination refuses every new pull request
      When the step is delivered from the fork
      Then the delivery from the fork stops at "publication" as "la forge a refusé la pull request"

  Rule: an interrupted delivery is taken up, never doubled

    Scenario Outline: interrupted <when> the <act>
      Given the delivery from the fork is interrupted <when> the <act>
      When the step is delivered from the fork, and the port throws
      And the step is delivered from the fork
      Then the delivery from the fork ends "delivered", having resumed <resumed> effects
      And the destination has 1 pull request, from the published commit

      Examples:
        | when   | act          | resumed |
        | before | push         | 1       |
        | after  | push         | 1       |
        | before | pull request | 2       |
        | after  | pull request | 2       |

    Scenario: the target changed since the interruption
      Given the delivery from the fork is interrupted after the push
      When the step is delivered from the fork, and the port throws
      And the step is delivered from the fork under another target description
      Then the delivery from the fork is refused as "une livraison interrompue de ce commit visait une autre cible"

    Scenario: the target names its branches another way since the interruption, and the one left holds another commit
      Given the delivery from the fork is interrupted after the push
      When the step is delivered from the fork, and the port throws
      And the step is delivered from the fork under another prefix and another title
      Then the delivery from the fork is refused as "une livraison interrompue de ce nom a laissé une branche à un commit que celui-ci ne prolonge pas"

    Scenario: the step was admitted again since the interruption, and its published commit is the same
      Given the delivery from the fork is interrupted after the push
      When the step is delivered from the fork, and the port throws
      And the interrupted delivery was of another admission of the step
      And the step is delivered from the fork
      Then the delivery from the fork ends "delivered", having superseded 1 effects
      And the destination has 1 pull request, from the published commit
