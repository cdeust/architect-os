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
      | features/missing.feature                      |
      | features/../features/first.feature            |
      | /features/first.feature                       |
      | features/first.feature:2                      |
      | features/first.feature --dry-run              |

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
