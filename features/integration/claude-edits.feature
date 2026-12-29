Feature: The settings of the project before a real Claude Code that edits
  The binary of the pinned Agent SDK starts in a checkout that holds the committed settings, before a scripted model that
  asks for each edit. An edit of a generated file is refused, by the tool or by a command that redirects its output, and
  nothing is written; another file is written.

  Scenario: a real Claude Code refuses to edit a generated file and writes another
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
      | Write   | notes.md                                 | * one   |
      | Write   | docs/design/journal/9.md                 | * one   |
    Then each file holds what the table says after the edits
