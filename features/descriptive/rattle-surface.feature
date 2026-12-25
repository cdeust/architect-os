Feature: A merge gives main only decisions that a run proved together (journal §430)
  A gate run proves the decisions of one commit: its branch with main as it was. main moves before the merge, and two
  changes that were each proved can meet there: one of a table, one of what reads it. Neither run proved the two.

  rattle/surface.json lists what decides: the programs, their tables, what reads them and what asks them. The gate signs
  what git says of those paths at the commit it judged. Just before the merge, rattle/surface.py makes that merge with git,
  at the tip of main, and says the same of its result. The merge is made when that is what the gate judged, or what main
  has already; the decision is a table of rattle/, proved like the others. The script names the commit of main that it
  read: what it says holds while main has that commit (journal §445).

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
      | changes a table    | adds a file whose name is no text | made  |

    Examples: both sides change what decides, in either order
      | branch                    | main                          | merge                  |
      | changes a table           | changes the reader            | held: no run proved it |
      | changes the reader        | changes a table               | held: no run proved it |
      | changes a table           | changes the end of that table | held: no run proved it |
      | changes a table           | makes the reader a program    | held: no run proved it |
      | changes a table           | adds a reader to the list     | held: no run proved it |
      | adds a reader to the list | changes a table               | held: no run proved it |

    Examples: the list of the merge names a file that the merge has not
      Each side is sound, and what git makes of the two is not. The next gate run of the branch refuses it.
      | branch                 | main                          | merge                  |
      | takes the document away | adds the document to the list | held: no run proved it |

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

  Scenario: the step says what the list of the merge names and the merge has not
    When the gate judged a branch that takes the document away, and main adds the document to the list before its merge
    Then the step says "the merge: rattle/surface.json must have the folder rattle, and be paths of the commit in the order of git: ['docs/guide.md', 'rattle', 'reader.py']", and gives the merge a surface that no commit has

  Scenario Outline: the branch <branch>, another merge <meanwhile> while this one waits its turn: it is <merge>
    A run takes its files from main when it starts, and its merge can wait for others. When one of them changed what decides,
    nothing that this run decided is taken, though the branch was judged with that change or brings none of it: a new run
    decides, with the files that main has now. Any other change leaves its decision as it was. The list itself decides: a
    commit that changes it is a change of what decides, whatever the files it names have.
    When the gate judged a branch that <branch>, and main <main> before its run, then <meanwhile> while it waited
    Then the merge is <merge>
    And git alone made it, no argument has the token, and nothing is left

    Examples:
      | branch             | main               | meanwhile                                     | merge              |
      | changes a document | does nothing       | changes a table                               | decided again      |
      | changes a document | does nothing       | changes the reader                            | decided again      |
      | changes a document | does nothing       | makes the reader a program                    | decided again      |
      | changes a document | does nothing       | adds a reader to the list                     | decided again      |
      | changes a table    | does nothing       | changes a table                               | decided again      |
      | changes a table    | does nothing       | changes the reader                            | decided again      |
      | changes a document | changes the reader | changes a table                               | decided again      |
      | changes a document | does nothing       | changes the end of that document              | made               |
      | changes a table    | does nothing       | changes a document                            | made               |
      | changes a document | changes a table    | does nothing                                  | made               |
      | changes a document | does nothing       | changes a table and takes it back             | made               |
      | changes a table    | does nothing       | changes that line of the table in another way | held: it conflicts |

  Scenario Outline: nothing is said of main when its list of what decides <list>
    When main has a list of what decides that <list>
    Then what decides is not said, and the step fails on "<words>"

    Examples:
      | list                            | words                                   |
      | is not JSON                     | JSONDecodeError                         |
      | is not a list                   | is not a list of paths in ASCII         |
      | names what is not a path        | is not a list of paths in ASCII         |
      | has a name that is not ASCII    | is not a list of paths in ASCII         |
      | has not the programs            | must have the folder rattle             |
      | is in another order             | paths of the commit in the order of git |
      | names a path that main has not  | paths of the commit in the order of git |
      | has a name written as an option | paths of the commit in the order of git |
      | is empty                        | must have the folder rattle             |
      | names what git takes for a path of no commit | paths of the commit in the order of git |
      | is a folder                     | the commit has no file rattle/surface.json |
      | is not there                    | the commit has no file rattle/surface.json |
