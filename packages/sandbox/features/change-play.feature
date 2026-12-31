Feature: a runner observations are made at both ends of real execution
  The driver plays only cases that need another observation, preserves the recorded support files,
  and needs to know that each run was measured against its own copy.

  Scenario: the driver observes a genuine run of an ordinary feature
    Given an isolated feature with an ordinary case and a database case
    When the driver observes a real run of the ordinary case
    Then the copy is observed before and after one runner
    And both the passed case and the known database case retain their results

  Scenario: only immutable support files belong to the helper snapshot
    Given a runner scratch folder with its recording, formatter and config
    Then the helper snapshot names its formatter and config alone

  Scenario Outline: two independent observations of file metadata identify <comparison>
    Then recording observations with second device <device>, inode <inode>, regular "<regular>" should "<result>"

    Examples:
      | comparison                 | device | inode | regular | result |
      | the same ordinary file     | 12     | 34    | yes     | agree  |
      | another ordinary device    | 15     | 34    | yes     | differ |
      | another ordinary inode     | 12     | 35    | yes     | differ |
      | a directory observation    | 12     | 34    | no      | differ |

  Scenario Outline: a report of <kind> is interpreted correctly
    Then the entry diagnostic "<text>" with changed file "<path>" should "<result>"

    Examples:
      | kind                             | text                                | path               | result |
      | ordinary unavailable entry       | aos: NO_NODE\n                     | src/answer.ts      | refuse |
      | relative entry unavailable       | ./aos: no program\n                | README.md          | refuse |
      | changed entry                    | aos: NO_NODE\n                     | aos                | allow  |
      | an entry that names a leftover   | aos: RUNTIME_REMOVAL_FAILED /r/x\n | README.md          | allow  |
      | a leftover and its removal       | aos: RUNTIME_REMOVAL_FAILED /r/x. To remove it: sh '/r/x/y.sh'\n | README.md | allow |
      | two leftovers, then a refusal    | aos: RUNTIME_REMOVAL_FAILED /r/x\naos: RUNTIME_REMOVAL_FAILED /r/y\naos: NO_NODE\n | README.md | refuse |
      | a line, then one like a leftover | aos: step one\naos: RUNTIME_REMOVAL_FAILED /r/x\n | README.md | allow |
      | leftovers, then the runner       | aos: RUNTIME_REMOVAL_FAILED /r/x\nstep one\n | README.md | allow |
      | ordinary multi-line diagnostics  | aos: step one\nstep two\n          | README.md          | allow  |
      | non-matching text                | compilation complete\n             | README.md          | allow  |

  Scenario Outline: unavailable step-file observations retain the latest available evidence
    Then prior unloaded files "<prior>" and new files "<next>" establish "<result>"

    Examples:
      | prior       | next        | result      |
      | none        | none        | none        |
      | first.mjs   | none        | first.mjs   |
      | none        | second.mjs  | second.mjs  |
      | first.mjs   | second.mjs  | second.mjs  |
