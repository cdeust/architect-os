Feature: The journal of a pass, one contract for its two adapters

  The port PassJournal (packages/sandbox/src/paused-pass.ts) keeps what a pass finished until it is published, and the
  pause from which the same pass is taken up. Each scenario runs on the adapter in memory and on the adapter of the
  files (docs/design/journal/427.md).

  Scenario Outline: a pass that never waited has nothing to take up (<adapter>)
    Given the pass journals "<adapter>"
    When the journal of "demo" is opened for the identity "one"
    Then it has no earlier pause, and holds no effect "build"

    Examples:
      | adapter   |
      | in memory |
      | files     |

  Scenario Outline: the pass that waited is taken up with its pause and its effects (<adapter>)
    Given the pass journals "<adapter>"
    When the journal of "demo" is opened for the identity "one"
    And it keeps the effect "build" as "first"
    And it keeps the effect "build" as "second"
    And it keeps the effect "scout.a" as "found"
    And it waits with the work "a" and 1 cut session
    And the journal of "demo" is opened for the identity "one" and the work "a"
    Then its earlier pause has the work "a" and 1 cut session
    And it holds the effect "build" as "second"
    And it holds the effect "scout.a" as "found"

    Examples:
      | adapter   |
      | in memory |
      | files     |

  Scenario Outline: a pass that waits twice is taken up from its last pause, with every effect (<adapter>)
    Given the pass journals "<adapter>"
    When the journal of "demo" is opened for the identity "one"
    And it keeps the effect "build" as "first"
    And it waits with no work and 0 cut session
    And the journal of "demo" is opened for the identity "one"
    And it keeps the effect "review.a" as "read"
    And it waits with the work "b" and 1 cut session
    And the journal of "demo" is opened for the identity "one" and the work "b"
    Then its earlier pause has the work "b" and 1 cut session
    And it holds the effect "build" as "first"
    And it holds the effect "review.a" as "read"

    Examples:
      | adapter   |
      | in memory |
      | files     |

  Scenario Outline: another <what> takes nothing up (<adapter>)
    Given the pass journals "<adapter>"
    When the journal of "demo" is opened for the identity "one"
    And it keeps the effect "build" as "first"
    And it waits with the work "a" and 0 cut session
    And the journal of "<step>" is opened for the identity "<identity>" and the work "<work>"
    Then it has no earlier pause, and holds no effect "build"

    Examples:
      | what     | step  | identity | work | adapter   |
      | step     | other | one      | a    | in memory |
      | step     | other | one      | a    | files     |
      | identity | demo  | two      | a    | in memory |
      | identity | demo  | two      | a    | files     |
      | work     | demo  | one      | b    | in memory |
      | work     | demo  | one      | b    | files     |

  Scenario Outline: a pass published leaves nothing to take up (<adapter>)
    Given the pass journals "<adapter>"
    When the journal of "demo" is opened for the identity "one"
    And it keeps the effect "build" as "first"
    And it waits with no work and 0 cut session
    And the journal of "demo" is opened for the identity "one"
    And it is closed
    And the journal of "demo" is opened for the identity "one"
    Then it has no earlier pause, and holds no effect "build"

    Examples:
      | adapter   |
      | in memory |
      | files     |

  Scenario Outline: a launch that ended without a word leaves the pause it had taken up (<adapter>)
    Given the pass journals "<adapter>"
    When the journal of "demo" is opened for the identity "one"
    And it keeps the effect "build" as "first"
    And it waits with the work "a" and 1 cut session
    And the journal of "demo" is opened for the identity "one" and the work "a"
    And it keeps the effect "review.a" as "read"
    And the journal of "demo" is opened for the identity "one" and the work "a"
    Then its earlier pause has the work "a" and 1 cut session
    And it holds the effect "build" as "first"

    Examples:
      | adapter   |
      | in memory |
      | files     |

  Rule: the files are private, whole, and read again only as they were written

    Scenario: the files of the journal are of the account alone, under names that say what they hold
      Given the pass journals "files"
      And a process whose umask hides nothing
      When the journal of "demo" is opened for the identity "one"
      And it keeps the effect "scout.a" as "found"
      And it waits with no work and 0 cut session
      Then the journal folder of the run 1 is private and holds "effect.scout.a.json pause.json"

    Scenario: a launcher that moves the pass to another machine reads its pause in the state of its run
      Given the pass journals "files"
      When the journal of "demo" is opened for the identity "one"
      And it keeps the effect "build" as "first"
      Then the state of the run 1 waits for nothing
      When it waits with the work "a" and 1 cut session
      Then the state of the run 1 waits with the work "a" and 1 cut session
      When the file "pause.json" of the run 1 is cut in its middle
      Then the state of the run 1 waits for nothing

    Scenario Outline: a pause whose work is <work> is of another form
      Given the pass journals "files"
      When the journal of "demo" is opened for the identity "one"
      And it waits with the work "a" and 0 cut session
      Then the state of the run 1 waits with the work "a" and 0 cut session
      When the pause of the run 1 names <work>
      Then the state of the run 1 waits for nothing

      Examples:
        | work                            |
        | a commit after another word     |
        | a commit before another word    |

    Scenario: a pause published or taken over leaves no file behind
      Given the pass journals "files"
      When the journal of "demo" is opened for the identity "one"
      And it keeps the effect "build" as "first"
      And it waits with no work and 0 cut session
      And the journal of "demo" is opened for the identity "one"
      And it waits with no work and 1 cut session
      Then the run 1 has no journal folder
      When the journal of "demo" is opened for the identity "one"
      And it is closed
      Then the run 2 has no journal folder
      And the run 3 has no journal folder

    Scenario: a stop between two pauses leaves both, and the last one is taken up
      Given the pass journals "files"
      When the journal of "demo" is opened for the identity "one"
      And it waits with no work and 0 cut session
      And the files of the run 1 are copied to the run 7, with 2 cut sessions
      And the journal of "demo" is opened for the identity "one"
      Then its earlier pause has no work and 2 cut sessions

    Scenario Outline: a file <broken> is not taken up
      Given the pass journals "files"
      When the journal of "demo" is opened for the identity "one"
      And it keeps the effect "build" as "first"
      And it keeps the effect "scout.a" as "found"
      And it waits with no work and 0 cut session
      And the file "<file>" of the run 1 is <broken>
      And the journal of "demo" is opened for the identity "one"
      Then <then>

      Examples:
        | file              | broken                 | then                                                      |
        | pause.json        | cut in its middle      | it has no earlier pause, and holds no effect "build"      |
        | pause.json        | open to other accounts | it has no earlier pause, and holds no effect "build"      |
        | pause.json        | of another form        | it has no earlier pause, and holds no effect "build"      |
        | effect.build.json | cut in its middle      | it has an earlier pause, and holds only "scout.a"         |
        | effect.build.json | open to other accounts | it has an earlier pause, and holds only "scout.a"         |
        | effect.build.json | of another form        | it has an earlier pause, and holds only "scout.a"         |

  Rule: an effect is played once for what it is given

    Scenario Outline: an effect asked again with <what> is <played>
      Given the pass journals "in memory"
      When the effect "build" is asked with the input "a" and gives "<value>"
      And it is asked again with <what>
      Then it was played <times>

      Examples:
        | what                        | value                                    | played       | times |
        | the same input              | done                                     | not played   | 1 time   |
        | another input               | done                                     | played again | 2 times  |
        | a form that no longer fits  | done                                     | played again | 2 times  |
        | the same input              | {credential}                             | played again | 2 times  |

    Scenario: the key of a model named "__proto__" survives the journal
      Given the pass journals "files"
      When an effect gives the costs of the models "__proto__" and "a", and its pass is taken up
      Then the effect has the same costs, and was played 1 time

  Rule: a pass is what it starts from and what it is given

    Scenario Outline: two passes that differ by <what> are not the same
      Then the identity of a pass changes with <what>

      Examples:
        | what             |
        | its step         |
        | its commit       |
        | its tree         |
        | an input         |
        | a launcher file  |
        | an input's name  |

    Scenario: the order in which its files are listed does not change a pass
      Then the identity of a pass is the same whatever the order of its files

  Rule: a build that takes up a cut one is told so after its brief, in words of the host alone

    Scenario: the exact brief of a build whose earlier session was cut
      Then the brief "Build.\n" of a build whose earlier session was cut is:
        """
        Build.

        ## An earlier session of this build was cut

        The host stopped it because the provider or the machine was no longer available, not because of its work. What it had written is in the worktree, uncommitted: `git status` and `git diff` show it. Nothing has judged it. Read it, keep what is right, and finish the build from there.
        """
