Feature: The two normalisations

  Scenario Outline: a title is normalised by <operation>
    When the evidence title "<title>" is normalised
    Then the evidence normal form is "<form>"

    Examples:
      | operation                             | title                          | form                |
      | removing the tags                     | <i>Deep</i> <b>Learning</b>    | deeplearning        |
      | removing tags before NFKC             | ＜i＞Deep                      | ideep               |
      | NFKC                                  | ＡＢ１ ﬁne                    | ab1fine             |
      | lower case                            | Attention Is ALL You Need      | attentionisallyouneed |
      | keeping letters of any script         | Éléphant 象                    | éléphant象          |
      | dropping punctuation and blanks       | Is it: a-b, c_d? (yes!)        | isitabcdyes         |

  Scenario Outline: a passage is normalised by <operation>
    When the evidence passage "<passage>" is normalised
    Then the evidence normal form is "<form>"

    Examples:
      | operation                | passage            | form             |
      | reducing runs of blanks  | alpha   beta    c  | alpha beta c     |
      | keeping the case         | Alpha BETA         | Alpha BETA       |
      | NFKC                     | ﬁne ＡＢ１        | fine AB1         |
      | keeping punctuation      | a, b-c (d)         | a, b-c (d)       |
      | keeping the tags         | <i>a</i>           | <i>a</i>         |
      | keeping edge blanks      |  a b               |  a b             |

  Scenario: a line break is a blank
    When the evidence passage is normalised:
      """
      alpha
      beta
      """
    Then the evidence normal form is "alpha beta"

  Scenario Outline: a text cut into pieces has the form of the whole text (<case>)
    Then the evidence <what> "<text>" has the form "<form>" by pieces of <size> units, none longer than twice that

    Examples:
      | case                                 | what    | text                          | form                    | size |
      | words                                | title   | One two three                 | onetwothree             | 2    |
      | a tag longer than a piece            | title   | ab<span class=x>cd</span>ef   | abcdef                  | 3    |
      | a tag that nothing closes            | title   | ab<i>cd< ef                   | abcdef                  | 3    |
      | a mark that follows a tag            | title   | abce<i></i>\u0301fgh          | abcéfgh                 | 4    |
      | a mark at the edge of a piece        | passage | abce\u0301 fgh                | abcé fgh                | 4    |
      | marks at the edge of a piece         | title   | abe\u0301\u0301xyz           | abéxyz                  | 4    |
      | a syllable at the edge of a piece    | passage | abc\u1100\u1161 d             | abc\uac00 d             | 4    |
      | a capital sigma before a letter      | title   | \u0391\u03a3b c                | ασbc                    | 2    |
      | a capital sigma that ends a word     | title   | \u0391\u03a3 b c               | ασbc                    | 2    |
      | blanks across pieces                 | passage | a     b     c                 | a b c                   | 2    |
      | blanks at both ends                  | passage | \u0020\u0020\u0020ab\u0020\u0020\u0020 | \u0020ab\u0020 | 2 |
      | Han without any ASCII                | passage | \u8c61\u8c61\u8c61\u304b\u3099\u8c61\u8c61  | \u8c61\u8c61\u8c61\u304c\u8c61\u8c61 | 4 |
      | letters that no piece may start with | passage | \u0436\u0436\u0436\u0436\u0436\u0436\u0436 | \u0436\u0436\u0436\u0436\u0436\u0436\u0436 | 2 |

  Scenario: a text of several pieces has one form
    Then a title and a passage of 50000 times "Ab  " have the forms of 50000 times "ab" and "Ab "

  Scenario: a piece starts where nothing composes with what is before it, in the Unicode of this Node
    Then no character a piece may start with composes with what is before it
