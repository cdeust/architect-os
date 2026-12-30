Feature: MCP on two streams, one message a line (journal §492)
  The gateway, data, the broker, the modules and the workers speak through the same reader and writer of lines. A line has
  no size of ours; a text of JavaScript has one, which these scenarios make small. An answer that no text can hold fails
  alone, by name, and never ends the process that reads it.

  Scenario: messages are read whatever the pieces they come in
    Given a transport over two streams
    When it asks the calls '[1,2]'
    And its input receives '{"id":1,"result":"é€😀"}', then '{"result":"b  c","id":2}', one byte at a time
    And its input receives '{"method":"a"}', '{"id":4,"method":"b"}' and the beginning '{"id"' in one piece
    And its input receives ':5,"method":"c  d"}' and the end of its line
    Then it gave the messages '[{"id":1,"result":"é€😀"},{"result":"b  c","id":2},{"method":"a"},{"id":4,"method":"b"},{"id":5,"method":"c  d"}]'

  Scenario Outline: a message is known by its beginning, whatever the order and the blanks of its first members: <line>
    Given a transport over two streams that serves '["a"]' only
    When it asks the calls '[9007199254740991]'
    And its input receives the line '<line>', where "~" stands for 9 characters, in pieces of 1
    Then it gave the message '<line>', where "~" stands for 9 characters

    Examples:
      | line                                                                        |
      | {"result":{"text":"~  ~"},"jsonrpc":"2.0","id":9007199254740991}            |
      | {"error":{"message":"~"},"jsonrpc":"2.0","id":9007199254740991}             |
      | {"jsonrpc":"2.0","id":9007199254740991,"result":{"text":"~"}}               |
      | {"id":9007199254740991,"jsonrpc":"2.0","error":{"message":"~"}}             |
      | {"id":9007199254740991,"result":{"text":"~"},"jsonrpc":"2.0"}               |
      | {"jsonrpc":"2.0","result":{"text":"~"},"id":9007199254740991}               |
      |   {  "jsonrpc" :  "2.0" ,  "id" :  9007199254740991 ,  "result" :  "~  ~" } |
      | { "method" : "a", "params" : { "x" : "~  ~" } }                             |
      | {"jsonrpc":"2.0","id":3,"method":"a","params":{"id":4}}                     |

  Scenario Outline: a line that cannot be a message closes the transport at once, not at its end: <what>
    Given a transport over two streams
    When its input receives '<beginning>', then 1 pieces 'x'
    Then it gave no message, and the transport is closed once

    Examples:
      | what                                 | beginning                             |
      | no object                            | [                                     |
      | a text                               | hello                                 |
      | a member that no message has         | {"jsonrpc":"2.0","other               |
      | another version                      | {"jsonrpc":"1                         |
      | an identifier that is no number      | {"jsonrpc":"2.0","id":"               |
      | more digits than a whole number has  | {"id":12345678901234567               |
      | the content before what it asks      | {"id":7,"params"                      |
      | a method that is no text             | {"method":7                           |

  Scenario Outline: a line that ends before it says what it is closes the transport: '<line>'
    Given a transport over two streams
    When its input receives the line '<line>'
    Then it gave no message, and the transport is closed once

    Examples:
      | line              |
      |                   |
      | {"id":7           |
      | {"jsonrpc":"2.0", |

  # expected because: journal §492, what nobody asked for is not kept, whatever its size: 10 such lines ended the gateway
  Scenario Outline: an answer that no call waits for passes without being kept: <what>
    Given a transport over two streams
    When it asks the calls '<calls>'
    And its input receives '<beginning>', then 100 pieces 'xxxxxxxxxx'
    Then it keeps 0 characters of the line under way
    When its input receives '"},"jsonrpc":"2.0","id":7}' and the end of its line
    And its input receives the line '{"id":8,"method":"next"}'
    Then it gave the messages '[{"id":8,"method":"next"}]'
    And the transport is open

    Examples:
      | what                                         | calls | beginning                               |
      | no call is under way                         | []    | {"result":{"text":"                     |
      | a failure, no call under way                 | []    | {"error":{"message":"                   |
      | the call it names is not the one under way   | [8]   | {"jsonrpc":"2.0","id":7,"result":{"x":" |

  Scenario: an answer that names at its end a call that does not wait is not given, however short
    Given a transport over two streams
    When it asks the calls '[8]'
    And its input receives the line '{"result":"a","id":7}'
    And its input receives the line '{"result":"b","id":8}'
    And its input receives the line '{"result":"c","id":8}'
    Then it gave the messages '[{"result":"b","id":8}]'

  Scenario: an answer that names no call passes while nobody waits, and one to a call this side answered is not given
    Given a transport over two streams
    When it sends the message '{"jsonrpc":"2.0","id":7,"result":"a"}'
    And its input receives the line '{"result":"b","jsonrpc":"2.0"}'
    And its input receives the line '{"jsonrpc":"2.0","id":7,"result":"c"}'
    Then it gave the messages '[]'
    And the transport is open

  Scenario Outline: a call that is cancelled frees at once what was kept of its answer: <what>
    Given a transport over two streams
    When it asks the calls '<calls>'
    And its input receives '<beginning>', then 10 pieces 'xxxxxxxxxx'
    And it sends another notification
    Then it keeps <kept> characters of the line under way
    When it cancels the call 7
    Then it keeps 0 characters of the line under way
    When its input receives '"},"jsonrpc":"2.0","id":7}' and the end of its line
    Then it gave the messages '[]'
    And the transport is open

    Examples:
      | what                     | calls | beginning                                  | kept |
      | its identifier first     | [7,8] | {"jsonrpc":"2.0","id":7,"result":{"text":" | 142  |
      | the only call under way  | [7]   | {"result":{"text":"                        | 119  |

  Scenario: a call that is cancelled leaves the others their answers
    Given a transport over two streams
    When it asks the calls '[7,8]'
    And its input receives '{"result":{"text":"', then 1 pieces 'x'
    And it cancels the call 7
    And its input receives '"},"id":8}' and the end of its line
    Then it gave the messages '[{"result":{"text":"x"},"id":8}]'

  Scenario Outline: a message whose content nobody here reads arrives without it: <line>
    Given a transport over two streams that serves '["tools/call"]' only
    When its input receives '<line>', then 100 pieces 'xxxxxxxxxx'
    Then it keeps 0 characters of the line under way
    When its input receives '<rest>' and the end of its line
    Then it gave the messages '[<message>]'

    Examples:
      | line                                                      | rest                       | message                                                  |
      | {"method":"ping","params":{"x":"                          | "},"jsonrpc":"2.0","id":7} | {"jsonrpc":"2.0","id":7,"method":"ping"}                 |
      | {"jsonrpc":"2.0","id":7,"method":"tools/list","params":{" | ":1}}                      | {"jsonrpc":"2.0","id":7,"method":"tools/list"}           |
      | {"method":"notifications/initialized","params":{"x":"     | "},"jsonrpc":"2.0"}        | {"jsonrpc":"2.0","method":"notifications/initialized"}   |
      | {"method":"tools/other","params":{"x":"                   | "},"jsonrpc":"2.0","id":7} | {"jsonrpc":"2.0","id":7,"method":"tools/oth"}              |

  Scenario: the method of a message is waited for as long as it can be one that this side serves
    Given a transport over two streams that serves '["tools/call"]' only
    When its input receives the line '{"id":7,"method":"tools/call","params":{"x":"~"}}', where "~" stands for 10 characters, in pieces of 1
    And its input receives the line '{"id":8,"method":"tools/callback"}', where "~" stands for 10 characters, in pieces of 1
    And its input receives the line '{"id":9,"method":"ping"}', where "~" stands for 10 characters, in pieces of 1
    And its input receives the line '{"id":10,"method":"tools/list"}', where "~" stands for 10 characters, in pieces of 1
    Then it gave the messages '[{"id":7,"method":"tools/call","params":{"x":"xxxxxxxxxx"}},{"jsonrpc":"2.0","id":8,"method":"tools/callb"},{"jsonrpc":"2.0","id":9,"method":"ping"},{"jsonrpc":"2.0","id":10,"method":"tools/list"}]'

  Scenario: blanks without an end are not kept
    Given a transport over two streams
    When its input receives ' ', then 1000 pieces '  '
    Then it keeps 1 characters of the line under way
    When its input receives '{', then 1000 pieces '  '
    Then it keeps 3 characters of the line under way
    When its input receives '"method":"a"}' and the end of its line
    Then it gave the messages '[{"method":"a"}]'

  Scenario: an answer that no text can hold fails as soon as it names its call, and its end is not waited for
    Given a transport over two streams, where a text holds 100 characters
    When it asks the calls '[7,8]'
    And its input receives '{"jsonrpc":"2.0","id":7,"result":{"text":"', then 100 pieces 'xxxxxxxxxx'
    Then it gave a failure "ANSWER_UNREADABLE: longer than the 100 characters of a text" to the call 7
    And it keeps 0 characters of the line under way
    When its input receives '","id":9}}' and the end of its line
    And its input receives the line '{"jsonrpc":"2.0","id":7,"result":"once more"}'
    And its input receives the line '{"jsonrpc":"2.0","id":8,"result":"next"}'
    Then it gave a failure "ANSWER_UNREADABLE: longer than the 100 characters of a text" to the call 7, then the message '{"jsonrpc":"2.0","id":8,"result":"next"}'

  Scenario Outline: an answer that no text can hold fails alone, for the one who asked: <form>
    Given a transport over two streams, where a text holds 100 characters
    When it asks the calls '[7,8]'
    And its input receives the line '<line>', where "~" stands for 500 characters, in pieces of <piece>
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

  Scenario: an answer that no text can hold, to a call that does not wait, fails nobody
    Given a transport over two streams, where a text holds 100 characters
    When it asks the calls '[8]'
    And its input receives the line '{"result":{"text":"~"},"jsonrpc":"2.0","id":7}', where "~" stands for 500 characters, in pieces of 30
    And its input receives the line '{"jsonrpc":"2.0","id":8,"result":"next"}'
    Then it gave the messages '[{"jsonrpc":"2.0","id":8,"result":"next"}]'
    And the transport is open

  Scenario Outline: a line that names no call and that no text can hold closes the transport, and nothing is thrown: <what>
    Given a transport over two streams, where a text holds 100 characters
    When it asks the calls '[7]'
    And its input receives the line '<line>', where "~" stands for 500 characters, in pieces of 30
    Then it gave no message, and the transport is closed once

    Examples:
      | what                              | line                                                                 |
      | a request                         | {"method":"tools/call","params":{"x":"~"},"jsonrpc":"2.0","id":7}    |
      | a request, its identifier first   | {"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"x":"~"}}    |
      | an answer without an identifier   | {"result":{"text":"~"},"jsonrpc":"2.0","id":null}                    |
      | an identifier inside the answer   | {"jsonrpc":"2.0","result":{"text":"~","id":7}}                       |
      | an identifier far from the end    | {"result":{"text":"~"},"jsonrpc":"2.0","id":7}<100 blanks>           |
      | an identifier that is not last    | {"result":{"text":"~","id":7},"jsonrpc":"2.0"}                       |

  Scenario: an answer cut on its last character still names its call
    Given a transport over two streams, where a text holds 100 characters
    When it asks the calls '[17]'
    And its input receives the line '{"result":{"text":"~"},"jsonrpc":"2.0","id":17}', where "~" stands for 55 characters, in pieces of 1
    And its input receives the line '{"id":8,"method":"next"}'
    Then it gave a failure "ANSWER_UNREADABLE: longer than the 100 characters of a text" to the call 17, then the message '{"id":8,"method":"next"}'

  Scenario: a line as long as a text can be is read
    Given a transport over two streams, where a text holds 24 characters
    When it asks the calls '[1]'
    And its input receives the line '{"id":1,"result":"~"}', where "~" stands for 4 characters, in pieces of 1
    Then it gave the messages '[{"id":1,"result":"xxxx"}]'

  Scenario: a line one character longer than a text can be is not, even when its end comes with its last piece
    Given a transport over two streams, where a text holds 24 characters
    When it asks the calls '[1]'
    And its input receives the line '{"id":1,"result":"~"}', where "~" stands for 5 characters, in pieces of 23
    Then it gave a failure "ANSWER_UNREADABLE: longer than the 24 characters of a text" to the call 1

  Scenario: a line that is not a message closes the transport, and what follows is not read
    Given a transport over two streams
    When its input receives the line '{"method":"a"' with the line '{"method":"b"}' in the same piece
    Then it gave no message, and the transport is closed once

  # expected because: journal §492, whoever serves an input that it cannot read says why; a line is never quoted
  Scenario Outline: the input of a transport that closes on a line it cannot read has failed, by name: <what>
    Given a transport over two streams, where a text holds 100 characters
    When it asks the calls '[7]'
    And its input receives the line '<line>', where "~" stands for 500 characters, in pieces of 30
    Then its input has failed with "<why>", which the transport said once

    Examples:
      | what                       | line                                    | why                                 |
      | no beginning of a message  | hello                                   | a line does not begin as a message  |
      | a message that is cut      | {"method":"a"                           | a line is not a message             |
      | a beginning that is cut    | {"id"                                   | a line ends before it is a message  |
      | an answer to nobody        | {"result":"~","jsonrpc":"2.0"}          | an answer that no text can hold names no call |
      | a request without its text | {"id":7,"method":"a","params":{"x":"~"} | a request that no text can hold     |

  Scenario: the input of a transport that fails is said once, and raises nothing
    Given a transport over two streams
    When its input fails with "EIO: i/o error, read"
    Then its input has failed with "EIO: i/o error, read", which the transport said once

  Scenario: the input of a transport that closes itself is let go, and has not failed
    Given a transport over two streams
    When it closes
    Then its input is destroyed without a failure, and the transport said nothing

  Scenario Outline: a transport that nobody listens to raises nothing: <what>
    Given a transport <of whom> over two streams that nobody listens to
    When its input receives the line '<line>'
    And it closes
    Then its input is let go

    Examples:
      | what                             | of whom     | line         |
      | a server that closes             | of a server | {"method":"a"} |
      | a server that reads no message   | of a server | hello        |
      | a caller that reads no message   | of a caller | hello        |

  Scenario: what is sent is a line, and a message that no text can hold is a failure for the one who asked
    Given a transport over two streams
    When it sends the message '{"result":"é","jsonrpc":"2.0","id":1}'
    And it sends the message '{"method":"a","params":{}}'
    And it sends an answer to the call 7 that no text can hold
    Then it wrote the line '{"id":1,"result":"é","jsonrpc":"2.0"}', its identifier first, then the line '{"method":"a","params":{}}'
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
    When it sends the message '{"method":"a"}'
    Then it wrote the line '{"method":"a"}'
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

  # expected because: Node never closes an input that is a file, not even at its end (`autoClose: false`)
  Scenario: the transport of a caller over a file closes at its end
    Given a transport of a caller over an empty file
    When that file is read to its end
    Then the transport is closed once, and its file is not

  Scenario: the transport of a caller that it closes itself is closed once
    Given a transport of a caller over two streams
    When it closes
    Then the transport is closed once
