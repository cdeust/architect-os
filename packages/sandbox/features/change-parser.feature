Feature: The check identifies scenarios and observes their results

  Scenario: the selected run needs one complete Cucumber summary with exact passing counts
    Then the summary must match the selected scenarios and steps even with colours and Windows line endings

  Scenario: A feature and a nested rule have different backgrounds
    Given this ordinary feature for the change reader:
      """
      Feature: Arithmetic
        Background:
          Given global setup

        Scenario: basic
          Given first
        Rule: Nested
          Background:
            Given rule setup

          Scenario Outline: sample <value>
            Given the value <value>
              | value |
              | <value> |
            Examples:
              | value |
              | one   |
              | two   |
      """
    Then the parsed cases and their own step texts are:
      | title      | all                            | own           |
      | basic      | global setup, first            | first         |
      | sample one | global setup, rule setup, the value one | the value one |
      | sample two | global setup, rule setup, the value two | the value two |
    And the two example cases have different line identities and arguments

  Scenario Outline: The reader names a reason for a known unavailable case
    Given the ordinary feature is at "<path>" with tag "<tag>"
    Then its one case has status "<status>" with a reason containing "<reason>"

    Examples:
      | path                          | tag       | status   | reason    |
      | features/sandbox/demo.feature | none      | sandbox  | sandbox   |
      | features/demo.feature         | @postgres | database | PostgreSQL |

  Scenario: Edited, moved and removed cases keep their distinct identities
    Given prior and current scenarios with changes to a title, a file and a background
    Then the matcher keeps the moved and background-only cases without reusing a prior case
    And the edited case is an addition but not a removal
    And cases with only the title or only the file in common remain removals

  Scenario: Completed cases and an active case remain separate in a partial ordinary record
    Given a recording of two successful steps in two different cases with one active
    Then the reader retains the completed case and the active case with its start time
    And neither case establishes an overall successful run without a terminal result
