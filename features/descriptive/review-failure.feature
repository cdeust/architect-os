Feature: the category of a failed Claude review, read from its trace
  The step "Classify review failure" of claude-review.yml reads the trace the action keeps
  ($RUNNER_TEMP/claude-execution-output.json, the messages of the Agent SDK) and writes one notice, "Claude review
  failure", whose message is a fixed category; claude-review-retry.yml runs again a review whose category is RATE_LIMIT.
  From 13 to 15 December 2026 every review ended in one second, at no cost, on a refused request: the trace held no
  assistant message, only a result with is_error, and the step wrote UNCLASSIFIED, which hid the cause and which the
  retry never runs again (journal §252). The step now reads, in this order, the error of the last assistant or
  api_retry message, then the HTTP status of the result (api_error_status), and writes that status as a second notice,
  "Claude review status". Nothing else of the trace reaches the log: it can hold prompts and tool output. The
  scenarios run the script of the step as the workflow holds it, on a trace written here.

  Scenario Outline: a trace that holds <trace> is classified <category>
    When the failure of the Claude review is classified on a trace that holds <trace>
    Then the classification writes the category "<category>" and the status "<status>"

    Examples:
      | trace                                                        | category     | status |
      | an assistant message whose error is rate_limit               | RATE_LIMIT   |        |
      | an assistant message whose error is billing_error            | ACCOUNT      |        |
      | an assistant message whose error is verification_required    | ACCOUNT      |        |
      | an assistant message whose error is max_output_tokens        | OUTPUT       |        |
      | an assistant message whose error is unknown                  | UNCLASSIFIED |        |
      | an api_retry message whose error is rate_limit               | RATE_LIMIT   |        |
      | an assistant error authentication_failed and a result of 429 | AUTH         | 429    |
      | a result alone, of status 429                                | RATE_LIMIT   | 429    |
      | a result alone, of status 400                                | REQUEST      | 400    |
      | a result alone, of status 401                                | AUTH         | 401    |
      | a result alone, of status 403                                | AUTH         | 403    |
      | a result alone, of status 402                                | ACCOUNT      | 402    |
      | a result alone, of status 404                                | MODEL        | 404    |
      | a result alone, of status 500                                | PROVIDER     | 500    |
      | a result alone, of status 529                                | PROVIDER     | 529    |
      | a result alone, of status 599                                | PROVIDER     | 599    |
      | a result alone, of status 99                                 | UNCLASSIFIED |        |
      | a result alone, of status 100                                | UNCLASSIFIED | 100    |
      | a result of status 401, then a last result of status 429     | RATE_LIMIT   | 429    |
      | a result alone, of status 418                                | UNCLASSIFIED | 418    |
      | a result alone, without a status                             | UNCLASSIFIED |        |
      | a result alone, its status the string 429                    | UNCLASSIFIED |        |
      | a result alone, its status true                              | UNCLASSIFIED |        |
      | a result alone, of status 1000                               | UNCLASSIFIED |        |
      | no file                                                      | UNAVAILABLE  |        |
      | a text that is not JSON                                      | UNAVAILABLE  |        |
      | an object instead of a list of messages                      | UNAVAILABLE  |        |

  Scenario: the log holds the two notices and nothing of the trace
    When the failure of the Claude review is classified on a trace whose result of status 400 quotes a key and the prompt
    Then the classification writes the category "REQUEST" and the status "400"
    And the classification writes nothing of the trace
