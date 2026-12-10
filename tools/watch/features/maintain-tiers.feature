Feature: The committed Maintain tiers constrain what a detector may do
  Scenario: The committed tiers are readable through the Maintain loader
    Then the committed Maintain tiers load with operator triage as their ceiling

  Scenario Outline: A broken copy is refused before a detector can act
    Then a copy of the Maintain tiers with <fault> is refused

    Examples:
      | fault                               |
      | another version                     |
      | a missing tier                      |
      | automatic diagnosis                 |
      | a queue that opens a PR             |
      | a field outside the schema          |
      | no detectors                        |
      | a duplicate detector ID             |
      | a duplicate producer job            |
      | an invalid detector ID              |
      | an invalid workflow name            |
      | a multiline diagnosis               |
      | markup in the intent title          |
      | an evidence value of the wrong type |
