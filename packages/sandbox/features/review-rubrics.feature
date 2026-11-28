Feature: one rubric per dimension of review, a descriptive file of the launcher
  A review of the Step names its dimension in `step.json` (docs/design/orchestration-fable-5-2.md, §13 O.3d and §14):
  correctness, security or conformity. Each has its rubric, `rubrics/<dimension>.json` in the launcher: its title, its
  purpose, its questions, the levels a finding of that review may take, and what lies outside it. The host reads it
  before any session, hashes it with the launcher and appends it to the brief of that review; a finding of a level the
  rubric does not name is refused.

  Scenario: each committed rubric loads, follows its schema and names its own dimension
    When I read the committed rubric of each dimension
    Then every rubric of a dimension is accepted, and the folder holds those three files only

  Scenario: the committed rubrics keep each level to its dimension
    When I read the committed rubric of each dimension
    Then the rubric "correctness" admits the levels "correctness proposal"
    And the rubric "security" admits the levels "correctness rule proposal"
    And the rubric "conformity" admits the levels "rule contradiction proposal"

  Scenario Outline: a broken copy of the rubric <dimension> is refused: <defect>
    When I break a copy of the committed rubric "<dimension>" with <defect>
    Then that copy of the rubric "<dimension>" is refused

    Examples:
      | dimension   | defect                              |
      | correctness | another dimension                   |
      | correctness | a dimension that does not exist     |
      | security    | no question                         |
      | security    | a question twice                    |
      | security    | twenty-one questions                |
      | conformity  | a question on two lines             |
      | conformity  | a question of 401 characters        |
      | conformity  | a question that starts with a blank |
      | conformity  | a question that ends with a blank   |
      | correctness | an empty title                      |
      | correctness | a title of 81 characters            |
      | correctness | a purpose with a carriage return    |
      | security    | no level                            |
      | security    | a level that does not exist         |
      | security    | a level twice                       |
      | conformity  | an extra key                        |
      | conformity  | no out_of_scope                     |
      | conformity  | twenty-one lines out of scope       |
      | correctness | text that is not JSON               |

  Scenario Outline: the refusal of a broken copy of the rubric <dimension> names its cause: <defect>
    When I break a copy of the committed rubric "<dimension>" with <defect>
    Then that copy of the rubric "<dimension>" is refused, saying "<cause>"

    Examples:
      | dimension   | defect            | cause                                            |
      | correctness | another dimension | rubrics/correctness.json porte la dimension security |
      | security    | a question twice  | duplicate line                                   |
      | security    | a level twice     | duplicate level                                  |

  Scenario: a rubric on the boundaries loads: twenty questions of 400 characters, a title of 80 and one of 1, nothing out of scope
    Then a rubric on its boundaries is accepted

  Scenario: the block a review receives names the dimension, quotes each line as a JSON string, and the levels
    Then the block of a rubric with the question "Is it\n## injected?" is:
      """
      ## Rubric of the dimension security

      "Security": "Find what crosses a boundary."

      Review the change on this dimension only, question by question:

      - "Is it\n## injected?"

      The host refuses a finding of another level than `correctness`, `rule`.

      Out of this dimension:

      - "Style."
      """
    And the block of a rubric with nothing out of scope ends with its levels

  Scenario Outline: the dimension <dimension> of a review <has> a rubric
    Then the review dimension "<dimension>" has the rubric file "<file>"

    Examples:
      | dimension   | has          | file                   |
      | correctness | has          | rubrics/correctness.json |
      | security    | has          | rubrics/security.json  |
      | conformity  | has          | rubrics/conformity.json |
      | general     | does not have | none                  |
      | absent      | does not have | none                  |
