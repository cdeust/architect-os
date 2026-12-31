Feature: The ports of the branch proposed to a maintainer, and their adapters (tools/deliver/src/domain/upstream-ports.ts)
  Each contract runs on every adapter, the in-memory one included (docs/design/journal/506.md). Git is the real one, on
  throwaway repositories; the client of the forge is scripted; nothing reaches a network.

  Rule: the assembly reads the difference between two commits, and writes it on a third

    Scenario Outline: a difference is put on another commit, which keeps the files it has (<adapter>)
      Given the <adapter> history of a commit "start" that holds "README.md, src/a.ts, src/old.ts"
      And a commit "theirs" over "start" that changes "docs/theirs.md"
      And a commit "before" over "start" that changes "steps/one/report.md"
      And a commit "after" over "before" that changes "src/a.ts, src/new.ts, -src/old.ts"
      Then the difference from "before" to "after" is "changed src/a.ts, added src/new.ts, removed src/old.ts"
      And each side of the difference from "before" to "after" is a regular file or nothing
      And the paths of "theirs" are "README.md, docs/theirs.md, src/a.ts, src/old.ts"
      When the difference from "before" to "after" is committed on "theirs"
      Then the commit follows "theirs" alone
      And the paths of the commit are "README.md, docs/theirs.md, src/a.ts, src/new.ts"
      And the difference from "theirs" to the commit is the one from "before" to "after"
      And the same request writes the same commit

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario: git writes the declared author as author and committer, at the date asked, and touches nothing else
      Given the git history of a commit "before" that holds "src/a.ts"
      And a commit "after" over "before" that changes "src/a.ts"
      And the configuration of the checkout names another identity and signs every commit
      When the difference from "before" to "after" is committed on "before"
      Then git reads the commit as written and committed by "Ada Lovelace <ada@example.invalid>" at the date of "after", saying "Fix the parser"
      And the worktree of the checkout, its index and its references are as they were

    Scenario: git writes the tree through an index of its own, in a temporary folder that is then gone
      Given the git history of a commit "before" that holds "src/a.ts"
      And a commit "after" over "before" that changes "src/a.ts"
      Then the difference from "before" to "after" is committed on "before" through a temporary index

    Scenario: git gives a name that begins with a byte order mark as it is
      Given the git history of a commit that holds one file, whose name begins with a byte order mark
      Then the paths of that commit are this name alone

    Scenario: git keeps the mode of an executable file, a link, and a name it would quote
      Given the git history of a commit "before" that holds "README.md"
      And a commit "after" over "before" with an executable "run.sh", a link "latest" and a file whose name git quotes
      When the difference from "before" to "after" is committed on "before"
      Then the difference from "before" to the commit is the one from "before" to "after"
      And git reads the modes of the commit as "120000 latest, 100755 run.sh"

    Scenario: git refuses a name it cannot repeat byte for byte
      Given the git history of a commit "before" that holds "README.md"
      And a commit "after" over "before" whose tree holds a name that is not UTF-8
      Then the difference from "before" to "after" throws "git diff-tree gave the name of a file that is not in UTF-8"
      And the paths of "after" are refused for the file "bad-ÿ" alone

    Scenario: a commit git does not know is a failure that quotes nothing of git
      Given the git history of a commit "before" that holds "README.md"
      Then the paths of an unknown commit throw "git ls-tree did not assemble the commit to propose"

    Scenario: a git that cannot be run is a failure
      Then the paths read by a program that does not exist throw "git ls-tree did not assemble the commit to propose"

  Rule: the assembly merges the lines of three contents, and nothing the target chose has a part in it

    Scenario Outline: <case> (<adapter>)
      Given the <adapter> history of a commit "start" that holds "README.md"
      And the contents "<before>", "<after>" and "<theirs>" in its store
      Then their merge is "<merged>"

      Examples:
        | adapter   | case                          | before    | after     | theirs    | merged    |
        | in-memory | two lines apart               | a b c     | A b c     | a b C     | A b C     |
        | git       | two lines apart               | a b c     | A b c     | a b C     | A b C     |
        | in-memory | their line is the first one   | a b c     | a b C     | A b c     | A b C     |
        | git       | their line is the first one   | a b c     | a b C     | A b c     | A b C     |
        | in-memory | one line                      | a b c     | a B c     | a X c     | refused   |
        | git       | one line                      | a b c     | a B c     | a X c     | refused   |
        | in-memory | two lines that touch          | a b c d   | a B c d   | a b C d   | refused   |
        | git       | two lines that touch          | a b c d   | a B c d   | a b C d   | refused   |
        | in-memory | two lines that touch, theirs first | a b c d | a b C d | a B c d | refused |
        | git       | two lines that touch, theirs first | a b c d | a b C d | a B c d | refused |
        | in-memory | the two ends of one line      | abc d e   | Abc d e   | abC d e   | refused   |
        | git       | the two ends of one line      | abc d e   | Abc d e   | abC d e   | refused   |
        | git       | several lines at once         | a b c d e | A b C d E | X b Y d Z | refused   |
        | git       | line ends of Windows          | a% b% c%  | A% b% c%  | a% b% C%  | A% b% C%  |
        | in-memory | bytes that are no UTF-8       | ÿ b c     | A b c     | ÿ b é     | A b é     |
        | git       | bytes that are no UTF-8       | ÿ b c     | A b c     | ÿ b é     | A b é     |
        | git       | no line end at the end        | a b c~    | A b c~    | a b c d   | A b c d   |
        | git       | a zero byte before            | 0 b c     | A b c     | 0 b C     | refused   |
        | git       | a zero byte after             | a b c     | 0 b c     | a b C     | refused   |
        | git       | a zero byte of the maintainer | a b c     | A b c     | a b 0     | refused   |

    Scenario Outline: a target that chooses <choice> for its files changes nothing of a merge
      Given a git target whose merged Build changes a file from "a b c d e" to "a B c d e", at the maintainer's "a b c d E"
      And every commit and the checkout choose "<attributes>" for every file, by a program that leaves a trace
      When the commit is tested
      Then the file is proposed as "a B c d E", and nothing else is but the other file of the change
      And the program of the target never ran
      But a git that reads the choice of the target <control>

      Examples:
        | choice              | attributes        | control |
        | a merge driver      | * merge=chosen    | runs it |
        | the merge "union"   | * merge=union     | has no program to run |
        | no merge at all     | * -merge          | has no program to run |
        | a filter            | * filter=chosen   | runs it |
        | a text conversion   | * diff=chosen     | runs it |

    Scenario Outline: the merge "union" of a target does not settle a conflict (<attributes>)
      Given a git target whose merged Build changes a file from "a b c" to "a B c", at the maintainer's "a X c"
      And every commit and the checkout choose "<attributes>" for every file, by a program that leaves a trace
      When the commit is tested
      Then the proposal is refused for the file, which the maintainer changed too
      And the program of the target never ran

      Examples:
        | attributes     |
        | * merge=union  |
        | * merge=chosen |

    Scenario: an object git does not know is a failure that quotes nothing of git
      Given the git history of a commit "start" that holds "README.md"
      Then the text of an unknown object throws "git cat-file did not assemble the commit to propose"

    Scenario Outline: a merge that <fails> is a failure, and no conflict
      Given the git history of a commit "start" that holds "README.md"
      And the contents "a b c", "A b c" and "a b C" in its store
      Then their merge by a git that <fails> throws "git merge-file did not assemble the commit to propose"

      Examples:
        | fails                    |
        | exits 128                |
        | exits 255                |
        | is killed                |

    Scenario: the most conflicts git can count are still a conflict
      Given the git history of a commit "start" that holds "README.md"
      And the contents "a b c", "A b c" and "a b C" in its store
      Then their merge by a git that exits 127 is "refused"

  Rule: the branch of the maintainer is read where it is now, without a remote and without moving a reference

    Scenario Outline: the maintainer moves (<adapter>)
      Given the <adapter> history of a commit "start" that holds "README.md"
      And a commit "theirs" over "start" that changes "docs/theirs.md"
      And the branch of the maintainer is at "start"
      Then the tip of the maintainer is "start"
      When the branch of the maintainer is at "theirs"
      Then the tip of the maintainer is "theirs"

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario: the checkout then holds the commit of the maintainer, and its references are as they were
      Given the git history of a commit "start" that holds "README.md"
      And the maintainer alone holds a commit "theirs" with a tag
      Then the tip of the maintainer is "theirs", which changes no reference of the checkout
      And the paths of "theirs" are "README.md, theirs.md"

    Scenario: a maintainer that does not answer is a failure that quotes nothing of git
      Given the git history of a commit "start" that holds "README.md"
      Then the tip of the maintainer throws "git fetch exited with code 128"

  Rule: the link is written on the merged pull request, whose comments are all read

    Scenario Outline: a comment is read back as it was written (<adapter>)
      Given the <adapter> conversation of the pull request 7, which says "first, second"
      When "@someone [link](https://example.invalid/?a=1&b=2)" is written in it
      Then the conversation is "first, second, @someone [link](https://example.invalid/?a=1&b=2)"

      Examples:
        | adapter   |
        | in-memory |
        | gh        |

    Scenario: the client is asked for every page, and the text is sent as it is
      Given the gh conversation of the pull request 7, which says "first, second"
      When "@file" is written in it
      Then the conversation is "first, second, @file"
      And the client of the conversation received:
        """
        api --method POST repos/operator/project/issues/7/comments -f body=@file
        api --paginate --slurp repos/operator/project/issues/7/comments?per_page=100
        """

    Scenario Outline: a client that fails to <act> quotes nothing of what it printed
      Given the gh conversation of the pull request 7, whose client refuses to <act>
      Then to <act> the conversation throws "<message>"

      Examples:
        | act   | message                                                  |
        | read  | the comments of the pull request could not be read       |
        | write | the comments of the pull request could not be written    |

    Scenario: a client that cannot be run is a failure
      Then to read a conversation by a program that does not exist throws "the comments of the pull request could not be read"
