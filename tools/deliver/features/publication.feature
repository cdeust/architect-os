Feature: The text for the maintainer, and the paths that are never published (tools/deliver/src/domain/publication.ts)
  Some projects refuse a description that no person wrote (docs/design/journal/506.md): the host takes the title and the
  body from a file of the operator, adds nothing, cuts nothing and replaces nothing. A text it cannot send as written is
  refused before anything is sent, with what to correct, never with what it holds.

  Rule: the first line is the title, the second is empty, the rest is the body

    Scenario Outline: the text "<text>"
      Then the text "<text>" for the maintainer has the title "<title>" and the body "<body>"

      Examples:
        | text                              | title          | body                    |
        | Fix the parser{lf}{lf}fixes #1{lf} | Fix the parser | fixes #1{lf}            |
        | Fix @a{lf}{lf}b{lf}{lf}`c` \| d   | Fix @a         | b{lf}{lf}`c` \| d       |

    Scenario Outline: the text "<text>" is refused
      Then the text "<text>" for the maintainer is refused as "<refused>"

      Examples:
        | text                       | refused                                                                        |
        |                            | its first line is the title, and is empty or starts or ends with a space       |
        | {lf}{lf}body               | its first line is the title, and is empty or starts or ends with a space       |
        | {sp}title{lf}{lf}body      | its first line is the title, and is empty or starts or ends with a space       |
        | title{sp}{lf}{lf}body      | its first line is the title, and is empty or starts or ends with a space       |
        | title{lf}body              | its second line separates the title from the body, and is not empty            |
        | title                      | its body, after the second line, is missing                                    |
        | title{lf}                  | its body, after the second line, is missing                                    |
        | title{lf}{lf}              | its body, after the second line, is missing                                    |
        | title{lf}{lf}{sp}{lf}      | its body, after the second line, is missing                                    |
        | title{lf}{lf}bo{zw}dy      | it holds a character nobody sees: U+200B                                       |
        | title{cr}{lf}{cr}{lf}body  | its first line is the title, and is empty or starts or ends with a space       |
        | title{lf}{lf}body{cr}{lf}  | it holds a character nobody sees: U+000D                                       |

  Rule: the file is the operator's own, outside the worktree a session writes in

    Scenario: a file of the operator is read as it is
      Given the file of the operator holds "Fix the parser{lf}{lf}fixes #1{lf}"
      Then the file of the operator gives the title "Fix the parser" and the body "fixes #1{lf}"

    Scenario Outline: <case>
      Given <file>
      Then the file of the operator is refused as "<refused>"

      Examples:
        | case                         | file                                                        | refused                                                                     |
        | a file that is absent        | the file of the operator is absent                          | it is not a readable file, by its absolute path, outside the worktree       |
        | a path that is not absolute  | the file of the operator is named by a relative path        | it is not a readable file, by its absolute path, outside the worktree       |
        | a folder                     | the file of the operator is a folder                        | it is not a readable file, by its absolute path, outside the worktree       |
        | a link                       | the file of the operator is a link to a good text           | it is not a readable file, by its absolute path, outside the worktree       |
        | a file of the worktree       | the file of the operator is in the worktree                 | it is not a readable file, by its absolute path, outside the worktree       |
        | bytes that are not UTF-8     | the file of the operator holds bytes that are not UTF-8     | it is not UTF-8                                                             |
        | a byte order mark            | the file of the operator holds "{bom}title{lf}{lf}body"       | its first line is the title, and is empty or starts or ends with a space    |
        | a credential                 | the file of the operator holds the shape of a credential    | it holds a credential: github-token                                         |
        | a text without a title       | the file of the operator holds "{lf}{lf}body"               | its first line is the title, and is empty or starts or ends with a space    |

    Scenario: a file beside the worktree, whose path starts like it, is outside it
      Given the file of the operator is beside the worktree, under a name that starts like it
      Then the file of the operator gives the title "Fix the parser" and the body "fixes #1{lf}"

  Rule: the folders of the host are named at the root alone, whatever their case

    Scenario Outline: the path "<path>" is <whose>
      Then the path "<path>" belongs to "<whose>"

      Examples:
        | path                   | whose          |
        | steps/a/record.json    | steps          |
        | steps                  | steps          |
        | Steps/a                | steps          |
        | reflection/errors.json | reflection     |
        | REFLECTION/x           | reflection     |
        | stepsister/a           | the maintainer |
        | docs/steps/a           | the maintainer |
        | src/reflection/a       | the maintainer |

  Rule: the page shows what a value holds, never obeys it

    Scenario: a file name with a bidirectional override is shown as its code point
      Then the page of a publication that changes "src/{rlo}ts.a" shows "  src/<U+202E>ts.a"
