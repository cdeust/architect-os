Feature: MCP on two streams, one message a line (journal §492)
  The gateway, data, the broker, the modules and the workers speak through the same reader and writer of lines. A line has
  no size of ours; a text of JavaScript has one, which these scenarios make small. An answer that no text can hold fails
  alone, by name, and never ends the process that reads it.

  Scenario: messages are read whatever the pieces they come in
    Given a transport over two streams
    When its input receives '{"id":1,"result":"é€😀"}', then '{"id":2,"result":"b"}', one byte at a time
    And its input receives '{"id":3}', '{"id":4}' and the beginning '{"id"' in one piece
    And its input receives ':5}' and the end of its line
    Then it gave the messages '[{"id":1,"result":"é€😀"},{"id":2,"result":"b"},{"id":3},{"id":4},{"id":5}]'

  Scenario Outline: an answer that no text can hold fails alone, for the one who asked: <form>
    Given a transport over two streams, where a text holds 100 characters
    When its input receives the line '<line>', where "~" stands for 500 characters, in pieces of <piece>
    And its input receives the line '{"jsonrpc":"2.0","id":8,"result":"next"}'
    Then it gave a failure "ANSWER_UNREADABLE: longer than the 100 characters of a text" to the call 7, then the message '{"jsonrpc":"2.0","id":8,"result":"next"}'
    And the transport is open

    Examples:
      | form                                 | line                                                             | piece |
      | its identifier last, as the SDK does | {"result":{"text":"~"},"jsonrpc":"2.0","id":7}                   | 1     |
      | a failure, its identifier last       | { "error" : {"message":"~"}, "jsonrpc" : "2.0", "id" : 7 }       | 30    |
      | its identifier first                 | {"jsonrpc":"2.0","id":7,"result":{"text":"~","id":9}}            | 30    |
      | its identifier first, with blanks    | { "jsonrpc" : "2.0" , "id" : 7 , "result" : {"text":"~","id":9}} | 30    |
      | a failure, its identifier first      | {"jsonrpc":"2.0","id":7,"error":{"message":"~"}}                 | 30    |

  Scenario Outline: a line that names no call and that no text can hold closes the transport, and nothing is thrown: <what>
    Given a transport over two streams, where a text holds 100 characters
    When its input receives the line '<line>', where "~" stands for 500 characters, in pieces of 30
    Then it gave no message, and the transport is closed once

    Examples:
      | what                              | line                                                                 |
      | a request                         | {"method":"tools/call","params":{"x":"~"},"jsonrpc":"2.0","id":7}    |
      | a request, its identifier first   | {"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"x":"~"}}    |
      | an answer without an identifier   | {"result":{"text":"~"},"jsonrpc":"2.0","id":null}                    |
      | an identifier inside the answer   | {"jsonrpc":"2.0","result":{"text":"~","id":7}}                       |
      | an identifier far from the end    | {"result":{"text":"~"},"jsonrpc":"2.0","id":7}<100 blanks>           |
      | an identifier that is not last    | {"result":{"text":"~","id":7},"jsonrpc":"2.0"}                       |
      | no message at all                 | ~                                                                    |

  Scenario: an answer cut on its last character still names its call
    Given a transport over two streams, where a text holds 100 characters
    When its input receives the line '{"result":{"text":"~"},"jsonrpc":"2.0","id":7}', where "~" stands for 56 characters, in pieces of 1
    And its input receives the line '{"id":8}'
    Then it gave a failure "ANSWER_UNREADABLE: longer than the 100 characters of a text" to the call 7, then the message '{"id":8}'

  Scenario: a line as long as a text can be is read
    Given a transport over two streams, where a text holds 24 characters
    When its input receives the line '{"id":1,"result":"abcd"}'
    Then it gave the messages '[{"id":1,"result":"abcd"}]'

  Scenario: a line that is not a message closes the transport, and what follows is not read
    Given a transport over two streams
    When its input receives the line 'this is not a message' with the line '{"id":2}' in the same piece
    Then it gave no message, and the transport is closed once

  Scenario: what is sent is a line, and a message that no text can hold is a failure for the one who asked
    Given a transport over two streams
    When it sends the message '{"id":1,"result":"é"}'
    And it sends an answer to the call 7 that no text can hold
    Then it wrote the line '{"id":1,"result":"é"}'
    And it wrote a failure "ANSWER_UNWRITABLE: RangeError: Invalid string length" to the call 7

  Scenario: a request that no text can hold is refused to the one who makes it, and nothing is written
    Given a transport over two streams
    Then sending a request that no text can hold is refused with "Invalid string length"
    And sending a notification that no text can hold is refused with "Invalid string length"
    And it wrote nothing

  Scenario: a server whose input ended still writes what it owes, until it closes
    Given a transport over two streams
    When its input ends
    Then the transport is open
    When it sends the message '{"id":1}'
    Then it wrote the line '{"id":1}'
    When it closes
    Then the transport is closed once

  Scenario Outline: the transport of a caller closes when the other side is gone: <how>
    Given a transport of a caller over two streams
    When its input <how>
    Then the transport is closed once

    Examples:
      | how          |
      | ends         |
      | is destroyed |

  Scenario: the transport of a caller that it closes itself is closed once
    Given a transport of a caller over two streams
    When it closes
    Then the transport is closed once
