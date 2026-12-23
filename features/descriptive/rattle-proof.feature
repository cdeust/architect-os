Feature: The decisions of rattle/ are proved in the gate, and a table that is not proved does not pass (journal §430)
  The proof itself takes minutes, on the machine of the job. Here a stand-in for Bazel gives each answer that the script
  has to act on, and curl and GitHub are replaced too: nothing is fetched. A script that let pass a failed proof, a table
  that differs, a checker that accepts a weakened program or a record that a pull request left would fail here.

  Two commits are read, as in the gate. The one that judges, main there, brings the script, what it reads and the
  toolchains that it takes. The one that is judged brings the programs, and nothing that decides on them.

  Two steps run, as in the job. The first has the token of the job, names what is to be proved and asks GitHub, and runs
  nothing of the judged commit. The second has no token, and builds and runs the programs of that commit.

  Scenario: proved programs that print their tables pass, and nothing is left behind
    When the proof runs
    Then it exits 0 and says "rattle: every program proved, every table compared, every weakened set refused"
    And it proved the programs, then one weakened set, with the pinned Rattle and the modules of the lock alone
    And it left no file, and the folder is as it was

  Scenario: by hand, one command proves the programs of the repository it is in
    When the script is run by hand in the repository
    Then it exits 0 and says "rattle: every program proved, every table compared, every weakened set refused"
    And it left no file, and the folder is as it was

  Scenario Outline: the proof is red when <case>
    When the proof runs where <case>
    Then it exits 1, says "<said>" and names no run that proved

    Examples:
      | case                                                      | said                                                                                                 |
      | a proof fails                                             | Checking the theorem of //alpha:alpha failed                                                         |
      | a program prints another table                            | rattle/tables/alpha.tsv is not what rattle/alpha prints                                              |
      | a table has no program                                    | gamma                                                                                                |
      | a program has no table                                    | and its tables are                                                                                   |
      | a weakened set is accepted                                | Rattle did not refuse alpha/src/main.rt                                                              |
      | one program of a weakened set is accepted                 | Rattle did not refuse beta/src/main.rt                                                               |
      | a weakened set is refused at another place                | Rattle did not refuse alpha/src/main.rt                                                              |
      | the build of a weakened set breaks                        | Rattle did not refuse alpha/src/main.rt                                                              |
      | a weakened set no longer applies                          | patch failed: beta/src/main.rt:1                                                                     |
      | a weakened set names no file                              | does not say which files are to be refused                                                           |
      | the compiler is not the pinned one                        | the pinned file changed                                                                              |
      | a pin is empty                                            | bazel.sha256 must be a text that is not empty                                                        |
      | the toolchain is not one of the judge                     | the first toolchain of rattle/pins.json is not one that main has                                     |
      | the toolchain of the judge comes second                   | the first toolchain of rattle/pins.json is not one that main has                                     |
      | the modules are not those of the toolchain                | rattle/MODULE.bazel is not that of the toolchain                                                     |
      | the digests of the modules are not those of the toolchain | rattle/MODULE.bazel.lock is not that of the toolchain                                                |
      | a program does without its proof                          | rattle/alpha/BUILD.bazel must be                                                                     |
      | a program is given an axiom                               | rattle/alpha/BUILD.bazel must be                                                                     |
      | what the programs share does without its proof            | rattle/decision_table/BUILD.bazel must be                                                            |
      | a program claims less than that it prints its table       | rattle/alpha/proofs/Guarantee.antt is not the claim of the toolchain                                 |
      | a program has the claim of another                        | rattle/alpha/proofs/Guarantee.antt is not the claim of the toolchain                                 |
      | a program has no claim                                    | rattle/alpha/proofs/Guarantee.antt is not the claim of the toolchain                                 |
      | nothing checks the claim of a program                     | rattle/alpha/proofs/Lib.antt must begin with                                                         |
      | what printing may do is not that of the toolchain         | rattle/decision_table/specs/Lib.antt is not the claim of the toolchain                               |
      | a weakened set changes a build file                       | changes more than sources: rattle/alpha/src/main.rt rattle/beta/src/main.rt rattle/alpha/BUILD.bazel |
      | a weakened set adds a source                              | changes more than sources                                                                            |
      | a weakened set removes a source                           | changes more than sources                                                                            |
      | a weakened set renames a source                           | changes more than sources                                                                            |
      | a weakened set is a script and no diff                    | No valid patches in input                                                                            |
      | a program has no build file                               | rattle/beta/BUILD.bazel must be                                                                      |
      | a file sets options of Bazel                              | rattle/.bazelrc, of the mode 100644, is not a file                                                   |
      | a file has no place in the folder                         | rattle/alpha/tool.bzl, of the mode 100644, is not a file                                             |
      | a file is beside the crates                               | rattle/BUILD.bazel, of the mode 100644, is not a file                                                |
      | the system is not Linux                                   | not Darwin x86_64                                                                                    |
      | the machine is not x86-64                                 | not Linux aarch64                                                                                    |
      | a table is a link                                         | rattle/tables/alpha.tsv, of the mode 120000, is not a file                                           |
      | an input is a commit of another repository                | rattle/gamma, of the mode 160000, is not a file                                                      |
      | a file is not in the commit                               | ?? rattle/alpha/proofs/New.antt                                                                      |
      | a file is not that of the commit                          | M rattle/alpha/src/main.rt                                                                           |

  Scenario Outline: a commit does not judge itself: a program is not proved, and the commit brings <file>
    Another run has left a record of its files, which such a file would believe.
    When a program is not proved, in a commit that brings <file>
    Then it exits 1, says "Checking the theorem of //alpha:alpha failed" and names no run that proved

    Examples:
      | file                            |
      | another prove.sh                |
      | another record.py               |
      | another reader of the tables    |
      | a table that keeps every record |

  Scenario Outline: the folder of the first parent is empty when that parent <has>
    The resolver compares it with main before a merge: a proof says nothing of decisions that main got since.
    When the proof runs on a commit whose first parent <has>
    Then it gives the folder of the commit, and none for its parent

    Examples:
      | has                |
      | has no such folder |
      | is missing         |

  Scenario: nothing of the working directory is imported
    A pull request could plant a module that names its files as main names others, or that calls any download the pinned one.
    When the proof runs from a directory that has modules named as those it imports
    Then it exits 0 and says "rattle: every program proved"

  Scenario Outline: what a run of main proved is not proved again: <case>
    When the proof runs on GitHub, and <case>
    Then it exits 0 and says "rattle: the run 7 of main has proved these very files"
    And it asked GitHub alone, and gives the name of the record, the commit and that run

    Examples:
      | case                                                  |
      | a push to main left the record                        |
      | the merge chain left the record on main               |
      | a branch and then main left the record                |
      | the proof of main succeeded when it was started again |
      | the artifact of main has expired and its run is there |
      | main had another file beside the inputs               |

  Scenario Outline: everything is proved, and the record is named, when <case>
    Any run can leave an artifact of any name. What a request would say is not asked once the answer is known.
    When the proof runs on GitHub, and <case>
    Then it exits 0 and says "rattle: every program proved"
    And it gives the name of its record, for which it asked GitHub, the commit and no run
    And it asked GitHub for <pages> pages

    Examples:
      | case                                        | pages |
      | there is no record                          | 1     |
      | a branch left the record                    | 2     |
      | the main of a fork left the record          | 2     |
      | a pull request from main left the record    | 3     |
      | another workflow of main left the record    | 3     |
      | the proof of that run failed                | 5     |
      | that run did not prove either               | 5     |
      | that run failed after its proof             | 5     |
      | that run has no job of the proof            | 5     |
      | the proof of that run has not ended         | 5     |
      | that run proved another program             | 5     |
      | that run read a link where a table is       | 5     |
      | that run had another reader of the tables   | 5     |
      | that run had one file less                  | 5     |
      | GitHub gives a part of the tree of that run | 5     |
      | GitHub does not know the run                | 3     |
      | GitHub does not answer                      | 1     |

  Scenario: each file that can change the answer changes the name of the record
    Then the record has another name after a change of each of these:
      | alpha/proofs/Lib.antt                    |
      | proof_record/src/main.rt                 |
      | weakened/rule.patch                      |
      | tables/alpha.tsv                         |
      | pins.json                                |
      | prove.sh                                 |
      | record.py                                |
      | the mode of a file                       |
      | a new file                               |
      | pins.json of the judge                   |
      | prove.sh of the judge                    |
      | record.py of the judge                   |
      | tables/proof_record.tsv of the judge     |
      | .github/claude/decisions.py of the judge |

  Scenario: the committed folder holds a program for each table, and weakened sets that name every program
    Then each program of rattle/ has its table, each table its program, and each program is in three weakened sets
    And each crate that the programs share is in two weakened sets of its own
    And the proof knows every file of the committed folder, its toolchain, its build files and its claims

  Scenario Outline: a copy of the committed pins <fault> is refused
    Then the committed pins of the toolchain have the form that the proof reads
    And a copy of the pins <fault> is refused

    Examples:
      | fault                                      |
      | without a toolchain                        |
      | that fetches over HTTP                     |
      | that names a branch of Rattle              |
      | without the digest of the compiler         |
      | with a short digest                        |
      | without the digest of the lock             |
      | without the digest of what printing may do |
      | with a field that nothing reads            |

  Scenario: the scripts of the CI read every line of the committed tables, by the rule the programs prove
    A fact that costs a request is a function. It is asked only when the facts before it leave more than one answer.
    Then the reader of the tables gives the answer of each line of each table, and asks no fact that changes nothing

  Scenario Outline: the reader of the tables answers nothing by itself: <case>
    Given the table "turn" with the facts "ended" and "days_over", whose lines are <lines>
    Then the reader asked for "<decision>" of <facts> refuses, and says "<said>"

    Examples:
      | case                            | lines          | decision | facts               | said                                    |
      | another decision                | 00 01 10 11    | due      | ended days_over     | probe, due: ended days_over answer      |
      | a fact less                     | 00 01 10 11    | turn     | ended               | probe, turn: ended answer               |
      | a fact more                     | 00 01 10 11    | turn     | ended days_over now | probe, turn: ended days_over now answer |
      | the facts in another order      | 00 01 10 11    | turn     | days_over ended     | probe, turn: days_over ended answer     |
      | a line missing after a function | 00 01 10       | turn     | ended days_over     | probe, turn: ended days_over answer     |
      | a line twice                    | 00 01 10 11 11 | turn     | ended days_over     | probe, turn: ended days_over answer     |
      | no line                         |                | turn     | ended days_over     | probe, turn: ended days_over answer     |

  Scenario: the job of the proof runs that script and nothing else
    Then the workflow "gate-proof.yml" follows the rules of the proof

  Scenario Outline: a copy of the workflow of the proof <fault> is refused
    Then a copy of "gate-proof.yml" <fault> breaks the rules of the proof

    Examples:
      | fault                                                           |
      | that a pull request may leave out of its own judgement          |
      | that does not run for a change of what judges                   |
      | that judges with the files of the judged commit                 |
      | that judges with the files of a branch                          |
      | that names its record by the script of the judged commit        |
      | that proves by the script of the judged commit                  |
      | that gives the token to the programs of the judged commit       |
      | that lets the programs of the judged commit say what was proved |
      | that names a run when the proof failed                          |
      | that reads the judged commit without its parent                 |
      | that keeps the token in the judged repository                   |
      | that does not name the run that proved                          |
      | that takes an input                                             |
      | that names the commit of the event and not the one it proved    |
      | with another permission                                         |
      | that goes on after a failed proof                               |
      | that proves on a condition                                      |
      | that keeps the record of a pull request                         |
      | that runs another command                                       |
      | with a second job                                               |
