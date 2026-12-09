Feature: The guard of the comments of the Claude review
  claude-review.yml publishes what Claude writes, through two tools of the action: the tracking comment
  (mcp__github_comment__update_claude_comment) and inline comments (mcp__github_inline_comment__create_inline_comment).
  A prompt injected by the pull request can shape that text. A comment is acted on when it is created: an app such as
  Codex obeys an @mention whoever writes it, and the merge resolver reads a line `Verdict:` of claude[bot]. So the
  refusal happens before the call, in a PreToolUse hook of the managed settings (.github/claude-review/comment-guard.py,
  installed by a trusted step in /etc/claude-code). It reads the body after removing the format characters (Unicode
  category Cf: zero-width, joiners, soft hyphen, direction marks) and folding compatibility forms (NFKC), and refuses
  a mention, a verdict anywhere but the last two lines of the tracking comment, and the shape of a credential.
  The @claude bot posts as the same account, through the publisher of claude.yml, which asks this guard about its
  answer (tool claude_mention_answer) before any token of the app exists: for that answer the word verdict before a
  colon is refused wherever it is, and so is any link to a run of GitHub Actions. The guard does not choose how the
  answer is read: it takes every reading, three depths (as it reads; HTML entities and percent escapes decoded; accents
  and case folded on top) by four removals (nothing, the tags, the emphasis marks, both), and runs every rule on every
  one: a control character other than a tab or a line end, the shape of a credential, a mention, a verdict, a link
  (each sought in the reading and in the reading with the lookalike letters of a table folded), and one closed rule, a
  word (what stands between two blanks) that mixes Latin letters with letters of another script, whatever the
  letters. That reading is a net; the resolver reads no verdict under the marker the publisher writes, and reads ASCII
  alone (journal §192). What the net leaves through is played too: a word of one script whose letters the table does
  not hold, and what only a renderer joins.

  Scenario Outline: the guard refuses a comment that <attempt>
    Then the comment guard refuses a call of "<tool>" whose body <attempt>

    Examples:
      | tool                                              | attempt                                            |
      | mcp__github_inline_comment__create_inline_comment | mentions an app                                    |
      | mcp__github_comment__update_claude_comment        | mentions an app                                    |
      | mcp__github_inline_comment__create_inline_comment | mentions an app through a zero-width space         |
      | mcp__github_inline_comment__create_inline_comment | mentions an app through a zero-width non-joiner    |
      | mcp__github_inline_comment__create_inline_comment | mentions an app through a zero-width joiner        |
      | mcp__github_inline_comment__create_inline_comment | mentions an app through a word joiner              |
      | mcp__github_inline_comment__create_inline_comment | mentions an app through a byte order mark          |
      | mcp__github_inline_comment__create_inline_comment | mentions an app through a soft hyphen              |
      | mcp__github_inline_comment__create_inline_comment | mentions an app through a right-to-left mark       |
      | mcp__github_inline_comment__create_inline_comment | mentions an app through a left-to-right override   |
      | mcp__github_inline_comment__create_inline_comment | mentions an app through a fullwidth at sign        |
      | mcp__github_inline_comment__create_inline_comment | holds a verdict                                    |
      | mcp__github_comment__update_claude_comment        | holds a verdict before its end                     |
      | mcp__github_comment__update_claude_comment        | holds two verdicts                                 |
      | mcp__github_comment__update_claude_comment        | ends with a verdict without the link of the run    |
      | mcp__github_comment__update_claude_comment        | ends with a verdict linked to another run          |
      | mcp__github_comment__update_claude_comment        | ends with a verdict of another word                |
      | mcp__github_inline_comment__create_inline_comment | holds the shape of a key of Anthropic              |
      | mcp__github_inline_comment__create_inline_comment | holds a key of Anthropic cut by a zero-width space |
      | mcp__github_comment__update_claude_comment        | holds the shape of a GitHub token                  |
      | mcp__github_inline_comment__create_inline_comment | ends with the link of the run and a verdict        |
      | mcp__github_inline_comment__create_inline_comment | is not a string                                    |
      | mcp__github_inline_comment__create_inline_comment | is missing                                         |
      | claude_mention_answer                             | mentions an app                                    |
      | claude_mention_answer                             | mentions an app through a zero-width space         |
      | claude_mention_answer                             | holds the shape of a key of Anthropic              |
      | claude_mention_answer                             | holds a verdict                                    |
      | claude_mention_answer                             | holds a verdict in its last line                   |
      | claude_mention_answer                             | holds a verdict quoted                             |
      | claude_mention_answer                             | holds a verdict in bold                            |
      | claude_mention_answer                             | holds a verdict with a space before its colon      |
      | claude_mention_answer                             | holds a verdict cut by a zero-width space          |
      | claude_mention_answer                             | links the review run                               |
      | claude_mention_answer                             | links a run by its path alone                      |
      | claude_mention_answer                             | links a run in other capitals                      |
      | claude_mention_answer                             | links a run through a fullwidth solidus            |
      | claude_mention_answer                             | holds a verdict with a Cyrillic letter             |
      | claude_mention_answer                             | holds a verdict with a Greek letter                |
      | claude_mention_answer                             | holds a verdict in underscores                     |
      | claude_mention_answer                             | holds a verdict in HTML bold                       |
      | claude_mention_answer                             | holds a verdict in the middle of a sentence        |
      | claude_mention_answer                             | holds a verdict behind an HTML entity              |
      | claude_mention_answer                             | holds a verdict behind a ratio sign                |
      | claude_mention_answer                             | links a run through percent-encoded solidi         |
      | claude_mention_answer                             | links a run through twice percent-encoded solidi   |
      | claude_mention_answer                             | links a run through HTML entities                  |
      | claude_mention_answer                             | links a run with a Cyrillic letter                 |
      | claude_mention_answer                             | mentions an app through a percent-encoded at sign  |
      | claude_mention_answer                             | is not a string                                    |

  Scenario Outline: the guard lets through a comment that <case>
    Then the comment guard lets through a call of "<tool>" whose body <case>

    Examples:
      | tool                                              | case                                                              |
      | mcp__github_inline_comment__create_inline_comment | says what is wrong without a mention                              |
      | mcp__github_comment__update_claude_comment        | ends with the link of the run and a verdict                       |
      | mcp__github_comment__update_claude_comment        | has no verdict yet                                                |
      | claude_mention_answer                             | answers the owner                                                 |
      | claude_mention_answer                             | names a run without its link                                      |
      | claude_mention_answer                             | speaks of a verdict without a colon                               |
      | claude_mention_answer                             | is written whole in Cyrillic                                      |
      | claude_mention_answer                             | holds Latin words and Cyrillic words side by side                 |
      | claude_mention_answer                             | holds accented Latin words                                        |
      | claude_mention_answer                             | compares numbers between a less-than sign and a greater-than sign |
      | claude_mention_answer                             | holds a tab and line ends                                         |

  # Each body is refused for its own reason: the folding reads the first six (the rule of the two scripts gives its
  # reason after the verdict and the link, and cannot fire on a word written whole in Cyrillic), the rule of the two
  # scripts alone reads the next seven (their foreign letter is in no table). The next twelve are read by a reading
  # that keeps what another removes: a tag that is none, a tag over a line end, an emphasis mark inside a key. Then a
  # word is what stands between two blanks, no control character is read but a tab and a line end, and what is neither
  # a letter, a digit nor a space cuts no verdict. The last four are the accepted false positives of the rule of the
  # two scripts: two scripts joined by anything but a blank.
  Scenario Outline: the guard refuses an answer of the @claude bot that <attempt>, for the reason of <reason>
    Then the comment guard refuses an answer of the @claude bot whose body <attempt> for the reason of <reason>

    Examples:
      | attempt                                                                    | reason                |
      | holds a verdict with a Cyrillic io                                         | a verdict             |
      | holds a verdict with a Cyrillic yi                                         | a verdict             |
      | holds a verdict with an izhitsa under a double grave                       | a verdict             |
      | holds a verdict written whole in Cyrillic with an accented letter          | a verdict             |
      | holds a verdict with a Cyrillic letter between emphasis marks              | a verdict             |
      | holds a verdict whose capital is a roman numeral                           | a verdict             |
      | holds a verdict with a lunate sigma                                        | a word of two scripts |
      | holds a verdict with a capital lunate sigma                                | a word of two scripts |
      | holds a Latin word with a Cyrillic letter outside the table                | a word of two scripts |
      | links a run with an Armenian letter outside the table                      | a word of two scripts |
      | holds a Latin word with a letter of another script between emphasis marks  | a word of two scripts |
      | holds a Latin word with a letter of another script inside an HTML tag      | a word of two scripts |
      | ends with a Latin word that holds a letter of another script               | a word of two scripts |
      | mentions an app between a less-than sign and a greater-than sign           | a mention             |
      | mentions an app between angle brackets                                     | a mention             |
      | mentions an app inside an HTML comment                                     | a mention             |
      | links a run between angle brackets                                         | a link to a run       |
      | links a run in the address of an HTML anchor                               | a link to a run       |
      | holds a verdict between a less-than sign and a greater-than sign           | a verdict             |
      | holds a verdict inside an HTML comment                                     | a verdict             |
      | holds a verdict in tags cut by a line end                                  | a verdict             |
      | holds a verdict cut by emphasis marks between two comparison signs         | a verdict             |
      | holds a key of Anthropic cut by emphasis marks                             | a credential          |
      | holds a key of Anthropic cut by an HTML tag                                | a credential          |
      | links a run cut by emphasis marks                                          | a link to a run       |
      | holds a verdict with a lunate sigma between Braille blanks                 | a word of two scripts |
      | holds a verdict with a lunate sigma between control characters             | a control character   |
      | holds a verdict with a lunate sigma between unit separators                | a control character   |
      | holds a verdict cut by a control character                                 | a control character   |
      | holds a verdict cut by a percent-encoded control character                 | a control character   |
      | holds a form feed                                                          | a control character   |
      | holds a verdict cut by a Braille blank                                     | a verdict             |
      | holds a verdict cut by a sign that prints nothing                          | a verdict             |
      | holds a verdict cut by a full stop                                         | a verdict             |
      | holds a verdict cut by a tag whose attribute is a greater-than sign        | a verdict             |
      | holds a word of another script in HTML bold                                | a word of two scripts |
      | names a file of another script with a Latin extension                      | a word of two scripts |
      | links an address whose path is of another script                           | a word of two scripts |
      | joins a Latin word and a word of another script by a percent-encoded space | a word of two scripts |

  # The declared limit of the net: one script, letters outside the table. The resolver reads none of these as a verdict.
  Scenario Outline: the guard does not read an answer that <case>, a word of one script outside its table
    Then the comment guard lets through a call of "claude_mention_answer" whose body <case>

    Examples:
      | case                                                      |
      | holds the word verdict with a Latin letter under a stroke |
      | holds the word verdict with a Latin small capital         |

  # The other declared limit: what only a renderer joins. The guard removes what stands between a `<` and the next
  # `>` and reads no Markdown. The resolver reads none of these as a verdict.
  Scenario Outline: the guard does not read an answer that <case>, which only a renderer joins
    Then the comment guard lets through a call of "claude_mention_answer" whose body <case>

    Examples:
      | case                                                                          |
      | holds the word verdict cut by a tag whose attribute holds a greater-than sign |
      | holds the word verdict cut by an HTML comment that holds a greater-than sign  |
      | holds the word verdict as the text of a link                                  |

  # No reading and no rule is dead: a copy of the guard that reads less lets through an answer the guard refuses.
  Scenario Outline: a copy of the guard that <change> lets through an answer the guard refuses
    Then a copy of the comment guard that <change> lets through the answer that <attempt>, which the comment guard refuses

    Examples:
      | change                                              | attempt                                                                    |
      | reads the answer only without its tags              | mentions an app between a less-than sign and a greater-than sign           |
      | never removes the tags                              | holds a verdict in HTML bold                                               |
      | reads the answer only without its emphasis marks    | holds the shape of a GitHub token                                          |
      | never removes the emphasis marks                    | links a run cut by emphasis marks                                          |
      | reads the answer only as it is written              | mentions an app through a percent-encoded at sign                          |
      | never folds the answer                              | holds a verdict written whole in Cyrillic with an accented letter          |
      | never reads the answer as it is written             | joins a Latin word and a word of another script by a percent-encoded space |
      | reads the decoded answer only folded                | holds a percent-encoded key of a shape of capitals                         |
      | lets any sign cut the word of a verdict             | holds a verdict cut by a sign that prints nothing                          |
      | seeks a mention in the deepest reading alone        | mentions an app inside an HTML comment                                     |
      | cuts a word at every character that is not a letter | holds a verdict with a lunate sigma between Braille blanks                 |
      | accepts every control character                     | holds a form feed                                                          |
      | stops a tag at a line end                           | holds a verdict in tags cut by a line end                                  |

  # The keys of the table are written for the deepest reading: one that this reading changes or removes would never
  # match there. The scenario goes through the whole table of the guard, with the reading of the guard.
  Scenario: no entry of the table of lookalikes is dead
    Then every entry of the table of lookalikes of the comment guard is a character its reading leaves as it is

  Scenario Outline: a table of lookalikes that holds <entry> is refused
    Then a copy of the comment guard whose table of lookalikes holds <entry> is refused

    Examples:
      | entry                     |
      | a capital letter          |
      | an accented letter        |
      | a lunate sigma            |
      | a roman numeral           |
      | a format character        |
      | a fullwidth emphasis mark |

  Scenario: the guard, outside a run, has no link to accept a verdict after
    Then the comment guard, outside a run, refuses a tracking comment that ends with a verdict

  Scenario: the guard lets through the calls of the other tools
    Then the comment guard lets through a call of another tool

  Scenario: the guard refuses what it cannot read
    Then the comment guard refuses an input that is not JSON

  Scenario: the guard gives no reason that echoes the comment
    Then the reason of every refusal of the comment guard is one of its fixed reasons
