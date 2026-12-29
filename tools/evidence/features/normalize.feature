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

  # expected because: journal §492, a text is read in blocks, and what it holds does not depend on where they are cut
  Scenario Outline: the forms of a text do not depend on where it is cut: <case>
    Then the evidence forms of "<text>" cut anywhere are those of the whole

    Examples:
      | case                                  | text                                      |
      | a tag cut in two                      | <i>Deep</i> x<b>Learning</b> y            |
      | a tag that nothing closes             | p < 0.05 and a <b                         |
      | a tag opened in a tag                 | a <b <c> d> e                             |
      | a closing sign alone                  | a > b <c> d                               |
      | a closing sign before a tag           | a ><b> c                                  |
      | an opening sign after the last tag    | a <b>< c                                  |
      | a run of blanks cut in two            | alpha \u0009\u000a  beta   gamma                  |
      | only blanks                           |    \u000a                                    |
      | a base and its accent                 | caf e\u0301te\u0301 fin                    |
      | a space that carries an accent        | a \u0301b  \u0301 c                        |
      | a sign that becomes a blank           | a\u00a8b \u2003\u00a8 c                    |
      | a final sigma, alone or in a word     | \u039f\u0394\u039f\u03a3 \u03a3 \u0391\u03a3a \u03a3\u0301 b |
      | letters outside the first plane       | a \ud835\udd38\ud835\udd39 b                |
      | no blank at all                       | \u8c61\ufb01\uff21                          |
      | nothing                               |                                           |

  # expected because: journal §492, no text is held whole; a sign of comparison opens no tag
  Scenario Outline: what follows a sign that nothing closes is not kept until the end: <start>
    Then the evidence title form of a text of 1000 blocks after "<start>" is given as the text is read

    Examples:
      | start     |
      | plain     |
      | p < 0.05  |
      | a <b> c < |

  Scenario: a passage is found wherever the text is cut, and only where it is
    Then the evidence passage "beta gamma" is found in "alpha beta gamma delta" cut anywhere, and "beta delta" is not

  # expected because: nodejs.org/api/buffer.html, `buffer.constants.MAX_STRING_LENGTH`, 2^29 - 24 characters on 64 bits
  Scenario: a passage is found in a text longer than a text of JavaScript can be
    Then the evidence passage "beta" is found at the end of 17 pieces of 33554432 characters

  Scenario: an empty title is in every text
    Then an empty evidence title is found in an empty text
