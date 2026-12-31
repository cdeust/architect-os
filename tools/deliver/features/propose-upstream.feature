Feature: The branch proposed to a maintainer (tools/deliver/src/application/propose-upstream.ts)
  The merge of the pull request of the Build is the only agreement (docs/design/journal/506.md). The checks are played by
  one act on code nobody of ours wrote; the branch is created by another, which runs none of it and writes the same
  commit again. The history: the maintainer is at "theirs"; "before" and "after" are the target around the merge.

  Rule: the branch holds the reviewed change alone, on the branch of the maintainer

    Scenario Outline: from the merge to the link (<adapter>)
      Given a <adapter> target whose merged Build changes "src/a.ts, src/new.ts, steps/step/report.md, .aos/target.json, .github/workflows/loop-stage.yml"
      When the commit is tested
      Then the tested commit changes "src/a.ts, src/new.ts" on "theirs"
      And the checks "lint, test" were played on it
      And the target has no branch "fix-step"
      When the branch is created
      Then the branch "fix-step" is at the tested commit
      And the conversation of the Build says once:
        """
        The branch `fix-step` holds this change alone, on `master` of maintainer/project. [Open the pull request](https://github.com/maintainer/project/compare/master...operator:fix-step?quick_pull=1&title=Fix%20%28all%29%20the%20%22parser%22%20%26%20co): you write its text, and the maintainer decides.
        """

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario Outline: the change of a step merged before, which the maintainer does not have yet, is not carried (<adapter>)
      Given a <adapter> target whose merged Build changes "src/a.ts"
      And the step merged before it changed "src/first.ts, steps/first/report.md"
      When the commit is tested
      Then the tested commit changes "src/a.ts" on "theirs"

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario Outline: a merge of two parents gives the difference the default branch received (<adapter>)
      Given a <adapter> target whose merged Build changes "src/a.ts", by a commit of two parents
      When the commit is tested
      Then the tested commit changes "src/a.ts" on "theirs"
      And the tested commit has one parent

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario Outline: a workflow of the project that the step changes is part of the change (<adapter>)
      Given a <adapter> target whose merged Build changes ".github/workflows/tests.yml, .github/workflows/loop-entry.yml"
      When the commit is tested
      Then the tested commit changes ".github/workflows/tests.yml" on "theirs"

      Examples:
        | adapter   |
        | in-memory |
        | git       |

  Rule: what is not the reviewed change is never proposed

    Scenario Outline: the maintainer has a file at a path of the loop: <path>
      Given an in-memory target whose merged Build changes "src/a.ts"
      And the maintainer has "<path>"
      When the commit is tested
      Then the proposal is refused: "le dépôt du mainteneur contient un des chemins de la boucle"
      And nothing was written

      Examples:
        | path                              |
        | steps/theirs.md                   |
        | Steps/theirs.md                   |
        | .github/workflows/intent-delivery.yml |

    Scenario: the maintainer has other workflows
      Given an in-memory target whose merged Build changes "src/a.ts"
      And the maintainer has ".github/workflows/tests.yml"
      When the commit is tested
      Then the tested commit changes "src/a.ts" on "theirs"

    Scenario: a step that changes the paths of the loop alone
      Given an in-memory target whose merged Build changes "steps/step/report.md, reflection/errors.json"
      When the commit is tested
      Then the proposal is refused: "l'étape ne change rien hors des chemins de la boucle"
      And nothing was written

    Scenario: a file of the change is no longer the same at the maintainer's
      Given an in-memory target whose merged Build changes "src/a.ts, src/b.ts"
      And the maintainer has "src/b.ts"
      When the commit is tested
      Then the proposal is refused: "un fichier que l'étape change n'est pas le même chez le mainteneur"
      And nothing was written

    Scenario Outline: the written commit holds other bytes at <path>
      Given an in-memory target whose merged Build changes "src/a.ts, steps/step/report.md"
      And the assembly adds "<path>" to what it writes
      When the commit is tested
      Then the proposal is refused: "le commit proposé n'est pas la différence relue, sans les chemins de la boucle"
      And one commit was written
      And no check was played

      Examples:
        | path                 |
        | steps/step/report.md |
        | .aos/target.json     |
        | src/other.ts         |
        | src/a.ts             |

  Rule: no branch without checks that all passed on that very commit

    Scenario: a check fails
      Given an in-memory target whose merged Build changes "src/a.ts"
      And the check "lint" fails on the commit
      When the commit is tested
      Then the proposal is refused: "un contrôle a échoué sur le commit proposé"

    Scenario Outline: what the job of the checks says of the commit is not what is written here: another <name>
      Given an in-memory target whose merged Build changes "src/a.ts"
      When the commit is tested
      And the job of the checks names another <name>
      And the branch is created
      Then the proposal is refused: "<reason>"
      And the target has no branch "fix-step"
      And the conversation of the Build says nothing

      Examples:
        | name   | reason                                                          |
        | commit | le commit proposé n'est pas celui que les contrôles ont joué    |
        | base   | la base n'est pas un commit de la branche du mainteneur         |

    Scenario: the assembly adds a file once the checks have passed
      Given an in-memory target whose merged Build changes "src/a.ts"
      When the commit is tested
      And the assembly adds "steps/step/report.md" to what it writes
      And the branch is created
      Then the proposal is refused: "le commit proposé n'est pas la différence relue, sans les chemins de la boucle"
      And the target has no branch "fix-step"

    Scenario Outline: the maintainer moves between the checks and the branch (<adapter>)
      Given a <adapter> target whose merged Build changes "src/a.ts"
      When the commit is tested
      And the maintainer adds "docs/next.md"
      And the branch is created
      Then the branch "fix-step" is at the tested commit

      Examples:
        | adapter   |
        | in-memory |
        | git       |

  Rule: a branch is created, never moved, and a run played again changes nothing

    Scenario Outline: the whole is played again after the maintainer moved (<adapter>)
      Given a <adapter> target whose merged Build changes "src/a.ts"
      When the commit is tested
      And the branch is created
      And the maintainer adds "docs/next.md"
      And the commit is tested
      Then the tested commit changes "src/a.ts" on "theirs"
      When the branch is created
      Then the branch "fix-step" is at the tested commit
      And the conversation of the Build says one thing

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario Outline: the branch exists with another content: <content>
      Given an in-memory target whose merged Build changes "src/a.ts"
      And the target has a branch "fix-step" at "<content>"
      When the commit is tested
      Then the proposal is refused: "cette branche existe déjà avec un autre contenu"
      And no check was played
      And the branch "fix-step" is at "<content>"

      Examples:
        | content |
        | after   |
        | before  |
        | theirs  |
        | start   |

    Scenario Outline: a branch of that name appears between the checks and the push, <seen> by the checkout (<adapter>)
      Given a <adapter> target whose merged Build changes "src/a.ts"
      When the commit is tested
      And the target gets a branch "fix-step" at "<content>", <seen> by the checkout
      And the branch is created
      Then the proposal is refused: "<reason>"
      And the branch "fix-step" is at "<content>"
      And the conversation of the Build says nothing

      Examples:
        | adapter   | seen   | content | reason                                          |
        | in-memory | seen   | before  | cette branche existe déjà avec un autre contenu |
        | git       | seen   | before  | cette branche existe déjà avec un autre contenu |
        | in-memory | unseen | before  | la création de la branche est refusée           |
        | git       | unseen | before  | la création de la branche est refusée           |
        | in-memory | unseen | theirs  | la création de la branche est refusée           |
        | git       | unseen | theirs  | la création de la branche est refusée           |
