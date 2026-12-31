Feature: The reviewed change on the version of the maintainer (tools/deliver/src/domain/their-version.ts)
  Their branch moves while a Build is made (docs/design/journal/510.md). The reviewed difference is put on the version they
  have now, from three contents: before the merge of the Build, after it, and theirs. What the branch then holds is
  compared with what was reviewed, and anything a person has to choose is refused by name, with its files.
  A content is written as its lines, a word each: "a b" holds two lines; "nothing" is no file, "x: a" an executable one,
  "bytes: a" one that is not text, "link: a" a link.

  Rule: without a conflict, the branch holds their version with the reviewed lines and no other

    Scenario Outline: <case> (<adapter>)
      Given a <adapter> target whose merged Build changes a file from "<before>" to "<after>", at the maintainer's "<theirs>"
      When the commit is tested
      Then the file is proposed as "<proposed>", and nothing else is but the other file of the change
      And the proposal says that the maintainer has another version of the file

      Examples:
        | adapter   | case                                        | before      | after         | theirs          | proposed          |
        | in-memory | they changed other lines                    | a b c d e   | a B c d e     | a b c d E       | a B c d E         |
        | git       | they changed other lines                    | a b c d e   | a B c d e     | a b c d E       | a B c d E         |
        | in-memory | they changed the lines before               | a b c d e   | a b c d E     | A b c d e       | A b c d E         |
        | git       | they changed the lines before               | a b c d e   | a b c d E     | A b c d e       | A b c d E         |
        | in-memory | each side adds a line, apart                | a b c d e   | a b n c d e   | t a b c d e     | t a b n c d e     |
        | git       | each side adds a line, apart                | a b c d e   | a b n c d e   | t a b c d e     | t a b n c d e     |
        | in-memory | each side removes a line, apart             | a b c d e   | a c d e       | a b c d         | a c d             |
        | git       | each side removes a line, apart             | a b c d e   | a c d e       | a b c d         | a c d             |
        | in-memory | a step before this one is not theirs yet    | a b c d ONE | a B c d ONE   | a b c d e       | a B c d e         |
        | git       | a step before this one is not theirs yet    | a b c d ONE | a B c d ONE   | a b c d e       | a B c d e         |
        | git       | the step makes it executable                | a b c d e   | x: a B c d e  | a b c d E       | x: a B c d E      |
        | git       | they made it executable                     | a b c d e   | a B c d e     | x: a b c d E    | x: a B c d E      |
        | git       | both made it executable                     | a b c d e   | x: a B c d e  | x: a b c d E    | x: a B c d E      |
        | git       | they made it no longer executable           | x: a b c    | x: a b C      | a b c           | a b C             |
        | git       | the step makes executable what is no text   | bytes: a    | x: bytes: a   | bytes: b        | x: bytes: b       |
        | git       | they made executable what is no text        | bytes: a    | bytes: b      | x: bytes: a     | x: bytes: b       |

    Scenario Outline: a file the maintainer already has as it was reviewed is left out, and the rest is proposed (<case>, <adapter>)
      Given a <adapter> target whose merged Build changes a file from "<before>" to "<after>", at the maintainer's "<after>"
      When the commit is tested
      Then only the other file of the change is proposed
      And the proposal says that the maintainer has another version of the file

      Examples:
        | adapter   | case    | before  | after      |
        | in-memory | changed | a b c   | a B c      |
        | git       | changed | a b c   | a B c      |
        | in-memory | added   | nothing | a          |
        | git       | added   | nothing | a          |
        | in-memory | removed | a       | nothing    |
        | git       | removed | a       | nothing    |
        | git       | a link  | link: a | link: b    |
        | git       | bytes   | nothing | bytes: a   |

    Scenario: the version of the maintainer that was reviewed is said nothing of
      Given an in-memory target whose merged Build changes a file from "a b c" to "a B c", at the maintainer's "a b c"
      When the commit is tested
      Then the file is proposed as "a B c", and nothing else is but the other file of the change
      And the proposal says nothing of the versions of the maintainer

    Scenario: nothing is left to propose
      Given an in-memory target whose merged Build changes "src/a.ts" alone, which the maintainer already has
      When the commit is tested
      Then the proposal is refused: "le mainteneur a déjà ce changement"
      And nothing was written

    Scenario Outline: a folder that becomes a file, and a file that becomes a folder (<adapter>)
      Given a <adapter> target whose merged Build turns the folder "old" into a file and the file "one" into a folder
      When the commit is tested
      Then the proposal changes "old, old/a.ts, one, one/b.ts" alone

      Examples:
        | adapter   |
        | in-memory |
        | git       |

  Rule: a conflict is refused by name, with the files a person has to look at, and nothing is written

    Scenario Outline: <case> (<adapter>)
      Given a <adapter> target whose merged Build changes a file from "<before>" to "<after>", at the maintainer's "<theirs>"
      When the commit is tested
      Then the proposal is refused for the file, which the maintainer changed too
      And nothing was written

      Examples:
        | adapter   | case                                           | before      | after       | theirs      |
        | in-memory | both changed one line                          | a b c       | a B c       | a X c       |
        | git       | both changed one line                          | a b c       | a B c       | a X c       |
        | in-memory | both changed lines side by side                | a b c d     | a B c d     | a b C d     |
        | git       | both changed lines side by side                | a b c d     | a B c d     | a b C d     |
        | in-memory | both added a line at one place                 | a b         | a n b       | a m b       |
        | git       | both added a line at one place                 | a b         | a n b       | a m b       |
        | git       | they have one of the two reviewed changes      | a b c d e   | A b c d E   | A b c d e   |
        | in-memory | both added the file                            | nothing     | a           | b           |
        | git       | both added the file                            | nothing     | a           | b           |
        | in-memory | they removed the file                          | a b c       | a B c       | nothing     |
        | git       | they removed the file                          | a b c       | a B c       | nothing     |
        | in-memory | the step removed it, and they changed it       | a b c       | nothing     | a B c       |
        | git       | the step removed it, and they changed it       | a b c       | nothing     | a B c       |
        | git       | both changed what is no text                   | bytes: a    | bytes: b    | bytes: c    |
        | git       | the step made it a text, and they changed it   | bytes: a    | b           | bytes: c    |
        | git       | they made it a link                            | a b c       | a B c       | link: a     |
        | git       | they made it a link, the step an executable    | a b c       | x: a b c    | link: a     |
        | git       | the step made it a link, and they changed it   | a b c       | link: a     | a b C       |
        | git       | it was a link, and both changed it             | link: a     | b c d       | c d e       |
        | git       | the lines of a file without its last line end  | a b c~      | a b D~      | a b E~      |

    Scenario Outline: a renamed file is one removed and one added: <case>
      Given a git target whose merged Build renames "old.ts" to "new.ts", and a maintainer who <moved>
      When the commit is tested
      Then the proposal is refused for "<files>", which the maintainer changed too

      Examples:
        | case                                | moved                       | files          |
        | they changed it under its old name  | changed "old.ts"            | old.ts         |
        | they have another file of its name  | added "new.ts"              | new.ts         |

    Scenario: a file both renamed, each to its own name, keeps both names, and the operator is told to read it
      Given a git target whose merged Build renames "old.ts" to "new.ts", and a maintainer who renamed "old.ts" "other.ts"
      When the commit is tested
      Then the proposal changes "new.ts" alone
      And the proposal says that the maintainer has another version of "old.ts"

    Scenario Outline: a file of theirs is where the change needs <needs> (<adapter>)
      Given a <adapter> target whose merged Build adds "<added>", and a maintainer who added "<theirs>"
      When the commit is tested
      Then the proposal is refused for "<added>", which the maintainer changed too
      And nothing was written

      Examples:
        | adapter   | needs    | added        | theirs       |
        | in-memory | a folder | src/new/a.ts | src/new      |
        | git       | a folder | src/new/a.ts | src/new      |
        | in-memory | a file   | src/new      | src/new/a.ts |
        | git       | a file   | src/new      | src/new/a.ts |

    Scenario Outline: a file the change removes is already gone where the maintainer made a folder of it (<adapter>)
      Given a <adapter> target whose merged Build removes "src/file.ts", of which the maintainer made a folder
      When the commit is tested
      Then only the other file of the change is proposed

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario: a file of theirs whose name begins like one of the change is in the way of nothing
      Given an in-memory target whose merged Build adds "src/new", and a maintainer who added "src/newer"
      When the commit is tested
      Then the tested commit changes "src/new" on "theirs"

    Scenario Outline: a merge that brings <brings> is not the reviewed change
      Given an in-memory target whose merged Build changes a file from "a b c d e" to "a B c d e", at the maintainer's "a b c d E"
      And the merge of the assembly gives "<given>"
      When the commit is tested
      Then the proposal is refused for the file, which the maintainer changed too
      And nothing was written

      Examples:
        | brings                            | given         |
        | a line nobody reviewed            | a B c d E z   |
        | a reviewed line twice             | a B B c d E   |
        | their version alone               | a b c d E     |
        | the reviewed version alone        | a B c d e     |

    Scenario: a merge that brings the letters of a reviewed line in another order is not the reviewed change
      Given an in-memory target whose merged Build changes a file from "a b c d e" to "a Bxy c d e", at the maintainer's "a b c d E"
      And the merge of the assembly gives "a Byx c d E"
      When the commit is tested
      Then the proposal is refused for the file, which the maintainer changed too

  Rule: a run played again starts from the branch of the maintainer as it is then

    Scenario Outline: a conflict the maintainer took back (<adapter>)
      Given a <adapter> target whose merged Build changes a file from "a b c" to "a B c", at the maintainer's "a X c"
      When the commit is tested
      Then the proposal is refused for the file, which the maintainer changed too
      When the maintainer now has "a b c d e" in the file
      And the commit is tested
      And the branch is created
      Then the branch "fix-step" is at the tested commit

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario: the branch keeps its base when the maintainer moved again, on the file of the change
      Given a git target whose merged Build changes a file from "a b c d e" to "a B c d e", at the maintainer's "a b c d E"
      When the commit is tested
      And the maintainer now has "a X c d E" in the file
      And the branch is created
      And the commit is tested
      And the branch is created
      Then the branch "fix-step" is at the tested commit

  Rule: the operator is told where the maintainer had moved

    Scenario: the link says which files to read again
      Given an in-memory target whose merged Build changes a file from "a b c d e" to "a B c d e", at the maintainer's "a b c d E"
      And the maintainer changed the other file as the Build did
      When the commit is tested
      And the branch is created
      Then the conversation of the Build says once:
        """
        The branch `fix-step` holds this change alone, on `master` of maintainer/project. [Open the pull request](https://github.com/maintainer/project/compare/master...operator:fix-step?quick_pull=1&title=Fix%20%28all%29%20the%20%22parser%22%20%26%20co): you write its text, and the maintainer decides.

        The maintainer's branch no longer held the version of these files that was reviewed: `<src/file.ts>`, `<src/other.ts>`. The reviewed difference was put on their version without a conflict, and the checks passed on the result. Read them on the branch before you open the pull request.
        """

  Rule: a generated file is judged by the check that generates it again

    Scenario Outline: a list generated from the sources, when the maintainer <moved>
      Given a git target whose merged Build adds a source and generates the list again, and a maintainer who <moved>
      And the check "test" of the target generates the list again and compares it
      When the commit is tested
      Then <outcome>

      Examples:
        | moved                                              | outcome                                                                  |
        | added another source and its line                  | the proposal changes "list.txt, src/new" alone |
        | changed the source the new line was made from      | the proposal is refused: "un contrôle a échoué sur le commit proposé"     |
