Feature: The files and the risks a plan proposal names, read as written and refused by name

  Both readers of a proposal, the reviewed Plan's (`exactPlan`) and the operator's or verified one
  (`parsePlanProposal`), hold one rule, the producer's: what they accept they return byte for byte, in the
  producer's key order, and what they refuse they name.

  Scenario: A clarification names exactly one original approval and keeps the selected draft criterion
    Then a private Plan clarification requires an exact approval digest and trims verification only

  Scenario Outline: a proposal that names files and risks is read as written by the <reader>
    Then the "<reader>" returns the proposal with "<lists>" byte for byte

    Examples:
      | reader                 | lists             |
      | reviewed Plan reader   | files and risks   |
      | reviewed Plan reader   | empty lists       |
      | reviewed Plan reader   | files alone       |
      | reviewed Plan reader   | risks alone       |
      | operator proposal reader | files and risks |
      | operator proposal reader | empty lists     |

  Scenario Outline: a proposal without files nor risks keeps its bytes and its digest under the <reader>
    Then the "<reader>" returns the proposal without either key, whose digest is the pinned one

    Examples:
      | reader                   |
      | reviewed Plan reader     |
      | operator proposal reader |

  Scenario: a proposal whose risks come before its files is returned in the producer's order, so its digest moves
    Then a proposal with its risks written before its files is returned files first, with another digest

  Scenario Outline: a path of files the producer allows is accepted by both readers: <path>
    Then both proposal readers accept the files entry "<path>"

    Examples:
      | path                 |
      | src/a.ts             |
      | .github/workflows/x  |
      | .gitignore           |
      | a/.gitkeep/b         |
      | pages/[id].tsx       |
      | src/*.test.ts        |
      | a?b                  |
      | a b/c                |
      | a~b/c-d              |
      | git/x.git            |
      | .github/x.yml        |
      | a.git/x              |
      | x.gitattributes      |
      | .git~                |
      | .git~a               |
      | .gitx                |
      | a/.git~1x            |
      | path of more than 4096 characters |

  Scenario Outline: a path of files is refused by name by both readers: <entry>
    Then both proposal readers refuse the files entry "<entry>" with "<error>"

    Examples:
      | entry               | error                         |
      | ../outside          | PLAN_FILE_PARENT_SEGMENT      |
      | a/../b              | PLAN_FILE_PARENT_SEGMENT      |
      | /etc/passwd         | PLAN_FILE_ABSOLUTE            |
      | ~/x                 | PLAN_FILE_HOME_PREFIX         |
      | a\\b                | PLAN_FILE_BACKSLASH           |
      | C:/x                | PLAN_FILE_COLON               |
      | :(top)x             | PLAN_FILE_COLON               |
      | :!x                 | PLAN_FILE_COLON               |
      | a/b:c               | PLAN_FILE_COLON               |
      | -rf                 | PLAN_FILE_OPTION_SEGMENT      |
      | a/--force           | PLAN_FILE_OPTION_SEGMENT      |
      | .git/config         | PLAN_FILE_GIT_SEGMENT         |
      | a/.GIT/hooks/x      | PLAN_FILE_GIT_SEGMENT         |
      | a/.Git              | PLAN_FILE_GIT_SEGMENT         |
      | .git./x             | PLAN_FILE_GIT_SEGMENT         |
      | a/.GIT~1/x          | PLAN_FILE_GIT_SEGMENT         |
      | .git~12             | PLAN_FILE_GIT_SEGMENT         |
      | a/.git ./b          | PLAN_FILE_GIT_SEGMENT         |
      | a/.Git.. /b         | PLAN_FILE_GIT_SEGMENT         |
      | ./a                 | PLAN_FILE_DOT_SEGMENT         |
      | a/./b               | PLAN_FILE_DOT_SEGMENT         |
      | a//b                | PLAN_FILE_EMPTY_SEGMENT       |
      | a/                  | PLAN_FILE_EMPTY_SEGMENT       |
      | empty path          | PLAN_FILE_EMPTY_SEGMENT       |
      | leading blank       | PLAN_FILE_BLANK_EDGE          |
      | trailing blank      | PLAN_FILE_BLANK_EDGE          |
      | blank path          | PLAN_FILE_BLANK_EDGE          |
      | NUL byte            | PLAN_FILE_NOT_PRINTABLE_ASCII |
      | newline             | PLAN_FILE_NOT_PRINTABLE_ASCII |
      | unit separator      | PLAN_FILE_NOT_PRINTABLE_ASCII |
      | delete character    | PLAN_FILE_NOT_PRINTABLE_ASCII |
      | non-ASCII letter    | PLAN_FILE_NOT_PRINTABLE_ASCII |
      | right-to-left mark  | PLAN_FILE_NOT_PRINTABLE_ASCII |
      | Cyrillic look-alike | PLAN_FILE_NOT_PRINTABLE_ASCII |

  Scenario Outline: a list of files is refused by name by both readers: <list>
    Then both proposal readers refuse the files list "<list>" with "<error>"

    Examples:
      | list                     | error               |
      | the same path twice      | PLAN_FILE_DUPLICATE |
      | two cases of one path    | PLAN_FILE_DUPLICATE |
      | a text                   | PLAN_FILES_NOT_LIST |
      | a number entry           | PLAN_FILE_NOT_TEXT  |
      | a null entry             | PLAN_FILE_NOT_TEXT  |

  Scenario: as many distinct files as the plan has are accepted by both readers
    Then both proposal readers accept the files list "1000 files"

  Scenario Outline: a risk the producer allows is accepted by both readers: <risk>
    Then both proposal readers accept the risk "<risk>"

    Examples:
      | risk                     |
      | plain sentence           |
      | risk of 5000 characters  |
      | combining mark           |
      | emoji                    |
      | markdown and HTML        |
      | approval prompt imitated |
      | inner no-break space     |
      | warning sign in text     |
      | digits only              |

  Scenario Outline: a risk is refused by name by both readers: <risk>
    Then both proposal readers refuse the risk "<risk>" with "<error>"

    Examples:
      | risk                  | error                         |
      | line feed             | PLAN_RISK_FORBIDDEN_CHARACTER |
      | carriage return       | PLAN_RISK_FORBIDDEN_CHARACTER |
      | ANSI escape           | PLAN_RISK_FORBIDDEN_CHARACTER |
      | C1 control            | PLAN_RISK_FORBIDDEN_CHARACTER |
      | right-to-left override | PLAN_RISK_FORBIDDEN_CHARACTER |
      | zero-width space      | PLAN_RISK_FORBIDDEN_CHARACTER |
      | lone surrogate        | PLAN_RISK_FORBIDDEN_CHARACTER |
      | private use           | PLAN_RISK_FORBIDDEN_CHARACTER |
      | noncharacter          | PLAN_RISK_FORBIDDEN_CHARACTER |
      | line separator        | PLAN_RISK_FORBIDDEN_CHARACTER |
      | paragraph separator   | PLAN_RISK_FORBIDDEN_CHARACTER |
      | Hangul filler         | PLAN_RISK_FORBIDDEN_CHARACTER |
      | letter and filler     | PLAN_RISK_FORBIDDEN_CHARACTER |
      | choseong filler       | PLAN_RISK_FORBIDDEN_CHARACTER |
      | jungseong filler      | PLAN_RISK_FORBIDDEN_CHARACTER |
      | halfwidth filler      | PLAN_RISK_FORBIDDEN_CHARACTER |
      | grapheme joiner       | PLAN_RISK_FORBIDDEN_CHARACTER |
      | Mongolian separator   | PLAN_RISK_FORBIDDEN_CHARACTER |
      | variation selector 1  | PLAN_RISK_FORBIDDEN_CHARACTER |
      | emoji selector        | PLAN_RISK_FORBIDDEN_CHARACTER |
      | variation selector 17 | PLAN_RISK_FORBIDDEN_CHARACTER |
      | blank Braille         | PLAN_RISK_FORBIDDEN_CHARACTER |
      | empty risk            | PLAN_RISK_WITHOUT_LETTER_OR_DIGIT |
      | blank risk            | PLAN_RISK_WITHOUT_LETTER_OR_DIGIT |
      | punctuation only      | PLAN_RISK_WITHOUT_LETTER_OR_DIGIT |
      | combining marks only  | PLAN_RISK_WITHOUT_LETTER_OR_DIGIT |

  Scenario Outline: every text a model or a person writes is refused by the same class of characters, by the path of its field: <character>
    The class of the risks is the one class (packages/contracts/src/text.ts): the Define's run, requirements and criteria,
    the goal and the verification of a proposal and of a reviewed Plan, and the scout questions of the policy refuse
    it, each by the code point and the path of the field (journal, §282). An emoji with its presentation selector
    U+FE0F is refused: the price of one rule.
    Then each reader of written text refuses "<character>" by "<code point>" and the path of its field

    Examples:
      | character              | code point |
      | tab                    | U+0009     |
      | CR LF in a value       | U+000D     |
      | carriage return        | U+000D     |
      | ANSI escape            | U+001B     |
      | C1 control             | U+009B     |
      | right-to-left override | U+202E     |
      | zero-width space       | U+200B     |
      | lone surrogate         | U+D800     |
      | private use            | U+E000     |
      | noncharacter           | U+FFFF     |
      | line separator         | U+2028     |
      | paragraph separator    | U+2029     |
      | letter and filler      | U+3164     |
      | choseong filler        | U+115F     |
      | jungseong filler       | U+1160     |
      | halfwidth filler       | U+FFA0     |
      | grapheme joiner        | U+034F     |
      | Mongolian separator    | U+180E     |
      | variation selector 1   | U+FE00     |
      | emoji selector         | U+FE0F     |
      | variation selector 17  | U+E0100    |
      | blank Braille          | U+2800     |

  Scenario: the class is Spec's, case by case, on the fixture both repositories pin
    Spec's twin pull request (#488) wrote 65 cases in ASCII and pinned them by their SHA-256; this repository holds the
    same bytes. Each case gives the first code point of the class in a text of several lines and in a text of one
    line, or none: both repositories play them against their own rule (journal, §282).
    Then the copy of Spec's fixture "unseen-characters.json" has the SHA-256 4eb980fa08f5a8649c1217129701c81f863a9a4d9964255cafbe620ec9af827c, which "unseen-characters.sha256" pins too
    And each of its 65 cases gives the code point it names, in a text of several lines and in a text of one line

  Scenario: a line break stays in a text of several lines, and is refused in a risk and in the name of a run
    A tab is refused everywhere: the layout would show it as its code, not as written.
    Then each reader of a text of several lines keeps a line break, the reader of the run refuses it by "U+000A" at "handoff.run_id", and both proposal readers refuse it in a risk

  Scenario: a Define and a proposal written with CR LF line endings are read as written
    No reader normalizes a line ending. Between the tokens of JSON, CR LF is white space and changes no value; inside a
    value, a CR can only come from the escape a writer chose, and it is refused by its code point (the row above).
    Then a Define and a proposal written with CR LF line endings are read with the same values as with LF

  Scenario Outline: a list of risks is refused by name by both readers: <list>
    Then both proposal readers refuse the risks list "<list>" with "<error>"

    Examples:
      | list           | error               |
      | a text         | PLAN_RISKS_NOT_LIST |
      | a number entry | PLAN_RISK_NOT_TEXT  |

  Scenario: as many risks as the plan has are accepted by both readers
    Then both proposal readers accept the risks list "1000 risks"

  Scenario: a key no schema declares is refused by name by both readers
    Then both proposal readers refuse a proposal with an unknown key with "PLAN_PROPOSAL_UNKNOWN_KEY"

  Scenario Outline: the name of a refusal is read from a reader's error only: <error>
    Then the named refusal of "<error>" is "<name>"

    Examples:
      | error                          | name                      |
      | PLAN_FILE_BACKSLASH            | PLAN_FILE_BACKSLASH       |
      | PLAN_FILES_NOT_LIST            | PLAN_FILES_NOT_LIST       |
      | PLAN_RISK_WITHOUT_LETTER_OR_DIGIT | PLAN_RISK_WITHOUT_LETTER_OR_DIGIT |
      | PLAN_RISKS_NOT_LIST            | PLAN_RISKS_NOT_LIST       |
      | PLAN_PROPOSAL_UNKNOWN_KEY      | PLAN_PROPOSAL_UNKNOWN_KEY |
      | unnamed then PLAN_RISK_NOT_TEXT | PLAN_RISK_NOT_TEXT       |
      | PLAN_INPUT_INVALID             | none                      |
      | PLAN_FILE_                     | none                      |
      | PLAN_FILE_lower                | none                      |
      | see PLAN_FILE_BACKSLASH        | none                      |
      | PLAN_FILE_BACKSLASH later      | none                      |
      | not a reader error             | none                      |
      | a proposal that is no object   | none                      |
