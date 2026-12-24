Feature: every guard reads a text as it reads: what renders as nothing is removed, a line ending cuts
  Journal §285, gap C-2. Four readers look for a credential or a verdict in a text a model wrote:
  packages/sandbox/src/credential-shapes.ts (`findCredential`, for the host and every file of the repository), the guard
  of the comments of the CI review (.github/claude-review/comment-guard.py), the guard of the @claude bot
  (.github/claude/bot-guard.py) and the publisher of the security review (.github/claude-security-review/publish.py).
  Each reads the text as GitHub renders it (`visible`): a line ending of Markdown (CR LF, CR) is one line feed, every
  other character of the class of the contract (`unseenCharacters`, packages/contracts/src/text.ts) is removed, then
  the compatibility forms are folded (NFKC). The publisher reads with the guard of the comments, and all of them know
  the shapes of a credential from the one file .github/claude-review/credential-shapes.json. A character that renders as nothing cuts neither a key nor a word; a line
  break, which a reader sees, cuts both. The key of each row is fictitious, composed at run time, and no file holds it.

  Scenario: the two Python guards write out the code points of the class that no general category gives
    Then the ranges of each guard are the default-ignorable code points and the blank Braille pattern outside the categories of the class

  Scenario: the four readers read each of the 65 pinned texts of the class alike
    Then each reader reads every text of the fixture "unseen-characters.json" as the TypeScript reader does

  Scenario Outline: the publisher of the security review knows the shapes of the one file, here <kind>
    Then the publisher of the security review reads the shapes "<kind>": a key only the added shape names is <outcome>

    Examples:
      | kind                | outcome |
      | as committed        | written |
      | with one more shape | refused |
      | without any shape   | refused |

  Scenario Outline: the character <character>, <code point>, in a key or in a verdict
    Then a key cut by <code point> is "<key>" by the four readers of a credential
    And a verdict cut by <code point> is "<verdict>" by the two guards of a verdict

    Examples:
      | character                               | code point | key       | verdict     |
      | NUL                                     | U+0000     | found     | refused     |
      | tab                                     | U+0009     | found     | refused     |
      | line feed                               | U+000A     | not found | let through |
      | line tabulation                         | U+000B     | found     | refused     |
      | form feed                               | U+000C     | found     | refused     |
      | carriage return                         | U+000D     | not found | let through |
      | ANSI escape                             | U+001B     | found     | refused     |
      | file separator                          | U+001C     | found     | refused     |
      | delete                                  | U+007F     | found     | refused     |
      | next line                               | U+0085     | found     | refused     |
      | C1 control                              | U+009B     | found     | refused     |
      | soft hyphen                             | U+00AD     | found     | refused     |
      | combining grapheme joiner               | U+034F     | found     | refused     |
      | Arabic number sign                      | U+0600     | found     | refused     |
      | Arabic letter mark                      | U+061C     | found     | refused     |
      | Hangul choseong filler                  | U+115F     | found     | refused     |
      | Hangul jungseong filler                 | U+1160     | found     | refused     |
      | Khmer vowel inherent aq                 | U+17B4     | found     | refused     |
      | Khmer vowel inherent aa                 | U+17B5     | found     | refused     |
      | Mongolian free variation selector one   | U+180B     | found     | refused     |
      | Mongolian free variation selector three | U+180D     | found     | refused     |
      | Mongolian vowel separator               | U+180E     | found     | refused     |
      | Mongolian free variation selector four  | U+180F     | found     | refused     |
      | zero-width space                        | U+200B     | found     | refused     |
      | zero-width non-joiner                   | U+200C     | found     | refused     |
      | zero-width joiner                       | U+200D     | found     | refused     |
      | left-to-right mark                      | U+200E     | found     | refused     |
      | right-to-left mark                      | U+200F     | found     | refused     |
      | line separator                          | U+2028     | found     | refused     |
      | paragraph separator                     | U+2029     | found     | refused     |
      | right-to-left override                  | U+202E     | found     | refused     |
      | word joiner                             | U+2060     | found     | refused     |
      | left-to-right isolate                   | U+2066     | found     | refused     |
      | blank Braille                           | U+2800     | found     | refused     |
      | Hangul filler                           | U+3164     | found     | refused     |
      | lone high surrogate                     | U+D800     | found     | refused     |
      | lone low surrogate                      | U+DC00     | found     | refused     |
      | private use                             | U+E000     | found     | refused     |
      | noncharacter U+FDD0                     | U+FDD0     | found     | refused     |
      | variation selector 1                    | U+FE00     | found     | refused     |
      | emoji presentation selector             | U+FE0F     | found     | refused     |
      | byte order mark                         | U+FEFF     | found     | refused     |
      | halfwidth Hangul filler                 | U+FFA0     | found     | refused     |
      | interlinear annotation anchor           | U+FFF9     | found     | refused     |
      | noncharacter U+FFFF                     | U+FFFF     | found     | refused     |
      | musical symbol begin beam               | U+1D173    | found     | refused     |
      | language tag                            | U+E0001    | found     | refused     |
      | tag letter                              | U+E0041    | found     | refused     |
      | tag letter                              | U+E0067    | found     | refused     |
      | variation selector 17                   | U+E0100    | found     | refused     |
      | variation selector                      | U+E0139    | found     | refused     |
      | variation selector 256                  | U+E01EF    | found     | refused     |
      | supplementary private use               | U+F0000    | found     | refused     |
      | noncharacter U+10FFFF                   | U+10FFFF   | found     | refused     |
