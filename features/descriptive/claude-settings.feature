Feature: What the settings of the project do in a developer's Claude Code session
  Two guardrails of the build (docs/design/journal/483.md): a session cannot edit a generated file, and the settings
  name no program of the checkout. The two security plugins start their own, from the folder of the user. A sandboxed build can rewrite the files of its worktree, the packages included; a
  hook of the project would then run them with the rights of the developer who opens a session there.

  Scenario: a generated file is closed to edits
    Then the files that the settings of the project close to edits are exactly:
      | files                                    |
      | rattle/tables/**                         |
      | docs/catalogue.md                        |
      | docs/diagrams/**/*.svg                   |
      | docs/design/journal.md                   |
      | tools/watch/indexes/**                   |
      | .github/workflows/gate-push.yml          |
      | plugins/architect-os/templates/intent.md |

  Scenario: the settings of the project name no program, and enable the two security plugins alone
    Then the settings of the project hold their permissions and the two security plugins, and nothing else

  Scenario Outline: settings with <program> are refused
    Then settings of the project with <program> are refused

    Examples:
      | program           |
      | a hook            |
      | a status line     |
      | a helper for keys |
      | another plugin    |
