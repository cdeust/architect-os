Feature: the replays of the prompt specimens are append-only at delivery
  packages/sandbox/specimens/results.jsonl holds one replay per line, written by `npm run specimens -- replay`, which
  appends a line and changes none. The delivery refuses a commit that removes a line from an append-only file
  (`appendOnly` of tools/deliver/deliver.json, counted by the git adapter): a replay is appended, never rewritten.

  Scenario: the committed delivery config keeps the replays of the specimens and their evidence append-only, with the journal
    When the committed deliver config is loaded
    Then the committed deliver config keeps append-only exactly "docs/design/journal.md, packages/sandbox/specimens/results.jsonl, packages/sandbox/specimens/evidence"

  Scenario Outline: the git adapter counts the lines a commit removes from the replays: <change>
    Given a git repository whose replays of the specimens hold a header and one replay
    When a commit <change>
    Then the git adapter counts <deleted> line removed from the replays between the two commits

    Examples:
      | change                                   | deleted |
      | appends a replay                         | 0       |
      | appends two replays                      | 0       |
      | rewrites the observation of the replay   | 1       |
      | removes the replay                       | 1       |
      | rewrites the replay and appends another  | 1       |

  Scenario Outline: the git adapter counts the lines a commit removes from the evidence folder: <change>
    Given a git repository whose evidence folder holds two evidence files
    When a commit to the evidence <change>
    Then the git adapter counts <deleted> line removed from the evidence folder between the two commits

    Examples:
      | change                                | deleted |
      | adds a third file                     | 0       |
      | rewrites the first file               | 1       |
      | rewrites the second file              | 1       |
      | rewrites both files                   | 2       |
      | removes the second file               | 1       |
      | replaces the first file by a binary   | 2       |
