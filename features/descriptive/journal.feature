Feature: the journal of the design keeps every section, and each new section is a file named by its number alone
  The journal is the dated record of what was proven, decided and missed. Other documents cite its sections by number,
  and so do people outside the repository: a section is never removed nor renumbered. A commit once rewrote the file
  with its new section alone, and the gate was green because nothing read the file (journal, §58).

  docs/design/journal.md holds sections 1 to 143 and is closed: it starts with its title, numbers its sections from 1
  without a gap, and takes no new section. Every pull request used to append its section at the end of that one file
  with the next number, so two open pull requests always conflicted at its end, and each stayed red until every pull
  request holding a lower number had merged (journal, §145). Since then a section is its own file of
  docs/design/journal/, that starts with the heading "## <number>. <title> (<day> <month> <year>)" of the number of its
  name and holds no other numbered section.

  Section 145 named such a file <number>-<slug>.md and said that parallel pull requests take distinct numbers without
  waiting for each other. Nothing made them: a number was kept to one file by the choice of its author alone. Two pull
  requests each added a section 167 under another slug; each gate was green on its own merge commit, git merged the
  second without a conflict because the two paths differ, and main was red (docs/design/journal/168.md). Once on main,
  the closed file and every section file are sealed: rule 8 of the gate refuses a change that rewrites, renames or
  removes one (tools/test-gate/gate.json, `sealed`), and it has no exception. So the files named <number>-<slug>.md
  stay as main holds them, as a closed list of names: the 22 files of sections 144 to 167, where 158, 159 and 160 were
  never taken and 167 is held twice. The directory holds each name of that list and no other file of that form: no
  rule allows two files of one number, the list alone carries the two of 167, and each of them is cited by its file
  name, never as "§167".

  A new section is docs/design/journal/<number>.md: the number alone is the name, without a leading zero, above 167;
  a gap is allowed. Two pull requests that take the same number then add the same path, and git refuses to merge the
  second (a conflict of two additions), with no queue and no comparison with main: the file system and git keep a
  number to one file. The number stays the identity a citation "§<number>" names.

  Each rule is held by a copy of the committed journal, broken in memory from a real file and refused for the reason
  the rule gives, or changed and still accepted where a looser or stricter rule would judge otherwise (a subsection
  "### 2." is not a numbered section, a day 30 is a day). A link among the section files is the one copy written to
  disk, since only the reading of the directory can meet it.

  Scenario: the committed journal is accepted
    Given the journal of the design, closed at its section 143
    When the committed journal is read
    Then the journal is accepted

  Scenario Outline: a broken copy of the journal is refused: <defect>
    Given the journal of the design, closed at its section 143
    When a copy of the committed journal is read with <defect>
    Then that copy of the journal is refused, because "<reason>"

    Examples:
      | defect                                                                                                                       | reason                                                                                                                                                                                                                       |
      | only its last two sections                                                                                                   | it does not start with its title                                                                                                                                                                                             |
      | its title, then its sections from the second on                                                                              | its section in position 1 is numbered 2                                                                                                                                                                                      |
      | its third section missing                                                                                                    | its section in position 3 is numbered 4                                                                                                                                                                                      |
      | its second section twice                                                                                                     | its section in position 3 is numbered 2                                                                                                                                                                                      |
      | no section at all                                                                                                            | it has no numbered section                                                                                                                                                                                                   |
      | another title                                                                                                                | it does not start with its title                                                                                                                                                                                             |
      | its title followed by more text                                                                                              | it does not start with its title                                                                                                                                                                                             |
      | its first section alone                                                                                                      | the closed journal ends at its section 1, not 143: a new section is docs/design/journal/<number>.md, numbered above 167                                                                                                      |
      | a section appended to the closed file                                                                                        | the closed journal ends at its section 144, not 143: a new section is docs/design/journal/<number>.md, numbered above 167                                                                                                    |
      | a new slug-named section file numbered above the last of them                                                                | a file named <number>-<slug>.md is numbered above 167, the last of the closed list of those names: a new section is docs/design/journal/<number>.md, numbered above 167                                                      |
      | a slug-named section file numbered 159, which no slug-named file holds                                                       | a file named <number>-<slug>.md takes a number at or below 167 that no name of the closed list of those names holds, and such a number is never reused: a new section is docs/design/journal/<number>.md, numbered above 167 |
      | a third slug-named section file numbered 167                                                                                 | a file named <number>-<slug>.md takes a number that a name of the closed list of those names holds: a new section is docs/design/journal/<number>.md, numbered above 167                                                     |
      | a slug-named section file numbered 170 with one word, az09                                                                   | a file named <number>-<slug>.md is numbered above 167, the last of the closed list of those names: a new section is docs/design/journal/<number>.md, numbered above 167                                                      |
      | a slug-named section file numbered 170 with the words a, az09 and b                                                          | a file named <number>-<slug>.md is numbered above 167, the last of the closed list of those names: a new section is docs/design/journal/<number>.md, numbered above 167                                                      |
      | a slug-named section file numbered 9                                                                                         | a file named <number>-<slug>.md takes a number at or below 167 that no name of the closed list of those names holds, and such a number is never reused: a new section is docs/design/journal/<number>.md, numbered above 167 |
      | a file numbered 170 with an empty first word                                                                                 | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | a file numbered 170 with an empty last word                                                                                  | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | a file numbered 170 with a capital in its first word                                                                         | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | a file numbered 170 with a capital in its second word                                                                        | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | a file numbered 170 with an underscore between its two words                                                                 | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | its first slug-named section file absent                                                                                     | a name of the closed list of the files named <number>-<slug>.md is absent, and a section once on main is never renamed nor removed: a new section is docs/design/journal/<number>.md, numbered above 167                     |
      | one of its two section files numbered 167 absent                                                                             | a name of the closed list of the files named <number>-<slug>.md is absent, and a section once on main is never renamed nor removed: a new section is docs/design/journal/<number>.md, numbered above 167                     |
      | its first slug-named section file renamed by its number alone                                                                | a file named <number>.md is numbered at or below 167, the last number of the files named <number>-<slug>.md: a new section is docs/design/journal/<number>.md, numbered above 167                                            |
      | its first slug-named section file named with a leading zero                                                                  | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | its first slug-named section file with a suffix after .md                                                                    | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | its first slug-named section file with another character for its dot                                                         | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | its first slug-named section file with its extension in capitals                                                             | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | its first slug-named section file headed with the next number                                                                | a section file is headed with another number than the one of its name                                                                                                                                                        |
      | its first slug-named section file with a second numbered section                                                             | a section file holds more than one numbered section                                                                                                                                                                          |
      | its first slug-named section file with an undated title                                                                      | a section file is not dated at the end of its title, (<day> <month> <year>)                                                                                                                                                  |
      | its first slug-named section file with the month of its date in capitals                                                     | a section file is not dated at the end of its title, (<day> <month> <year>)                                                                                                                                                  |
      | its first slug-named section file with its date followed by more text                                                        | a section file is not dated at the end of its title, (<day> <month> <year>)                                                                                                                                                  |
      | its first slug-named section file without its heading                                                                        | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | its first slug-named section file with a line of text before its heading                                                     | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | its first slug-named section file headed with another character than a dot after its number                                  | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | its first slug-named section file with two spaces after the number of its heading                                            | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | its first slug-named section file headed with three hashes                                                                   | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | its first number-named section file renumbered 167                                                                           | a file named <number>.md is numbered at or below 167, the last number of the files named <number>-<slug>.md: a new section is docs/design/journal/<number>.md, numbered above 167                                            |
      | its first number-named section file renumbered 9                                                                             | a file named <number>.md is numbered at or below 167, the last number of the files named <number>-<slug>.md: a new section is docs/design/journal/<number>.md, numbered above 167                                            |
      | its first number-named section file named with a leading zero                                                                | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | its first number-named section file named without its number                                                                 | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | its first number-named section file with a suffix after .md                                                                  | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | its first number-named section file with another character for its dot                                                       | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | its first number-named section file with its extension in capitals                                                           | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | its first number-named section file headed with the next number                                                              | a section file is headed with another number than the one of its name                                                                                                                                                        |
      | its first number-named section file headed with its number after a zero                                                      | a section file is headed with another number than the one of its name                                                                                                                                                        |
      | its first number-named section file headed without its number                                                                | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | its first number-named section file headed with a number of one digit                                                        | a section file is headed with another number than the one of its name                                                                                                                                                        |
      | its first number-named section file with a second numbered section                                                           | a section file holds more than one numbered section                                                                                                                                                                          |
      | its first number-named section file with an undated title                                                                    | a section file is not dated at the end of its title, (<day> <month> <year>)                                                                                                                                                  |
      | its first number-named section file with an undated title and a later line ended by a date                                   | a section file is not dated at the end of its title, (<day> <month> <year>)                                                                                                                                                  |
      | its first number-named section file with the month of its date in capitals                                                   | a section file is not dated at the end of its title, (<day> <month> <year>)                                                                                                                                                  |
      | its first number-named section file with its date followed by more text                                                      | a section file is not dated at the end of its title, (<day> <month> <year>)                                                                                                                                                  |
      | its first number-named section file without its heading                                                                      | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | its first number-named section file with a line of text before its heading                                                   | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | its first number-named section file headed with another character than a dot after its number                                | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | its first number-named section file with two spaces after the number of its heading                                          | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | its first number-named section file headed with three hashes                                                                 | a section file does not start with its heading, ## <number>. <title>                                                                                                                                                         |
      | a directory among its section files                                                                                          | an entry of docs/design/journal is not a regular file                                                                                                                                                                        |
      | a directory, then a file whose name sorts before it and is in capitals, among its section files                              | a file of docs/design/journal is not named <number>.md, its number without a leading zero: a new section is docs/design/journal/<number>.md, numbered above 167                                                              |
      | a directory B.md, then a file a.md, which sorts after it by code unit and before it in a dictionary, among its section files | an entry of docs/design/journal is not a regular file                                                                                                                                                                        |

  Scenario Outline: a copy of the journal that keeps every rule is accepted: <change>
    Given the journal of the design, closed at its section 143
    When a copy of the committed journal is read with <change>
    Then the journal is accepted

    Examples:
      | change                                                                                      |
      | its first number-named section file with a numbered subsection, ### 2.                      |
      | its first number-named section file with a line "## 2) " that is not a numbered section     |
      | its first number-named section file with a line "## . " that is not a numbered section      |
      | its first number-named section file with a line "## A. " that is not a numbered section     |
      | its first number-named section file with a line "## 2.Une" that is not a numbered section   |
      | its first number-named section file with a dot in its title before its date                 |
      | its first number-named section file reduced to its heading, without a line break at its end |
      | its first number-named section file renumbered 170                                          |
      | its first number-named section file renumbered 9007199254740993                             |

  Scenario Outline: a section dated otherwise than by a day from 1 to 31, a month and a year of four digits is refused: <date>
    Given the journal of the design, closed at its section 143
    When the title of the first number-named section file of a copy of the committed journal is dated "<date>"
    Then that copy of the journal is refused, because "a section file is not dated at the end of its title, (<day> <month> <year>)"

    Examples:
      | date               |
      | (0 décembre 2026)  |
      | (32 décembre 2026) |
      | (40 décembre 2026) |
      | (1a décembre 2026) |
      | (8 décembre 26)    |
      | (8 décembre 20260) |
      | (8 décembre 202x)  |
      | (8décembre 2026)   |
      | (8 décembre2026)   |
      | (1e décembre 2026) |

  Scenario Outline: a section dated by any day from 1 to 31, any month and a year of four digits is accepted: <date>
    Given the journal of the design, closed at its section 143
    When the title of the first number-named section file of a copy of the committed journal is dated "<date>"
    Then the journal is accepted

    Examples:
      | date               |
      | (1 janvier 2027)   |
      | (9 février 2027)   |
      | (10 mars 2027)     |
      | (19 avril 2029)    |
      | (30 mai 2027)      |
      | (2 juin 2027)      |
      | (31 juillet 2027)  |
      | (3 août 2027)      |
      | (4 septembre 2027) |
      | (5 octobre 2027)   |
      | (30 novembre 2026) |
      | (31 décembre 2026) |

  Scenario: a link among the section files is refused, even to a well-formed section
    Given the journal of the design, closed at its section 143
    When a copy of the committed journal is written to disk with a link named 999.md to a well-formed section 999, and read
    Then that copy of the journal is refused, because "an entry of docs/design/journal is not a regular file"
