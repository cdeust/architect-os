Feature: The committed Maintain tiers constrain what a detector may do
  Scenario: The committed tiers are readable through the Maintain loader
    Then the committed Maintain tiers load with operator triage as their ceiling
    And the committed Intent form is preserved by the Maintain loader

  Scenario: An invalid Intent form is refused by the same schema the Plan uses
    Then Maintain refuses a form whose required sections are missing
    And an unexpected form parser failure reaches the host

  Scenario: A detector can be limited to recording its outcome
    Then a detector configured to record has no diagnosis or intent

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
      | an alias of the full detector        |
      | another full job                     |
      | record-only full mutation            |
      | a reserved ID on Watch               |
      | a reserved job on Watch              |
      | the reserved ID of a refusal on Watch |
      | a full detector without its finding  |
      | an alias of the full detector without a finding |
      | the findings of the full detectors swapped |
      | two full detectors of one finding    |
      | an unknown finding                   |
      | a finding on Watch                   |
      | a finding on a Watch detector that does not queue |
      | an invalid detector ID              |
      | a detector ID with an invalid prefix |
      | a detector ID with an invalid suffix |
      | an invalid workflow name            |
      | a missing workflow stem             |
      | a workflow without the exact extension |
      | a workflow with a suffix            |
      | an invalid job name                 |
      | a multiline diagnosis               |
      | markup in the intent title          |
      | an intent title without an initial letter |
      | an oversized intent title           |
      | embedded Markdown structure          |
      | an evidence value of the wrong type |
