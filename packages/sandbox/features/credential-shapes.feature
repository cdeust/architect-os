Feature: the shapes of a credential the repository recognises, in one file read by two readers
  .github/claude-review/credential-shapes.json is the only place where the shapes are written: the keys and OAuth
  tokens of the Claude Console, and GitHub tokens. src/credential-shapes.ts reads it (`readCredentialShapes`,
  `findCredential`: the name of the first shape a text holds as it reads, each line ending of Markdown one line feed,
  every other character that renders as nothing removed, compatibility forms folded: features/descriptive/
  unseen-guards.feature, journal §285); the guard of the comments of the CI review (.github/claude-review/comment-guard.py), installed beside it by
  claude-review.yml, reads the same file. Every text below goes through both, and both give the same verdict.

  Scenario: the committed file loads against its schema, with its shapes in order
    When the committed credential shapes are loaded
    Then the credential shapes are "anthropic-oauth-token anthropic-api-key anthropic-key github-token github-fine-grained-token"

  Scenario Outline: a credential is found, and named: <case>
    Then the text "<text>" holds the credential "<name>"
    And the guard of the comments refuses the text "<text>" as a credential

    Examples:
      | case                                     | text                                                  | name                      |
      | an OAuth token of the subscription       | export TOKEN=sk-ant{U+002D}oat01-abcdefgh               | anthropic-oauth-token     |
      | an API key                               | key: sk-ant{U+002D}api03-ab-cd_efgh                     | anthropic-api-key         |
      | another key of the Console               | sk-ant{U+002D}admin01-abcdefgh                          | anthropic-key             |
      | an OAuth prefix with one digit           | sk-ant{U+002D}oat1-abcdefgh                             | anthropic-key             |
      | an OAuth token one character short       | sk-ant{U+002D}oat01-abcdefg                             | anthropic-key             |
      | an API key one character short           | sk-ant{U+002D}api03-abcdefg                             | anthropic-key             |
      | a key whose body has a dash first        | sk-ant{U+002D}-abcdefg                                  | anthropic-key             |
      | a key whose body has an underscore first | sk-ant{U+002D}_abcdefg                                  | anthropic-key             |
      | a personal token of GitHub               | ghp{U+005F}abcdefghij0123456789                         | github-token              |
      | an OAuth token of GitHub                 | gho{U+005F}ABCDEFGHIJ0123456789                         | github-token              |
      | a token of a GitHub app                  | ghs{U+005F}abcdefghij0123456789                         | github-token              |
      | a user token of a GitHub app             | ghu{U+005F}abcdefghij0123456789                         | github-token              |
      | a refresh token of GitHub                | ghr{U+005F}abcdefghij0123456789                         | github-token              |
      | a fine-grained token of GitHub           | github_pat{U+005F}abc_defghij0123456789                 | github-fine-grained-token |
      | a key cut by a zero width space          | sk-ant-{U+200B}abcdefgh                                 | anthropic-key             |
      | a prefix cut by a zero width space       | sk-{U+200B}ant-abcdefgh                                 | anthropic-key             |
      | a key in full width letters              | {U+FF53}{U+FF4B}-ant-abcdefgh                             | anthropic-key             |

  Scenario Outline: a text without a credential holds none: <case>
    Then the text "<text>" holds no credential
    And the guard of the comments lets the text "<text>" through

    Examples:
      | case                                 | text                                 |
      | prose                                | the key is in the vault              |
      | a Console prefix with seven after it | sk-ant-abcdefg                       |
      | a Console prefix cut by a sign       | sk-ant-abc!defgh                     |
      | a GitHub token one character short   | ghp_abcdefghij012345678              |
      | another GitHub prefix                | ghx_abcdefghij0123456789             |
      | a GitHub token with an underscore    | ghp_abcdefghij_123456789             |
      | a fine-grained token one short       | github_pat_abcdefghij012345678       |
      | an empty text                        |                                      |
      | a digit of another script in a prefix | sk-ant-oat{U+0661}{U+0662}-abc     |
      | a prefix in capitals                 | SK-ANT-abcdefgh                      |

  Rule: the bytes of a file are read twice, whatever its encoding: as UTF-8, and byte for byte without the NUL bytes

    `findCredentialInBytes` is the reading of a file the host is about to commit (src/pass-commit.ts) and of every
    file of the repository (features/repository/no-credential-shape.feature). No file is left unread as binary.

    Scenario Outline: the bytes of a file hold a credential, and it is named: <case>
      Then the bytes of "<file>" hold the credential "<name>"

      Examples:
        | case                                           | file                                                    | name              |
        | a key in a text of UTF-8                       | utf8: key = sk-ant{U+002D}api03-abcdefgh                  | anthropic-api-key |
        | a key cut by a zero width space, in UTF-8      | utf8: sk-ant-{U+200B}abcdefgh                             | anthropic-key     |
        | a key in UTF-16, little end first              | utf16le: key = sk-ant{U+002D}api03-abcdefgh               | anthropic-api-key |
        | a key in UTF-16, big end first                 | utf16be: key = sk-ant{U+002D}api03-abcdefgh               | anthropic-api-key |
        | a key between bytes that are not UTF-8         | hex: 00fffe80 then sk-ant{U+002D}api03-abcdefgh then 00c3 | anthropic-api-key |
        | a key cut by a soft hyphen of Latin-1          | hex: 736b2d616e742d ad then abcdefgh then 0a             | anthropic-key     |
        | a token of GitHub cut by NUL bytes             | hex: 6768 00 705f then abcdefghij0123456789 then 00      | github-token      |
        | a key cut by a control byte that is no NUL     | hex: 736b2d616e742d 01 then abcdefgh then 0a             | anthropic-key     |

    Scenario Outline: the bytes of a file hold no credential: <case>
      Then the bytes of "<file>" hold no credential

      Examples:
        | case                              | file                                        |
        | an empty file                     | utf8:                                       |
        | prose                             | utf8: the key is in the vault               |
        | a key cut by a line break         | hex: 736b2d616e742d 0a then abcdefgh then 0a |
        | a key one character short in UTF-16 | utf16le: sk-ant-abcdefg                   |


    Scenario Outline: the <reader> reads the committed copy
      Given a copy of the committed credential shapes with the change "nothing"
      Then the <reader> accepts the credential shapes copy

      Examples:
        | reader            |
        | TypeScript module |
        | guard             |

    Scenario Outline: the <reader> refuses a broken copy: <change>
      Given a copy of the committed credential shapes with the change "<change>"
      Then the <reader> refuses the credential shapes copy

      Examples:
        | reader            | change                          |
        | TypeScript module | text that is not JSON           |
        | guard             | text that is not JSON           |
        | TypeScript module | a byte order mark               |
        | guard             | a byte order mark               |
        | TypeScript module | bytes that are not UTF-8        |
        | guard             | bytes that are not UTF-8        |
        | TypeScript module | a list at the top               |
        | guard             | a list at the top               |
        | TypeScript module | an unknown key at the top       |
        | guard             | an unknown key at the top       |
        | TypeScript module | no normalisation                |
        | guard             | no normalisation                |
        | TypeScript module | another normalisation           |
        | guard             | another normalisation           |
        | TypeScript module | no shape                        |
        | guard             | no shape                        |
        | TypeScript module | shapes that are not a list      |
        | guard             | shapes that are not a list      |
        | TypeScript module | a shape that is not an object   |
        | guard             | a shape that is not an object   |
        | TypeScript module | an unknown key in a shape       |
        | guard             | an unknown key in a shape       |
        | TypeScript module | a shape without a pattern       |
        | guard             | a shape without a pattern       |
        | TypeScript module | a name that is not a string     |
        | guard             | a name that is not a string     |
        | TypeScript module | a pattern that is not a string  |
        | guard             | a pattern that is not a string  |
        | TypeScript module | a name in capitals              |
        | guard             | a name in capitals              |
        | TypeScript module | a name that starts with a dash  |
        | guard             | a name that starts with a dash  |
        | TypeScript module | an empty name                   |
        | guard             | an empty name                   |
        | TypeScript module | a pattern with a backslash      |
        | guard             | a pattern with a backslash      |
        | TypeScript module | a pattern with a dot            |
        | guard             | a pattern with a dot            |
        | TypeScript module | an empty pattern                |
        | guard             | an empty pattern                |
        | TypeScript module | a pattern that does not compile |
        | guard             | a pattern that does not compile |
        | TypeScript module | two shapes of the same name     |
        | guard             | two shapes of the same name     |
        | TypeScript module | a name that ends with a capital |
        | guard             | a name that ends with a capital |
        | TypeScript module | a shape that lists its two keys |
        | guard             | a shape that lists its two keys |
        | TypeScript module | no file beside the guard        |
        | guard             | no file beside the guard        |
