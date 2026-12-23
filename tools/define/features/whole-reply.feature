Feature: A reply of the producer that is longer than one answer is read whole, piece by piece

  A Define of a thousand criteria does not fit one answer of Spec. Spec then answers with a piece of the text, and says
  where the next one starts and what the digest of the whole is (journal 437).

  Scenario Outline: A text of <length> characters that comes by pieces of <size> is read in <readings> readings
    Given a text of <length> characters that the producer gives by pieces of <size>
    When the host reads it whole
    Then it has the text of the producer, after <readings> readings, each from where the one before it ended

    Examples:
      | length  | size   | readings |
      | 1       | 1      | 1        |
      | 10      | 10     | 1        |
      | 10      | 9      | 2        |
      | 10      | 3      | 4        |
      | 3000000 | 100000 | 30       |

  Scenario Outline: A reply that is no piece is given as it came: <reply>
    When the host reads the reply <reply>
    Then it has that reply, after 1 reading

    Examples:
      | reply                                                                                             |
      | {"handoff":{"version":1}}                                                                         |
      | not JSON                                                                                          |
      | null                                                                                              |
      | {"run_id":"run_a_1","text":"a","__page":{"offset":0,"count":1,"total":1,"next_offset":null}}      |

  Scenario Outline: Pieces that do not make one text are refused: <change>
    Given a text of 10 characters that the producer gives by pieces of 4
    And the producer gives <change>
    When the host reads it whole
    Then the reading is refused with "<code>", after <readings> readings

    Examples:
      | change                                   | code                       | readings |
      | the piece of another run                 | SPEC_REPLY_PAGE_CHANGED    | 1        |
      | a second piece of another text           | SPEC_REPLY_PAGE_CHANGED    | 2        |
      | a second piece of a longer text          | SPEC_REPLY_PAGE_CHANGED    | 2        |
      | a first piece that is not the first      | SPEC_REPLY_PAGE_INVALID    | 1        |
      | a piece longer than it says              | SPEC_REPLY_PAGE_INVALID    | 1        |
      | a next piece that leaves some text out   | SPEC_REPLY_PAGE_INVALID    | 1        |
      | a next piece that starts again           | SPEC_REPLY_PAGE_INVALID    | 1        |
      | the first piece twice                    | SPEC_REPLY_PAGE_INVALID    | 2        |
      | an empty second piece                    | SPEC_REPLY_PAGE_INVALID    | 2        |
      | a refusal in place of the second piece   | SPEC_REPLY_PAGE_INVALID    | 2        |
      | one more piece after the last            | SPEC_REPLY_PAGE_INVALID    | 3        |
      | a last piece before the end of the text  | SPEC_REPLY_DIGEST_MISMATCH | 2        |
      | another letter in the last piece         | SPEC_REPLY_DIGEST_MISMATCH | 3        |

  Scenario Outline: <run> whose documents come by pieces ends as with one answer
    Then <run> whose documents come by pieces of 50 characters ends as with one answer

    Examples:
      | run               |
      | a hosted Define   |
      | a hosted Plan     |
      | a workstation run |
