Feature: the additional verification of whole features selected by the host
  The launcher checks its exact copy with its own packages. A green process exit alone
  cannot establish that the scenarios and steps it counted were actually played.

  Background:
    Given a project of one package, whose answer is 41
    And its starting commit holds "package.json":
      """
      {
        "name": "fixture",
        "type": "module",
        "workspaces": ["packages/core"],
        "scripts": {
          "typecheck": "tsc -b",
          "test:files": "FORCE_COLOR=1 node node_modules/@cucumber/cucumber/bin/cucumber.js --profile replay"
        }
      }
      """
    And its starting commit holds "features/first.feature":
      """
      Feature: first
        Scenario: the answer
          Then the answer is 41
      """

  Scenario: a single scenario and step in a physical file
    When the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 0 and prints exactly:
      """
      Tree <tree>.
      ./aos -- npm run typecheck: exit 0.
      ./aos -- npm run test:files -- features/first.feature: exit 0.
      1 scenario passed, 1 step passed, none skipped.
      """
    And the check of the project started the runner 3 times
    And the check of the project left the worktree and the temporary folder as they were

  Scenario: a compiler diagnostic on the copy stops both selected commands
    When the step of the project writes "packages/core/src/index.ts":
      """
      export const answer: number = 'forty-one';
      """
    And the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      The copy did not compile.
      """
    And the check of the project started the runner 0 times
    And the check of the project left the worktree and the temporary folder as they were

  Scenario: the selection cannot establish anything when the workspaces cannot be linked
    When the step of the project writes "packages/core/package.json":
      """
      {}
      """
    And the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 75 and prints exactly:
      """
      The exact selection could not be verified on the copy.
      """
    And the check of the project started the runner 0 times
    When the host plays the check "scenarios" of the project
    Then the check of the project exits with 1 and prints, among its lines and in this order:
      """
      Refused: the packages of the change cannot be linked.
      """
    When the host passes "features/first.feature" to the compile check
    Then the check of the project exits with 1 and prints, among its lines and in this order:
      """
      Refused: the packages of the change cannot be linked.
      """
    And the check of the project left the worktree and the temporary folder as they were

  Scenario: selected files do not mask the reason for an interrupted compile check
    Given the first git the host finds only says "the compiler cannot read its tree"
    When the host passes "features/first.feature" to the compile check
    Then the check of the project exits with 75 and prints exactly:
      """
      Not established: the check could not be played.
      The check compile:
          | git rev-parse --path-format=absolute --git-path objects: the compiler cannot read its tree
      """
    And the check of the project started the runner 0 times
    When the host plays the check "scenarios" of the project
    Then the check of the project exits with 75 and prints exactly:
      """
      Not established: the check could not be played.
      The check scenarios:
          | git rev-parse --path-format=absolute --git-path objects: the compiler cannot read its tree
      """
    And the check of the project started the runner 0 times

  Scenario: all host evidence must fit, including the last byte
    When the host verifies the selected features "features/first.feature" on the copied project
    And the host keeps as many bytes of the output of the check as it printed
    And the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 0 and prints exactly:
      """
      Tree <tree>.
      ./aos -- npm run typecheck: exit 0.
      ./aos -- npm run test:files -- features/first.feature: exit 0.
      1 scenario passed, 1 step passed, none skipped.
      """
    When the host keeps one byte less than the output of the check
    And the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      The report would be incomplete.
      """
    And the output of the check fits the host limit
    And the check of the project left the worktree and the temporary folder as they were

  Scenario: the changed selection includes each example and its background
    When the step of the project writes "packages/core/features/second.feature":
      """
      Feature: second
        Background:
          Given nothing
        Scenario Outline: example <number>
          Then the answer is <number>
          Examples:
            | number |
            | 41     |
            | 41     |
      """
    And the host verifies the selected features "features/first.feature packages/core/features/second.feature" on the copied project
    Then the check of the project exits with 0 and prints exactly:
      """
      Tree <tree>.
      ./aos -- npm run typecheck: exit 0.
      ./aos -- npm run test:files -- features/first.feature packages/core/features/second.feature: exit 0.
      3 scenarios passed, 5 steps passed, none skipped.
      """
    And the check of the project left the worktree and the temporary folder as they were

  Scenario Outline: <path> is not a selection of whole physical features
    When the step of the project links "features/alias.feature" to "first.feature"
    And the step of the project links "features/broken.feature" to "missing.feature"
    And the host verifies the selected features "<path>" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      The feature selection is invalid or cannot be played.
      """
    And the check of the project started the runner 0 times
    And the check of the project left the worktree and the temporary folder as they were

    Examples:
      | path                                          |
      |                                               |
      | features/first.feature features/first.feature  |
      | features/alias.feature                        |
      | features/broken.feature                       |
      | features/missing.feature                      |
      | features/../features/first.feature            |
      | /features/first.feature                       |
      | features/first.feature:2                      |
      | features/first.feature --dry-run              |

  Scenario: the resolved name of a regular feature changes before its verification
    When the host finds a new physical name for "features/first.feature" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      The feature selection is invalid or cannot be played.
      """
    And the check of the project started the runner 0 times

  Scenario Outline: the file exists but <reason>
    Given its starting commit holds "<path>":
      """
      Feature: second
        Scenario: ordinary
          Given nothing
        <tag>
        Scenario: second
          Given nothing
      """
    When the host receives the feature selection '<selection>' on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      The feature selection is invalid or cannot be played.
      """
    And the check of the project started the runner 0 times

    Examples:
      | reason                          | path                            | tag       | selection                               |
      | the name starts with a dash     | features/-example.feature       |           | ["features/-example.feature"]           |
      | the name contains a space       | features/bad name.feature       |           | ["features/bad name.feature"]           |
      | the name is not a feature       | features/other.txt              |           | ["features/other.txt"]                  |
      | the feature needs a sandbox     | features/sandbox/other.feature  |           | ["features/sandbox/other.feature"]      |
      | one scenario needs a database   | features/other.feature          | @postgres | ["features/other.feature"]              |
      | the input is a string           | features/other.feature          |           | "features/other.feature"                |
      | the input includes a non-string | features/other.feature          |           | ["features/other.feature",13]           |
      | the input is a null selection   | features/other.feature          |           | null                                    |

  Scenario: an empty feature cannot be hidden behind another feature that runs
    When the step of the project writes "features/empty.feature":
      """
      Feature: empty
      """
    And the host verifies the selected features "features/first.feature features/empty.feature" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      The feature selection is invalid or cannot be played.
      """
    And the check of the project started the runner 0 times

  Scenario: a scenario that skips itself does not establish a pass
    When the step of the project writes "features/skip.feature":
      """
      Feature: skip
        Scenario: a skipped step
          Given a step that skips itself
      """
    And the host verifies the selected features "features/skip.feature" on the copied project
    Then the check of the project exits with 1 and prints, among its lines and in this order:
      """
      The exact selection was not shown to pass.
      """
    And the check of the project left the worktree and the temporary folder as they were

  Scenario: no test starts when the project's typecheck returns a nonzero exit
    Given its starting commit holds "package.json":
      """
      {"name":"fixture","workspaces":["packages/core"],"scripts":{"typecheck":"exit 1"}}
      """
    When the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      ./aos -- npm run typecheck: exit 1.
      Typecheck failed.
      """
    And the check of the project started the runner 1 time

  Scenario: the change cannot replace the verification runner
    When the step of the project writes "scripts/test-files.mjs":
      """
      process.exit(0)
      """
    And the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      The change edits the verification entry.
      """
    And the check of the project started the runner 0 times

  Scenario Outline: the selection cannot approve a change to its own input <path>
    When the step of the project writes "<path>":
      """
      changed
      """
    And the step of the project sets the answer to 42
    And the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      The change edits the verification entry.
      """
    And the check of the project compiled 0 trees
    And the check of the project started the runner 0 times

    Examples:
      | path                                    |
      | .nvmrc                                  |
      | package.json                            |
      | package-lock.json                       |
      | .npmrc                                  |
      | cucumber.mjs                            |
      | scripts/require-run.mjs                 |
      | scripts/test-files-plugin.mjs           |
      | packages/sandbox/require-run.mjs        |
      | packages/sandbox/src/runtime-context.ts |

  Scenario Outline: a successful process with <fault> is insufficient
    Given its starting commit holds "package.json":
      """
      {"name":"fixture","workspaces":["packages/core"],"scripts":{"typecheck":"tsc -b","test:files":"node report.mjs"}}
      """
    And its starting commit holds "report.mjs":
      """
      console.log('private output');
      console.log('<summary>');
      console.log('0m00.001s (executing steps: 0m00.001s)');
      """
    When the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      ./aos -- npm run typecheck: exit 0.
      ./aos -- npm run test:files -- features/first.feature: exit 0.
      The exact selection was not shown to pass.
      """
    And no line the check of the project prints holds "private output"

    Examples:
      | fault                      | summary                                                            |
      | no counts                  |                                                                    |
      | too many scenarios         | 2 scenarios (2 passed)\\n1 step (1 passed)                           |
      | too many steps             | 1 scenario (1 passed)\\n2 steps (2 passed)                           |
      | contradictory results      | 1 step (1 skipped)\\n1 scenario (1 passed)\\n1 step (1 passed)      |
      | earlier double-digit total | 10 steps (10 failed)\\n1 scenario (1 passed)\\n1 step (1 passed)   |

  Scenario: a line of ordinary text that mentions a count is not an extra Cucumber total
    Given its starting commit holds "package.json":
      """
      {"name":"fixture","workspaces":["packages/core"],"scripts":{"typecheck":"tsc -b","test:files":"node report.mjs"}}
      """
    And its starting commit holds "report.mjs":
      """
      console.log('Preparing 1 scenario for this selection.');
      console.log('1 scenario (1 passed)');
      console.log('1 step (1 passed)');
      console.log('0m00.001s (executing steps: 0m00.001s)');
      """
    When the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 0 and prints exactly:
      """
      Tree <tree>.
      ./aos -- npm run typecheck: exit 0.
      ./aos -- npm run test:files -- features/first.feature: exit 0.
      1 scenario passed, 1 step passed, none skipped.
      """

  Scenario: a summary without Cucumber's final duration is not a complete run
    Given its starting commit holds "package.json":
      """
      {"name":"fixture","workspaces":["packages/core"],"scripts":{"typecheck":"tsc -b","test:files":"node report.mjs"}}
      """
    And its starting commit holds "report.mjs":
      """
      console.log('1 scenario (1 passed)');
      console.log('1 step (1 passed)');
      console.log('interrupted');
      """
    When the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 1 and prints, among its lines and in this order:
      """
      The exact selection was not shown to pass.
      """
    And the check of the project started the runner 2 times

  Scenario: the independent run detects a failure among several reported successes
    Given its starting commit holds "package.json":
      """
      {"name":"fixture","workspaces":["packages/core"],"scripts":{"typecheck":"tsc -b","test:files":"node report.mjs"}}
      """
    And its starting commit holds "report.mjs":
      """
      console.log('2 scenarios (2 passed)');
      console.log('2 steps (2 passed)');
      console.log('0m00.001s (executing steps: 0m00.001s)');
      """
    When the step of the project writes "features/second.feature":
      """
      Feature: second
        Scenario: wrong answer
          Then the answer is 42
      """
    And the host verifies the selected features "features/first.feature features/second.feature" on the copied project
    Then the check of the project exits with 1 and prints, among its lines and in this order:
      """
      The launcher could not confirm every scenario by its recorded events.
      """
    And the check of the project started the runner 3 times

  Scenario: plausible counts with a failing scenario do not establish success
    Given its starting commit holds "package.json":
      """
      {"name":"fixture","workspaces":["packages/core"],"scripts":{"typecheck":"tsc -b","test:files":"node report.mjs"}}
      """
    And its starting commit holds "report.mjs":
      """
      console.log('1 scenario (1 passed)');
      console.log('1 step (1 passed)');
      console.log('0m00.001s (executing steps: 0m00.001s)');
      """
    When the step of the project writes "features/first.feature":
      """
      Feature: first
        Scenario: wrong answer
          Then the answer is 42
      """
    And the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      ./aos -- npm run typecheck: exit 0.
      ./aos -- npm run test:files -- features/first.feature: exit 0.
      The launcher could not confirm every scenario by its recorded events.
      """

  Scenario: a change to the tested copy voids an otherwise successful run
    Given its starting commit holds "package.json":
      """
      {"name":"fixture","workspaces":["packages/core"],"scripts":{"typecheck":"node mutate.mjs"}}
      """
    And its starting commit holds "mutate.mjs":
      """
      import { writeFileSync } from 'node:fs';
      writeFileSync('features/first.feature', 'Feature: replacement');
      """
    When the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 75 and prints exactly:
      """
      The exact selection could not be verified on the copy.
      """
    And the check of the project started the runner 1 time
    And the check of the project left the worktree and the temporary folder as they were

  Scenario: a stopped typecheck gives no proof
    When the host verifies the selected features "features/first.feature" on the copied project with a timeout at typecheck
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      ./aos -- npm run typecheck: stopped, no time was left.
      Typecheck failed.
      """
    And the check of the project started the runner 1 time
    And the check of the project left the worktree and the temporary folder as they were

  Scenario: the copy and compilation time remains available for final cleanup
    When the host verifies "features/first.feature" with compilation taking 1 of 3 minutes
    Then each selected command of the project has 1 minute left
    And the check of the project exits with 0 and prints exactly:
      """
      Tree <tree>.
      ./aos -- npm run typecheck: exit 0.
      ./aos -- npm run test:files -- features/first.feature: exit 0.
      1 scenario passed, 1 step passed, none skipped.
      """

  Scenario: a valid count cannot turn a failed command into a pass
    Given its starting commit holds "package.json":
      """
      {"name":"fixture","workspaces":["packages/core"],"scripts":{"typecheck":"tsc -b","test:files":"node report.mjs"}}
      """
    And its starting commit holds "report.mjs":
      """
      console.log('1 scenario (1 passed)');
      console.log('1 step (1 passed)');
      console.log('0m00.001s (executing steps: 0m00.001s)');
      process.exitCode = 1;
      """
    When the host verifies the selected features "features/first.feature" on the copied project
    Then the check of the project exits with 1 and prints exactly:
      """
      Tree <tree>.
      ./aos -- npm run typecheck: exit 0.
      ./aos -- npm run test:files -- features/first.feature: exit 1.
      The exact selection was not shown to pass.
      """
    And the check of the project left the worktree and the temporary folder as they were

  Scenario: a feature selection affects only the explicit scenarios request that carries it
    When the host passes "features/missing.feature" to the compile check
    Then the check of the project exits with 0 and prints, among its lines and in this order:
      """
      The change compiles.
      """
    And the check of the project started the runner 0 times
    When the host plays the check "scenarios" of the project
    Then the check of the project exits with 0 and prints, among its lines and in this order:
      """
      Nothing that was played refuses the change.
      Scenarios the change adds or edits: 0 pass, 0 do not, 0 not played.
      """
    And the check of the project left the worktree and the temporary folder as they were
