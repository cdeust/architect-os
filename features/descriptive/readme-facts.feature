Feature: the counts the README states are the counts of the tree
  The decidable form of the check "a count or a state this README gives that the tree no longer gives" (journal,
  §129): docs/readme-facts.json names each phrase of docs/technical-reference.md that holds a count a query of the tree computes, from a
  closed list (profile-files: the profile files of packages/sandbox/profiles; watch-sources: the sources of
  tools/watch/watch.json, of one kind if it is named). A phrase rewritten in the README, or a count the tree no longer
  gives, turns the gate red. A phrase that no query of the list computes is not checked.

  Scenario: the committed file loads against its schema, and every phrase it names is in the README with the count of the tree
    Given the committed facts of the README
    Then every fact of the README holds

  Scenario Outline: a broken copy of the facts is refused by the schema: <defect>
    Given the committed facts of the README
    When the copy of the facts is broken with <defect>
    Then the copy of the facts is refused by its schema

    Examples:
      | defect                                   |
      | an unknown field in a fact               |
      | an unknown field at the top              |
      | a query that is not in the list          |
      | a kind of source that is not in the list |
      | a kind on the profile query              |
      | an empty phrase                          |
      | a phrase with a line break               |
      | a form that is not in the list           |
      | a count that is not in its phrase        |
      | a count in words given as digits         |
      | a digits count of twenty or less         |
      | a count with regex metacharacters        |
      | no fact                                  |
      | a fact twice                             |

  Scenario Outline: a README or a tree that no longer gives the fact is refused: <change>
    Given the committed facts of the README
    When the facts of the README are read after this change: <change>
    Then the facts of the README are refused, because: <reason>

    Examples:
      | change                                                        | reason                                                                                   |
      | the README is rewritten without the phrase of the indexes       | the README no longer holds "the two documentation indexes bound that risk"               |
      | the tree holds a sixth profile file                             | "What each of the five profiles may write" says five, the tree gives six (profile-files) |
      | the register holds one source more                              | "each of these 36 sources" says 36, the tree gives 37 (watch-sources)                     |
      | the register holds a third index                                | "the two documentation indexes bound that risk" says two, the tree gives three (watch-sources index) |

  Scenario Outline: a count is written in words up to twenty, and in digits above: <count>
    Then the count <count> is written "<words>" in words

    Examples:
      | count | words  |
      | 0     | zero   |
      | 1     | one    |
      | 12    | twelve |
      | 20    | twenty |
      | 21    | 21     |
