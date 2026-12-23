Feature: The decisions of rattle/ are proved in the gate, and a table that is not proved does not pass (journal §430)
  The proof itself takes minutes, on the machine of the job. Here a stand-in for Bazel gives each answer that the script
  has to act on, and git, curl and GitHub are replaced too: nothing is fetched. A script that let pass a failed proof, a
  table that differs, a checker that accepts a weakened program or a record that a pull request left would fail here.

  Scenario: proved programs that print their tables pass, and nothing is left behind
    When the proof runs
    Then it exits 0 and says "rattle: every program proved, every table compared, every weakened set refused"
    And it proved the programs, then one weakened set, with the pinned Rattle and the modules of the lock alone
    And it left no file, and the folder is as it was

  Scenario Outline: the proof is red when <case>
    When the proof runs where <case>
    Then it exits 1, says "<said>" and leaves no record

    Examples:
      | case                                       | said                                                    |
      | a proof fails                              | Checking the theorem of //alpha:alpha failed            |
      | a program prints another table             | rattle/tables/alpha.tsv is not what rattle/alpha prints |
      | a table has no program                     | gamma                                                   |
      | a program has no table                     | and its tables are                                      |
      | a weakened set is accepted                 | Rattle did not refuse alpha/src/main.rt                 |
      | one program of a weakened set is accepted  | Rattle did not refuse beta/src/main.rt                  |
      | a weakened set is refused at another place | Rattle did not refuse alpha/src/main.rt                 |
      | the build of a weakened set breaks         | Rattle did not refuse alpha/src/main.rt                 |
      | a weakened set no longer applies           | hunk FAILED                                             |
      | a weakened set names no file               | does not say which files are to be refused              |
      | the compiler is not the pinned one         | the pinned file changed                                 |
      | a pin is empty                             | bazel.sha256 must be a text that is not empty           |
      | the system is not Linux                    | not Darwin x86_64                                       |
      | the machine is not x86-64                  | not Linux aarch64                                       |

  Scenario Outline: what a run on main proved is not proved again: the run was started by <event>
    When the proof runs on GitHub where a branch and then main, by "<event>", left the record
    Then it exits 0 and says "rattle: a run on main has proved these very files"
    And it asked GitHub alone, and leaves no record

    Examples:
      | event             |
      | push              |
      | workflow_dispatch |

  Scenario Outline: everything is proved, and the record is written, when <case>
    When the proof runs on GitHub where <case>
    Then it exits 0 and says "rattle: every program proved"
    And it leaves the record of the files it proved

    Examples:
      | case                                     |
      | there is no record                       |
      | a branch left the record                 |
      | the main of a fork left the record       |
      | a pull request from main left the record |
      | the record has expired                   |
      | GitHub does not know the run             |
      | GitHub does not answer                   |

  Scenario: each file that can change the answer changes the name of the record
    Then the record has another name after a change of each of these:
      | alpha/proofs/Lib.antt |
      | alpha/src/main.rt     |
      | weakened/rule.patch   |
      | tables/alpha.tsv      |
      | pins.json             |
      | prove.sh              |
      | a new file            |

  Scenario: the committed folder holds a program for each table, and weakened sets that name every program
    Then each program of rattle/ has its table, each table its program, and each program is in three weakened sets
    And each crate that the programs share is in two weakened sets of its own

  Scenario: the job of the proof runs that script and nothing else
    Then the workflow "gate-proof.yml" follows the rules of the proof

  Scenario Outline: a copy of the workflow of the proof <fault> is refused
    Then a copy of "gate-proof.yml" <fault> breaks the rules of the proof

    Examples:
      | fault                                                   |
      | that a pull request may leave out of its own judgement  |
      | that takes an input                                     |
      | with another permission                                 |
      | that goes on after a failed proof                       |
      | that proves on a condition                              |
      | that keeps the record of a pull request                 |
      | that runs another command                               |
      | with a second job                                       |
