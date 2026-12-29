Feature: The OpenAI host supplies one bounded tool-free answer for planning

  Scenario: The OpenAI planning turn returns the native response identity and metered text
    Then the OpenAI text turn accepts the completed Responses answer and records its actual usage

  Scenario: Count the same body for a turn without explicit reasoning effort
    Then the input counter drops the reasoning field when planning specifies no effort

  Scenario: Buffered output must independently agree with the recorded turn
    Then the text reader accepts only one complete UTF-8 reply for the metered model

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
