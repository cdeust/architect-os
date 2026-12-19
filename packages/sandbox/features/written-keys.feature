Feature: a key cut by a character no one sees is found where the host writes it as an escape
  `quoted` and `JSON.stringify` write a character of the class of the contract (`unseenCharacters`) as an escape of
  JSON: in the text of a kept file, a brief or a committed base, a key it cut is cut by six visible characters, and the
  reading of that text alone no longer sees it. The host reads every text it keeps, relays or commits as it reads and
  as its escapes write it (`findWrittenCredential`, src/credential-shapes.ts, journal §285). Each key below is composed
  at run time from the code point a row names: no file of the repository holds the shape of a credential.

  Scenario Outline: the escape <escape> in a key is <verdict> in a text the host writes
    Then a key cut by the escape "<escape>" is "<verdict>" in a text the host writes

    Examples:
      | escape       | verdict   |
      | \u0001       | found     |
      | \u200b       | found     |
      | \u202E       | found     |
      | \ud800       | found     |
      | \udb40\udd00 | found     |
      | \t           | found     |
      | \b           | found     |
      | \f           | found     |
      | \\n          | not found |
      | \r           | not found |
      | \\\\u200b    | not found |
      | \u0021       | not found |
      | \u{200b}     | found     |
      | \u{1}        | found     |
      | \u{E0100}    | found     |
      | \u{10ffff}   | found     |
      | \u{110000}   | not found |
      | \u{21}       | not found |

  Scenario: an escape written in UTF-16 is read in the bytes of a file
    Then a key cut by the escape "\u200b" is found in the bytes of a file of UTF-16

  Scenario: a key cut both by a character no one sees and by an escape is found in the bytes of a file of UTF-8
    Then a key cut by U+200B and by the escape "\u200b" is found in the bytes of a file of UTF-8

  Scenario: a key cut both by a byte that is no UTF-8 and by an escape is found in the bytes of a file
    UTF-8 reads the lone byte 0x80 as U+FFFD, which cuts the key; Latin-1 reads it as U+0080, which `visible` removes.
    Then a key cut by the byte 0x80 and by the escape "\u200b" is found in the bytes of a file

  Scenario: a shape that begins with a hexadecimal digit is read in the text too, where an escape would take it
    Then with the one shape "AKIA[0-9]{4}", the text "\uAAAAKIA1234" holds it as written

  Scenario Outline: a review verdict the host keeps, whose finding holds a key cut by <character>, is refused
    When the store keeps a review verdict, as the host writes it, whose finding holds a key cut by <character>
    Then the store refuses the artifact with "STEP_ARTIFACT_CREDENTIAL"

    Examples:
      | character |
      | U+0001    |
      | U+200B    |
      | U+202E    |
      | U+D800    |

  Scenario Outline: the brief of a build whose block of errors holds a key cut by <character> is refused
    The base of errors is read without a reading of keys (src/step-tool.ts, `readBase`): the brief that relays it is.
    When the store keeps the brief of a build whose block of errors holds a key cut by <character>
    Then the store refuses the artifact with "STEP_ARTIFACT_CREDENTIAL"

    Examples:
      | character |
      | U+0001    |
      | U+200B    |
      | U+202E    |
      | U+D800    |

  Scenario Outline: an evidence of a specimen whose JSON writes a key cut by <character> is refused
    When I judge an evidence text whose JSON writes a key of Anthropic cut by <character>
    Then the evidence refusal is "SPECIMEN_EVIDENCE_CREDENTIAL anthropic-api-key"

    Examples:
      | character |
      | U+0001    |
      | U+D800    |
