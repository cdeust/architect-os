Feature: The cost of a planning, estimated at the public API price (tools/define/src/domain/planning-cost.ts)

  The proxy of each model session appends one line per answer to its usage journal (`${state}/usage.jsonl` of
  packages/sandbox/spec.json): the model and the tokens, never the content. A run of plan:spec reads the lines written
  while it ran through the usage meter port, and prices each answer from its model's columns of tools/define/pricing.json,
  read on the public page it names. The record does not say whether a cache write was for five minutes or for an hour,
  so the figure is a range between the two prices. A model the pricing does not hold is shown unpriced, a line that is not
  a JSON object is counted unreadable: neither is folded into the figure. It is an estimate, never an invoice
  (docs/design/journal/283.md).

  Rule: the committed pricing is read from the page it names, one column per price

    Scenario: the committed pricing holds the three planning models at the price of the page read on 18 December 2026
      When the committed pricing is loaded
      Then it prices "claude-fable-5-2" at 8, 10, 16, 0.2 and 40 USD per million tokens
      And it prices "claude-opus-5-5" at 4, 5, 8, 0.2 and 20 USD per million tokens
      And it prices "claude-sonnet-5-5" at 2, 2.5, 4, 0.1 and 10 USD per million tokens
      And it holds no other model

    Scenario Outline: a broken copy of the pricing is refused: <case>
      Given a copy of the committed pricing where <change>
      When the copy is loaded
      Then the copy is refused

      Examples:
        | case                    | change                                                       |
        | not JSON                | the text is "{"                                              |
        | another version         | "version" is 2                                               |
        | a source over http      | "source" is "http://platform.claude.com/pricing"             |
        | a source that is no URL | "source" is "the pricing page"                               |
        | a day of another form   | "read_on" is "18/12/2026"                                    |
        | another unit            | "unit" is "EUR per million tokens"                           |
        | a key unknown           | "invoice" is true                                            |
        | no model                | "models" is {}                                               |
        | a model id of capitals  | "models" is {"Claude-Fable":{"input":1,"cache_write_5m":1,"cache_write_1h":1,"cache_read":1,"output":1}} |
        | a column missing        | "models" is {"claude-fable-5-2":{"input":1,"cache_write_5m":1,"cache_write_1h":1,"output":1}} |
        | a column unknown        | "models" is {"claude-fable-5-2":{"input":1,"cache_write_5m":1,"cache_write_1h":1,"cache_read":1,"output":1,"batch":1}} |
        | a negative price        | "models" is {"claude-fable-5-2":{"input":-1,"cache_write_5m":1,"cache_write_1h":1,"cache_read":1,"output":1}} |
        | a price as text         | "models" is {"claude-fable-5-2":{"input":"8","cache_write_5m":1,"cache_write_1h":1,"cache_read":1,"output":1}} |

  Rule: each answer is priced on its own, from its model's columns (" ++ " separates the lines of a journal)

    Scenario Outline: <case>
      When the answers <lines> are priced at the committed pricing
      Then the estimate is <low> to <high> USD over <answers> answers, unpriced "<unpriced>", <unreadable> unreadable

      Examples:
        | case                                                        | lines                                                                                                                                                              | low       | high      | answers | unpriced              | unreadable |
        | an answer of each column, hand-computed                     | {"model":"claude-fable-5-2","input_tokens":4,"output_tokens":256,"cache_read_input_tokens":1874,"cache_creation_input_tokens":464}                                 | 0.0152868 | 0.0180708 | 1       |                       | 0          |
        | a cache write alone, at the 5-minute and the 1-hour price   | {"model":"claude-opus-5-5","cache_creation_input_tokens":1000000}                                                                                                  | 5         | 8         | 1       |                       | 0          |
        | input and output of the third model                         | {"model":"claude-sonnet-5-5","input_tokens":1000000,"output_tokens":1000000}                                                                                       | 12        | 12        | 1       |                       | 0          |
        | answers of two models add up                                | {"model":"claude-sonnet-5-5","cache_read_input_tokens":1000000} ++ {"model":"claude-fable-5-2","output_tokens":1000000}                                              | 40.1      | 40.1      | 2       |                       | 0          |
        | a model the pricing does not hold is shown, not added       | {"model":"claude-haiku-5-5","input_tokens":10} ++ {"model":"claude-haiku-5-5","output_tokens":10}                                                                    | 0         | 0         | 2       | claude-haiku-5-5 x2   | 0          |
        | an answer that names no model but spent tokens is shown     | {"status":200,"input_tokens":10}                                                                                                                                   | 0         | 0         | 1       | unknown x1            | 0          |
        | an error answer spends nothing, whatever its model          | {"status":400,"error_type":"invalid_request_error"} ++ {"status":529,"model":"claude-haiku-5-5"}                                                                     | 0         | 0         | 2       |                       | 0          |
        | a line that is no JSON object is counted, never guessed     | not json ++ [1] ++ null ++ {"model":"claude-opus-5-5","output_tokens":1000000}                                                                                           | 20        | 20        | 4       |                       | 3          |
        | a count that is no count of tokens is read as none          | {"model":"claude-opus-5-5","input_tokens":-5,"output_tokens":"9","cache_read_input_tokens":1000000}                                                                | 0.2       | 0.2       | 1       |                       | 0          |
        | a model named after a key of every object is not priced     | {"model":"constructor","input_tokens":10}                                                                                                                          | 0         | 0         | 1       | constructor x1        | 0          |

    Scenario: the operator's line names the figure, its source and day, that it is no invoice, and how the host pays
      When the answers {"model":"claude-opus-5-5","cache_creation_input_tokens":1000000} ++ {"model":"claude-haiku-5-5","input_tokens":1} ++ not json are priced at the committed pricing
      Then the operator reads "estimated cost 5.0000 to 8.0000 USD at the public API price (https://platform.claude.com/docs/en/about-claude/pricing, read on 2026-12-18), not an invoice; billed as api-key; 3 answers; unpriced: claude-haiku-5-5 x1; unreadable lines: 1" for the host billed "api-key"

    Scenario: a figure that does not depend on the cache duration is written once
      When the answers {"model":"claude-opus-5-5","output_tokens":1000000} are priced at the committed pricing
      Then the operator reads "estimated cost 20.0000 USD at the public API price (https://platform.claude.com/docs/en/about-claude/pricing, read on 2026-12-18), not an invoice; billed as subscription; 1 answers; unpriced: none; unreadable lines: 0" for the host billed "subscription"

  Rule: the usage meter gives the lines written after its mark, in order, whatever its adapter

    Scenario Outline: the <adapter> meter reads only what was appended after its mark
      Given a <adapter> usage meter holding the line "before"
      When the mark is taken, then the lines "first" and "second" are appended
      Then the meter reads "first" and "second" from the mark, and nothing before it

      Examples:
        | adapter |
        | journal |
        | memory  |

    Scenario Outline: the <adapter> meter reads nothing when nothing was appended after its mark
      Given a <adapter> usage meter holding the line "before"
      When the mark is taken and nothing is appended
      Then the meter reads no line

      Examples:
        | adapter |
        | journal |
        | memory  |

    Scenario: the journal meter takes no part of a line a write left incomplete, before the mark or after it
      Given a usage journal whose last line a write left incomplete when the mark is taken
      When that line is cut, then a whole line and the start of another are written
      Then the meter reads the whole line only

    Scenario: the journal meter reads a journal that did not exist at its mark from its first byte
      Given a usage journal that does not exist yet
      When the mark is taken, then the lines "first" and "second" are appended
      Then the meter reads "first" and "second" from the mark, and nothing before it
