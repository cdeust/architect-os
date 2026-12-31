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
    And the janitor reads nothing of "run/r1/owner", nor of "run/r1/lnk/r1/file" and "run/r1"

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

  Scenario Outline: <adapter>: a regular file is read whole, whatever its size; a link or an absent one reads nothing
    Given a root janitor of the <adapter> over a root holding the file "state/r.json" reading "12345"
    And that root holds a link "state/l.json" to the file "state/r.json"
    Then the janitor reads "state/r.json" as "12345"
    And the janitor reads nothing of "state/l.json", nor of "state/gone.json" and "state"
    And the janitor reads whole a file of 300000 bytes it created at "state/long.json"

    Examples:
      | adapter |
      | host    |
      | memory  |

  Scenario Outline: <adapter>: a file is created once; a second creation finds it; a missing directory fails
    Given a root janitor of the <adapter> over a root holding the directory "state/runs"
    Then the janitor creates "state/runs/r.json" with "one": made
    And the janitor creates "state/runs/r.json" with "two": exists
    And the janitor creates "state/none/r.json" with "one": failed
    And the janitor reads "state/runs/r.json" as "one"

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

  Scenario Outline: <adapter>: a directory that refuses a change of its entries stops a creation and a rename
    Given a root janitor of the <adapter> over a root holding the file "run/r1/tmp/a" reading "x"
    And that root holds the directory "state/runs"
    And the directory "run/r1/tmp" of that root refuses any change of its entries
    And the directory "state/runs" of that root refuses any change of its entries
    Then the janitor creates "state/runs/r.json" with "one": failed
    And the janitor cannot rename "run/r1/tmp/a" to "run/r1/b"
    And the janitor cannot rename "run/r1" to "state/runs/r1.retired"
    And the root holds the file "run/r1/tmp/a" reading "x"

    Examples:
      | adapter |
      | host    |
      | memory  |

  # expected because: a session seals its private copy (directories of mode 0555); once its run is over, the account that
  # sealed them removes them, one inside another, and nothing outside the path asked for loses its seal
  Scenario Outline: <adapter>: the directories the account sealed itself are removed whole, once renamed too
    Given a root janitor of the <adapter> over a root holding the file "run/r1/tmp/kit/bin/tool" reading "x"
    And that root holds the directory "run/r1/tmp/empty"
    And that root holds the file "keep/k" reading "kept"
    And that root holds a link "run/r1/tmp/kit/to-keep" to the directory "keep"
    And that root holds the directory "state/runs"
    And the directory "run/r1/tmp/kit/bin" of that root refuses any change of its entries
    And the directory "run/r1/tmp/kit" of that root refuses any change of its entries
    And the directory "run/r1/tmp/empty" of that root refuses any change of its entries
    And the directory "keep" of that root refuses any change of its entries
    Then the janitor renames "run/r1" to "state/runs/r1.retired"
    When the janitor removes "state/runs/r1.retired"
    Then the janitor removal succeeded
    And the root holds nothing at "state/runs/r1.retired"
    And the root holds the file "keep/k" reading "kept"
    And the janitor cannot rename "keep/k" to "k"

    Examples:
      | adapter |
      | host    |
      | memory  |

  # expected because: the guest of a session that ended may live on; nothing it can still change is ever listed
  Scenario Outline: <adapter>: a tree is shut to every other account as it is measured, and what a link leads to is not
    Given a root janitor of the <adapter> over a root holding the file "run/r1/tmp/copy/a" reading "x"
    And that root holds the directory "keep"
    And that root holds a link "run/r1/tmp/copy/to-keep" to the directory "keep"
    And the directory "run/r1/tmp/copy" of that root is open to every account
    And the directory "keep" of that root is open to every account
    Then the janitor sizes "run/r1" at 1 bytes in 4 entries
    And the directory "run/r1/tmp/copy" of that root is open to its account alone
    And the directory "keep" of that root is still open to every account

    Examples:
      | adapter |
      | host    |
      | memory  |

  # expected because: a directory of another account cannot be shut, so its guest could turn a walk elsewhere at any time
  Scenario Outline: <adapter>: a directory of another account is never listed, <access>: it stops the size and the removal
    Given a root janitor of the <adapter> over a root holding the file "tmp/guest/a" reading "x"
    And the directory "tmp/guest" of that root, of another account, <access>
    Then the janitor sizes nothing for "tmp/guest" and "gone"
    When the janitor removes "tmp/guest"
    Then the janitor removal failed
    And the root holds the file "tmp/guest/a" reading "x"

    Examples:
      | adapter | access                             |
      | host    | is open to every account           |
      | memory  | is open to every account           |
      | host    | refuses any change of its entries  |
      | memory  | refuses any change of its entries  |

  Scenario Outline: <adapter>: an empty directory of another account is removed without being listed
    Given a root janitor of the <adapter> over a root holding the directory "tmp/guest"
    And the directory "tmp/guest" of that root, of another account, refuses any change of its entries
    When the janitor removes "tmp/guest"
    Then the janitor removal succeeded
    And the root holds nothing at "tmp/guest"

    Examples:
      | adapter |
      | host    |
      | memory  |

  # expected because: until the mode of a directory changes, its guest may still add to it: what was listed before is stale
  Scenario Outline: host: what is added to a directory just before it is shut is <seen>
    Given a root janitor of the host over a root holding the file "run/r1/tmp/a" reading "x"
    And the directory "run/r1/tmp" of that root is open to every account
    And another account adds "late" to the directory "run/r1/tmp" of that root just before its mode changes
    Then <outcome>

    Examples:
      | seen    | outcome                                             |
      | counted | the janitor sizes "run/r1" at 2 bytes in 3 entries  |
      | removed | the janitor removes "run/r1" whole                  |

  # expected because: a container left behind can still rename what the guest could write, and another session's copy is
  # sealed by the same account: the directory listed is the one judged, whatever its path leads to by then
  Scenario: host: a directory that a link brings under the path of the one judged is neither listed nor changed
    Given a root janitor of the host over a root holding the file "run/r1/tmp/kit/tool" reading "x"
    And that root holds the file "live/kit/tool" reading "kept"
    And the directory "live/kit" of that root refuses any change of its entries
    And the directory "run/r1/tmp" of that root becomes a link to "live" just before the janitor opens "run/r1/tmp/kit"
    Then the janitor sizes nothing for "run/r1" and "gone"
    And the directory "live/kit" of that root still has its seal
    When that exchange is undone, and the janitor removes "run/r1"
    Then the janitor removal failed
    And the directory "live/kit" of that root still has its seal
    And the root holds the file "live/kit/tool" reading "kept"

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
