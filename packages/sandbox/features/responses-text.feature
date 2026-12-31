Feature: The OpenAI host supplies one bounded tool-free answer for planning

  Scenario: The OpenAI planning turn returns the native response identity and metered text
    Then the OpenAI text turn accepts the completed Responses answer and records its actual usage

  Scenario: Count the same body for a turn without explicit reasoning effort
    Then the input counter drops the reasoning field when planning specifies no effort

  Scenario: Buffered output must independently agree with the recorded turn
    Then the text reader accepts only one complete UTF-8 reply for the metered model

  Scenario Outline: The host learns the reason an answer failed, whatever ended its stream
    Then a stream that says "<said>" fails with the reason "<code>" of the type "<type>"

    Examples:
      | said                              | code         | type       |
      | failed                            | server_error | none       |
      | failed with a type                | server_error | api_error  |
      | failed without a reason           | none         | none       |
      | failed with a reason of no form   | none         | none       |
      | error                             | server_error | none       |
      | error one level down              | server_error | api_error  |
      | error without a code              | none         | none       |
      | error named by its label          | server_error | api_error  |
      | error that cannot be read         | none         | none       |
      | error, then a lost connection     | server_error | none       |
      | error, then half a character      | server_error | none       |
      | error between two opaque events   | server_error | none       |

  Scenario Outline: A stream that says nothing of its end was cut
    Then a stream that says "<said>" was cut

    Examples:
      | said             |
      | nothing          |
      | an opaque event  |
      | half an event    |

  Scenario Outline: A text planning answer is refused when its native evidence is not complete
    Then the OpenAI text turn refuses "<reply>" without a second request

    Examples:
      | reply             |
      | wrong model       |
      | missing id        |
      | id prefix         |
      | id suffix         |
      | empty content     |
      | truncated stream  |
      | failed            |
      | incomplete        |
      | refusal           |
      | tool output       |
      | no text           |
      | blank text        |
      | invalid usage     |
      | budget exceeded   |
      | rate limit        |
