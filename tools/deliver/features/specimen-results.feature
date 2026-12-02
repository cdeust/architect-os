Feature: the replays of the prompt specimens are append-only at delivery
  packages/sandbox/specimens/results.jsonl holds one replay per line, written by `npm run specimens -- replay`, which
  appends a line and changes none; each replay's evidence is committed as a new file under
  packages/sandbox/specimens/evidence/. The delivery refuses a commit that changes an append-only path other than by
  appending bytes or adding new regular files (`appendOnly` of tools/deliver/targets/architect-os.json, exact byte-prefix check over
  the git adapter).

  Scenario: the committed target description keeps the replays of the specimens and their evidence append-only, with the journal and its section files
    When the committed target description is loaded
    Then the committed target description keeps append-only exactly "docs/design/journal.md, docs/design/journal, packages/sandbox/specimens/results.jsonl, packages/sandbox/specimens/evidence"

  Scenario Outline: the byte-prefix check over the git adapter judges a commit to the replays: <change>
    Given a git repository whose replays of the specimens hold a header and one replay
    When a commit <change>
    Then the append-only check over the git adapter judges the replays <outcome>

    Examples:
      | change                                   | outcome  |
      | appends a replay                         | accepted |
      | appends two replays                      | accepted |
      | rewrites the observation of the replay   | refused  |
      | removes the replay                       | refused  |
      | rewrites the replay and appends another  | refused  |
      | inserts a line before the replay         | refused  |

  Scenario Outline: the byte-prefix check over the git adapter judges a commit to the evidence folder: <change>
    Given a git repository whose evidence folder holds two evidence files
    When a commit to the evidence <change>
    Then the append-only check over the git adapter judges the evidence folder <outcome>

    Examples:
      | change                                | outcome  |
      | adds a third file                     | accepted |
      | rewrites the first file               | refused  |
      | rewrites the second file              | refused  |
      | rewrites both files                   | refused  |
      | removes the second file               | refused  |
      | replaces the first file by a binary   | refused  |
