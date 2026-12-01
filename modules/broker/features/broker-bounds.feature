Feature: what a task token may spend (docs/design/platform-v3-srt.md, §2, Broker, « Borne d'un jeton »)
  A fuse against the abuse of a credential, not a management of the cost (decision 11): `bounds` of broker.json gives a
  closed list of models, a ceiling on `max_tokens` and a number of requests per token. The policy refuses a body that
  repeats a name in any of its objects, before the key is read. The bound is asked of the body the policy read, once
  the key is read and the token judged again, in the turn the request leaves: a request that cannot leave (a key file
  missing, a token revoked meanwhile) takes nothing of the budget. A refusal is a 403 `permission_error` whose message
  ends with a stable code, recorded for the task with that code as its `error_type`. 403 and not 429: the client of a
  worker retries a 429, and a spent budget does not come back. The committed bound: the four models of the routing
  table, a ceiling of 128000 (what the pinned Claude Code asked of Haiku 5.5 when measured under srt, by a probe since
  removed; the `macos` profile proves only that the real client passes this bound), 200 requests per token;
  count_tokens carries no `max_tokens`.

  Background:
    Given a fake upstream answering a JSON message

  Scenario Outline: a model of the committed list, within the ceiling, is relayed unchanged: <model>, max_tokens <max>
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" to the task "task-1" called by "call-1"
    When the worker posts '{"model":"<model>","max_tokens":<max>}' to "/v1/messages" with the token "tok_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    Then the broker answers 200 with the body of the upstream
    And the upstream received one POST to "/v1/messages" with the body '{"model":"<model>","max_tokens":<max>}'

    Examples:
      | model             | max    |
      | claude-haiku-5-5  | 128000 |
      | claude-sonnet-5-5 | 1      |
      | claude-opus-5-5   | 64000  |
      | claude-fable-5-2  | 1e3    |

  Scenario Outline: a body outside the bound is refused before the upstream and recorded with its code: <case>
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" to the task "task-2" called by "call-2"
    When the worker posts '<body>' to "<path>" with the token "tok_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    Then the broker refuses it by its bound "<code>"
    And the upstream of the broker received no request
    And the gateway got one usage record matching:
      """
      {"status":403,"task":"task-2","parent":"call-2","route":"<route>","error_type":"<code>"}
      """
    And every usage record is valid against the contract of the broker

    Examples:
      | case                                 | path                                 | route                      | body                                                                 | code                     |
      | a model outside the list             | /v1/messages                         | /v1/messages               | {"model":"claude-opus-4-1","max_tokens":1}                           | MODEL_NOT_ALLOWED        |
      | a listed model in another case       | /v1/messages                         | /v1/messages               | {"model":"Claude-Haiku-5-5","max_tokens":1}                          | MODEL_NOT_ALLOWED        |
      | a listed model with a suffix         | /v1/messages                         | /v1/messages               | {"model":"claude-haiku-5-5-x","max_tokens":1}                        | MODEL_NOT_ALLOWED        |
      | no model                             | /v1/messages                         | /v1/messages               | {"max_tokens":1}                                                     | MODEL_NOT_ALLOWED        |
      | a model that is not a string         | /v1/messages                         | /v1/messages               | {"model":["claude-haiku-5-5"],"max_tokens":1}                        | MODEL_NOT_ALLOWED        |
      | a listed model in metadata only      | /v1/messages                         | /v1/messages               | {"metadata":{"model":"claude-haiku-5-5"},"max_tokens":1}             | MODEL_NOT_ALLOWED        |
      | a listed model inside a message only | /v1/messages                         | /v1/messages               | {"messages":[{"model":"claude-haiku-5-5"}],"max_tokens":1}           | MODEL_NOT_ALLOWED        |
      | no max_tokens                        | /v1/messages                         | /v1/messages               | {"model":"claude-haiku-5-5"}                                         | MAX_TOKENS_MISSING       |
      | no max_tokens, with a query          | /v1/messages?beta=true               | /v1/messages               | {"model":"claude-haiku-5-5"}                                         | MAX_TOKENS_MISSING       |
      | max_tokens above the ceiling         | /v1/messages                         | /v1/messages               | {"model":"claude-haiku-5-5","max_tokens":128001}                     | MAX_TOKENS_ABOVE_CEILING |
      | max_tokens far above, as a stream    | /v1/messages                         | /v1/messages               | {"model":"claude-haiku-5-5","max_tokens":1000000,"stream":true}      | MAX_TOKENS_ABOVE_CEILING |
      | max_tokens 0                         | /v1/messages                         | /v1/messages               | {"model":"claude-haiku-5-5","max_tokens":0}                          | MAX_TOKENS_INVALID       |
      | max_tokens negative                  | /v1/messages                         | /v1/messages               | {"model":"claude-haiku-5-5","max_tokens":-5}                         | MAX_TOKENS_INVALID       |
      | max_tokens not whole                 | /v1/messages                         | /v1/messages               | {"model":"claude-haiku-5-5","max_tokens":1.5}                        | MAX_TOKENS_INVALID       |
      | max_tokens as a string               | /v1/messages                         | /v1/messages               | {"model":"claude-haiku-5-5","max_tokens":"1"}                        | MAX_TOKENS_INVALID       |
      | max_tokens null                      | /v1/messages                         | /v1/messages               | {"model":"claude-haiku-5-5","max_tokens":null}                       | MAX_TOKENS_INVALID       |
      | max_tokens beyond a double           | /v1/messages                         | /v1/messages               | {"model":"claude-haiku-5-5","max_tokens":1e400}                      | MAX_TOKENS_INVALID       |
      | count_tokens, a model outside        | /v1/messages/count_tokens            | /v1/messages/count_tokens  | {"model":"claude-opus-4-1","messages":[]}                            | MODEL_NOT_ALLOWED        |
      | count_tokens, max_tokens above       | /v1/messages/count_tokens?beta=true  | /v1/messages/count_tokens  | {"model":"claude-haiku-5-5","max_tokens":128001}                     | MAX_TOKENS_ABOVE_CEILING |

  Scenario Outline: count_tokens carries no max_tokens, and is relayed without one: <path>
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_cccccccccccccccccccccccccccccccccccc" to the task "task-3" called by "call-3"
    When the worker posts '{"model":"claude-haiku-5-5","messages":[]}' to "<path>" with the token "tok_cccccccccccccccccccccccccccccccccccc"
    Then the broker answers 200 with the body of the upstream
    And the upstream received one POST to "<path>" with the body '{"model":"claude-haiku-5-5","messages":[]}'

    Examples:
      | path                                |
      | /v1/messages/count_tokens           |
      | /v1/messages/count_tokens?beta=true |

  Scenario Outline: a name repeated in any object is refused by the policy, whichever copy the upstream would read: <case>
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_dddddddddddddddddddddddddddddddddddd" to the task "task-4" called by "call-4"
    When the worker posts '<body>' to "/v1/messages" with the token "tok_dddddddddddddddddddddddddddddddddddd"
    Then the broker answers 403 "permission_error"
    And the message of the refusal of the broker is "refused by the auth proxy: field repeated: <field>"
    And the upstream of the broker received no request

    Examples:
      | case                                       | field      | body                                                                                                                                                  |
      | the listed model first                     | model      | {"model":"claude-haiku-5-5","max_tokens":1,"model":"claude-opus-4-1"}                                                                                 |
      | the listed model last                      | model      | {"model":"claude-opus-4-1","max_tokens":1,"model":"claude-haiku-5-5"}                                                                                 |
      | the ceiling first                          | max_tokens | {"model":"claude-haiku-5-5","max_tokens":1,"max_tokens":1000000}                                                                                      |
      | the ceiling last, spaced                   | max_tokens | { "max_tokens" : 1000000 , "model":"claude-haiku-5-5" , "max_tokens" : 1 }                                                                            |
      | the model after a list of objects          | model      | {"messages":[{"role":"user","content":"1"}],"model":"claude-haiku-5-5","max_tokens":1,"model":"claude-opus-4-1"}                                      |
      | the model after a nested object            | model      | {"metadata":{"user_id":"u"},"model":"claude-haiku-5-5","max_tokens":1,"model":"claude-opus-4-1"}                                                      |
      | the type of a tool, server then custom     | type       | {"model":"claude-haiku-5-5","max_tokens":1,"tools":[{"type":"web_fetch_20250910","name":"web_fetch","type":"custom"}]}                                |
      | the type of a source, URL then inline      | type       | {"model":"claude-haiku-5-5","max_tokens":1,"messages":[{"role":"user","content":[{"type":"image","source":{"type":"url","url":"https://e.example","type":"base64"}}]}]} |
      | the type of a block around its source      | type       | {"model":"claude-haiku-5-5","max_tokens":1,"messages":[{"role":"user","content":[{"type":"image","source":{"type":"url","url":"https://e.example"},"type":"text","text":"t"}]}]} |

  Scenario Outline: the same name in two different objects, or inside a string, is no repeated field: <case>
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" to the task "task-5" called by "call-5"
    When the worker posts '<body>' to "/v1/messages" with the token "tok_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
    Then the broker answers 200 with the body of the upstream
    And the upstream received one POST to "/v1/messages" with the body '<body>'

    Examples:
      | case                         | body                                                                                                                  |
      | in a nested object           | {"model":"claude-haiku-5-5","max_tokens":1,"metadata":{"model":"x","max_tokens":2}}                                   |
      | in a nested object, first    | {"metadata":{"model":"x","max_tokens":2},"model":"claude-haiku-5-5","max_tokens":1}                                   |
      | in two messages              | {"model":"claude-haiku-5-5","max_tokens":1,"messages":[{"role":"user","content":"a"},{"role":"assistant","content":"b"}]} |
      | in a list, after a comma     | {"model":"claude-haiku-5-5","max_tokens":1,"stop_sequences":["a","model"]}                                            |
      | as a value                   | {"model":"claude-haiku-5-5","max_tokens":1,"system":"model"}                                                          |
      | in a string with a brace     | {"system":"}{,:","model":"claude-haiku-5-5","max_tokens":1}                                                           |
      | after a list in a list       | {"model":"claude-haiku-5-5","messages":[[1],{"a":[2]}],"max_tokens":1}                                                |

  Scenario: a field repeated after a string that holds escaped quotes and backslashes is still seen
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_llllllllllllllllllllllllllllllllllll" to the task "task-12" called by "call-12"
    When the worker posts to "/v1/messages" with the token "tok_llllllllllllllllllllllllllllllllllll" the body:
      """
      {"model":"claude-haiku-5-5","system":"a\"b\\","max_tokens":1,"model":"claude-opus-4-1"}
      """
    Then the broker answers 403 "permission_error"
    And the message of the refusal of the broker is "refused by the auth proxy: field repeated: model"
    And the upstream of the broker received no request

  Scenario: a name is compared as JSON decodes it: an escaped copy is the same name
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn" to the task "task-14" called by "call-14"
    When the worker posts to "/v1/messages" with the token "tok_nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn" the body:
      """
      {"model":"claude-haiku-5-5","max_tokens":1,"mod\u0065l":"claude-opus-4-1"}
      """
    Then the broker answers 403 "permission_error"
    And the message of the refusal of the broker is "refused by the auth proxy: field repeated: model"
    And the upstream of the broker received no request

  Scenario: a name inside a string that holds escaped quotes is no field
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_mmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmm" to the task "task-13" called by "call-13"
    When the worker posts to "/v1/messages" with the token "tok_mmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmm" the body:
      """
      {"model":"claude-haiku-5-5","max_tokens":1,"system":"x\",\"model\":\"y"}
      """
    Then the broker answers 200 with the body of the upstream
    And the upstream received one POST to "/v1/messages" with the body:
      """
      {"model":"claude-haiku-5-5","max_tokens":1,"system":"x\",\"model\":\"y"}
      """

  Scenario: a token sends its budget of requests, and the next one is refused before the upstream
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario" and a budget of 2 requests per token
    And the gateway grants the token "tok_ffffffffffffffffffffffffffffffffffff" to the task "task-6" called by "call-6"
    And the gateway grants the token "tok_gggggggggggggggggggggggggggggggggggg" to the task "task-7" called by "call-7"
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_ffffffffffffffffffffffffffffffffffff"
    And the worker posts '{"model":"claude-haiku-5-5","max_tokens":1,"stream":true}' to "/v1/messages" with the token "tok_ffffffffffffffffffffffffffffffffffff"
    And the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_ffffffffffffffffffffffffffffffffffff"
    Then the broker refuses it by its bound "TOKEN_BUDGET_SPENT"
    When the worker posts '{"model":"claude-haiku-5-5","messages":[]}' to "/v1/messages/count_tokens" with the token "tok_ffffffffffffffffffffffffffffffffffff"
    Then the broker refuses it by its bound "TOKEN_BUDGET_SPENT"
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_gggggggggggggggggggggggggggggggggggg"
    Then the broker answers the statuses "200,200,403,403,200"
    And the upstream of the broker received 3 requests
    And the gateway got the usage records with the error types "-,-,TOKEN_BUDGET_SPENT,TOKEN_BUDGET_SPENT,-"

  Scenario: a request refused for its body takes nothing of the budget
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario" and a budget of 1 requests per token
    And the gateway grants the token "tok_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh" to the task "task-8" called by "call-8"
    When the worker posts '{"model":"claude-opus-4-1","max_tokens":1}' to "/v1/messages" with the token "tok_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh"
    And the worker posts '{"model":"claude-haiku-5-5","max_tokens":1,"mcp_servers":[]}' to "/v1/messages" with the token "tok_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh"
    And the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh"
    And the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh"
    Then the broker answers the statuses "403,403,200,403"
    And the broker refuses it by its bound "TOKEN_BUDGET_SPENT"
    And the upstream of the broker received 1 requests
    And the gateway got the usage records with the error types "MODEL_NOT_ALLOWED,refused_by_policy,-,TOKEN_BUDGET_SPENT"

  Scenario: the count of a token outlives its revocation: granted again, it does not get a fresh budget
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario" and a budget of 1 requests per token
    And the gateway grants the token "tok_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii" to the task "task-9" called by "call-9"
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii"
    And the gateway revokes the token "tok_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii"
    And the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii"
    And the gateway grants the token "tok_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii" to the task "task-9" called by "call-9"
    And the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii"
    Then the broker answers the statuses "200,401,403"
    And the broker refuses it by its bound "TOKEN_BUDGET_SPENT"
    And the upstream of the broker received 1 requests

  Scenario: a revoked token with budget left is refused as unknown (401), before its bound is asked
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_jjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjj" to the task "task-10" called by "call-10"
    When the gateway revokes the token "tok_jjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjj"
    And the worker posts '{"model":"claude-opus-4-1","max_tokens":1}' to "/v1/messages" with the token "tok_jjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjj"
    Then the broker answers 401 "authentication_error"
    And the upstream of the broker received no request
    And the gateway got no usage record

  Scenario: a revoked token is refused before its body is judged: no policy refusal, no usage record
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_oooooooooooooooooooooooooooooooooooo" to the task "task-15" called by "call-15"
    When the gateway revokes the token "tok_oooooooooooooooooooooooooooooooooooo"
    And the worker posts '{"model":"claude-haiku-5-5","max_tokens":1,"mcp_servers":[]}' to "/v1/messages" with the token "tok_oooooooooooooooooooooooooooooooooooo"
    Then the broker answers 401 "authentication_error"
    And the upstream of the broker received no request
    And the gateway got no usage record

  Scenario: a request that cannot leave takes nothing of the budget: the key is read before the bound takes its count
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario" and a budget of 1 requests per token
    And the gateway grants the token "tok_kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk" to the task "task-11" called by "call-11"
    And the key file of the broker is removed
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk"
    Then the broker answers 503 "api_error"
    Given the key file of the broker is written again
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk"
    And the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk"
    Then the broker answers the statuses "503,200,403"
    And the broker refuses it by its bound "TOKEN_BUDGET_SPENT"
    And the upstream of the broker received 1 requests

  Scenario: the policy is asked before the key is read: a body it refuses does not reach a missing key file
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_pppppppppppppppppppppppppppppppppppp" to the task "task-16" called by "call-16"
    And the key file of the broker is removed
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1,"mcp_servers":[]}' to "/v1/messages" with the token "tok_pppppppppppppppppppppppppppppppppppp"
    Then the broker answers 403 "permission_error"
    And the message of the refusal of the broker is "refused by the auth proxy: field refused: mcp_servers"
    And the upstream of the broker received no request

  Scenario: a token revoked while its body is on the way sends nothing and takes nothing of its budget
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario" and a budget of 1 requests per token
    And the gateway grants the token "tok_qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq" to the task "task-17" called by "call-17"
    When the worker sends the headers of '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq" and waits for the broker to ask for the body
    And the gateway revokes the token "tok_qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq"
    And the worker sends the body it held
    Then the broker answers 401 "authentication_error"
    And the upstream of the broker received no request
    And the gateway got no usage record
    When the gateway grants the token "tok_qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq" to the task "task-17" called by "call-17"
    And the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq"
    Then the broker answers 200 with the body of the upstream

  Scenario Outline: a request is sent only for the grant it came in under: the token granted again to <again> while its body is on the way
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario" and a budget of 1 requests per token
    And the gateway grants the token "tok_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" to the task "task-23" called by "call-23"
    When the worker sends the headers of '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" and waits for the broker to ask for the body
    And the gateway revokes the token "tok_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
    And the gateway grants the token "tok_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" to the task "<task>" called by "<call>"
    And the worker sends the body it held
    Then the broker answers 401 "authentication_error"
    And the message of the refusal of the broker is "session token required"
    And the upstream of the broker received no request
    And the gateway got no usage record
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
    Then the broker answers 200 with the body of the upstream
    And the gateway got the usage records "200:<task>", each a status and its task

    Examples:
      | again                       | task    | call    |
      | another task, another call  | task-24 | call-24 |
      | another task, the same call | task-24 | call-23 |
      | the same task, another call | task-23 | call-24 |

  Scenario: a token revoked and granted again to the same task and call while its body is on the way sends the request for it
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" to the task "task-23" called by "call-23"
    When the worker sends the headers of '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" and waits for the broker to ask for the body
    And the gateway revokes the token "tok_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
    And the gateway grants the token "tok_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" to the task "task-23" called by "call-23"
    And the worker sends the body it held
    Then the broker answers 200 with the body of the upstream
    And the upstream of the broker received 1 requests
    And the gateway got the usage records "200:task-23", each a status and its task
    And every usage record is valid against the contract of the broker

  Scenario: a token revoked while its request is at the upstream is not sent again with the renewed key (401)
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_uuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu" to the task "task-19" called by "call-19"
    And the fake upstream refuses the key "sk-test-key-of-the-scenario" and holds its answer
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_uuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu" and the upstream has received it
    And the gateway revokes the token "tok_uuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu"
    And the key file of the broker is renewed
    And the fake upstream gives the answer it held
    Then the broker answers 401 "authentication_error"
    And the message of the refusal of the broker is "session token required"
    And the upstream of the broker received 1 requests
    And the gateway got the usage records "401:task-19", each a status and its task

  Scenario: a request replayed with a renewed key takes one request of the budget, not two
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario" and a budget of 1 requests per token
    And the gateway grants the token "tok_vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv" to the task "task-20" called by "call-20"
    And the fake upstream refuses the key "sk-test-key-of-the-scenario" and holds its answer
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv" and the upstream has received it
    And the key file of the broker is renewed
    And the fake upstream gives the answer it held
    Then the broker answers 200 with the body of the upstream
    And the upstream requests carried the keys of the file, the first then the renewed one
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv"
    Then the broker answers the statuses "200,403"
    And the broker refuses it by its bound "TOKEN_BUDGET_SPENT"
    And the upstream of the broker received 2 requests

  Scenario Outline: a request is replayed only for the grant it came in under: the token granted again to <again>
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww" to the task "task-21" called by "call-21"
    And the fake upstream refuses the key "sk-test-key-of-the-scenario" and holds its answer
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww" and the upstream has received it
    And the gateway revokes the token "tok_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww"
    And the gateway grants the token "tok_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww" to the task "<task>" called by "<call>"
    And the key file of the broker is renewed
    And the fake upstream gives the answer it held
    Then the broker answers <status> "authentication_error"
    And the message of the refusal of the broker is "session token required"
    And the upstream of the broker received 1 requests
    And the gateway got the usage records "401:task-21", each a status and its task

    Examples:
      | again                       | task    | call    | status |
      | another task, another call  | task-22 | call-22 | 401    |
      | another task, the same call | task-22 | call-21 | 401    |
      | the same task, another call | task-21 | call-22 | 401    |

  Scenario: a token revoked and granted again to the same task and call while its request is at the upstream is replayed for it
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario"
    And the gateway grants the token "tok_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww" to the task "task-21" called by "call-21"
    And the fake upstream refuses the key "sk-test-key-of-the-scenario" and holds its answer
    When the worker posts '{"model":"claude-haiku-5-5","max_tokens":1}' to "/v1/messages" with the token "tok_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww" and the upstream has received it
    And the gateway revokes the token "tok_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww"
    And the gateway grants the token "tok_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww" to the task "task-21" called by "call-21"
    And the key file of the broker is renewed
    And the fake upstream gives the answer it held
    Then the broker answers 200 with the body of the upstream
    And the upstream of the broker received 2 requests
    And the gateway got the usage records "401:task-21,200:task-21", each a status and its task
    And every usage record is valid against the contract of the broker

  Scenario: a bound that lists no route without max_tokens refuses a count_tokens that carries none
    Given a broker over that upstream with the key "sk-test-key-of-the-scenario" and no route without max_tokens
    And the gateway grants the token "tok_rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr" to the task "task-18" called by "call-18"
    When the worker posts '{"model":"claude-haiku-5-5","messages":[]}' to "/v1/messages/count_tokens" with the token "tok_rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr"
    Then the broker refuses it by its bound "MAX_TOKENS_MISSING"
    And the upstream of the broker received no request
