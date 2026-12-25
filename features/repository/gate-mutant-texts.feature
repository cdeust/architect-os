Feature: The text of a mutant is the program that the mutation tool names
  The tool puts a new node in the tree of a file; the gate exchanges the text of a node for another
  (tools/test-gate/src/infrastructure/mutated-source.ts). What stands around it can then take a part of the new node:
  `(await list()).filter(Boolean).sort()` without its filter is not `await list().sort()`. A mutant with another text is
  another mutant, or no program at all, and its verdict says nothing of the line it was named for.

  Scenario: one mutant of each shape, in the whole production of this repository
    A shape is the mutator, the old node and the new one, and what holds them.

    Then the text of one mutant of each shape reads as the tree that the mutation tool names
    And the same reading refuses a text that only exchanges the characters of "tools/plan/src/main.ts"
