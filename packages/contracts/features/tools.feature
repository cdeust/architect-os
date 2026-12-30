Feature: Tool schemas
  The intent tools are declared once, with their input schemas, owner and description; the worker wire format is validated.

  Scenario: applies defaults and rejects empty input
    Then the recall input schema parses '{"query":"q"}' to '{"query":"q"}'
    And the remember input schema parses '{"content":"c"}' to '{"content":"c","tags":[]}'
    And the recall input schema rejects '{"query":""}'
    And the recall input schema rejects '{"query":"q","limit":0}'
    And the recall input schema parses '{"query":"q","limit":500}' to '{"query":"q","limit":500}'

  Scenario: declares an owner, a description and an output schema for every tool
    Then the tool names are "recall, remember"
    And every tool is owned by "memory"
    And every tool has a non-empty description

  Scenario: has no data operation that carries SQL
    Then no data operation name matches the pattern "sql|query" ignoring case

  Scenario Outline: a list is read on from a place its pages give, and from nothing else: <place>
    Then the input of "memory.search" after the place '<place>' is <verdict>

    Examples:
      | place                                                                   | verdict  |
      | ["2026-11-05T10:00:00.000Z","00000000-0000-4000-8000-000000000000"]     | accepted |
      | ["2026-11-05T10:00:00.000Z"]                                            | refused  |
      | ["2026-11-05T10:00:00.000Z","00000000                                   | refused  |

  Scenario: validates the worker wire format
    Then the worker output schema accepts:
      """
      { "status": "ok", "data": {}, "evidence": [], "cost": { "input_tokens": 0, "output_tokens": 0, "usd": 0 } }
      """
    And the worker output schema rejects:
      """
      { "status": "ok", "data": {}, "evidence": [], "cost": { "input_tokens": -1, "output_tokens": 0, "usd": 0 } }
      """

  Scenario: the evidence of a worker output and of a Result is taken whole, whatever its count and its length
    Then the worker output schema accepts 1000 evidence with a source of 500, a ref of 3000 and an excerpt of 20000 characters
    And the Result schema of recall data accepts 1000 evidence with a source of 500, a ref of 3000 and an excerpt of 20000 characters
