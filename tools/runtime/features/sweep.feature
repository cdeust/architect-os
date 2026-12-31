Feature: the sweep of a root retires only what the runtime made and recorded (docs/design/orchestration-fable-5-2.md §14)
  At each admission, before the space is measured: a run whose owner FIFO is released is measured, the record of its
  end written and read back, then set aside under its record by one rename and removed; the step state of a retired run,
  what is left of it aside, and its record go once the policy's duration has passed since the recorded end; a cache goes once its duration has passed since its recorded
  creation, when no run is left. What it could not remove is named, by its path. Provenance first, age only selects among what has it. A memory janitor stands for the
  disk; tools/runtime/features/janitor.feature holds its contract with the host's.

  Background:
    Given a memory root janitor over "/mnt/aos" on device 7
    And a retention of 100 seconds for step states and 50 seconds for each cache
    And the sweep clock reads "2026-12-01T10:00:00.000Z"
    And the memory root holds the directory "state/runs"

  Rule: a released run is recorded, then removed; any other run is kept

    Scenario: a run whose owner is released is measured, recorded, then set aside and removed
      Given the memory root holds the run "rended1" with a released owner, the receipt admitted at "2026-12-01T09:00:00.000Z" and the file "tmp/out.log" of "12345"
      When the root is swept
      Then the sweep retired the runs "rended1"
      And the sweep names nothing it could not remove
      And the memory root holds the record "state/runs/rended1.json":
        """
        {"schema":"architect-os-run-end/v1","run":"rended1","admittedAt":"2026-12-01T09:00:00.000Z","endedAt":"2026-12-01T10:00:00.000Z","bytesAtEnd":"46","entriesAtEnd":4}

        """
      And the memory root holds no "run/rended1"
      And the memory root holds no "state/runs/rended1.retired"

    Scenario: a released run whose receipt cannot be read is recorded with no admission instant
      Given the memory root holds the run "rended1" with a released owner, no receipt and the file "tmp/out.log" of "1"
      When the root is swept
      Then the sweep retired the runs "rended1"
      And the record "state/runs/rended1.json" names the admission instant null, 1 byte and 3 entries

    Scenario: a receipt whose admission instant is not a text gives the record no admission instant
      Given the memory root holds the run "rended1" with a released owner, the receipt admitted at 5 and the file "tmp/out.log" of "1"
      When the root is swept
      Then the sweep retired the runs "rended1"
      And the record "state/runs/rended1.json" names the admission instant null, 17 bytes and 4 entries

    Scenario Outline: a run whose owner is <owner> is kept, and no record is written
      Given the memory root holds the run "rkept01", its owner: <owner>
      When the root is swept
      Then the sweep retired no run
      And the sweep names nothing it could not remove
      And the memory root still holds "run/rkept01"
      And the memory root holds no "state/runs/rkept01.json"

      Examples:
        | owner                         |
        | a held owner                  |
        | no owner                      |
        | an owner of another account   |
        | an owner that is a file       |
        | an owner that is a link       |

    Scenario Outline: an entry of run/ named <name> is not a run: kept whatever it holds
      Given the memory root holds the run "<name>", its owner: a released owner
      When the root is swept
      Then the sweep retired no run
      And the memory root still holds "run/<name>"

      Examples:
        | name     |
        | r12345   |
        | r1234567 |
        | x123456  |
        | r12-456  |
        | xrended1 |

    Scenario: a released run holding a directory of another device is neither recorded nor removed
      Given the memory root holds the run "rmount1", its owner: a released owner
      And the memory root holds "run/rmount1/tmp/mnt" as a directory on device 9
      When the root is swept
      Then the sweep retired no run
      And the sweep names, as not removed: run/rmount1
      And the memory root still holds "run/rmount1/owner"
      And the memory root holds no "state/runs/rmount1.json"

    Scenario: a whole record an interrupted sweep wrote is kept as it was, and the run is removed
      Given the memory root holds the run "rended1", its owner: a released owner
      And the memory root holds the record of the end of "rended1" at "2026-12-01T09:59:00.000Z"
      When the root is swept
      Then the sweep retired the runs "rended1"
      And the memory root file "state/runs/rended1.json" reads "{\"schema\":\"architect-os-run-end/v1\",\"run\":\"rended1\",\"endedAt\":\"2026-12-01T09:59:00.000Z\"}"

    Scenario: a record an interrupted sweep left half written goes, and the run stays for the next sweep
      Given the memory root holds the run "rended1", its owner: a released owner
      And the memory root holds the file "state/runs/rended1.json" reading "{\"schema\":\"architect-os-run-end/v1\",\"run\":\"ren"
      When the root is swept
      Then the sweep retired no run
      And the sweep names nothing it could not remove
      And the memory root still holds "run/rended1/owner"
      And the memory root holds no "state/runs/rended1.json"

    Scenario: a record that cannot be written keeps the run
      Given the memory root holds the run "rended1", its owner: a released owner
      And the memory root directory "state/runs" of another account refuses any change of its entries
      When the root is swept
      Then the sweep retired no run
      And the memory root still holds "run/rended1/owner"

    Scenario: a released run is kept while its records directory is missing, for an admission that makes it
      Given the memory root holds the run "rended1", its owner: a released owner
      And the records directory "state/runs" is missing
      When the root is swept
      Then the sweep retired no run
      And the sweep names nothing it could not remove
      And the memory root still holds "run/rended1/owner"

    # expected because: only the operator can remove what a guest left, or the guest itself; the session said how beforehand, and the run stays where that program looks for it
    Scenario: a released run that keeps the programs of its sessions is named with each of them, and nothing in it is touched
      Given the memory root holds the run "rended1" with a released owner and the file "tmp/copy/a" of "1"
      And the memory root directory "run/rended1/tmp/copy" is open to every account
      And the memory root holds the file "run/rended1/removal/one.sh" reading "x"
      And the memory root holds the file "run/rended1/removal/two.sh" reading "x"
      When the root is swept
      Then the sweep retired no run
      And the sweep names "run/rended1" with its removal programs "one.sh two.sh"
      And the memory root still holds "run/rended1/tmp/copy/a"
      And the memory root directory "run/rended1/tmp/copy" is still open to every account
      And the memory root holds no "state/runs/rended1.json"

    Scenario: a released run whose sessions took their programs away is retired like any other
      Given the memory root holds the run "rended1" with a released owner and the file "tmp/out.log" of "1"
      And the memory root holds the directory "run/rended1/removal"
      When the root is swept
      Then the sweep retired the runs "rended1"
      And the sweep names nothing it could not remove

    Scenario: a run still held keeps the programs of its sessions to itself
      Given the memory root holds the run "rlive01", its owner: a held owner
      And the memory root holds the file "run/rlive01/removal/one.sh" reading "x"
      When the root is swept
      Then the sweep names "run/rlive01" with its removal programs ""

    # expected because: what is in a directory of another account cannot be known, so the run is neither measured nor moved
    Scenario: a released run that holds a directory of another account stays whole in run/, and is named
      Given the memory root holds the run "rended1" with a released owner and the file "tmp/guest/a" of "1"
      And the memory root directory "run/rended1/tmp/guest" of another account refuses any change of its entries
      When the root is swept
      Then the sweep retired no run
      And the sweep names, as not removed: run/rended1
      And the memory root still holds "run/rended1/tmp/guest/a"
      And the memory root holds no "state/runs/rended1.json"

    Scenario: a released run whose removal stops is left aside under its record, out of run/
      Given the memory root holds the run "rended1" with a released owner and the file "tmp/out.log" of "1"
      And the memory root holds the file "run/rended1/tmp/out.log" on device 9
      When the root is swept
      Then the sweep retired no run
      And the sweep names, as not removed: state/runs/rended1.retired
      And the memory root holds no "run/rended1"
      And the memory root still holds "state/runs/rended1.retired/tmp/out.log"
      And the memory root still holds "state/runs/rended1.json"

    # expected because: a session killed before its cleanup leaves the private copy it sealed, and the account that sealed it can open it
    Scenario: a released run holding directories the account sealed is removed whole
      Given the memory root holds the run "rended1" with a released owner and the file "tmp/kit/tool" of "1"
      And the memory root directory "run/rended1/tmp/kit" is sealed by the account
      When the root is swept
      Then the sweep retired the runs "rended1"
      And the sweep names nothing it could not remove
      And the memory root holds no "state/runs/rended1.retired"

    # expected because: two admissions may retire the same run at once: the one that finds it gone has nothing to say
    Scenario: a run another admission takes while this one measures it is not named
      Given the memory root holds the run "rended1", its owner: a released owner
      And another admission takes the run "rended1" while this one measures it
      When the root is swept
      Then the sweep retired no run
      And the sweep names nothing it could not remove

    Scenario: a released run that cannot be set aside stays in run/
      Given the memory root holds the run "rended1", its owner: a released owner
      And the memory root directory "run" of another account refuses any change of its entries
      When the root is swept
      Then the sweep retired no run
      And the sweep names, as not removed: run/rended1
      And the memory root still holds "run/rended1/owner"

    Scenario: a root replaced since the admission found it is not touched
      Given the memory root holds the run "rended1", its owner: a released owner
      And the memory root is replaced by another directory
      When the root is swept
      Then the sweep retired no run
      And the memory root still holds "run/rended1/owner"

  Rule: the step state of a retired run, and the record of its end, go once the duration has passed since the recorded end

    Scenario Outline: a record of end at <ended> with the clock at "2026-12-01T10:00:00.000Z" and 100 seconds: <outcome>
      Given the memory root holds the record of the end of "rended1" at "<ended>"
      And the memory root holds the file "state/steps/rended1/demo/brief.md" reading "x"
      When the root is swept
      Then the sweep retired the step states "<retired>"

      Examples:
        | ended                    | outcome         | retired |
        | 2026-12-01T09:58:19.999Z | both go         | rended1 |
        | 2026-12-01T09:58:20.000Z | both stay       |         |
        | 2026-12-01T09:59:00.000Z | both stay       |         |

    Scenario: an expired record removes the step state, what was left aside of the run, then the record
      Given the memory root holds the record of the end of "rended1" at "2026-11-01T00:00:00.000Z"
      And the memory root holds the file "state/steps/rended1/demo/brief.md" reading "x"
      And the memory root holds the file "state/runs/rended1.retired/tmp/out.log" reading "x"
      And the memory root holds the file "state/steps/rended1/demo/pass.commit.json" reading "proof"
      When the root is swept
      Then the sweep retired the step states "rended1"
      And the sweep names nothing it could not remove
      And the memory root holds no "state/steps/rended1"
      And the memory root holds no "state/runs/rended1.retired"
      And the memory root holds no "state/runs/rended1.json"

    Scenario: what was left aside of a run that still refuses to go keeps its record, for the next sweep
      Given the memory root holds the record of the end of "rended1" at "2026-11-01T00:00:00.000Z"
      And the memory root holds the file "state/runs/rended1.retired/tmp/out.log" reading "x"
      And the memory root directory "state/runs/rended1.retired/tmp" of another account refuses any change of its entries
      When the root is swept
      Then the sweep retired the step states ""
      And the sweep names, as not removed: state/runs/rended1.retired
      And the memory root still holds "state/runs/rended1.json"

    Scenario: an expired record without step state goes alone
      Given the memory root holds the record of the end of "rended1" at "2026-11-01T00:00:00.000Z"
      When the root is swept
      Then the sweep retired the step states "rended1"

    Scenario: a step state that refuses to go keeps its record, for the next sweep
      Given the memory root holds the record of the end of "rended1" at "2026-11-01T00:00:00.000Z"
      And the memory root holds the file "state/steps/rended1/demo/brief.md" reading "x"
      And the memory root directory "state/steps/rended1/demo" of another account refuses any change of its entries
      When the root is swept
      Then the sweep retired the step states ""
      And the sweep names, as not removed: state/steps/rended1
      And the memory root still holds "state/runs/rended1.json"

    Scenario Outline: the record "<file>" reading <text> designates nothing: its step state stays
      Given the memory root holds the file "state/runs/<file>" reading the line: <text>
      And the memory root holds the file "state/steps/rended1/demo/brief.md" reading "x"
      When the root is swept
      Then the sweep retired the step states ""
      And the memory root still holds "state/steps/rended1"

      Examples:
        | file          | text                                                                              |
        | rended1.json  | not json                                                                          |
        | rended1.json  | {"schema":"architect-os-cache/v1","endedAt":"2026-11-01T00:00:00.000Z"}           |
        | rended1.json  | {"schema":"architect-os-run-end/v1","endedAt":1}                                  |
        | rended1.json  | {"schema":"architect-os-run-end/v1","endedAt":"2026-11-01"}                       |
        | rended1.json  | {"schema":"architect-os-run-end/v1"}                                              |
        | rended1.txt   | {"schema":"architect-os-run-end/v1","endedAt":"2026-11-01T00:00:00.000Z"}         |
        | rshort.json   | {"schema":"architect-os-run-end/v1","endedAt":"2026-11-01T00:00:00.000Z"}         |

  Rule: a cache goes once its duration has passed since its recorded creation, and only when no run is left

    Scenario: an expired cache, with no run left, is set aside, removed, and its record goes
      Given the memory root holds the cache "npm" recorded as created at "2026-11-01T00:00:00.000Z"
      When the root is swept
      Then the sweep retired the caches "npm"
      And the sweep names nothing it could not remove
      And the memory root holds no "cache/npm"
      And the memory root holds no "state/caches/npm.json"
      And the memory root holds no "state/caches/npm.retired"

    Scenario Outline: a cache created at <created>, with the clock at "2026-12-01T10:00:00.000Z" and 50 seconds: <outcome>
      Given the memory root holds the cache "node" recorded as created at "<created>"
      When the root is swept
      Then the sweep retired the caches "<retired>"

      Examples:
        | created                  | outcome | retired |
        | 2026-12-01T09:59:09.999Z | it goes | node    |
        | 2026-12-01T09:59:10.000Z | it stays|         |

    Scenario: an expired cache stays while a run is left under run/
      Given the memory root holds the cache "npm" recorded as created at "2026-11-01T00:00:00.000Z"
      And the memory root holds the run "rlive01", its owner: a held owner
      When the root is swept
      Then the sweep retired the caches ""
      And the memory root still holds "cache/npm"

    Scenario: a cache with no record of its creation stays, whatever its age
      Given the memory root holds the directory "cache/xdg"
      When the root is swept
      Then the sweep retired the caches ""
      And the memory root still holds "cache/xdg"

    Scenario: a cache an interrupted sweep set aside is removed first
      Given the memory root holds the file "state/caches/npm.retired/content" reading "x"
      When the root is swept
      Then the memory root holds no "state/caches/npm.retired"

    Scenario: a cache set aside that refuses to go keeps the cache in place
      Given the memory root holds the cache "npm" recorded as created at "2026-11-01T00:00:00.000Z"
      And the memory root holds the file "state/caches/npm.retired/content" reading "x"
      And the memory root directory "state/caches/npm.retired" of another account refuses any change of its entries
      When the root is swept
      Then the sweep retired the caches ""
      And the sweep names, as not removed: state/caches/npm.retired
      And the memory root still holds "cache/npm"

    Scenario: a cache whose removal fails once set aside is not reported, and its record stays
      Given the memory root holds the cache "npm" recorded as created at "2026-11-01T00:00:00.000Z"
      And the memory root holds the file "cache/npm/content" reading "x"
      And the memory root directory "cache/npm" of another account refuses any change of its entries
      When the root is swept
      Then the sweep retired the caches ""
      And the sweep names, as not removed: state/caches/npm.retired
      And the memory root still holds "state/caches/npm.json"

    Scenario: the caches absent before the admission makes them are recorded with the instant of the clock
      Given the memory root holds the directory "cache/npm"
      And the memory root holds the directory "state/caches"
      When the caches absent from the root are recorded as made
      Then the absent caches were "xdg node"
      And the memory root file "state/caches/xdg.json" reads "{\"schema\":\"architect-os-cache/v1\",\"cache\":\"xdg\",\"createdAt\":\"2026-12-01T10:00:00.000Z\"}\n"
      And the memory root holds no "state/caches/npm.json"

    Scenario: a stale record of a cache made again is replaced by the record of the new creation
      Given the memory root holds the file "state/caches/node.json" reading "stale"
      When the caches absent from the root are recorded as made
      Then the memory root file "state/caches/node.json" reads "{\"schema\":\"architect-os-cache/v1\",\"cache\":\"node\",\"createdAt\":\"2026-12-01T10:00:00.000Z\"}\n"
