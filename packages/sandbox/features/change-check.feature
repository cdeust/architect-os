Feature: the checks of a change, played by the program of the launcher (docs/design/journal/451.md)
  A review session cannot trust what the builder says of its own work, and the host played no command. The target of this
  repository now names three checks of each step: `compile`, `scenarios` and `witness`. Their program is the copy of the
  launcher the admission froze (`change-check.mjs`, `src/change-check.ts`). It judges a copy of the starting commit that
  holds each file the host says has changed, with the packages of the launcher.

  Git, the compiler and Cucumber are the installed ones. The sandbox and the entry of this repository are played by
  features/integration/change-check.feature.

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
      Then the check of the project exits with 1 and prints, among its lines and in this order:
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
        Passes: "features/answer.feature" line 2 "it is the one of the copy"
        """

    Scenario: the git of a check is the one its PATH names first
      Given the first git the host finds only says "a git of the scenario"
      When the host plays the check "compile" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: the check could not be played.
        The check compile:
            | git rev-parse --path-format=absolute --git-path objects: a git of the scenario
        """

    Scenario: the compiler is stopped when no time is left, and the change is refused
      When the step of the project sets the answer to 42
      And the host plays the check "compile" of the project once no time is left
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: the change does not compile.
        tsc -b: stopped, no time was left.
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
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: the check could not be played.
        The check compile:
            | the copy holds the tree <tree>, and the host read eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee
        """
      And the check of the project left the worktree and the temporary folder as they were

    Scenario: a starting commit Git does not have
      When the host plays the check "compile" of the project from the commit "dddddddddddddddddddddddddddddddddddddddd"
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Refused: the check could not be played.
        The check compile:
            | git checkout -q --detach dddddddddddddddddddddddddddddddddddddddd: fatal: reference is not a tree: dddddddddddddddddddddddddddddddddddddddd
        """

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
        Scenarios the starting commit already has: 1 pass, 0 fail with the change alone, 0 fail without it too, 0 failures not settled, 0 not played.
        tsc -b: exit 0.
        2 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Passes: "features/answer.feature" line 2 "it is known"
        Passes: "features/answer.feature" line 6 "it is new"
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
        Scenarios the starting commit already has: 1 pass, 0 fail with the change alone, 0 fail without it too, 0 failures not settled, 0 not played.
        Passes: "features/same.feature" line 10 "with another document"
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
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: what the change adds or edits is not shown to pass.
        Scenarios the change adds or edits: 1 pass, 3 do not, 0 not played.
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
        Not played, wholly or in part, since they skip themselves: "features/bad.feature"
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

    Scenario: a change that removes the entry of the repository is refused
      When the step of the project removes "aos"
      And the step of the project writes "features/good.feature":
        """
        Feature: good
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: the check could not be played.
        The check scenarios:
            | spawnSync ./aos ENOENT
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
            | the runner finds no scenario in it: the runner ended with 0
        """

    Scenario: a feature file that does not parse refuses the change
      When the step of the project writes "features/broken.feature":
        """
        Feature: broken
          Scenario: one
            Given nothing
          This is not a step
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Feature files of the change that could not be played: 1.
        Not played: "features/broken.feature"
            | (4:3): expected: #EOF, #TableRow, #DocStringSeparator, #StepLine, #TagLine, #ExamplesLine, #ScenarioLine, #RuleLine, #Comment, #Empty, got 'This is not a step'
        """

    Scenario: steps that do not load refuse the change
      When the step of the project writes "features/steps/more.mjs":
        """
        throw new Error('these steps do not load');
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
        Feature files of the change that could not be played: 1.
        Not played: "features/good.feature"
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
            | the runner ended with 3
        Does not pass: "features/b.feature" line 6 "b is left"
            | the runner ended with 3
        Does not pass: "features/c.feature" line 2 "c ends the runner"
            | the runner ended with 5
        """

    Scenario: a scenario the limit stops, and one it does not reach, refuse the change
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
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 1 pass, 2 do not, 0 not played.
        Feature files of the change that could not be played: 0.
        Does not pass: "features/slow.feature" line 4 "it is slow"
            | no time was left
        Does not pass: "features/slow.feature" line 6 "it is not reached"
            | no time was left
        """

    Scenario: the scenarios are stopped with as much time left as the copy took
      When the step of the project writes "features/late.feature":
        """
        Feature: late
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project, the compiler taking 2 of the 3 minutes it has
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Not played: "features/late.feature"
            | no time was left
        """

    Scenario: a feature file no time was left to read refuses the change
      When the step of the project writes "features/late.feature":
        """
        Feature: late
          Scenario: it passes
            Given nothing
        """
      And the host plays the check "scenarios" of the project, the time gone when the runner starts for the 1. time
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 pass, 0 do not, 0 not played.
        Feature files of the change that could not be played: 1.
        Not played: "features/late.feature"
            | no time was left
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
        Scenarios the change adds or edits: 0 pass, 1 do not, 0 not played.
        Feature files of the change that could not be played: 1.
        Not played: "features/b.feature"
            | no time was left
        Does not pass: "features/a.feature" line 2 "a ends the runner"
            | the runner ended with 3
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
        Scenarios the change adds or edits: 1 pass, 0 do not, 1 not played.
        Not played, wholly or in part, since they start sandboxes, and this check is one: "features/sandbox/escape.feature"
        Not played, wholly or in part, since their tag @postgres asks for a database this check does not have: "features/data.feature"
        Passes: "features/data.feature" line 6 "it reads none"
        """
      And no line the check of the project prints holds "it reads one"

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
        Passes: "features/<name>.feature" line 2 "it passes"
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
        3 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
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
        Scenarios the starting commit already has: 2 pass, 1 fail with the change alone, 1 fail without it too, 0 failures not settled, 0 not played.
        tsc -b: exit 0.
        1 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Passes on the starting commit, fails with the change: "packages/core/features/index.feature" line 2 "it is 41"
            | the answer is 42
        Fails without the change too: "packages/core/features/index.feature" line 4 "it is 40"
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
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 1 fail without it too, 0 failures not settled, 0 not played.
        Fails without the change too: "packages/core/features/index.feature" line 2 "it is 40"
        """

    Scenario: steps the change breaks refuse it, though it adds no scenario
      When the step of the project writes "packages/core/features/steps/more.mjs":
        """
        throw new Error('these steps do not load');
        """
      And the host plays the check "scenarios" of the project
      Then the check of the project exits with 1 and prints, among its lines and in this order:
        """
        Scenarios the starting commit already has: 0 pass, 2 fail with the change alone, 2 fail without it too, 0 failures not settled, 0 not played.
        Passes on the starting commit, fails with the change: "packages/core/features/index.feature" line 2 "it is 41"
        Passes on the starting commit, fails with the change: "packages/core/features/index.feature" line 8 "it passes"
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
        Scenarios the starting commit already has: 0 pass, 1 fail with the change alone, 0 fail without it too, 0 failures not settled, 0 not played.
        Passes on the starting commit, fails with the change: "packages/core/features/index.feature" line 2 "it goes on"
            | the runner ended with 4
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
        Not played, wholly or in part, since no time was left: "packages/core/features/index.feature"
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
        Scenarios the starting commit already has: 2 pass, 0 fail with the change alone, 2 fail without it too, 1 failures not settled, 0 not played.
        Failed, not settled: "packages/core/features/unsteady.feature" line 2 "it fails once"
            | the first time
        """

    Scenario: a failure of a scenario that skips itself on the starting commit is said, and refuses nothing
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
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 0 fail without it too, 1 failures not settled, 0 not played.
        Failed, not settled: "packages/core/features/index.feature" line 2 "it depends"
            | no
        """

    Scenario Outline: when the time goes <when>, a failure is said and not settled
      When the step of the project sets the answer to 42
      And the host plays the check "scenarios" of the project, the time gone when the runner starts for the <call>. time
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Nothing that was played refuses the change.
        Scenarios the starting commit already has: 2 pass, 0 fail with the change alone, 0 fail without it too, 2 failures not settled, 0 not played.
        Failed, not settled: "packages/core/features/index.feature" line 2 "it is 41"
            | the answer is 42
        Failed, not settled: "packages/core/features/index.feature" line 4 "it is 40"
            | the answer is 42
        """

      Examples:
        | when                                       | call |
        | before the file is played again            | 2    |
        | before it is played on the starting commit | 3    |

    Scenario: steps that do not load, and no time to play the starting commit
      When the step of the project writes "packages/core/features/steps/more.mjs":
        """
        throw new Error('these steps do not load');
        """
      And the host plays the check "scenarios" of the project, the time gone when the runner starts for the 3. time
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the starting commit already has: 0 pass, 0 fail with the change alone, 0 fail without it too, 1 failures not settled, 0 not played.
        Not loaded, not settled: "packages/core/features/index.feature"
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
        Scenarios the starting commit already has: 1 pass, 0 fail with the change alone, 0 fail without it too, 0 failures not settled, 4 not played.
        Not played, wholly or in part, since no time was left: "packages/core/features/index-more.feature", "packages/core/features/index.feature", "packages/core/features/folder/last.feature", "packages/core/features/idle.feature"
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
        Feature files that could not be loaded: 0.
        Taken from the change: its 2 files under a folder of features. Left as they were: 1.
        tsc -b: exit 0.
        3 files differ between the starting commit <start> and the tree <tree>, which this pass commits.
        The packages are those the launcher installed.
        Red: "features/answer.feature" line 4 "it is 42"
            | the answer is 41
        Green: "features/answer.feature" line 7 "it is a number"
        """
      And the check of the project left the worktree and the temporary folder as they were

    Scenario: tests that name what the starting commit does not have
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
      And the step of the project writes "packages/core/features/other.feature":
        """
        Feature: the other
          Scenario: it is there
            Given the other
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 red, 0 green, 0 not played.
        Feature files that could not be loaded: 1.
        Taken from the change: its 2 files under a folder of features. Left as they were: 1.
        Not loaded: "packages/core/features/other.feature"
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
        Not played, wholly or in part, since they start sandboxes, and this check is one: "features/sandbox/escape.feature"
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
        Scenarios the change adds or edits: 0 red, 0 green, 0 not played.
        Not played, wholly or in part, since no time was left: "features/late.feature"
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
        Scenarios the change adds or edits: 0 pass, 0 do not, 0 not played.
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
      Then the check of the project exits with 1 and prints exactly:
        """
        Refused: the check could not be played.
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
              éééééééééééééééééééééééééééééééééééééééé
              ```
          Scenario: a short text
            Given a step that fails with
              ```
              short
              ```
          Scenario: another long text
            Given a step that fails with
              ```
              éééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé
              the end
              ```
        """
      And the host keeps 785 bytes of the output of the check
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
            | éééééééééé…
        Does not pass: "features/bad.feature" line 8 "a short text"
            | short
        Does not pass: "features/bad.feature" line 13 "another long text"
            | ééééééééééééééééééééééééééééééé…
        """
      And what the check of the project prints holds 785 bytes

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
            | Error in features
        """
