Feature: What the settings of the project do around an edit of a Claude Code session
  The build guardrails of Anthropic's playbook (docs/design/journal/483.md): a session cannot edit a generated file, and
  each file it edits is formatted at once. A rule of the settings does the first, a hook the second. The settings of the
  formatter are closed too: they can name a plugin, which the hook would run.

  Scenario: a generated file and the settings of the formatter are closed to edits
    Then the files that the settings of the project close to edits are exactly:
      | files                                    |
      | rattle/tables/**                         |
      | docs/catalogue.md                        |
      | docs/diagrams/**/*.svg                   |
      | docs/design/journal.md                   |
      | tools/watch/indexes/**                   |
      | .github/workflows/gate-push.yml          |
      | plugins/architect-os/templates/intent.md |
      | .prettierrc.json                         |

  Scenario: the formatter is the one hook
    Then the settings of the project run the formatter after each edit, and no other hook
    And the formatter opens no process

  Scenario Outline: settings whose hooks have <defect> are refused
    Then settings whose hooks have <defect> are refused

    Examples:
      | defect                               |
      | one more event                       |
      | a script that is not the formatter   |
      | a path that depends on the directory |
      | another tool                         |
      | no time limit                        |

  Scenario Outline: after an edit of <file>, it holds <held>
    Then after an edit of "<file>" that leaves "<left>", the file holds "<held>"

    Examples:
      | file                             | left    | held      |
      | sub folder/two words.json        | [1,2]   | [1, 2]    |
      | docs/new.md                      | * one   | - one     |
      | docs/design/journal/9.md         | * one   | * one     |
      | coverage/a.json                  | [1,2]   | [1,2]     |
      | .claude/worktrees/other/a.json   | [1,2]   | [1,2]     |
      | ../another checkout/a.json       | [1,2]   | [1,2]     |
      | half-written.json                | [1,2    | [1,2      |
      | script.py                        | a=1     | a=1       |
      | --plugin=x.json                  | [1,2]   | [1, 2]    |

  Scenario Outline: an edit through a link to <target> leaves <held>
    Then after an edit of "a.json" through a linked directory to "<target>", the file holds "<held>"

    Examples:
      | target              | held   |
      | ../another checkout | [1,2]  |
      | sub folder          | [1, 2] |

  Scenario Outline: the formatter does not run a <settings> written beside the file
    Then a "<settings>" beside the edited file is not run, and the file is formatted by the settings of the root

    Examples:
      | settings            |
      | prettier.config.mjs |
      | .prettierrc.mjs     |
