Feature: The settings of the project before a real Claude Code that edits
  The binary of the pinned Agent SDK starts in a checkout that holds the committed settings and hook, before a scripted
  model that asks for each edit. An edit of a generated file is refused, and nothing is written; another is formatted at
  once. A file that a command writes by redirection is refused the same way, and is not formatted: the hook follows the
  tools that edit.

  Scenario: a real Claude Code refuses to edit a generated file and formats another
    When a real Claude Code under the settings of the project is asked by a scripted model for these edits
      | edit    | file                                     | holds   |
      | Write   | rattle/tables/gate_admission.tsv         | refused |
      | Write   | docs/catalogue.md                        | refused |
      | Write   | docs/diagrams/overview.svg               | refused |
      | Write   | docs/diagrams/catalogue/build.svg        | refused |
      | Write   | docs/design/journal.md                   | refused |
      | Write   | tools/watch/indexes/platform-docs.txt    | refused |
      | Write   | .github/workflows/gate-push.yml          | refused |
      | Write   | plugins/architect-os/templates/intent.md | refused |
      | command | catalogue.md                             | * one   |
      | command | docs/catalogue.md                        | refused |
      | Write   | notes.md                                 | - one   |
      | Write   | docs/design/journal/9.md                 | * one   |
    Then each file holds what the table says after the edits
