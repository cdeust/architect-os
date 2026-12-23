Feature: A merge gives main only decisions that a run proved together (journal §430)
  A gate run proves the decisions of one commit: its branch with main as it was. main moves before the merge, and two
  changes that were each proved can meet there: one of a table, one of what reads it. Neither run proved the two.

  rattle/surface.json lists what decides: the programs, their tables, what reads them and what asks them. The gate signs
  what git says of those paths at the commit it judged. Just before the merge, rattle/surface.py makes that merge with git,
  at the tip of main, and says the same of its result. The merge is made when that is what the gate judged, or what main
  has already; the decision is a table of rattle/, proved like the others.

  The histories are real ones, in a repository of the scenario. The program of the job merge runs on what the script says,
  over a GitHub in memory.

  Scenario Outline: the branch <branch>, main <main>: the merge is <merge>
    When the gate judged a branch that <branch>, and main <main> before its merge
    Then the merge is <merge>
    And git alone made it, no argument has the token, and nothing is left

    Examples: one side changes what decides, or none does
      | branch             | main                             | merge |
      | changes a table    | does nothing                     | made  |
      | changes a table    | changes a document               | made  |
      | changes a document | changes a table                  | made  |
      | changes a document | changes the end of that document | made  |
      | does nothing       | changes a table                  | made  |

    Examples: both sides change what decides, in either order
      | branch                    | main                          | merge                  |
      | changes a table           | changes the reader            | held: no run proved it |
      | changes the reader        | changes a table               | held: no run proved it |
      | changes a table           | changes the end of that table | held: no run proved it |
      | changes a table           | makes the reader a program    | held: no run proved it |
      | changes a table           | adds a reader to the list     | held: no run proved it |
      | adds a reader to the list | changes a table               | held: no run proved it |

    Examples: what the commits of the two sides do not say
      The result is read, and not which files each side touched: main can have the change already, or have taken it back,
      and a file can come among those that decide with a content that main gave it since.
      | branch                            | main                              | merge                  |
      | changes a table                   | changes a table                   | made                   |
      | changes a table                   | changes a table and takes it back | made                   |
      | changes a table and takes it back | changes the reader                | made                   |
      | moves a document among the tables | does nothing                      | made                   |
      | moves a document among the tables | changes a document                | held: no run proved it |

    Examples: the two sides conflict
      | branch          | main                                          | merge              |
      | changes a table | changes that line of the table in another way | held: it conflicts |

  Scenario Outline: nothing is said of main when its list of what decides <list>
    When main has a list of what decides that <list>
    Then what decides is not said, and the step fails on "<words>"

    Examples:
      | list                           | words                                   |
      | is not JSON                    | JSONDecodeError                         |
      | is not a list                  | is not a list of paths in ASCII         |
      | names what is not a path       | is not a list of paths in ASCII         |
      | has a name that is not ASCII   | is not a list of paths in ASCII         |
      | has not the programs           | must have the folder rattle             |
      | is in another order            | paths of the commit in the order of git |
      | names a path that main has not | paths of the commit in the order of git |
      | is empty                       | must have the folder rattle             |
