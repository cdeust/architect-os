Feature: no text file of the tree holds a terminal control byte
  A raw ESC (0x1b) in a tracked text file is a terminal escape sequence: shown by `cat` or by a diff in a terminal, it
  acts on that terminal instead of being read, and a client that refuses to print one (gh 2.101, for the diff of a
  pull request) fails on the whole diff. Captured output is committed as the text a terminal shows, its colour codes
  removed (journal, §172). A text file is one without a NUL byte, as git judges; a binary file is not read. The
  allow-list names a text file that must hold one, with the reason; it is empty.

  Scenario: no tracked or trackable text file of the repository holds an ESC byte outside the allow-list
    When I read every text file git tracks or would track in the repository for terminal control bytes
    Then no text file holds an ESC byte outside the allow-list
    And the allow-list of terminal control bytes is empty

  Scenario: a text file that holds an ESC byte is found and named, a binary file is not read
    Given a repository whose file "proofs/run.txt" holds a colour code of a terminal, beside a binary file that holds one
    When I read every text file git tracks or would track in that repository for terminal control bytes
    Then only the file "proofs/run.txt" is found to hold an ESC byte
