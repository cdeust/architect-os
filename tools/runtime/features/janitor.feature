Feature: the contract of the RootJanitor port, on the host and in memory
  The port through which the admission retires what the runtime made (src/domain/janitor.ts). Each scenario runs on the
  adapter of the host, in a scratch root on disk, and on the memory adapter, over the same tree: a link is never
  followed, nothing outside the path asked for is touched, and a root replaced since it was found is left alone.

  Scenario Outline: <adapter>: the names of a directory are its entries; an absent path, a file or a link has none
    Given a root janitor of the <adapter> over a root holding the directory "run/rb", the directory "run/ra" and the file "f"
    And that root holds a link "lnk" to the directory "run"
    Then the janitor names "run" as "ra rb", in any order
    And the janitor names nothing for "gone", "f" and "lnk"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: an owner FIFO is held while a process holds it, released once none does, unknown otherwise
    Given a root janitor of the <adapter> over a root holding the directory "run/r1"
    And that root holds an owner FIFO "run/r1/owner" that a process holds
    And that root holds the file "run/r1/file" reading "x"
    And that root holds a link "run/r1/lnk" to the directory "run"
    Then the janitor finds the owner "run/r1/owner" held
    When the process that holds "run/r1/owner" lets it go
    Then the janitor finds the owner "run/r1/owner" released
    And the janitor finds the owners "run/r1/file", "run/r1/lnk" and "run/r1/gone" unknown
    And the janitor finds the owner "run/r1/lnk/r1/owner" unknown
    And the janitor reads nothing of "run/r1/owner" bounded at 10 bytes, nor of "run/r1/lnk/r1/file" and "run/r1"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: the size of a tree counts the bytes of its files and its entries, and enters no link
    Given a root janitor of the <adapter> over a root holding the file "run/r1/tmp/a" reading "12345"
    And that root holds the file "run/r1/b" reading "678"
    And that root holds a link "run/r1/tmp/out" to the directory "big"
    And that root holds the file "big/huge" reading "0123456789"
    Then the janitor sizes "run/r1" at 8 bytes in 4 entries
    And the janitor sizes nothing for "run/r1/b" and "gone"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: a regular file is read up to its bound; a link, a longer file or an absent one reads nothing
    Given a root janitor of the <adapter> over a root holding the file "state/r.json" reading "12345"
    And that root holds a link "state/l.json" to the file "state/r.json"
    Then the janitor reads "state/r.json" bounded at 5 bytes as "12345"
    And the janitor reads nothing of "state/r.json" bounded at 4 bytes, nor of "state/l.json" and "state/gone.json"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: a file is created once; a second creation finds it; a missing directory fails
    Given a root janitor of the <adapter> over a root holding the directory "state/runs"
    Then the janitor creates "state/runs/r.json" with "one": made
    And the janitor creates "state/runs/r.json" with "two": exists
    And the janitor creates "state/none/r.json" with "one": failed
    And the janitor reads "state/runs/r.json" bounded at 10 bytes as "one"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: a tree is removed whole; a link in it goes as itself, and what it pointed to stays
    Given a root janitor of the <adapter> over a root holding the file "run/r1/tmp/a" reading "x"
    And that root holds the file "keep/k" reading "kept"
    And that root holds a link "run/r1/tmp/to-keep" to the directory "keep"
    And that root holds a link "run/r1/to-file" to the file "keep/k"
    And that root holds the file "run/r1/admission.json" reading "{}"
    When the janitor removes "run/r1"
    Then the janitor removal succeeded
    And the root holds nothing at "run/r1"
    And the root holds the file "keep/k" reading "kept"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: a file is removed as itself, and an absent path is already removed
    Given a root janitor of the <adapter> over a root holding the file "state/runs/r.json" reading "x"
    And that root holds the file "top.json" reading "x"
    When the janitor removes "state/runs/r.json"
    Then the janitor removal succeeded
    And the root holds nothing at "state/runs/r.json"
    When the janitor removes "top.json"
    Then the janitor removal succeeded
    And the root holds nothing at "top.json"
    When the janitor removes "state/runs/gone"
    Then the janitor removal succeeded
    When the janitor removes "state/none/gone"
    Then the janitor removal succeeded

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: a root replaced since it was found is not touched by a removal nor a rename
    Given a root janitor of the <adapter> over a root holding the file "run/r1/a" reading "x"
    And the identity the janitor is given for that root is another one
    When the janitor removes "run/r1"
    Then the janitor removal failed
    And the root holds the file "run/r1/a" reading "x"
    And the janitor cannot rename "run/r1" to "run/r2"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: a directory is renamed when nothing is at its new name, and not over anything
    Given a root janitor of the <adapter> over a root holding the file "cache/npm/a" reading "x"
    And that root holds the directory "state/caches/busy"
    Then the janitor cannot rename "cache/npm" to "state/caches/busy"
    And the janitor cannot rename "cache/gone" to "state/caches/npm.retired"
    And the janitor renames "cache/npm" to "state/caches/npm.retired"
    And the root holds the file "state/caches/npm.retired/a" reading "x"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: a path that is not made of plain components is refused by every operation
    Given a root janitor of the <adapter> over a root holding the file "run/r1/a" reading "x"
    Then every operation of the janitor refuses the path "<path>"

    Examples:
      | adapter | path       |
      | host    | run/../run |
      | memory  | run/../run |
      | host    | run/./r1   |
      | memory  | run/./r1   |
      | host    |            |
      | memory  |            |

  # The memory adapter alone stages a directory of another device: the host would need a second file system mounted.
  Scenario: memory: a directory of another device stops both the size and the removal, even an empty one
    Given a root janitor of the memory over a root holding the file "run/r1/admission.json" reading "{}"
    And that memory root holds the directory "run/r1/mnt" on another device
    And that root holds the file "run/r1/mnt/data" reading "x"
    And that memory root holds the directory "run/r2/mnt" on another device
    Then the janitor sizes nothing for "run/r1" and "run/r2"
    When the janitor removes "run/r1"
    Then the janitor removal failed
    And the root holds the file "run/r1/mnt/data" reading "x"
    When the janitor removes "run/r2"
    Then the janitor removal failed

  Scenario Outline: <adapter>: a directory that refuses a change of its entries stops a creation, a removal and a rename
    Given a root janitor of the <adapter> over a root holding the file "run/r1/tmp/a" reading "x"
    And that root holds the directory "state/runs"
    And the directory "run/r1/tmp" of that root refuses any change of its entries
    And the directory "state/runs" of that root refuses any change of its entries
    Then the janitor creates "state/runs/r.json" with "one": failed
    And the janitor cannot rename "run/r1/tmp/a" to "run/r1/b"
    And the janitor cannot rename "run/r1" to "state/runs/r1.retired"
    When the janitor removes "run/r1"
    Then the janitor removal failed
    And the root holds the file "run/r1/tmp/a" reading "x"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: given another device than the root's, every operation refuses, and nothing is removed
    Given a root janitor of the <adapter> over a root holding the file "run/r1/a" reading "x"
    And that root holds the directory "state/runs"
    And that root holds an owner FIFO "run/r1/owner" that a process lets go
    Then with another device than the root's, every operation of the janitor refuses "run/r1"
    And the root holds the file "run/r1/a" reading "x"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: below a link to a directory, nothing is read, created, counted or removed through it
    Given a root janitor of the <adapter> over a root holding the file "real/a.json" reading "x"
    And that root holds the directory "real/sub"
    And that root holds a link "state" to the directory "real"
    Then nothing of the janitor goes through the link "state" to "a.json"
    And the root holds the file "real/a.json" reading "x"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: an owner FIFO of another account is unknown
    Given a root janitor of the <adapter> over a root holding the directory "run/r1"
    And that root holds an owner FIFO "run/r1/owner" of another account, that nobody holds
    Then the janitor finds the owner "run/r1/owner" unknown

    Examples:
      | adapter |
      | host    |
      | memory  |
