Feature: the checks of a change, played by the program of the launcher (docs/design/journal/451.md)
  A review session cannot trust what the builder says of its own work, and the host played no command. The target of this
  repository now names three checks of each step: `compile`, `scenarios` and `witness`. Their program is the copy of the
  launcher the admission froze (`change-check.mjs`, `src/change-check.ts`). It judges a copy of the starting commit that
  holds each file the host says has changed, with the packages of the launcher.

  A check exits with 0 when nothing refuses the change, with 1 when something does, and with 75 when it could establish
  nothing for a reason that is not the change's: a builder repairs what is refused, and nobody but a person the rest.

  Git, the compiler and Cucumber are the installed ones. The sandbox and the entry of this repository are played by
  features/sandbox/change-check.feature.

  Background:
    Given a project of one package, whose answer is 41

  Rule: a step may ask for three checks

    Scenario: the three names
      Then the checks of a change are
        | compile   |
        | scenarios |
        | witness   |

  Rule: compile refuses a change that does not compile

    Scenario: a change that compiles
      When the step of the project sets the answer to 42
      And the host plays the check "compile" of the project
      Then the check of the project exits with 0 and prints exactly:
        """
        The change compiles.
        tsc -b: exit 0.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        """
      And the check of the project left the worktree and the temporary folder as they were

    Scenario: a change that does not compile
      When the step of the project writes "packages/core/src/index.ts":
        """
        export const answer: number = 'forty-two';
        """
      And the host plays the check "compile" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: the change does not compile.
        tsc -b: exit 1.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        What tsc says:
            | packages/core/src/index.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.
        """
      And the check of the project left the worktree and the temporary folder as they were

    Scenario: a check that starts its programs itself, as its entry leaves it to
      When the step of the project sets the answer to 42
      And the host plays the check "compile" of the project, which starts its programs itself
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        The change compiles.
        """

    Scenario: the compiler is stopped with as much time left as the copy took, which the page may need
      When the step of the project sets the answer to 42
      And the host plays the check "compile" of the project, a copy taking 2 of the 3 minutes it has
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        tsc -b: stopped, no time was left.
        """

    Scenario: a workspace of the copy takes the place of the one the launcher has under its name
      Given its starting commit holds "packages/core/package.json":
        """
        { "name": "@architect-os/contracts", "type": "module", "exports": "./dist/index.js" }
        """
      And its starting commit holds "features/steps/answer.mjs":
        """
        import { Then } from '@cucumber/cucumber';
        import { answer } from '@architect-os/contracts';
        Then('the answer of the workspace is {int}', (wanted) => { if (answer !== wanted) throw new Error(answer); });
        """
      When the step of the project sets the answer to 42
      And the step of the project writes "features/answer.feature":
        """
        Feature: the answer
          Scenario: it is the one of the copy
            Then the answer of the workspace is 42
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Passes:
            "features/answer.feature" line 2 "it is the one of the copy"
        """

    # expected because: a check of this repository plays the scenarios of this program too, in a copy a check made
    Scenario: the launcher is itself a copy a check made, where each package is a link
      Given the packages of the launcher are links, as in a copy a check made
      And its starting commit holds "packages/core/package.json":
        """
        { "name": "@architect-os/contracts", "type": "module", "exports": "./dist/index.js" }
        """
      When the step of the project sets the answer to 42
      And the host plays the check "compile" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        The change compiles.
        """

    Scenario: the git of a check is the one its PATH names first
      Given the first git the host finds only says "a git of the scenario"
      When the host plays the check "compile" of the project
      Then the check of the project exits with 75 and prints exactly:
        """
        Not established: the check could not be played.
        The check compile:
            | git rev-parse --path-format=absolute --git-path objects: a git of the scenario
        """

    # expected because: nobody saw that the change doesn't compile, so nothing says it
    Scenario: the compiler is stopped when no time is left, and nothing says whether the change compiles
      When the step of the project sets the answer to 42
      And the host plays the check "compile" of the project once no time is left
      Then the check of the project exits with 75 and prints exactly:
        """
        Not established: the compiler did not end, and nobody saw whether the change compiles.
        tsc -b: stopped, no time was left.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        """

    # expected because: a change is refused with what a builder can repair in it, and it can't repair the machine
    Scenario Outline: <what> is no fault of the change
      When the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "<check>" of the project, the shell command "<command>" taking the place of the 1. compiler
      Then the check of the project exits with 75 and prints exactly:
        """
        Not established: the check could not be played.
        The check <check>:
            | tsc -b: <ending>
            | <said>
        """
      And the check of the project left the worktree and the temporary folder as they were

      Examples:
        | what                                           | check     | command                                | ending            | said                |
        | a compiler the machine kills                   | compile   | echo half a line; kill -9 $$           | ended by SIGKILL. | half a line         |
        | a compiler that ends without naming an error   | compile   | echo no such module as tsc; exit 1     | exit 1.           | no such module as tsc |
        | the same, before the scenarios are played      | scenarios | echo half a line; kill -TERM $$        | ended by SIGTERM. | half a line         |
        | the same, before the starting commit is played | witness   | echo no such module as tsc; exit 1     | exit 1.           | no such module as tsc |

    Scenario: an error the compiler named before the machine killed it is one of the change
      When the step of the project sets the answer to 42
      And the host plays the check "compile" of the project, the shell command "echo 'a.ts(1,1): error TS1: no'; kill -9 $$" taking the place of the 1. compiler
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: the change does not compile.
        tsc -b: ended by SIGKILL.
        What tsc says:
            | a.ts(1,1): error TS1: no
        """

    Scenario: a full disk is no fault of the change
      When the step of the project writes "packages/core/src/index.ts":
        """
        export const answer: number = 'forty-two';
        """
      And the host plays the check "compile" of the project, the disk taking nothing more once the compiler has ended
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: the check could not be played.
        The check compile:
        """
      And one line the check of the project prints holds "ENOENT: no such file or directory"

    Scenario Outline: <what> are not established either
      When the host gives the check "<check>" of the project "<input>" for its facts
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: the check could not be played.
        The check <check>:
        """
      And one line the check of the project prints holds "<said>"

      Examples:
        | what                            | check   | input    | said                 |
        | facts that are not those of one | compile | no facts | is not valid JSON    |
        | those of a check nobody wrote   | another | {}       | is not a function    |

    Scenario: the entry of the checks, a program of its own, gives the page and the code
      When the step of the project sets the answer to 42
      And the host starts the entry of the checks from a launcher that is whole
      Then the entry exits with 0 and prints first:
        """
        The change compiles.
        tsc -b: exit 0.
        """

    # expected because: Node ends with 1 a program that throws, and 1 says that the change is refused
    Scenario Outline: an entry that cannot start the check, since <what>, refuses nothing
      When the step of the project sets the answer to 42
      And the host starts the entry of the checks from a launcher <damaged>
      Then the entry exits with 75 and prints first:
        """
        Not established: the check could not be played.
        """
      And the entry says "<said>"

      Examples:
        | what                                   | damaged                                   | said                |
        | its program is not there               | whose program is not there                | Cannot find module  |
        | its program is cut                     | whose program is cut                      | SyntaxError         |
        | the facts of the host are not readable | that is whole, on an input it cannot read | EISDIR              |

    Scenario: a package the change names, and that is not there, is a fault of the change
      When the step of the project writes "package.json":
        """
        { "name": "fixture", "type": "module", "workspaces": ["packages/core", "packages/other"] }
        """
      And the host plays the check "compile" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: the packages of the change cannot be linked.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        What is wrong:
            | ENOENT: no such file or directory, open '<copy>/packages/other/package.json'
        """

    Scenario: a package.json the change does not touch, and that cannot be read, is no fault of the change
      Given its starting commit holds "packages/core/package.json":
        """
        no JSON
        """
      When the step of the project sets the answer to 42
      And the host plays the check "compile" of the project
      Then the check of the project exits with 75 and prints exactly:
        """
        Not established: the check could not be played.
        The check compile:
            | Unexpected token 'o', "no JSON" is not valid JSON
        """

    Scenario: the copy holds every kind of change, in a linked worktree of a shallow clone
      Given its starting commit holds "removed":
        """
        gone
        """
      And its starting commit holds "becomes/a file":
        """
        a folder before
        """
      And its starting commit holds "script":
        """
        #!/bin/sh
        """
      And the step works in a linked worktree of a shallow clone of the project
      When the step of the project removes "removed"
      And the step of the project removes "becomes"
      And the step of the project writes "becomes":
        """
        a file now
        """
      And the step of the project writes "a new folder/\u0022\n$(id).txt":
        """
        new
        """
      And the step of the project links "link" to "nowhere"
      And the step of the project makes "script" executable
      And the host plays the check "compile" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        The change compiles.
        6 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        """

    Scenario: what Git ignores in the worktree is not judged, and a changed lock is said
      When the step of the project writes "node_modules/@fixture/core/index.js":
        """
        export const answer = 42;
        """
      And the step of the project writes "node_modules/typescript/bin/tsc":
        """
        process.exit(7);
        """
      And the step of the project writes "package-lock.json":
        """
        {}
        """
      And the step of the project sets the answer to 42
      And the host plays the check "compile" of the project
      Then the check of the project exits with 0 and prints exactly:
        """
        The change compiles.
        tsc -b: exit 0.
        2 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed. The change edits package-lock.json: the Gate alone installs what it names.
        """

    Scenario: a copy that is not the tree the host read is not judged
      When the step of the project sets the answer to 42
      And the host plays the check "compile" of the project, having read another tree than the one of the worktree
      Then the check of the project exits with 75 and prints exactly:
        """
        Not established: the check could not be played.
        The check compile:
            | the copy holds the tree <tree>, and the host read eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee
        """
      And the check of the project left the worktree and the temporary folder as they were

    Scenario: a starting commit Git does not have
      When the host plays the check "compile" of the project from the commit "dddddddddddddddddddddddddddddddddddddddd"
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: the check could not be played.
        The check compile:
        """
      # Git 2.43 says "reference is not a tree: <commit>", and Git 2.56 "unable to read tree (<commit>)".
      And one line the check of the project prints holds "    | git checkout -q --detach dddddddddddddddddddddddddddddddddddddddd: fatal: " and then "dddddddddddddddddddddddddddddddddddddddd"

  Rule: scenarios refuses a change whose own scenarios are not shown to pass

    Scenario: the scenarios a change adds and edits pass, against the code of the change and nothing else
      Given its starting commit holds "features/answer.feature":
        """
        Feature: the answer
          Scenario: it is known
            Then the answer is 41
          Scenario: it stays
            Given nothing
        """
      When the step of the project sets the answer to 42
      And the step of the project writes "node_modules/@fixture/core/index.js":
        """
        export const answer = 41;
        """
      And the step of the project writes "features/answer.feature":
        """
        Feature: the answer
          Scenario: it is known
            Then the answer is 42
          Scenario: it stays
            Given nothing
          Scenario: it is new
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints exactly:
        """
        Nothing that was played refuses the change.
        Scenarios the change adds or edits: 2 pass, 0 do not, 0 not played.
        Feature files played beside them: those of packages/core. The Gate alone plays the others.
        Scenarios the starting commit already has: 1 pass, 0 fail with the change alone, 0 fail without it too, 0 not settled, 0 not played.
        Scenarios of the starting commit the change removes: 0.
        tsc -b: exit 0.
        2 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Passes:
            "features/answer.feature" line 2 "it is known"
            "features/answer.feature" line 6 "it is new"
        """
      And the check of the project compiled 1 tree
      And the check of the project left the worktree and the temporary folder as they were

    Scenario: a scenario is the one of the starting commit when its title, its steps, their table and their document are
      Given its starting commit holds "features/same.feature":
        """
        Feature: the same
          Scenario: with arguments
            Given the document
              ```
              one
              ```
            And the table
              | a |
          Scenario: with another document
            Given the document
              ```
              one
              ```
        """
      When the step of the project writes "features/same.feature":
        """
        Feature: the same, further down

          Scenario: with arguments
            Given the document
              ```
              one
              ```
            And the table
              | a |
          Scenario: with another document
            Given the document
              ```
              two
              ```
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 pass, 0 do not, 0 not played.
        Feature files played beside them: those of no component. The Gate alone plays the others.
        Scenarios the starting commit already has: 1 pass, 0 fail with the change alone, 0 fail without it too, 0 not settled, 0 not played.
        Scenarios of the starting commit the change removes: 0.
        Passes:
            "features/same.feature" line 10 "with another document"
        """

    Scenario: each scenario of the change that is not shown to pass refuses it, and says why
      When the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario: it fails
            Then the answer is 42
            Given nothing
          Scenario: it skips itself
            Given a step that skips itself
            And nothing
          Scenario: a step nobody wrote
            Given something else
          Scenario: it passes
            Then the answer is 41
          Scenario: it has no step
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: what the change adds or edits is not shown to pass.
        Scenarios the change adds or edits: 1 pass, 4 do not, 0 not played.
        Feature files of the change that could not be played: 0.
        The scenarios the starting commit already has were not judged.
        tsc -b: exit 0.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Does not pass: "features/bad.feature" line 2 "it fails"
            | the answer is 41
        Does not pass: "features/bad.feature" line 5 "it skips itself"
            | it skips itself
        Does not pass: "features/bad.feature" line 8 "a step nobody wrote"
            | UNDEFINED
        Does not pass: "features/bad.feature" line 12 "it has no step"
            | it has no step
        """

    Scenario: a scenario without a step is none, though its Background has one and a hook passes
      When the step of the project writes "features/steps/hook.mjs":
        """
        import { Before } from '@cucumber/cucumber';
        Before(() => {});
        """
      And the step of the project writes "features/bare.feature":
        """
        Feature: bare
          Background:
            Given nothing
          Scenario: it has no step
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 pass, 1 do not, 0 not played.
        Does not pass: "features/bare.feature" line 4 "it has no step"
            | it has no step
        """

    Scenario: what failed first in a scenario is the reason, and a hook can fail one
      When the step of the project writes "features/steps/hook.mjs":
        """
        import { After } from '@cucumber/cucumber';
        After(() => { throw Object.assign(new Error('the hook'), { stack: 'the hook' }); });
        """
      And the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario: its step fails
            Then the answer is 42
          Scenario: its steps pass
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Does not pass: "features/bad.feature" line 2 "its step fails"
            | the answer is 41
        Does not pass: "features/bad.feature" line 4 "its steps pass"
            | the hook
        """

    Scenario: a feature file the starting commit has, and that did not parse there, is one the change adds
      Given its starting commit holds "features/repaired.feature":
        """
        Feature: repaired
          Scenario: one
            Given nothing
          This is not a step
        """
      When the step of the project writes "features/repaired.feature":
        """
        Feature: repaired
          Scenario: one
            Given a runner that has nothing to read
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 pass, 0 do not, 0 not played.
        """

    Scenario: what a hook fails after a step that skips the scenario is a failure
      When the step of the project writes "features/steps/hook.mjs":
        """
        import { After } from '@cucumber/cucumber';
        After(() => { throw Object.assign(new Error('the hook'), { stack: 'the hook' }); });
        """
      And the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario: it skips itself
            Given a step that skips itself
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Does not pass: "features/bad.feature" line 2 "it skips itself"
            | the hook
        """

    Scenario: a change that removes the entry of the repository is refused
      When the step of the project removes "aos"
      And the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: what the change adds or edits is not shown to pass.
        Does not pass: "features/good.feature" line 2 "it passes"
            | its runner ended before it began (not started)
            | ./aos: spawnSync ./aos ENOENT
        """

    Scenario: an entry the change edits, and that refuses to start a program, is refused
      When the step of the project writes "aos":
        """
        #!/bin/sh
        echo 'aos: NO_NODE' >&2
        exit 2
        """
      And the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Does not pass: "features/good.feature" line 2 "it passes"
            | its runner ended before it began (exit 2)
            | aos: NO_NODE
        """

    # expected because: the entry refuses the machine it runs on, and the change has nothing to do with it
    Scenario Outline: an entry the change does not touch, and that <what>, refuses nothing
      Given its starting commit holds "aos":
        """
        #!/bin/sh
        <command>
        """
      When the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "<check>" of the project
      Then the check of the project exits with 75 and prints exactly:
        """
        Not established: the check could not be played.
        The check <check>:
            | the entry of the repository started no runner: <said>
        """

      Examples:
        | what                             | command                            | check     | said                             |
        | refuses to start a program       | echo 'aos: NO_NODE' >&2; exit 2    | scenarios | aos: NO_NODE                     |
        | the same, for the other check    | echo 'aos: NO_NODE' >&2; exit 2    | witness   | aos: NO_NODE                     |
        | does not find the program        | echo './aos: no program' >&2; exit 127 | scenarios | ./aos: no program             |

    Scenario: a line of the runner that only looks like one of the entry is no answer of the entry
      When the step of the project writes "features/steps/more.mjs":
        """
        console.log('aos: this is not the entry');
        console.log('aos: nor this');
        process.exit(1);
        """
      And the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Does not pass: "features/good.feature" line 2 "it passes"
            | its runner ended before it began (exit 1)
            | aos: this is not the entry
            | aos: nor this
        """

    Scenario: a change that does not compile is refused before a scenario is played
      When the step of the project writes "packages/core/src/index.ts":
        """
        export const answer: number = 'forty-two';
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: the change does not compile.
        What tsc says:
        """

    Scenario: a feature file nothing can be played of refuses the change
      When the step of the project writes "features/empty.feature":
        """
        Feature: nothing in it
        """
      And the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 pass, 0 do not, 0 not played.
        Feature files of the change that could not be played: 1.
        Not played: "features/empty.feature"
            | it holds no scenario
        """

    Scenario: a feature file that cannot be read refuses the change
      When the step of the project links "features/link.feature" to "nowhere"
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 pass, 0 do not, 0 not played.
        Feature files of the change that could not be played: 1.
        Not played: "features/link.feature"
            | it cannot be read
        """

    Scenario: a feature file that does not parse refuses the change
      When the step of the project writes "features/broken.feature":
        """
        Feature: broken
          Scenario: one
            Given nothing
          This is not a step
          Nor is this
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Feature files of the change that could not be played: 1.
        Not played: "features/broken.feature"
            | (4:3): expected: #EOF, #TableRow, #DocStringSeparator, #StepLine, #TagLine, #ExamplesLine, #ScenarioLine, #RuleLine, #Comment, #Empty, got 'This is not a step'
            | (5:3): expected: #EOF, #TableRow, #DocStringSeparator, #StepLine, #TagLine, #ExamplesLine, #ScenarioLine, #RuleLine, #Comment, #Empty, got 'Nor is this'
        """

    # expected because: the reason is one for all the scenarios, so it's given once, with the scenarios it stands for
    Scenario: steps that do not load refuse the change
      When the step of the project writes "features/steps/more.mjs":
        """
        throw Object.assign(new Error('no'), { stack: 'these steps do not load' });
        """
      And the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it passes
            Given nothing
          Scenario: it passes too
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 pass, 2 do not, 0 not played.
        Feature files of the change that could not be played: 0.
        Does not pass: "features/good.feature" line 2 "it passes"
            | its runner ended before it began (exit 1)
        For the same reason:
            "features/good.feature" line 4 "it passes too"
        """
      And one line the check of the project prints holds "these steps do not load"

    Scenario Outline: a terminal Cucumber message belongs to exactly one complete run
      Then the reader sees terminal <terminal> and <hooks> failed hooks in a message record with <record>

      Examples:
        | record                | terminal | hooks |
        | complete-pass         | true     | 0     |
        | complete-fail         | false    | 0     |
        | no-start              | missing  | 0     |
        | no-start-id           | missing  | 0     |
        | empty-id              | missing  | 0     |
        | two-starts            | missing  | 0     |
        | no-finish             | missing  | 0     |
        | no-finish-id          | missing  | 0     |
        | different-run         | missing  | 0     |
        | two-finishes          | missing  | 0     |
        | nonboolean-success    | missing  | 0     |
        | torn-last-message     | missing  | 0     |
        | event-after-finish    | missing  | 0     |
        | successful-hook       | true     | 0     |
        | failed-hook-no-detail | missing  | 1     |

    Scenario Outline: a runner's terminal observation must agree with the exit and its case records
      Then an observed run with terminal <terminal>, exit <exit>, signal <signal>, stopped <stopped>, failed case <failed> is <verdict>

      Examples:
        | terminal | exit | signal  | stopped | failed | verdict      |
        | true     | 0    | none    | no      | no     | consistent   |
        | true     | 0    | none    | no      | yes    | inconsistent |
        | true     | 1    | none    | no      | no     | inconsistent |
        | false    | 1    | none    | no      | yes    | consistent   |
        | false    | 1    | none    | no      | no     | inconsistent |
        | false    | 0    | none    | no      | yes    | inconsistent |
        | missing  | 0    | none    | no      | no     | inconsistent |
        | missing  | 1    | none    | no      | yes    | inconsistent |
        | true     | 0    | SIGKILL | no      | no     | inconsistent |
        | true     | 0    | none    | yes     | no     | inconsistent |

    Scenario: individually passing scenarios do not establish a pass when AfterAll fails
      When the step of the project writes "features/steps/cleanup.mjs":
        """
        import { AfterAll } from '@cucumber/cucumber';
        AfterAll(() => { throw new Error('test cleanup did not finish'); });
        """
      And the step of the project writes "features/cleanup.feature":
        """
        Feature: cleanup
          Scenario: the case passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: what the change adds or edits is not shown to pass.
        Scenarios the change adds or edits: 0 pass, 1 do not, 0 not played.
        Does not pass: "features/cleanup.feature" line 2 "the case passes"
            | A test-run hook failed after this scenario passed:
        """
      And one line the check of the project prints holds "test cleanup did not finish"

    Scenario: a run hook that fails before its scenarios is named
      When the step of the project writes "features/steps/cleanup.mjs":
        """
        import { BeforeAll } from '@cucumber/cucumber';
        BeforeAll(() => { throw new Error('test setup did not finish'); });
        """
      And the step of the project writes "features/cleanup.feature":
        """
        Feature: cleanup
          Scenario: the case passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Does not pass: "features/cleanup.feature" line 2 "the case passes"
            | A test-run hook failed:
        """
      And one line the check of the project prints holds "test setup did not finish"

    Scenario: an otherwise green batch whose cleanup is interrupted establishes nothing
      When the step of the project writes "features/steps/cleanup.mjs":
        """
        import { AfterAll } from '@cucumber/cucumber';
        AfterAll(() => process.kill(process.pid, 'SIGUSR2'));
        """
      And the step of the project writes "features/cleanup.feature":
        """
        Feature: cleanup
          Scenario: the case passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: nobody saw whether what the change adds or edits passes.
        Scenarios the change adds or edits: 0 pass, 0 do not, 1 not played.
        Run did not establish a pass: "features/cleanup.feature" line 2 "the case passes"
            | Its steps passed, but the runner has no consistent terminal result (stopped, no time was left).
        """

    Scenario: a failing cleanup of existing scenarios is compared at the starting commit
      Given its starting commit holds "packages/core/features/steps/cleanup.mjs":
        """
        import { AfterAll } from '@cucumber/cucumber';
        import { answer } from '@fixture/core';
        AfterAll(() => { if (answer !== 41) throw new Error('test cleanup did not finish'); });
        """
      And its starting commit holds "packages/core/features/index.feature":
        """
        Feature: cleanup
          Scenario: the case passes
            Given nothing
        """
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: the change makes scenarios of the starting commit fail.
        Scenarios the starting commit already has: 0 pass, 1 fail with the change alone, 0 fail without it too, 0 not settled, 0 not played.
        Passes on the starting commit, fails with the change: "packages/core/features/index.feature" line 2 "the case passes"
            | A test-run hook failed after this scenario passed:
        """

    Scenario: a failing cleanup that also failed on the starting commit is not a regression
      Given its starting commit holds "packages/core/features/steps/cleanup.mjs":
        """
        import { AfterAll } from '@cucumber/cucumber';
        AfterAll(() => { throw new Error('test cleanup did not finish'); });
        """
      And its starting commit holds "packages/core/features/index.feature":
        """
        Feature: cleanup
          Scenario: the case passes
            Given nothing
        """
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Nothing that was played refuses the change.
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 1 fail without it too, 0 not settled, 0 not played.
        Fail without the change too:
            "packages/core/features/index.feature" line 2 "the case passes"
        """

    Scenario: a witness whose steps pass but whose cleanup fails is not a green witness
      When the step of the project writes "features/steps/cleanup.mjs":
        """
        import { AfterAll } from '@cucumber/cucumber';
        AfterAll(() => { throw new Error('test cleanup did not finish'); });
        """
      And the step of the project writes "features/cleanup.feature":
        """
        Feature: cleanup
          Scenario: the case passes
            Given nothing
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 red, 0 green, 1 not played.
        Run did not establish a pass: "features/cleanup.feature" line 2 "the case passes"
            | A test-run hook failed after this scenario passed:
        """

    Scenario: a runner with a green terminal message but a contradictory exit establishes nothing
      When the step of the project writes "features/cleanup.feature":
        """
        Feature: cleanup
          Scenario: the case passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project, the runner returning a contradictory exit
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: nobody saw whether what the change adds or edits passes.
        Scenarios the change adds or edits: 0 pass, 0 do not, 1 not played.
        Run did not establish a pass: "features/cleanup.feature" line 2 "the case passes"
            | Its steps passed, but the runner has no consistent terminal result (exit 1).
        """

    Scenario: a previously failing case does not settle a missing overall result
      Given its starting commit holds "packages/core/features/steps/cleanup.mjs":
        """
        import { AfterAll } from '@cucumber/cucumber';
        import { answer } from '@fixture/core';
        AfterAll(() => { if (answer !== 41) process.kill(process.pid, 'SIGUSR2'); });
        """
      And its starting commit holds "packages/core/features/index.feature":
        """
        Feature: cleanup
          Scenario: the case fails without the change too
            Then the answer is 40
        """
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: nobody saw what the change makes of a scenario of the starting commit.
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 0 fail without it too, 1 not settled, 0 not played.
        Not settled: "packages/core/features/index.feature" line 2 "the case fails without the change too"
            | the answer is 42
            | Also, the runner has no consistent terminal result (stopped, no time was left).
        """

    Scenario: an interrupted scenario outside the compared selection leaves its preceding green case unsettled
      Given its starting commit holds "packages/core/features/index.feature":
        """
        Feature: one file, two cases
          Scenario: the case being compared
            Then the answer is 41
          Scenario: another case
            Given a step the machine stops when the answer is 41
        """
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: nobody saw what the change makes of a scenario of the starting commit.
        Scenarios the starting commit already has: 1 pass, 0 fail with the change alone, 0 fail without it too, 1 not settled, 0 not played.
        Not settled: "packages/core/features/index.feature" line 2 "the case being compared"
            | the answer is 42
        """

    Scenario: a runner that ends in a scenario fails it and those of its file it left, and the next files are played
      When the step of the project writes "features/a.feature":
        """
        Feature: a
          Scenario: a passes
            Given nothing
        """
      And the step of the project writes "features/b.feature":
        """
        Feature: b
          Scenario: b passes
            Given nothing
          Scenario: b ends the runner
            Given a step that ends the runner with 3
          Scenario: b is left
            Given nothing
        """
      And the step of the project writes "features/c.feature":
        """
        Feature: c
          Scenario: c ends the runner
            Given a step that ends the runner with 5
        """
      And the step of the project writes "features/d.feature":
        """
        Feature: d
          Scenario: d passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 3 pass, 3 do not, 0 not played.
        Feature files of the change that could not be played: 0.
        Does not pass: "features/b.feature" line 4 "b ends the runner"
            | it ended its runner (exit 3)
        Does not pass: "features/b.feature" line 6 "b is left"
            | its runner ended before it began (exit 3)
        Does not pass: "features/c.feature" line 2 "c ends the runner"
            | it ended its runner (exit 5)
        """

    # expected because: Node ends itself with SIGABRT when it has no memory left, and the change is what takes it
    Scenario: a scenario that takes all the memory of its runner refuses the change
      When the step of the project writes "features/greedy.feature":
        """
        Feature: greedy
          Scenario: it takes it all
            Given a step that has no memory left
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 pass, 1 do not, 0 not played.
        Does not pass: "features/greedy.feature" line 2 "it takes it all"
            | it ended its runner (ended by SIGABRT)
        """

    # expected because: nobody saw the scenario fail, and a builder can't repair the machine
    Scenario: a runner the machine kills refuses nothing, and says what was played and what was not
      When the step of the project writes "features/a.feature":
        """
        Feature: a
          Scenario: a passes
            Given nothing
          Scenario: a is stopped
            Given a step the machine stops
          Scenario: a is left
            Given nothing
        """
      And the step of the project writes "features/b.feature":
        """
        Feature: b
          Scenario: b passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 75 and prints exactly:
        """
        Not established: nobody saw whether what the change adds or edits passes.
        Scenarios the change adds or edits: 2 pass, 0 do not, 2 not played.
        Feature files of the change that could not be played: 0.
        The scenarios the starting commit already has were not judged.
        tsc -b: exit 0.
        2 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Not played, wholly or in part, since something outside the check ended their runner:
            "features/a.feature" line 4 "a is stopped"
            "features/a.feature" line 6 "a is left"
        Passes:
            "features/a.feature" line 2 "a passes"
            "features/b.feature" line 2 "b passes"
        """

    # expected because: what was seen to fail is what the next builder repairs, whatever else was not seen
    Scenario: a scenario that fails refuses the change, though the machine kills the runner of another
      When the step of the project writes "features/a.feature":
        """
        Feature: a
          Scenario: a fails
            Then the answer is 42
          Scenario: a is stopped
            Given a step the machine stops
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: what the change adds or edits is not shown to pass.
        Scenarios the change adds or edits: 0 pass, 1 do not, 1 not played.
        Does not pass: "features/a.feature" line 2 "a fails"
            | the answer is 41
        Not played, wholly or in part, since something outside the check ended their runner:
            "features/a.feature" line 4 "a is stopped"
        """

    Scenario: a scenario the limit stops, and one it does not reach, are not established
      When the step of the project writes "features/slow.feature":
        """
        Feature: slow
          Scenario: it passes
            Given nothing
          Scenario: it is slow
            Given a step the limit stops
          Scenario: it is not reached
            Given nothing
        """
      And the host plays the check "scenarios" of the project, its last scenario running as long as all that was before it, and 0 ms
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: nobody saw whether what the change adds or edits passes.
        Scenarios the change adds or edits: 1 pass, 0 do not, 2 not played.
        Feature files of the change that could not be played: 0.
        Not played, wholly or in part, since no time was left:
            "features/slow.feature" line 4 "it is slow"
            "features/slow.feature" line 6 "it is not reached"
        Passes:
            "features/slow.feature" line 2 "it passes"
        """

    # expected because: one scenario that takes more time than all before it, and hasn't ended, is one a builder can repair
    Scenario: a scenario still running when the time ends, after more of it than all that was before, refuses the change
      When the step of the project writes "features/slow.feature":
        """
        Feature: slow
          Scenario: it passes
            Given nothing
          Scenario: it does not end
            Given a step the limit stops
          Scenario: it is not reached
            Given nothing
        """
      And the host plays the check "scenarios" of the project, its last scenario running as long as all that was before it, and 1 ms
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: what the change adds or edits is not shown to pass.
        Scenarios the change adds or edits: 1 pass, 1 do not, 1 not played.
        Does not pass: "features/slow.feature" line 4 "it does not end"
            | it was still running when the time ended, after more of it than all that was played before it
        Not played, wholly or in part, since no time was left:
            "features/slow.feature" line 6 "it is not reached"
        """

    Scenario: the scenarios are stopped with as much time left as the copy took
      When the step of the project writes "features/late.feature":
        """
        Feature: late
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project, the compiler taking 2 of the 3 minutes it has
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not played, wholly or in part, since no time was left:
            "features/late.feature" line 2 "it passes"
        """

    Scenario: a feature file no time was left to read is not established
      When the step of the project writes "features/late.feature":
        """
        Feature: late
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project, the time gone when the runner starts for the 1. time
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 pass, 0 do not, 1 not played.
        Feature files of the change that could not be played: 0.
        Not played, wholly or in part, since no time was left:
            "features/late.feature" line 2 "it passes"
        """

    Scenario: a feature file no time was left to read, after one that ended the runner
      When the step of the project writes "features/a.feature":
        """
        Feature: a
          Scenario: a ends the runner
            Given a step that ends the runner with 3
        """
      And the step of the project writes "features/b.feature":
        """
        Feature: b
          Scenario: b passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project, the time gone when the runner starts for the 2. time
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 pass, 1 do not, 1 not played.
        Does not pass: "features/a.feature" line 2 "a ends the runner"
            | it ended its runner (exit 3)
        Not played, wholly or in part, since no time was left:
            "features/b.feature" line 2 "b passes"
        """

    Scenario: what this sandbox cannot play is named, and refuses nothing
      When the step of the project writes "features/sandbox/escape.feature":
        """
        Feature: a sandbox
          Scenario: it starts one
            Then the answer is 42
        """
      And the step of the project writes "features/data.feature":
        """
        Feature: a database
          @postgres
          Scenario: it reads one
            Then the answer is 42
          @other
          Scenario: it reads none
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 pass, 0 do not, 2 not played.
        Not played, wholly or in part, since they start sandboxes, and this check is one:
            "features/sandbox/escape.feature" line 2 "it starts one"
        Not played, wholly or in part, since their tag @postgres asks for a database this check does not have:
            "features/data.feature" line 3 "it reads one"
        Passes:
            "features/data.feature" line 6 "it reads none"
        """

    Scenario Outline: a feature file whose name holds <what> is played, and its name is data
      When the step of the project writes "features/<name>.feature":
        """
        Feature: a name
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 pass, 0 do not, 0 not played.
        Passes:
            "features/<name>.feature" line 2 "it passes"
        """

      Examples:
        | what                              | name                    |
        | a glob                            | *[a-z]?(b)              |
        | a line that ends                  | a\\nNothing: refuses it |
        | a command                         | $(id);--tags 'x'        |
        | the sign of a list of files       | @list                   |
        | the sign of a list and a brace    | @{list}                 |
        | a folder with the sign of a list  | @list/a                 |

    Scenario: a removed feature file, and one outside the suite, are not played
      Given its starting commit holds "features/gone.feature":
        """
        Feature: gone
          Scenario: it was there
            Given nothing
        """
      When the step of the project removes "features/gone.feature"
      And the step of the project writes "bench/bad.feature":
        """
        Feature: outside
          Scenario: it fails
            Then the answer is 42
        """
      And the step of the project writes "packages/features/bad.feature":
        """
        Feature: outside
          Scenario: it fails
            Then the answer is 42
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 pass, 0 do not, 0 not played.
        Scenarios of the starting commit the change removes: 1.
        3 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        Removed by the change:
            "features/gone.feature" line 2 "it was there"
        """

  Rule: scenarios refuses a change that makes a scenario of the starting commit fail, and says the rest

    Background:
      Given its starting commit holds "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it is 41
            Then the answer is 41
          Scenario: it is 40
            Then the answer is 40
          Scenario: it is 42
            Then the answer is 42
          Scenario: it passes
            Given nothing
        """

    Scenario: a scenario that fails with the change alone refuses it, one that fails without it too does not
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: the change makes scenarios of the starting commit fail.
        Scenarios the change adds or edits: 0 pass, 0 do not, 0 not played.
        Feature files played beside them: those of packages/core. The Gate alone plays the others.
        Scenarios the starting commit already has: 2 pass, 1 fail with the change alone, 1 fail without it too, 0 not settled, 0 not played.
        Scenarios of the starting commit the change removes: 0.
        tsc -b: exit 0.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Passes on the starting commit, fails with the change: "packages/core/features/index.feature" line 2 "it is 41"
            | the answer is 42
        Fail without the change too:
            "packages/core/features/index.feature" line 4 "it is 40"
        """
      And the check of the project left the worktree and the temporary folder as they were

    Scenario: a feature file, a document and a file outside a component make no other file played
      When the step of the project writes "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it is 40
            Then the answer is 40
        """
      And the step of the project writes "packages/core/README.md":
        """
        A document.
        """
      And the step of the project writes "scripts/data/tool.mjs":
        """
        export const tool = 1;
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Nothing that was played refuses the change.
        Feature files played beside them: those of no component. The Gate alone plays the others.
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 1 fail without it too, 0 not settled, 0 not played.
        Scenarios of the starting commit the change removes: 3.
        Fail without the change too:
            "packages/core/features/index.feature" line 2 "it is 40"
        Removed by the change:
            "packages/core/features/index.feature" line 2 "it is 41"
            "packages/core/features/index.feature" line 6 "it is 42"
            "packages/core/features/index.feature" line 8 "it passes"
        """

    # expected because: a file that moves, or whose Background is edited, holds the scenarios it had: what fails in them
    # for want of a socket or a database failed before the change
    Scenario: a scenario that fails without the change too refuses nothing where the change moves its file
      When the step of the project removes "packages/core/features/index.feature"
      And the step of the project writes "packages/core/features/moved.feature":
        """
        Feature: near the file

          Scenario: it is 40
            Then the answer is 40
          Scenario: it is 41
            Then the answer is 41
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 pass, 0 do not, 0 not played.
        Scenarios the starting commit already has: 2 pass, 0 fail with the change alone, 1 fail without it too, 0 not settled, 0 not played.
        Scenarios of the starting commit the change removes: 1.
        Fail without the change too:
            "packages/core/features/moved.feature" line 3 "it is 40"
        Removed by the change:
            "packages/core/features/index.feature" line 6 "it is 42"
        """

    Scenario: where the change moves a file and breaks a scenario of it, that one refuses the change
      When the step of the project sets the answer to 42
      And the step of the project removes "packages/core/features/index.feature"
      And the step of the project writes "packages/core/features/moved.feature":
        """
        Feature: near the file
          Scenario: it is 40
            Then the answer is 40
          Scenario: it is 41
            Then the answer is 41
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: the change makes scenarios of the starting commit fail.
        Scenarios the starting commit already has: 0 pass, 1 fail with the change alone, 1 fail without it too, 0 not settled, 0 not played.
        Passes on the starting commit, fails with the change: "packages/core/features/moved.feature" line 4 "it is 41"
            | the answer is 42
        """

    Scenario: a Background the change edits makes no scenario one of the change, in the feature nor in a rule
      Given its starting commit holds "features/background.feature":
        """
        Feature: a background
          Background:
            Given nothing
          Scenario: it is 40
            Then the answer is 40
          Rule: another
            Background:
              Given the document
                ```
                one
                ```
            Scenario: it is 39
              Then the answer is 39
            Scenario: it passes
              Given nothing
        """
      When the step of the project writes "features/background.feature":
        """
        Feature: a background
          Background:
            Given nothing
            And nothing
          Scenario: it is 40
            Then the answer is 40
          Rule: another
            Background:
              Given the document
                ```
                two
                ```
            Scenario: it is 39
              Then the answer is 39
            Scenario: it passes
              Given nothing
              And nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 pass, 0 do not, 0 not played.
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 2 fail without it too, 0 not settled, 0 not played.
        Scenarios of the starting commit the change removes: 0.
        """

    # expected because: the copy of a scenario is one more, that the change has to show: the starting commit has one
    Scenario: each scenario of the starting commit stands for one of the change
      When the step of the project writes "packages/core/features/copied.feature":
        """
        Feature: copied
          Scenario: it is 40
            Then the answer is 40
        """
      And the step of the project writes "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it is 40
            Then the answer is 40
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 pass, 1 do not, 0 not played.
        Does not pass: "packages/core/features/copied.feature" line 2 "it is 40"
            | the answer is 41
        """

    # expected because: to skip a scenario is the shortest way out of a refusal, and the reviews have to know
    Scenario: a scenario the change makes skip itself refuses it, one that skips itself without it too does not
      Given its starting commit holds "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it skips itself now
            Given a step that skips itself when the answer is 42
          Scenario: it always did
            Given a step that skips itself
        """
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: the change makes scenarios of the starting commit fail.
        Scenarios the starting commit already has: 0 pass, 1 fail with the change alone, 1 fail without it too, 0 not settled, 0 not played.
        Passes on the starting commit, fails with the change: "packages/core/features/index.feature" line 2 "it skips itself now"
            | it skips itself
        Fail without the change too:
            "packages/core/features/index.feature" line 4 "it always did"
        """

    # expected because: what fails without the change says nothing of it, whatever it does a second time with it
    Scenario: only what passes on the starting commit is played a second time with the change
      Given its starting commit holds "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it is 40
            Then the answer is 40
        """
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Fail without the change too:
            "packages/core/features/index.feature" line 2 "it is 40"
        """
      And the check of the project started the runner 2 times

    Scenario: steps the change breaks refuse it, though it adds no scenario
      When the step of the project writes "packages/core/features/steps/more.mjs":
        """
        throw Object.assign(new Error('no'), { stack: 'these steps do not load' });
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the starting commit already has: 0 pass, 2 fail with the change alone, 2 fail without it too, 0 not settled, 0 not played.
        Passes on the starting commit, fails with the change: "packages/core/features/index.feature" line 2 "it is 41"
            | its runner ended before it began (exit 1)
        For the same reason:
            "packages/core/features/index.feature" line 8 "it passes"
        Fail without the change too:
            "packages/core/features/index.feature" line 4 "it is 40"
            "packages/core/features/index.feature" line 6 "it is 42"
        """

    Scenario: a scenario that ends the runner with the change alone refuses it
      Given its starting commit holds "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it goes on
            Then the runner goes on when the answer is 41
        """
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the starting commit already has: 0 pass, 1 fail with the change alone, 0 fail without it too, 0 not settled, 0 not played.
        Passes on the starting commit, fails with the change: "packages/core/features/index.feature" line 2 "it goes on"
            | it ended its runner (exit 4)
        """

    Scenario: a scenario whose runner the machine killed, and that passes when its file is played again, holds
      Given its starting commit holds "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it is killed once
            Given a step the machine stops the first time
        """
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Nothing that was played refuses the change.
        Scenarios the starting commit already has: 1 pass, 0 fail with the change alone, 0 fail without it too, 0 not settled, 0 not played.
        """

    Scenario Outline: a scenario whose runner the machine kills <when> is not established
      Given its starting commit holds "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it is killed
            Given a step the machine stops when the answer is <killed>
            Then the answer is 41
        """
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 75 and prints exactly:
        """
        Not established: nobody saw what the change makes of a scenario of the starting commit.
        Scenarios the change adds or edits: 0 pass, 0 do not, 0 not played.
        Feature files played beside them: those of packages/core. The Gate alone plays the others.
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 0 fail without it too, 1 not settled, 0 not played.
        Scenarios of the starting commit the change removes: 0.
        tsc -b: exit 0.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Not settled: "packages/core/features/index.feature" line 2 "it is killed"
            | <said>
        """

      Examples:
        | when                   | killed | said                                                            |
        | with the change        | 42     | something outside the check ended its runner (ended by SIGKILL) |
        | on the starting commit | 41     | the answer is 42                                                |

    Scenario: a compiler the machine kills on the starting commit settles nothing
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project, the shell command "kill -9 $$" taking the place of the 2. compiler
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: the check could not be played.
        The check scenarios:
            | tsc -b: ended by SIGKILL.
        """

    Scenario: a neighbour still running when the time ends is named, and refuses nothing
      Given its starting commit holds "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it does not end
            Given a step the limit stops
        """
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project, its last scenario running as long as all that was before it, and 1 ms
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 0 fail without it too, 0 not settled, 1 not played.
        Not played, wholly or in part, since they were still running when the time ended:
            "packages/core/features/index.feature"
        """

    Scenario: a feature file nothing can be played of, and that the change does not touch, is named
      Given its starting commit holds "packages/core/features/empty.feature":
        """
        Feature: nothing in it
        """
      When the step of the project writes "packages/core/src/other.ts":
        """
        export const other = 1;
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Not played, wholly or in part, since they hold nothing that can be played:
            "packages/core/features/empty.feature"
        """

    Scenario: the files played beside the change are stopped while a copy of the starting commit can still be made and played
      When the step of the project writes "packages/core/src/other.ts":
        """
        export const other = 1;
        """
      And the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project, the compiler taking 1 of the 3 minutes it has
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 pass, 0 do not, 0 not played.
        Not played, wholly or in part, since no time was left:
            "packages/core/features/index.feature"
        """

    Scenario: a failure that does not come back is said, and refuses nothing
      Given its starting commit holds "packages/core/features/unsteady.feature":
        """
        Feature: unsteady
          Scenario: it fails once
            Given a step that fails the first time
        """
      When the step of the project writes "packages/core/src/other.ts":
        """
        export const other = 1;
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Nothing that was played refuses the change.
        Scenarios the starting commit already has: 2 pass, 0 fail with the change alone, 2 fail without it too, 1 not settled, 0 not played.
        Not settled: "packages/core/features/unsteady.feature" line 2 "it fails once"
            | the first time
        """

    Scenario: a scenario that skips itself on the starting commit, and fails with the change, does not pass there either
      Given its starting commit holds "packages/core/features/steps/more.mjs":
        """
        import { Given } from '@cucumber/cucumber';
        Given('a step of the package', () => 'skipped');
        """
      And its starting commit holds "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it depends
            Given a step of the package
        """
      When the step of the project writes "packages/core/features/steps/more.mjs":
        """
        import { Given } from '@cucumber/cucumber';
        Given('a step of the package', () => { throw Object.assign(new Error('no'), { stack: 'no' }); });
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 1 fail without it too, 0 not settled, 0 not played.
        Fail without the change too:
            "packages/core/features/index.feature" line 2 "it depends"
        """

    Scenario: when the time goes before the starting commit is played, a failure is said and not settled
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project, the time gone when the runner starts for the 2. time
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Nothing that was played refuses the change.
        Scenarios the starting commit already has: 2 pass, 0 fail with the change alone, 0 fail without it too, 2 not settled, 0 not played.
        Not settled: "packages/core/features/index.feature" line 2 "it is 41"
            | the answer is 42
        For the same reason:
            "packages/core/features/index.feature" line 4 "it is 40"
        """

    Scenario: when the time goes before the file is played again, only what fails without the change too is settled
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project, the time gone when the runner starts for the 3. time
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Nothing that was played refuses the change.
        Scenarios the starting commit already has: 2 pass, 0 fail with the change alone, 1 fail without it too, 1 not settled, 0 not played.
        Not settled: "packages/core/features/index.feature" line 2 "it is 41"
            | the answer is 42
        Fail without the change too:
            "packages/core/features/index.feature" line 4 "it is 40"
        """

    Scenario: steps that do not load, and no time to play the starting commit
      When the step of the project writes "packages/core/features/steps/more.mjs":
        """
        throw Object.assign(new Error('no'), { stack: 'these steps do not load' });
        """
      And the host plays the check "scenarios" of the project, the time gone when the runner starts for the 2. time
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 0 fail without it too, 4 not settled, 0 not played.
        Not settled: "packages/core/features/index.feature" line 2 "it is 41"
            | its runner ended before it began (exit 1)
        """

    Scenario: the files named after a changed file are played first, and those no time was left for are named
      Given its starting commit holds "packages/core/features/idle.feature":
        """
        Feature: named otherwise
          Scenario: it is left
            Given nothing
        """
      And its starting commit holds "packages/core/features/folder/last.feature":
        """
        Feature: named otherwise, in a folder
          Scenario: it is left
            Given nothing
        """
      And its starting commit holds "packages/core/features/index-first.feature":
        """
        Feature: near the file, and played
          Scenario: it passes
            Given nothing
        """
      And its starting commit holds "packages/core/features/index-more.feature":
        """
        Feature: near the file too
          Scenario: it is stopped
            Given a step the limit stops
        """
      And its starting commit holds "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario: it passes
            Given nothing
        """
      When the step of the project sets the answer to 42
      And the step of the project writes "data/other.mjs":
        """
        export const other = 1;
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Feature files played beside them: those of data, packages/core. The Gate alone plays the others.
        Scenarios the starting commit already has: 1 pass, 0 fail with the change alone, 0 fail without it too, 0 not settled, 4 not played.
        Not played, wholly or in part, since no time was left:
            "packages/core/features/index-more.feature"
            "packages/core/features/index.feature"
            "packages/core/features/folder/last.feature"
            "packages/core/features/idle.feature"
        """

  Rule: witness plays the scenarios of the change on the code of the starting commit, and refuses nothing

    Scenario: one that is red there, one that is green, and one the starting commit already has
      Given its starting commit holds "features/answer.feature":
        """
        Feature: the answer
          Scenario: it stays
            Given nothing
        """
      When the step of the project sets the answer to 42
      And the step of the project writes "features/answer.feature":
        """
        Feature: the answer
          Scenario: it stays
            Given nothing
          Scenario: it is 42
            Then the answer is 42
            And nothing
          Scenario: it is a number
            Given a step the change writes
        """
      And the step of the project writes "features/steps/more.mjs":
        """
        import { Given } from '@cucumber/cucumber';
        Given('a step the change writes', () => {});
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints exactly:
        """
        The code of the starting commit, played with the tests of the change. This check refuses nothing.
        Scenarios the change adds or edits: 1 red, 1 green, 0 not played.
        Scenarios the starting commit already has in the same files: 0 red, 1 green, 0 not played.
        Step files that do not load there, and were left out: 0.
        Taken from the change: its 2 files under a folder of features. Left as they were: 1.
        tsc -b: exit 0.
        3 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Red, of the change: "features/answer.feature" line 4 "it is 42"
            | the answer is 41
        Green, of the change:
            "features/answer.feature" line 7 "it is a number"
        """
      And the check of the project left the worktree and the temporary folder as they were

    # expected because: the reader has to know which red is the proof of the change
    Scenario: a red of the starting commit is told apart from one of the change, though they have the same reason
      Given its starting commit holds "features/answer.feature":
        """
        Feature: the answer
          Scenario: it always failed
            Then the answer is 42
        """
      When the step of the project writes "features/answer.feature":
        """
        Feature: the answer
          Scenario: it always failed
            Then the answer is 42
          Scenario: it is new
            Then the answer is 42
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 red, 0 green, 0 not played.
        Scenarios the starting commit already has in the same files: 1 red, 0 green, 0 not played.
        Red, of the change: "features/answer.feature" line 4 "it is new"
            | the answer is 41
        Red, already there: "features/answer.feature" line 2 "it always failed"
            | the answer is 41
        """

    # expected because: one step file that names something new must not hide what the others establish
    Scenario: step files that name what the starting commit does not have are left out, and the others are played
      When the step of the project writes "packages/core/src/other.ts":
        """
        export const other = 1;
        """
      And the step of the project writes "packages/core/features/steps/more.mjs":
        """
        import { other } from '../../dist/other.js';
        import { Given } from '@cucumber/cucumber';
        Given('the other', () => other);
        """
      And the step of the project writes "packages/core/features/steps/thrown.mjs":
        """
        throw 'a text';
        """
      And the step of the project writes "packages/core/features/other.feature":
        """
        Feature: the other
          Scenario: it is there
            Given the other
          Scenario: it is 42
            Then the answer is 42
            And the other
          Scenario: it is 41
            Then the answer is 41
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        The code of the starting commit, played with the tests of the change. This check refuses nothing.
        Scenarios the change adds or edits: 1 red, 1 green, 1 not played.
        Step files that do not load there, and were left out: 2.
        Taken from the change: its 3 files under a folder of features. Left as they were: 1.
        Does not load there: "packages/core/features/steps/thrown.mjs"
            | a text
        Red, of the change: "packages/core/features/other.feature" line 4 "it is 42"
            | the answer is 41
        Green, of the change:
            "packages/core/features/other.feature" line 7 "it is 41"
        Not played, wholly or in part, since a step of theirs is not written, or is in a file that does not load there:
            "packages/core/features/other.feature" line 2 "it is there"
        """
      And one line the check of the project prints holds "Does not load there: \"packages/core/features/steps/more.mjs\""
      And no line the check of the project prints holds "This check establishes nothing"

    Scenario: a step nobody wrote is red when every step file loads
      When the step of the project writes "features/answer.feature":
        """
        Feature: the answer
          Scenario: nobody wrote it
            Given something else
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 red, 0 green, 0 not played.
        Red, of the change: "features/answer.feature" line 2 "nobody wrote it"
            | UNDEFINED
        """

    # expected because: a check that saw nothing and says nothing of it is taken for one that saw nothing wrong
    Scenario: a witness that could play no scenario of the change says so first, and why
      When the step of the project writes "features/steps/answer.mjs":
        """
        import { other } from '@fixture/core';
        """
      And the step of the project writes "features/answer.feature":
        """
        Feature: the answer
          Scenario: it is 42
            Then the answer is 42
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        This check establishes nothing of the change: step files it needs do not load on the code of the starting commit.
        The code of the starting commit, played with the tests of the change. This check refuses nothing.
        Scenarios the change adds or edits: 0 red, 0 green, 1 not played.
        Step files that do not load there, and were left out: 1.
        """

    Scenario: a step file that does not load there is said once, though a scenario ends the runner and another starts
      When the step of the project writes "features/steps/more.mjs":
        """
        throw 'a text';
        """
      And the step of the project writes "features/a.feature":
        """
        Feature: a
          Scenario: a ends the runner
            Given a step that ends the runner with 3
          Scenario: a is left
            Given nothing
        """
      And the step of the project writes "features/b.feature":
        """
        Feature: b
          Scenario: b skips itself
            Given a step that skips itself
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints exactly:
        """
        The code of the starting commit, played with the tests of the change. This check refuses nothing.
        Scenarios the change adds or edits: 1 red, 0 green, 2 not played.
        Scenarios the starting commit already has in the same files: 0 red, 0 green, 0 not played.
        Step files that do not load there, and were left out: 1.
        Taken from the change: its 3 files under a folder of features. Left as they were: 0.
        tsc -b: exit 0.
        3 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Does not load there: "features/steps/more.mjs"
            | a text
        Not played: "features/a.feature" line 4 "a is left"
            | its runner ended before it began (exit 3)
            | This Node.js version (v26.11.1) has not been tested with this version of Cucumber; it should work normally, but please raise an issue if you see anything unexpected.
        Not played: "features/b.feature" line 2 "b skips itself"
            | it skips itself
        Red, of the change: "features/a.feature" line 2 "a ends the runner"
            | it ended its runner (exit 3)
            | This Node.js version (v26.11.1) has not been tested with this version of Cucumber; it should work normally, but please raise an issue if you see anything unexpected.
        """

    Scenario: a runner that ends before it plays anything there shows no red
      When the step of the project writes "features/steps/more.mjs":
        """
        process.exit(6);
        """
      And the step of the project writes "features/answer.feature":
        """
        Feature: the answer
          Scenario: it is 42
            Then the answer is 42
          Scenario: it is 43
            Then the answer is 43
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        This check establishes nothing of the change: none of its scenarios was played to its end there.
        Scenarios the change adds or edits: 0 red, 0 green, 2 not played.
        Step files that do not load there, and were left out: 0.
        Not played: "features/answer.feature" line 2 "it is 42"
            | its runner ended before it began (exit 6)
        For the same reason:
            "features/answer.feature" line 4 "it is 43"
        """

    Scenario: a runner the machine kills there is not established
      When the step of the project writes "features/answer.feature":
        """
        Feature: the answer
          Scenario: it is 41
            Then the answer is 41
          Scenario: it is killed
            Given a step the machine stops
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: something outside the check ended a runner.
        The code of the starting commit, played with the tests of the change. This check refuses nothing.
        Scenarios the change adds or edits: 0 red, 1 green, 1 not played.
        Not played, wholly or in part, since something outside the check ended their runner:
            "features/answer.feature" line 4 "it is killed"
        """

    Scenario: a feature file that cannot be read shows nothing, and is named
      When the step of the project writes "features/broken.feature":
        """
        Feature: broken
          This is not a step
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        This check establishes nothing of the change: it found no scenario the change adds or edits.
        Scenarios the change adds or edits: 0 red, 0 green, 0 not played.
        Not played: "features/broken.feature"
        """

    Scenario: a change without a feature file, and one whose files start sandboxes
      When the step of the project writes "features/sandbox/escape.feature":
        """
        Feature: a sandbox
          Scenario: it starts one
            Given nothing
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints exactly:
        """
        The change adds or edits no feature file this check can play: it says nothing of the starting commit.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Not played, wholly or in part, since they start sandboxes, and this check is one:
            "features/sandbox/escape.feature"
        """

    Scenario: what no time was left for is named
      When the step of the project writes "features/late.feature":
        """
        Feature: late
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "witness" of the project, the compiler taking 2 of the 3 minutes it has
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        This check establishes nothing of the change: none of its scenarios was played to its end there.
        Scenarios the change adds or edits: 0 red, 0 green, 1 not played.
        Not played, wholly or in part, since no time was left:
            "features/late.feature" line 2 "it passes"
        """

  Rule: what a scenario says of the change is read from the table that rattle/change_check is proved to print

    # expected because: the table is the only place that decides: the program follows it, whatever it says
    Scenario: the answer of the table is the one that is applied
      Given the table of the launcher answers "told" for a scenario of the change that does not pass
      When the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario: it fails
            Then the answer is 40
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Nothing that was played refuses the change.
        Scenarios the change adds or edits: 0 pass, 0 do not, 1 not played.
        """

    Scenario: the answer of the table for a whole check is the one that is applied
      Given the table of the launcher answers "accepted" for a check where something refuses
      When the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario: it fails
            Then the answer is 40
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Nothing that was played refuses the change.
        Scenarios the change adds or edits: 0 pass, 1 do not, 0 not played.
        """

    Scenario Outline: a table with <case> is no answer
      Given the table of the launcher has <case>
      When the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 75 and prints exactly:
        """
        Not established: the check could not be played.
        The check scenarios:
            | rattle/tables/change_check.tsv does not answer what this check asks
        """

      Examples:
        | case                |
        | another title       |
        | no row that answers |

  Rule: a page holds in what the host keeps of an output

    Scenario: a page as long as what the host keeps is whole
      When the step of the project sets the answer to 42
      And the host plays the check "compile" of the project
      And the host keeps as many bytes of the output of the check as it printed
      And the host plays the check "compile" of the project
      Then the check of the project exits with 0 and prints exactly:
        """
        The change compiles.
        tsc -b: exit 0.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        """

    Scenario: the summary is whole, each failure keeps its place, and the text of the failures shares the rest
      When the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario: a long text
            Given a step that fails with
              ```
              one
              éééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé
              ```
          Scenario: a short text
            Given a step that fails with
              ```
              short
              ```
          Scenario: another long text
            Given a step that fails with
              ```
              éééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé
              the end
              ```
        """
      And the host keeps 1100 bytes of the output of the check
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: what the change adds or edits is not shown to pass.
        Scenarios the change adds or edits: 0 pass, 3 do not, 0 not played.
        Feature files of the change that could not be played: 0.
        The scenarios the starting commit already has were not judged.
        tsc -b: exit 0.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Does not pass: "features/bad.feature" line 2 "a long text"
            | one
            | éééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé…
        Does not pass: "features/bad.feature" line 8 "a short text"
            | short
        Does not pass: "features/bad.feature" line 13 "another long text"
            | éééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé…
        """
      And what the check of the project prints holds 1099 bytes

    # expected because: one wrong line can break every scenario of a component, and its reason is what a builder needs
    Scenario: the reason that many failures share is there once, before their places, and those it cannot name are counted
      When the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario Outline: the case <case> fails
            Then the answer is <case>
            Examples:
              | case |
              | 11   |
              | 12   |
              | 13   |
              | 14   |
              | 15   |
              | 16   |
          @postgres
          Scenario Outline: the case <case> is not played
            Given nothing
            Examples:
              | case |
              | 21   |
              | 22   |
              | 23   |
              | 24   |
        """
      And the host keeps 1000 bytes of the output of the check
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: what the change adds or edits is not shown to pass.
        Scenarios the change adds or edits: 0 pass, 6 do not, 4 not played.
        Feature files of the change that could not be played: 0.
        The scenarios the starting commit already has were not judged.
        tsc -b: exit 0.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Does not pass: "features/bad.feature" line 6 "the case 11 fails"
            | the answer is 41
        For the same reason:
            "features/bad.feature" line 7 "the case 12 fails"
            "features/bad.feature" line 8 "the case 13 fails"
            "features/bad.feature" line 9 "the case 14 fails"
            and 2 more, not named here
        Not played, wholly or in part, since their tag @postgres asks for a database this check does not have:
            "features/bad.feature" line 17 "the case 21 is not played"
            and 3 more, not named here
        """

    Scenario: the reasons a page cannot hold are left out, the last ones first, and their failures named
      When the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario Outline: the case <case> fails
            Given a step that fails with
              ```
              the reason <case>, in a text that a page of this size has no room for more than a few times
              ```
            Examples:
              | case |
              | 11   |
              | 12   |
              | 13   |
              | 14   |
        """
      And the host keeps 1100 bytes of the output of the check
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        The packages are those the launcher installed.
        Does not pass: "features/bad.feature" line 9 "the case 11 fails"
            | the reason 11, in a text that a page of this size has no room for more than a few times
        Does not pass: "features/bad.feature" line 10 "the case 12 fails"
            | the reason 12, in a text that a page of this size has no room for more than a few times
        Does not pass: "features/bad.feature" line 11 "the case 13 fails"
            | the reason 13, in a text that a page of this size has no room for more than a few times
        For other reasons:
            Does not pass: "features/bad.feature" line 12 "the case 14 fails"
        """

    Scenario: the reasons a page cannot hold are left out, and those of their failures it cannot name are counted
      When the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario Outline: the case <case> fails
            Given a step that fails with
              ```
              the reason <case>, in a text that a page of this size has no room for more than a few times
              ```
            Examples:
              | case |
              | 11   |
              | 12   |
              | 13   |
              | 14   |
        """
      And the host keeps 950 bytes of the output of the check
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        The packages are those the launcher installed.
        Does not pass: "features/bad.feature" line 9 "the case 11 fails"
            | the reason 11, in a text that a page of this size has no room for more than a few times
        Does not pass: "features/bad.feature" line 10 "the case 12 fails"
            | the reason 12, in a text that a page of this size has no room for more than a few times
        For other reasons:
            Does not pass: "features/bad.feature" line 11 "the case 13 fails"
            and 1 more, not named here
        """

    Scenario: a page that holds all, one that is a byte too short, and one that holds the first reason alone
      When the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario: it fails
            Given a step that fails with
              ```
              the first reason
              ```
          Scenario: it fails too
            Given a step that fails with
              ```
              the second reason
              ```
        """
      And the host keeps 639 bytes of the output of the check
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: what the change adds or edits is not shown to pass.
        Scenarios the change adds or edits: 0 pass, 2 do not, 0 not played.
        Feature files of the change that could not be played: 0.
        The scenarios the starting commit already has were not judged.
        tsc -b: exit 0.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Does not pass: "features/bad.feature" line 2 "it fails"
            | the first reason
        Does not pass: "features/bad.feature" line 7 "it fails too"
            | the second reason
        """
      And what the check of the project prints holds 639 bytes
      When the host keeps 638 bytes of the output of the check
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: what the change adds or edits is not shown to pass.
        Scenarios the change adds or edits: 0 pass, 2 do not, 0 not played.
        Feature files of the change that could not be played: 0.
        The scenarios the starting commit already has were not judged.
        tsc -b: exit 0.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Does not pass: "features/bad.feature" line 2 "it fails"
            | the first reason
        For other reasons:
            Does not pass: "features/bad.feature" line 7 "it fails too"
        """
      When the host keeps 580 bytes of the output of the check
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Does not pass: "features/bad.feature" line 2 "it fails"
            | the first reason
        For other reasons:
        """
      And what the check of the project prints holds 580 bytes

    Scenario: a failure says its files from the root of the repository
      When the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario: it fails
            Given a step that fails in its folder
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Does not pass: "features/bad.feature" line 2 "it fails"
            | Error in <copy>/features
        """

    # expected because: a value that is the folder of the copy has to be read as it is, next to the one it was compared to
    Scenario: the folder of the copy is said by a mark, where a value is that folder alone
      When the step of the project writes "features/bad.feature":
        """
        Feature: bad
          Scenario: it fails
            Given a step that fails with its folder alone
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Does not pass: "features/bad.feature" line 2 "it fails"
            | the folder is <copy>
        """

    # expected because: the reviews look for the scenario of the change, and the old failures say nothing of it
    Scenario: the scenario the change adds is named, however many fail without the change too
      Given its starting commit holds "packages/core/features/index.feature":
        """
        Feature: near the file
          Scenario Outline: the case <case> fails without the change
            Then the answer is <case>
            Examples:
              | case |
              | 11   |
              | 12   |
              | 13   |
              | 14   |
              | 15   |
              | 16   |
              | 17   |
              | 18   |
              | 19   |
        """
      When the step of the project sets the answer to 42
      And the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it is 42
            Then the answer is 42
        """
      And the host keeps 1200 bytes of the output of the check
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 pass, 0 do not, 0 not played.
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 9 fail without it too, 0 not settled, 0 not played.
        Fail without the change too:
            and 4 more, not named here
        Passes:
            "features/good.feature" line 2 "it is 42"
        """
