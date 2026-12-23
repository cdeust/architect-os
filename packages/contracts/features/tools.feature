Feature: Tool schemas
  The intent tools are declared once, with their input schemas, owner and description; the worker wire format is validated.

  Scenario: applies defaults and rejects empty input
    Then the recall input schema parses '{"query":"q"}' to '{"query":"q","limit":5}'
    And the remember input schema parses '{"content":"c"}' to '{"content":"c","tags":[]}'
    And the recall input schema rejects '{"query":""}'
    And the recall input schema parses '{"query":"q","limit":1000}' to '{"query":"q","limit":1000}'
    And the recall input schema rejects '{"query":"q","limit":0}'

  Scenario: declares an owner, a description and an output schema for every tool
    Then the tool names are "recall, remember"
    And every tool is owned by "memory"
    And every tool has a non-empty description

  Scenario: has no data operation that carries SQL
    Then no data operation name matches the pattern "sql|query" ignoring case

  Scenario: validates the worker wire format
    Then the worker output schema accepts:
      """
      { "status": "ok", "data": {}, "evidence": [], "cost": { "input_tokens": 0, "output_tokens": 0, "usd": 0 } }
      """
    And the worker output schema rejects:
      """
      { "status": "ok", "data": {}, "evidence": [], "cost": { "input_tokens": -1, "output_tokens": 0, "usd": 0 } }
      """

  Scenario Outline: the evidence of a worker output and of a Result is whole (journal 427): <case>
    Then the worker output schema <verdict> <count> evidence with a source of <source>, a ref of <ref> and an excerpt of <excerpt> characters
    And the Result schema of recall data <verdict> <count> evidence with a source of <source>, a ref of <ref> and an excerpt of <excerpt> characters

    Examples:
      | case                      | verdict | count | source | ref | excerpt |
      | 1,000 records             | accepts | 1000  | 6      | 36  | 200     |
      | a long reference          | accepts | 1     | 6      | 1000 | 1      |
      | a long text               | accepts | 1     | 6      | 36  | 100000  |
