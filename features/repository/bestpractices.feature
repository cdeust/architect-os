Feature: the answers of architect-os to the OpenSSF Best Practices criteria can each be checked

  `.bestpractices.json` answers every criterion of the passing and silver levels of the OpenSSF Best Practices badge,
  as bestpractices.dev reads the file. Each answer is Met, Unmet or N/A with its justification; an Unmet answer cites
  the issue that tracks it, a Met answer whose criterion asks for a URL gives one, and every link into this
  repository names a file or folder git tracks. A copy broken one way is refused for that one reason.

  Scenario: the committed answers are accepted
    Given the committed .bestpractices.json
    Then the .bestpractices.json is accepted
    And it answers 115 criteria

  Scenario Outline: a copy broken one way is refused for that reason
    Given the committed .bestpractices.json
    When the answer "<key>" is set to "<value>"
    Then the .bestpractices.json is refused: "<refusal>"

    Examples:
      | key                        | value                                                            | refusal                                                                      |
      | interact_status            | Maybe                                                            | interact is not answered Met, Unmet or N/A                                   |
      | interact_justification     |                                                                  | interact has no justification                                                |
      | interact_justification     | Feedback is not documented yet.                                  | interact is Unmet and cites no issue                                         |
      | contribution_justification | Pull requests are welcome.                                       | contribution is Met and gives no URL                                         |
      | build_justification        | See https://github.com/cdeust/architect-os/blob/main/nowhere.md. | build_justification links to nowhere.md, which the repository does not track |
      | badge_level                | silver                                                           | badge_level answers no criterion of the passing or silver level              |
      | _comment                   |                                                                  | _comment is not a text                                                       |

  Scenario: a copy that leaves a criterion unanswered is refused
    Given the committed .bestpractices.json
    When the answer "build_status" is removed
    Then the .bestpractices.json is refused: "build is not answered Met, Unmet or N/A"

  Scenario: a copy cut short is refused
    Given the committed .bestpractices.json
    When the answers are cut after their first 100 characters
    Then the .bestpractices.json is refused: ".bestpractices.json is not JSON"
