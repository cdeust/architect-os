Feature: the repository of a pass, one contract for its two adapters
  The port PassRepository (packages/sandbox/src/pass-commit.ts) is what the host asks of the repository of a worktree
  to commit a pass: the branch HEAD names and its commit, the paths a tree changes from a commit, a commit written under
  the fixed identity of the host, a branch advanced by compare and swap, the index of the worktree settled on the
  new commit, the rule files ignoring untracked paths, and whether a commit holds a path. Each scenario runs on the
  in-memory adapter and on the git adapter, over a throwaway repository whose snapshot is the fingerprint of its tree
  (`fingerprintTree`).

  Scenario Outline: the head names the branch and its commit (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    Then the head of the pass repository is the branch "step/demo" at the first commit
    And the first commit has no parent and the message "first\n"

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a detached head names no branch (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the head of the pass repository is detached
    Then the head of the pass repository names no branch, at the first commit

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: the paths a tree changes from a commit are each path modified, removed or added, once (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "a.txt" of the pass repository holds "changed\n"
    And the file "b.txt" of the pass repository is removed
    And the file "c/d.txt" of the pass repository holds "new\n"
    And the file "a0.txt" of the pass repository holds "new\n"
    When I take the snapshot of the pass repository
    Then the snapshot of the pass repository is not clean
    And the paths changed from the first commit to the snapshot are "a.txt a0.txt b.txt c/d.txt", in the order of their bytes

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: the blobs a tree brings are each path it adds or changes, with its mode, its size in bytes and its bytes, never a removed path (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "a.txt" of the pass repository holds "changed\n"
    And the file "b.txt" of the pass repository is removed
    And the file "c/d.txt" of the pass repository holds "né\n"
    And the file "a0.txt" of the pass repository holds ""
    And the file "e.txt" of the pass repository is a link to "a.txt"
    And the file "f.sh" of the pass repository is an executable that holds "run\n"
    When I take the snapshot of the pass repository
    Then the blobs the snapshot brings to the first commit are, in the order of their paths:
      | path    | mode   | bytes | text      |
      | a.txt   | 100644 | 8     | changed\n |
      | a0.txt  | 100644 | 0     |           |
      | c/d.txt | 100644 | 4     | né\n      |
      | e.txt   | 120000 | 5     | a.txt     |
      | f.sh    | 100755 | 4     | run\n     |

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a file whose mode alone changes is a changed path (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "a.txt" of the pass repository is an executable that holds "first\n"
    When I take the snapshot of the pass repository
    Then the snapshot of the pass repository is not clean
    And the paths changed from the first commit to the snapshot are "a.txt"

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: an executable added, then removed, leaves the tree of the first commit (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "f.sh" of the pass repository is an executable that holds "run\n"
    When I take the snapshot of the pass repository
    And the file "f.sh" of the pass repository is removed
    And I take the snapshot of the pass repository
    Then the snapshot of the pass repository is clean
    And the paths changed from the first commit to the snapshot are ""

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: the same files and modes make the same tree, whatever order they were given in (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "e.txt" of the pass repository is a link to "a.txt"
    And the file "f.sh" of the pass repository is an executable that holds "run\n"
    When I take the snapshot of the pass repository
    Then a second pass repository "<adapter>" given "f.sh" before "e.txt" takes the snapshot of the same tree

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: an unchanged tree brings no blob to its commit (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    When I take the snapshot of the pass repository
    Then the blobs the snapshot brings to the first commit are none

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a tree that only removes a path brings no blob to its commit (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "b.txt" of the pass repository is removed
    When I take the snapshot of the pass repository
    Then the blobs the snapshot brings to the first commit are none

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a file removed and written back with its bytes gives the tree of the commit again (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "a.txt" of the pass repository is removed
    And the file "a.txt" of the pass repository holds "first\n"
    When I take the snapshot of the pass repository
    Then the snapshot of the pass repository is clean
    And the paths changed from the first commit to the snapshot are ""

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: an unchanged tree changes no path from its commit (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    When I take the snapshot of the pass repository
    Then the snapshot of the pass repository is clean
    And the paths changed from the first commit to the snapshot are ""

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a commit written, its branch advanced and the index settled make it the clean head (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "a.txt" of the pass repository holds "changed\n"
    When I take the snapshot of the pass repository
    And I write the commit of the snapshot on the first commit with the subject "Record the pass p1 of the loop", the body "record.json sha256 00" and the date 1700000000
    And I advance the branch "step/demo" from the first commit to the written commit
    And I settle the index of the pass repository on the written commit
    Then the branch was advanced
    And the head of the pass repository is the branch "step/demo" at the written commit
    And the written commit has the first commit for its only parent and the tree of the snapshot
    And the written commit has the message "Record the pass p1 of the loop\n\nrecord.json sha256 00\n" and the date 1700000000
    And the index of the pass repository is the tree of the written commit
    When I take the snapshot of the pass repository
    Then the snapshot of the pass repository is clean
    And the paths changed from the written commit to the snapshot are ""

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a branch that is not at the expected commit is not advanced, and is left where it is (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "a.txt" of the pass repository holds "changed\n"
    When I take the snapshot of the pass repository
    And I write the commit of the snapshot on the first commit with the subject "Record the pass p1 of the loop", the body "record.json sha256 00" and the date 1700000000
    And I advance the branch "step/demo" from the written commit to the written commit
    Then the branch was not advanced
    And the head of the pass repository is the branch "step/demo" at the first commit

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a branch that does not exist is not advanced (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "a.txt" of the pass repository holds "changed\n"
    When I take the snapshot of the pass repository
    And I write the commit of the snapshot on the first commit with the subject "Record the pass p1 of the loop", the body "record.json sha256 00" and the date 1700000000
    And I advance the branch "step/other" from the first commit to the written commit
    Then the branch was not advanced
    And the head of the pass repository is the branch "step/demo" at the first commit

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a commit holds its tracked files and none of the untracked, absent or outside paths (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "untracked.txt" of the pass repository holds "new\n"
    Then the first commit of the pass repository holds "a.txt"
    And the first commit of the pass repository does not hold "untracked.txt"
    And the first commit of the pass repository does not hold "missing.txt"
    And the first commit of the pass repository does not hold ""
    And the first commit of the pass repository does not hold "/outside/exclude"
    And the first commit of the pass repository does not hold "../outside"

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: without an ignored untracked file, no rule file is reported (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    Then the files ignoring untracked paths in the pass repository are ""

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a rule file ignoring untracked paths is reported once (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the rule file ".gitignore" of the pass repository ignores "a.log" with "*.log"
    And the rule file ".gitignore" of the pass repository ignores "b.log" with "*.log"
    Then the files ignoring untracked paths in the pass repository are ".gitignore"

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: info/exclude ignoring an untracked path is reported and not held by the first commit (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the rule file ".git/info/exclude" of the pass repository ignores "left.tmp" with "left.tmp"
    Then the files ignoring untracked paths in the pass repository are ".git/info/exclude"
    And the first commit of the pass repository does not hold ".git/info/exclude"

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: Compare two unpublished trees without a commit (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the file "a.txt" of the pass repository holds "candidate\n"
    When I take the snapshot of the pass repository
    And the file "b.txt" of the pass repository is removed
    And the file "steps/demo/report.md" of the pass repository holds "report\n"
    Then the paths changed since the saved tree are "b.txt steps/demo/report.md"

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: the work of a paused pass is kept by the name of the pass, until it is dropped (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    Then the pass repository keeps no work for the paused pass "demo"
    When the pass repository keeps the first commit for the paused pass "demo"
    Then the pass repository keeps the first commit for the paused pass "demo", and none for "demo-p2"
    And the branch "step/demo" of the pass repository is at the first commit
    When the pass repository drops the work of the paused pass "demo"
    Then the pass repository keeps no work for the paused pass "demo"
    When the pass repository drops the work of the paused pass "demo"
    Then the pass repository keeps no work for the paused pass "demo"

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: the worktree moves to a commit and back, its index and its ignored files left as they are (<adapter>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the temporary files of the pass repository have a folder of their own
    And the rule file ".git/info/exclude" of the pass repository ignores "left.log" with "*.log"
    And the file "a.txt" of the pass repository holds "changed\n"
    And the file "b.txt" of the pass repository is removed
    And the file "c/d.txt" of the pass repository holds "new\n"
    And the file "e.txt" of the pass repository is a link to "a.txt"
    And the file "f.sh" of the pass repository is an executable that holds "run\n"
    When I take the snapshot of the pass repository
    And I write the commit of the snapshot on the first commit with the subject "Work", the body "kept" and the date 1794994200
    And the pass repository moves its work from the written commit to the first commit
    Then the worktree of the pass repository is the first commit, with "left.log" still there
    When the pass repository moves its work from the first commit to the written commit
    Then the worktree of the pass repository is the snapshot, with "left.log" still there
    And the index of the pass repository is still the first commit
    And the pass repository left nothing among the temporary files

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a worktree whose file is not the one of the commit it moves from is left as it is (<adapter>, <since>)
    Given a pass repository "<adapter>" on the branch "step/demo" whose first commit holds "a.txt" and "b.txt"
    And the temporary files of the pass repository have a folder of their own
    And the file "a.txt" of the pass repository holds "changed\n"
    And the file "b.txt" of the pass repository is removed
    When I take the snapshot of the pass repository
    And I write the commit of the snapshot on the first commit with the subject "Work", the body "kept" and the date 1794994200
    And the file "a.txt" of the pass repository <since>
    Then the pass repository refuses to move its work from the written commit to the first commit, and changes nothing
    And the pass repository left nothing among the temporary files

    Examples:
      | adapter   | since                               |
      | in memory | holds "changed since\n"             |
      | in memory | is an executable that holds "changed\n" |
      | git       | holds "changed since\n"             |
      | git       | is an executable that holds "changed\n" |
