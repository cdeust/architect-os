Feature: Callback of the modules (docs/design/platform-v3-srt.md, §2, Identifiant d'appel, brick 1b.5)
  A module calls the gateway back over streamable HTTP, POST /mcp on the loopback, the identifier of the call it serves
  as bearer. Missing, unknown or invalidated: 401 before any MCP. A data operation goes to operate, any other name is a
  module address that goes to call; the task and the caller come from the identifier, never from an argument. Here the
  host listens on a free port of 127.0.0.1 and the router is scripted.

  Background:
    Given the callback host over a router that knows the call "call-1"

  Scenario Outline: a request without a valid call identifier is <status> before any MCP
    When a module posts to "<path>" with the bearer "<bearer>"
    Then the callback answers <status>
    And the router was asked nothing but to describe "<described>"

    Examples:
      | path  | bearer | status | described |
      | /mcp  |        | 401    |           |
      | /mcp  | call-9 | 401    | call-9    |
      | /mcp/ | call-1 | 404    |           |
      | /     | call-1 | 404    |           |

  Scenario: a module whose header names another scheme before Bearer is 401
    When a module posts to "/mcp" with the authorization "Basic Bearer call-1"
    Then the callback answers 401

  Scenario: the callback answers in JSON, as the server of the gateway
    When a module posts an initialize to "/mcp" with the bearer "call-1"
    Then the callback answers 200 in JSON from "architect-os-gateway-callback" version "0.1.0"

  Scenario: a GET is not the callback
    When a module gets "/mcp" with the bearer "call-1"
    Then the callback answers 404

  Scenario: a module lists the data operations it may call back, with the JSON schema of their input
    When the module of "call-1" lists the tools of the callback
    Then the callback lists every data operation with the JSON schema of its input

  Scenario: a data operation is operated under the call identifier, its answer forwarded
    When the module of "call-1" calls back "memory.search" with '{"query":"alpha"}'
    Then the router operated "memory.search" with '{"query":"alpha"}' for the call "call-1"
    And the module got the text '[{"id":"m1"}]' and no error

  # expected because: journal §492; the SDK refuses a body of more than 4 MiB unless told (requestBody.d.ts, 1.32.2)
  Scenario: a call back of more than 4 MiB reaches the router whole
    When the module of "call-1" calls back "judge.score" with a text of 5242880 characters
    Then the router called "judge.score" with a text of 5242880 characters
    And the module got the text '{"score":1}' with the structured content '{"score":1}' and no error

  # expected because: journal §492; ten bodies sent at once under one identifier ended the process of the gateway
  Scenario: the bodies of one call are read one after another, and those of another call do not wait for them
    Given the router knows the call "call-2" too
    When the module of "call-1" begins a callback to "judge.first"
    And the module of "call-1" posts a callback to "judge.second"
    And the module of "call-1" posts a callback to "judge.third"
    And the module of "call-2" posts a callback to "judge.other"
    Then the callback to "judge.other" is answered 200
    And the router was called for "judge.other"
    When the callback to "judge.first" is written to its end
    Then the callback to "judge.first" is answered 200
    And the callback to "judge.second" is answered 200
    And the callback to "judge.third" is answered 200
    And the router was called for "judge.other, judge.first, judge.second, judge.third"

  Scenario: the turns of a call last as long as one of its bodies is read, and leave nothing
    When the module of "call-1" begins a callback to "judge.first"
    And the module of "call-1" begins a callback to "judge.second"
    And the callback to "judge.first" is written to its end
    Then the callback to "judge.first" is answered 200
    And the callback reads the bodies of "call-1"
    When the callback to "judge.second" is written to its end
    Then the callback to "judge.second" is answered 200
    And the callback reads the bodies of ""

  Scenario: a callback that waits for another one of the same call does not keep it from being read
    When the module of "call-1" posts a callback to "judge.wait"
    And the module of "call-1" posts a callback to "judge.score"
    Then the callback to "judge.score" is answered 200
    And the callback to "judge.wait" is answered 200

  Scenario: a callback whose connection is lost before its end leaves its turn to the next
    When the module of "call-1" begins a callback to "judge.first"
    And the module of "call-1" posts a callback to "judge.second"
    And the connection of the callback to "judge.first" is lost
    Then the callback to "judge.second" is answered 200
    And the router was called for "judge.second"

  Scenario: a callback whose call ends while it waits for its turn is 401, and its body is not read
    When the module of "call-1" begins a callback to "judge.first"
    And the module of "call-1" posts a callback to "judge.second"
    And the call "call-1" ends
    And the connection of the callback to "judge.first" is lost
    Then the callback to "judge.second" is answered 401
    And the router was called for ""

  # expected because: journal §492; once it is answered, Node gives a request neither its end nor its close
  Scenario Outline: a callback refused <status> before its body is read leaves its turn to the next
    When the module of "call-1" begins a callback to "judge.first" of 5242880 bytes with the header "<header>" set to "<value>"
    Then the callback to "judge.first" is answered <status>
    When the module of "call-1" posts a callback to "judge.second"
    Then the callback to "judge.second" is answered 200
    And the router was called for "judge.second"

    Examples:
      | header       | value      | status |
      | content-type | text/plain | 415    |
      | accept       | text/plain | 406    |

  Scenario: every callback that waits for its turn when its call ends is 401
    When the module of "call-1" begins a callback to "judge.first"
    And the module of "call-1" begins a callback to "judge.second"
    And the module of "call-1" begins a callback to "judge.third"
    And the call "call-1" ends
    And the connection of the callback to "judge.first" is lost
    Then the callback to "judge.second" is answered 401
    And the callback to "judge.third" is answered 401
    And the router was called for ""

  Scenario: a module address is called under the call identifier, its structured answer forwarded
    When the module of "call-1" calls back "judge.score" with '{"text":"t"}'
    Then the router called "judge.score" with '{"text":"t"}' for the call "call-1"
    And the module got the text '{"score":1}' with the structured content '{"score":1}' and no error

  Scenario: a refusal of the router is an answer flagged as an error, its code kept
    When the module of "call-1" calls back "memory.insert" with '{"content":"c"}'
    Then the module got the error '{"code":"FORBIDDEN_WRITE","message":"memory may not write memory.memories"}'

  Scenario: an answer of data flagged as an error is forwarded as an error
    When the module of "call-1" calls back "tasks.end" with '{"task":"t","ending":"completed"}'
    Then the module got the text '{"code":"NOT_FOUND"}' flagged as an error

  Scenario: a failure that is not a refusal is SERVICE_UNAVAILABLE
    When the module of "call-1" calls back "usage.append" with '{}'
    Then the module got the error '{"code":"SERVICE_UNAVAILABLE","message":"data is gone"}'
