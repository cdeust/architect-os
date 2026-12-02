Feature: the measures of a claude stream-json session

  Scenario: a complete session: two answers of three events, a line that is not JSON, a result
    When I measure the fixture "session.jsonl"
    Then the measure is
      """
      {
        "resultRead": true,
        "completed": true,
        "answers": 2,
        "turns": 9,
        "durationSeconds": 35,
        "costUsd": 0.0770908,
        "inputTokens": 18,
        "outputTokens": 3214,
        "cacheReadTokens": 78473,
        "cacheWriteTokens": 14827,
        "cacheReadPerAnswer": 39237,
        "models": ["claude-haiku-4-5", "claude-sonnet-5-5"],
        "costByModel": { "claude-haiku-4-5": 0.0070908, "claude-sonnet-5-5": 0.07 },
        "tokensByModel": { "claude-haiku-4-5": null, "claude-sonnet-5-5": null },
        "permissionDenials": 2,
        "ignoredLines": 1,
        "report": "Done: two files changed."
      }
      """

  Scenario: a session killed at its limit has no result: it is not completed and still counts its answers
    When I measure the fixture "session-killed.jsonl"
    Then the measure is
      """
      {
        "resultRead": false,
        "completed": false,
        "answers": 2,
        "turns": 0,
        "durationSeconds": 0,
        "costUsd": 0,
        "inputTokens": 0,
        "outputTokens": 0,
        "cacheReadTokens": 0,
        "cacheWriteTokens": 0,
        "cacheReadPerAnswer": 0,
        "models": [],
        "costByModel": {},
        "tokensByModel": {},
        "permissionDenials": 0,
        "ignoredLines": 1,
        "report": ""
      }
      """

  Scenario: a result with is_error true is not completed, its figures are kept
    When I measure the fixture "result-error.jsonl"
    Then the measure is
      """
      {
        "resultRead": true,
        "completed": false,
        "answers": 1,
        "turns": 4,
        "durationSeconds": 12,
        "costUsd": 0.5,
        "inputTokens": 5,
        "outputTokens": 7,
        "cacheReadTokens": 1000,
        "cacheWriteTokens": 9,
        "cacheReadPerAnswer": 1000,
        "models": ["claude-sonnet-5-5"],
        "costByModel": { "claude-sonnet-5-5": 0.5 },
        "tokensByModel": { "claude-sonnet-5-5": null },
        "permissionDenials": 0,
        "ignoredLines": 0,
        "report": "Stopped."
      }
      """

  Scenario: a result whose subtype is not success is not completed
    When I measure the fixture "result-max-turns.jsonl"
    Then the measure is
      """
      {
        "resultRead": true,
        "completed": false,
        "answers": 1,
        "turns": 4,
        "durationSeconds": 12,
        "costUsd": 0.5,
        "inputTokens": 5,
        "outputTokens": 7,
        "cacheReadTokens": 1000,
        "cacheWriteTokens": 9,
        "cacheReadPerAnswer": 1000,
        "models": ["claude-sonnet-5-5"],
        "costByModel": { "claude-sonnet-5-5": 0.5 },
        "tokensByModel": { "claude-sonnet-5-5": null },
        "permissionDenials": 0,
        "ignoredLines": 0,
        "report": "Stopped."
      }
      """

  Scenario: a result that does not fit the schema is treated as absent
    When I measure the fixture "result-invalid.jsonl"
    Then the measure is
      """
      {
        "resultRead": false,
        "completed": false,
        "answers": 1,
        "turns": 0,
        "durationSeconds": 0,
        "costUsd": 0,
        "inputTokens": 0,
        "outputTokens": 0,
        "cacheReadTokens": 0,
        "cacheWriteTokens": 0,
        "cacheReadPerAnswer": 0,
        "models": [],
        "costByModel": {},
        "tokensByModel": {},
        "permissionDenials": 0,
        "ignoredLines": 0,
        "report": ""
      }
      """

  Scenario: no assistant event gives 0 cache read per answer
    When I measure the fixture "no-assistant.jsonl"
    Then the measure is
      """
      {
        "resultRead": true,
        "completed": true,
        "answers": 0,
        "turns": 1,
        "durationSeconds": 1,
        "costUsd": 0.01,
        "inputTokens": 3,
        "outputTokens": 4,
        "cacheReadTokens": 500,
        "cacheWriteTokens": 0,
        "cacheReadPerAnswer": 0,
        "models": [],
        "costByModel": {},
        "tokensByModel": {},
        "permissionDenials": 0,
        "ignoredLines": 0,
        "report": "Nothing to do."
      }
      """

  Scenario: a structured output is carried, the cache read per answer is rounded
    When I measure the fixture "structured.jsonl"
    Then the measure is
      """
      {
        "resultRead": true,
        "completed": true,
        "answers": 3,
        "turns": 3,
        "durationSeconds": 12,
        "costUsd": 0.25,
        "inputTokens": 3,
        "outputTokens": 300,
        "cacheReadTokens": 1000,
        "cacheWriteTokens": 20,
        "cacheReadPerAnswer": 333,
        "models": ["claude-opus-5-5"],
        "costByModel": { "claude-opus-5-5": 0.25 },
        "tokensByModel": { "claude-opus-5-5": null },
        "permissionDenials": 0,
        "ignoredLines": 0,
        "report": "Verdict given.",
        "structuredOutput": { "verdict": "accept", "findings": [], "not_checked": [], "criteria": [], "claims": [] }
      }
      """

  Scenario: a session killed while writing ends on a truncated line: one ignored line, a line of two spaces is another, an empty line is not counted
    When I measure the fixture "session-truncated.jsonl"
    Then the measure is
      """
      {
        "resultRead": false,
        "completed": false,
        "answers": 2,
        "turns": 0,
        "durationSeconds": 0,
        "costUsd": 0,
        "inputTokens": 0,
        "outputTokens": 0,
        "cacheReadTokens": 0,
        "cacheWriteTokens": 0,
        "cacheReadPerAnswer": 0,
        "models": [],
        "costByModel": {},
        "tokensByModel": {},
        "permissionDenials": 0,
        "ignoredLines": 2,
        "report": ""
      }
      """

  Scenario: the cost of each model is the costUSD of its modelUsage, two models give two keys
    When I measure the fixture "build-exact.jsonl"
    Then the measure costs by model
      """
      { "claude-haiku-4-5": 0.0625, "claude-sonnet-5-5": 0.5 }
      """

  Scenario: the cost of one model
    When I measure the fixture "review-sonnet.jsonl"
    Then the measure costs by model
      """
      { "claude-sonnet-5-5": 0.125 }
      """

  Scenario: a model named __proto__ keeps its cost: its name is read as a pair, never as a key a library drops
    When I measure the fixture "result-model-proto.jsonl"
    Then the measure costs by model
      """
      { "__proto__": 0.25, "claude-sonnet-5-5": 0.25 }
      """

  Scenario Outline: a result whose modelUsage is not an object of models with a costUSD each is not a result: <fixture>
    When I measure the fixture "<fixture>"
    Then the measure is not completed, with no cost by model and no model

    Examples:
      | fixture                         |
      | result-model-without-cost.jsonl |
      | result-cost-string.jsonl        |
      | result-usage-null.jsonl         |
      | result-usage-list.jsonl         |
      | result-usage-number.jsonl       |

  Scenario: a recorded session that wrote its prompt to the cache and read none of it: every token counted, a share of 0
    When I measure the fixture "recorded-cache-miss.jsonl"
    Then the measure tokens by model are
      """
      { "claude-sonnet-5-5": { "input": 2, "cacheCreation": 16760, "cacheRead": 0, "output": 4 } }
      """
    And the cache read share of the measure is 0

  Scenario: two models that read from the cache: the tokens of each, and the share of the prompt over both
    When I measure the fixture "cache-hit-two-models.jsonl"
    Then the measure tokens by model are
      """
      {
        "claude-haiku-4-5": { "input": 350, "cacheCreation": 0, "cacheRead": 0, "output": 30 },
        "claude-sonnet-5-5": { "input": 3, "cacheCreation": 412, "cacheRead": 16760, "output": 120 }
      }
      """
    And the measure costs by model
      """
      { "claude-haiku-4-5": 0.0625, "claude-sonnet-5-5": 0.25 }
      """
    And the cache read share of the measure is 16760/17525

  Scenario Outline: a model whose entry does not carry its four counts as non-negative integers has unknown tokens, its cost kept: <fixture>
    When I measure the fixture "<fixture>"
    Then the measure is completed
    And the measure tokens by model are
      """
      <tokens>
      """
    And the measure has no cache read share

    Examples:
      | fixture               | tokens                                                                                                                  |
      | tokens-partial.jsonl  | { "claude-haiku-4-5": null, "claude-sonnet-5-5": { "input": 3, "cacheCreation": 412, "cacheRead": 16760, "output": 120 } } |
      | tokens-invalid.jsonl  | { "claude-haiku-4-5": null, "claude-sonnet-5-5": null }                                                                 |
      | tokens-fraction.jsonl | { "claude-sonnet-5-5": null }                                                                                           |

  Scenario Outline: the share of the prompt read from the cache: <case>
    Then the cache read share of the tokens <tokens> is <share>

    Examples:
      | case                                       | tokens                                                                                                                         | share   |
      | all from the cache                         | { "a": { "input": 0, "cacheCreation": 0, "cacheRead": 10, "output": 7 } }                                                       | 1       |
      | output is not prompt                       | { "a": { "input": 1, "cacheCreation": 2, "cacheRead": 1, "output": 1000 } }                                                     | 1/4     |
      | written to the cache counts in the prompt  | { "a": { "input": 0, "cacheCreation": 3, "cacheRead": 1, "output": 0 } }                                                        | 1/4     |
      | summed over the models                     | { "a": { "input": 1, "cacheCreation": 0, "cacheRead": 1, "output": 0 }, "b": { "input": 0, "cacheCreation": 0, "cacheRead": 2, "output": 0 } } | 3/4 |
      | an empty prompt has no share               | { "a": { "input": 0, "cacheCreation": 0, "cacheRead": 0, "output": 9 } }                                                        | null    |
      | no model has no share                      | {}                                                                                                                             | null    |
      | an unknown model makes the share unknown   | { "a": { "input": 0, "cacheCreation": 0, "cacheRead": 4, "output": 0 }, "b": null }                                             | null    |
