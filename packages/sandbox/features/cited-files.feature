Feature: What an answer cites is read once per file, whatever it cites

  A session writes its citations: as many as it likes, of the files it likes. The host looks them up together, one file
  at a time, and reads each file once in each tree, by pieces (docs/design/journal/427.md). The work follows the bytes
  of the files cited and the number of citations, never their product, and no file is held whole.

  Rule: a file is read once, however often it is cited

    Scenario: 1,000 citations of one file larger than the bound of a citation before read it once
      Given a real worktree whose file "big.txt" has 40000 numbered lines of 50 characters
      When an answer cites its lines from 1 to 1000, then the line 40000 and the line 40001
      Then 1001 citations stand, and the line 40001 is refused with "ligne absente"
      And the file was opened 1 time, and never more than 65536 bytes of it were given at once

    Scenario: the paths that lead to one file share its reading
      Given a real worktree whose file "src/a.txt" has 3 numbered lines of 50 characters
      And the link "b.txt" of that worktree leads to "src/a.txt"
      When an answer cites the line 2 by "src/a.txt", "./src/a.txt", "src//a.txt", "b.txt" and "src/../src/a.txt"
      Then 4 citations stand, and the path "src/../src/a.txt" is refused with "chemin refusé"
      And the file was opened 1 time, and never more than 65536 bytes of it were given at once

    Scenario: a verdict that cites two files 500 times each reads each once, and the starting commit only for what is gone
      Given a worktree that holds "a.ts" and "b.ts" of 600 lines, and a starting commit that holds them with other lines past 400
      When a verdict cites the lines 1 to 500 of each, as the starting commit holds them, and a scenario of "a.feature"
      Then the host finds 800 lines in the worktree and 200 at the starting commit
      And it read "a.ts b.ts a.feature" in the worktree and "a.ts b.ts" at the starting commit

    Scenario: a verdict whose every line stands in the worktree reads nothing at the starting commit
      Given a worktree that holds "a.ts" and "b.ts" of 600 lines, and a starting commit that holds them with other lines past 400
      When a verdict cites the lines 1 to 400 of each, as the starting commit holds them, and a scenario of "a.feature"
      Then the host finds 800 lines in the worktree and 0 at the starting commit
      And it read "a.ts b.ts a.feature" in the worktree and "" at the starting commit

    Scenario: the starting commit is read only for the files whose lines are gone
      Given a worktree that holds "a.ts" and "b.ts" of 600 lines, and a starting commit that holds them with other lines past 400
      When a verdict cites the lines 1 to 400 of the first and the lines 401 to 402 of the second, as the starting commit holds them
      Then the host finds 400 lines in the worktree and 2 at the starting commit
      And it read "a.ts b.ts" in the worktree and "b.ts" at the starting commit

    Scenario: a path is named once, and only the lines asked about are decoded
      Given a real worktree whose file "big.txt" has 40000 numbered lines of 50 characters
      When an answer cites its line 7 twice, counting what is decoded
      Then both stand, the file was named 1 time, and at most 200 bytes were decoded

    Scenario: only what is asked of a file is kept of it
      When these lines are read for the quote "b" on line 3 and the step "Then b" of the scenario on line 1:
        """
        Scenario: one
        Given a
        Then b
        Scenario: two
        Then b
        Then c
        """
      Then the reading holds 6 lines, the quotes "3: b" and the steps "1: Then b"

  Rule: a line is compared as it stands, wherever the pieces of its file are cut

    Scenario Outline: a line of 200,000 characters quoted <where> <stands>
      Given a real worktree whose second line of "long.txt" is 200000 characters long, all different at 300 characters
      When an answer quotes 300 characters of it from <from>, with <change>
      Then the quote <stands>

      Examples:
        | where                          | from   | change             | stands      |
        | at its start                   | 0      | nothing changed    | stands      |
        | across the end of a piece      | 65400  | nothing changed    | stands      |
        | at its end                     | 199700 | nothing changed    | stands      |
        | with its last character wrong  | 65400  | its last changed   | is refused  |
        | with its first character wrong | 65400  | its first changed  | is refused  |
        | past its end                   | 199701 | one more character | is refused  |

    Scenario Outline: the bytes <bytes> cut every <size> hold "<quote>" on the line <line>: <answer>
      Given a file of the bytes "<bytes>" given in pieces of <size>
      When an answer quotes "<quote>" on the line <line> of it
      Then the quote is judged "<answer>"

      Examples: a character of several bytes, a mark at the head, bytes that are not text, the ends of lines
        | bytes              | size | quote      | line | answer                         |
        | 61c3a9620a         | 1    | aéb        | 1    | found                          |
        | 61c3a9620a         | 2    | é          | 1    | found                          |
        | 61f09f9880620a     | 3    | a😀b       | 1    | found                          |
        | efbbbf610a         | 1    | {bom}a     | 1    | found                          |
        | 61e9620a63         | 1    | a{bad}b    | 1    | found                          |
        | 61c30a63           | 1    | a{bad}     | 1    | found                          |
        | 61c30a63           | 1    | c          | 2    | found                          |
        | 61c3               | 1    | a{bad}     | 1    | found                          |
        | 610d0a62           | 4    | a{cr}      | 1    | found                          |
        | 610a62             | 3    | b          | 1    | citation absente de la ligne   |
        | 610a62             | 1    | b          | 2    | found                          |
        | 610a62             | 1    | b          | 3    | ligne absente                  |
        | 610a               | 2    |            | 2    | ligne absente                  |
        | 610a0a             | 3    |            | 2    | found                          |
        | 610a0a             | 3    | a          | 2    | citation absente de la ligne   |
        | 610a62             | 3    | a{lf}b     | 1    | citation absente de la ligne   |
        | 610a62             | 3    | a          | 0    | ligne absente                  |
        | 610a62             | 3    | a          | -1   | ligne absente                  |
        |                    | 1    |            | 1    | ligne absente                  |

  Rule: all the quotes of one line are looked for together

    Scenario Outline: the line "<line>" holds, of the quotes "<quotes>", "<held>"
      When the quotes "<quotes>" are looked for in the text "<line>", given in pieces of <size>
      Then the quotes held are "<held>"

      Examples: a quote inside, before and after another, and one that begins as another ends
        | line        | size | quotes             | held           |
        | ushers      | 6    | he she his hers    | he she hers    |
        | ushers      | 1    | he she his hers    | he she hers    |
        | abcd        | 4    | abcd bcd cd d      | abcd bcd cd d  |
        | xabcy       | 2    | abcd bc b          | bc b           |
        | aaab        | 1    | aab aaaa a b       | aab a b        |
        | ababac      | 3    | abac babac ababab  | abac babac     |
        | he          | 2    | he he              | he he          |
        | abc         | 3    | c                  | c              |
        | abd         | 3    | abc bd             | bd             |
        | aabaacaab   | 4    | aabaab aabaac aaca | aabaac aaca    |
        | abcd        | 4    | abcd bce cd        | abcd cd        |
        | xyz         | 3    | abc c y            | y              |

    Scenario: 1,000 different quotes of a line of 1,000,000 characters are found in one passage over it
      Given a file whose only line is 1000000 characters long, that counts how often a character of it is read
      When an answer quotes 1000 different places of it, and 1000 that are not in it
      Then 1000 citations stand
      And no character of the file was read twice

  Rule: the scenarios a verdict cites in one file are looked for in the same reading

    Scenario Outline: the scenario of line <line> with the step "<step>": <answer>
      Given a feature file of these lines, given in pieces of 7 bytes:
        """
        Feature: f
          Scenario: one
            Given a
            Then b
          Scenario Outline: two
            Given c
          Rule: r
            Given d
            Example: three
            Then e
        """
      When a verdict cites the scenarios of all its lines, each with the step "<step>"
      Then the scenario of the line <line> answers "<answer>"

      Examples:
        | line | step    | answer                                 |
        | 2    | Given a | in feature.feature                     |
        | 2    | Then b  | in feature.feature                     |
        | 2    | Given c | étape absente du scénario              |
        | 3    | Given a | pas un titre de scénario à cette ligne |
        | 5    | Given c | in feature.feature                     |
        | 5    | Given d | étape absente du scénario              |
        | 7    | Given d | pas un titre de scénario à cette ligne |
        | 9    | Then e  | in feature.feature                     |
        | 9    | Given d | étape absente du scénario              |

    Scenario: a file is opened once for the lines and the scenarios cited of it
      Given a feature file of these lines, given in pieces of 7 bytes:
        """
        Feature: f
          Scenario: one
            Given a
        """
      When a verdict quotes "Given a" on its line 3 and cites the scenario of its line 2 with the step "Given a"
      Then both stand, and the file was given 1 time

  Rule: what the host does not read stays unread

    Scenario Outline: a scenario cited in <what> opens no file and is refused with "<reason>"
      Given a real worktree whose file "<path>" has 3 numbered lines of 50 characters
      When a verdict cites the scenario of the line 1 of "<path>" with the step "<step>"
      Then that scenario is refused with "<reason>"
      And the file was opened 0 times, and never more than 0 bytes of it were given at once

      Examples:
        | what                              | path      | step    | reason                  |
        | a file that is no feature         | a.txt     | Given a | pas un fichier .feature |
        | a feature, by a step that is none | a.feature | given a | pas une étape Gherkin   |

    Scenario Outline: a file of <size> is <answer>
      Given a real worktree whose file "big.bin" has 1 numbered lines of 50 characters
      When its file "big.bin" is made <size> long
      Then the host <answer> it

      Examples: the size of a file the repository can carry, 100 MiB, and one byte more
        | size            | answer |
        | 104857600 bytes | names  |
        | 104857601 bytes | leaves |

    Scenario: a file whose bytes are gone once it is named is absent
      Given a tree that names "a.txt" and gives none of its bytes
      When an answer cites the line 1 by "a.txt" alone
      Then that citation is refused with "fichier absent"

    Scenario Outline: two quoted lines are the same by their file, their line and their quote: <other> is <same>
      When the line "a.ts:1:x" is compared to "<other>"
      Then they are <same>

      Examples:
        | other    | same      |
        | a.ts:1:x | the same  |
        | b.ts:1:x | different |
        | a.ts:2:x | different |
        | a.ts:1:y | different |

    Scenario Outline: a citation of <what> is refused with "<reason>", and nothing is opened
      Given a real worktree whose file "src/a.txt" has 3 numbered lines of 50 characters
      When an answer cites the line 1 by "<path>" alone
      Then that citation is refused with "<reason>"
      And the file was opened 0 times, and never more than 0 bytes of it were given at once

      Examples:
        | what                 | path          | reason         |
        | a path that goes up  | ../a.txt      | chemin refusé  |
        | the data of git      | .git/HEAD     | chemin refusé  |
        | a folder             | src           | fichier absent |
        | a file that is not   | src/b.txt     | fichier absent |

    Scenario: a file that vanishes between its name and its bytes holds no line
      Given a real worktree whose file "src/a.txt" has 3 numbered lines of 50 characters
      When its file "src/a.txt" is named, removed, then asked for its bytes
      Then it gives none

    Scenario: the reading of a file that is given up closes it
      Given a real worktree whose file "src/a.txt" has 3 numbered lines of 50 characters
      When 2000 readings of "src/a.txt" are given up after their first piece
      Then the process holds no more files open than before
