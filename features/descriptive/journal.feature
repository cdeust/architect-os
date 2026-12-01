Feature: the journal of the design keeps every section, and each new section is a file of its own
  The journal is the dated record of what was proven, decided and missed. Other documents cite its sections by number,
  and so do people outside the repository: a section is never removed nor renumbered. A commit once rewrote the file
  with its new section alone, and the gate was green because nothing read the file (journal, §58).

  docs/design/journal.md holds sections 1 to 143 and is closed: it starts with its title, numbers its sections from 1
  without a gap, and takes no new section. Every pull request used to append its section at the end of that one file
  with the next number, so two open pull requests always conflicted at its end, and each stayed red until every pull
  request holding a lower number had merged (journal, §145). A new section is its own file,
  docs/design/journal/<number>-<slug>.md, that starts with the heading "## <number>. <title> (<day> <month> <year>)" of
  the number of its name. Its number is above 143 and unique in the directory; a gap is allowed, so parallel pull
  requests take distinct numbers without waiting for each other: a number missing on main belongs to an open or
  abandoned pull request, and is never reused. The number stays the identity a citation "§<number>" names. Once on
  main, the closed file and every section file are sealed: rule 8 of the gate refuses a change that rewrites, renames or
  removes one (tools/test-gate/gate.json, `sealed`).

  Scenario: the committed journal is accepted
    Given the journal of the design, closed at its section 143
    When the committed journal is read
    Then the journal is accepted

  Scenario Outline: a broken copy of the journal is refused: <defect>
    Given the journal of the design, closed at its section 143
    When a copy of the committed journal is read with <defect>
    Then that copy of the journal is refused, because "<reason>"

    Examples:
      | defect                                                     | reason                                                                                                      |
      | only its last two sections                                 | it does not start with its title                                                                            |
      | its title, then its sections from the second on            | its section in position 1 is numbered 2                                                                     |
      | its third section missing                                  | its section in position 3 is numbered 4                                                                     |
      | its second section twice                                   | its section in position 3 is numbered 2                                                                     |
      | no section at all                                          | it has no numbered section                                                                                  |
      | another title                                              | it does not start with its title                                                                            |
      | a section appended to the closed file                      | the closed journal ends at its section 144, not 143: a new section is its own file, docs/design/journal/<number>-<slug>.md |
      | its first section file headed with the next number         | a section file is headed with another number than the one of its name                                       |
      | its first section file twice, under another slug           | two section files hold the same number                                                                      |
      | its first section file renumbered as the last closed section                      | a section file is numbered at or below 143, a section of the closed journal                                 |
      | its first section file named without its number            | a file of docs/design/journal is not named <number>-<slug>.md                                               |
      | its first section file named with a leading zero           | a file of docs/design/journal is not named <number>-<slug>.md                                               |
      | its first section file with a second numbered section      | a section file holds more than one numbered section                                                         |
      | its first section file with an undated title | a section file is not dated at the end of its title, (<day> <month> <year>) |
      | its first section file without its heading                 | a section file does not start with its heading, ## <number>. <title>                                       |
      | a directory among its section files                        | an entry of docs/design/journal is not a regular file                                                       |
