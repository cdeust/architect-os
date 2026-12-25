Feature: The runs of cucumber-js that judge the mutants are the gate's own, and each says what it really ran
  A run is a process of its own, given the exact lines of its scenarios, stopped at its limit with everything it
  started. It answers with the Messages it wrote, checked against the lines it was given: a scenario more, one less or
  one twice is a run that proves nothing. The scenarios below start the real cucumber-js on the fixture suite.

  Background:
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate repository can run the fixture suite with cucumber-js

  Scenario: a torn report retains an unexpected scenario started before the error
    When the replay child returns "torn report with an unexpected scenario"
    Then the replay of the observed report records:
      """
      {"selection":"scénario de rejeu inattendu : specs/second.feature:3","incomplete":true,"failure":"rapport Cucumber invalide : Expected property name or '}' in JSON at position 1 (line 1 column 2)"}
      """

  Scenario: a replay work directory outside the repository keeps using the installed engine
    When the replay writes its working files outside the repository
    Then the replay run passed within its limit

  Scenario: a truncated Messages file does not erase an execution error
    When the replay child fails after creating its Messages file
    Then the replay records the execution error from the child

  Scenario Outline: runner result reflects the actual Messages stream and process exit (<variant>)
    When the replay child returns "<variant>"
    Then the replay of the observed report records:
      """
      <result>
      """

    Examples:
      | variant                                 | result                                                                                                                                                                                               |
      | completed                               | {}                                                                                                                                                                                                   |
      | single failure                          | {"badExit":true,"failed":["specs/green.feature:4"]} |
      | one failure among two                   | {"badExit":true,"failed":["specs/green.feature:4"]} |
      | discovery failure                       | {"badExit":true,"failed":["specs/green.feature:4"]} |
      | unexpected failed scenario              | {"badExit":true,"selection":"scénario de rejeu inattendu : specs/second.feature:3"} |
      | failed report without completion        | {"badExit":true,"incomplete":true} |
      | failed report with unfinished attempt   | {"badExit":true} |
      | failed report with retried attempt      | {"badExit":true} |
      | failed report with noninitial attempt   | {"badExit":true} |
      | failing step with successful exit       | {} |
      | missing scenario                        | {"selection":"scénario de rejeu manquant : specs/second.feature:3"}                                                                                                                                  |
      | unexpected scenario                     | {"selection":"scénario de rejeu inattendu : specs/second.feature:3"}                                                                                                                                 |
      | repeated scenario                       | {"selection":"scénario de rejeu inattendu : specs/green.feature:4"}                                                                                                                                  |
      | foreign terminal                        | {"selection":"scénario de rejeu inattendu : null","failure":"fin Cucumber rattachée à un autre lot"}                                                                                                 |
      | duplicate completion                    | {"selection":"scénario de rejeu inattendu : null","failure":"lot Cucumber sans événement de fin unique"}                                                                                             |
      | unknown scenario location               | {"selection":"scénario de rejeu inattendu : null"}                                                                                                                                                   |
      | unfinished report                       | {"incomplete":true}                                                                                                                                                                                  |
      | unfinished report missing a scenario    | {"incomplete":true}                                                                                                                                                                                  |
      | no preflight acknowledgement            | {"selection":"précontrôle Cucumber non confirmé"}                                                                                                                                                    |
      | explicit refusal                        | {"selection":"fixture refused","incomplete":true,"badExit":true,"failure":"cucumber-js n’a écrit aucun rapport : aucun diagnostic"}                                                                  |
      | two missing scenarios                   | {"selection":"scénario de rejeu manquant : specs/green.feature:12, specs/second.feature:3"}                                                                                                          |
      | refusal text with a different status    | {"selection":"précontrôle Cucumber non confirmé","incomplete":true,"badExit":true,"failure":"cucumber-js n’a écrit aucun rapport : aucun diagnostic"}                                                |
      | refusal with no diagnostic              | {"selection":"précontrôle Cucumber non confirmé","incomplete":true,"badExit":true,"failure":"cucumber-js n’a écrit aucun rapport : aucun diagnostic"}                                                |
      | execution error after a complete valid report | {"badExit":true,"failure":"Error: fixture execution rejected"} |
      | crash without report                    | {"incomplete":true,"badExit":true,"failure":"cucumber-js n’a écrit aucun rapport : Error: fixture crash"}                                                                                            |

  Scenario: replacing the worktree selector cannot sabotage the independent replay harness
    When the runner snapshots the selector and then the worktree copy is replaced
    Then the replay run passed within its limit

  Scenario: the replay runner measures each run and kills what the run left behind
    Given the gate repository holds a scenario that leaves a child process behind
    When the replay runner runs "specs/orphan.feature:3" once within 600000 ms
    Then the replay runner measured the run, within its wall time
    And the child process left behind is gone
    And the replay runner left no file descriptor open

  Scenario Outline: a run says which scenarios failed, where it broke, and what it played until it stopped: <what>
    Given the gate repository holds the fixture specs "green.feature, second.feature, failed.feature, retried.feature, hook.feature"
    When the replay runner plays "<scenarios>" <how>
    Then the replay run failed in "<failed>", broke in "<broke>" and played "<played>"

    Examples:
      | what                                    | how                     | scenarios                                                                                      | failed                                          | broke                  | played                                        |
      | all pass                                | to their end            | specs/green.feature:4, specs/green.feature:12                                                  |                                                 |                        | specs/green.feature:4, specs/green.feature:12 |
      | two fail, and both are run              | to their end            | specs/green.feature:4, specs/failed.feature:3, specs/second.feature:3, specs/retried.feature:3 | specs/failed.feature:3, specs/retried.feature:3 | specs/failed.feature:3 | specs/green.feature:4, specs/failed.feature:3 |
      | the first that fails ends it            | up to the first failure | specs/green.feature:4, specs/failed.feature:3, specs/second.feature:3, specs/retried.feature:3 | specs/failed.feature:3                          | specs/failed.feature:3 | specs/green.feature:4, specs/failed.feature:3 |
      | a hook breaks it, and names no scenario | up to the first failure | specs/green.feature:4, specs/hook.feature:4, specs/second.feature:3                            |                                                 | specs/hook.feature:4   | specs/green.feature:4, specs/hook.feature:4   |

  Scenario Outline: a run broke in a scenario only when its report shows it there: <variant>
    When the replay child returns "<variant>"
    Then the replay run failed in "", broke in "<broke>" and played "<played>"

    Examples:
      | variant                                                              | broke                  | played                                        |
      | a report cut in its second scenario                                  | specs/second.feature:3 | specs/green.feature:4, specs/second.feature:3 |
      | a report cut after its second scenario, whose last step did not pass | specs/second.feature:3 | specs/green.feature:4, specs/second.feature:3 |
      | a report cut between two scenarios                                   |                        | specs/green.feature:4                         |
      | a report torn as its second scenario begins                          |                        | specs/green.feature:4                         |
      | a complete report whose cleanup did not pass                         |                        | specs/green.feature:4, specs/second.feature:3 |

  Scenario: a run that began no scenario may have stopped at any it was given
    When the replay child returns "crash without report"
    Then the replay run began no scenario, and played "specs/green.feature:4"

  Scenario: a run stopped in a scenario that never gives its thread back says that it was in that one
    When a run within 5000 ms is stopped in a scenario that holds its thread
    Then the run was stopped, its selection confirmed
    And the replay run failed in "", broke in "specs/held.feature:9" and played "specs/held.feature:3, specs/held.feature:6, specs/held.feature:9"

  Scenario: a run that writes a megabyte to its standard output is not blocked by it
    Given the gate repository holds a scenario that writes a megabyte to its standard output
    When the replay runner runs "specs/chatty.feature:3" once within 20000 ms
    Then the replay run passed within its limit

  Scenario: the replay refuses another scenario added by the Cucumber profile
    Given the gate repository file "cucumber.mjs" reads:
      """
      export default {};
      export const replay = { import: ['specs/steps/*.mjs'], paths: ['specs/second.feature'] };
      """
    When the replay runner runs "specs/green.feature:4" once within 20000 ms
    Then the replay refuses its scenario selection with "scénario de rejeu inattendu : specs/second.feature:3"

  Scenario: a completed replay that skipped a selected scenario cannot confirm a kill
    Given the gate repository file "cucumber.mjs" reads:
      """
      export default {};
      export const replay = { import: ['specs/steps/*.mjs'], tags: '@no-scenario-has-this-tag' };
      """
    When the replay runner runs "specs/green.feature:4" once within 20000 ms
    Then the replay refuses its scenario selection with "scénario de rejeu manquant : specs/green.feature:4"

  Scenario: Replayed tests inherit normal test settings without acquiring the host lease
    Then the actual replay subprocess keeps ordinary test variables and drops the Gate lease

  Scenario Outline: the limit of a run is three times what its scenarios lasted plus ten seconds, in whole ms: <lasted>
    Then the detect limit of scenarios of <lasted> ms is <limit> ms

    Examples:
      | lasted  | limit |
      | 2000    | 16000 |
      | 0.5     | 10002 |

  Scenario: only a complete first attempt with a failed Gherkin step names a scenario that failed
    Then no scenario failed in malformed attempts, failing hooks and an invalid selection

  Scenario Outline: the replay refuses an invalid scenario list before launching Cucumber
    When the replay runner is given the following scenario list:
      """
      <locations>
      """
    Then the invalid replay selection creates no run artifacts

    Examples:
      | locations                                         |
      | []                                                |
      | ["specs/green.feature"]                           |
      | ["specs/green.feature:4","specs/green.feature:4"] |
      | ["specs/green.feature:4","specs/*.feature:4"]     |
      | ["specs/../specs/green.feature:4"]                |
      | ["/specs/green.feature:4"]                        |
      | ["../specs/green.feature:4"]                      |
      | ["-specs/green.feature:4"]                        |
      | ["specs/@green.feature:4"]                        |
      | ["specs/green.feature:0"]                         |
      | ["specs/green.feature:04"]                        |
      | ["specs/green.feature:٤"]                         |
      | ["specs/green.feature:9007199254740992"]          |
      | ["prefix:specs/green.feature:4"]                  |
      | ["specs/green.feature:4suffix"]                   |

  Scenario Outline: the instrumented runner can exercise each replay selection decision
    When the instrumented runner exercises the replay selector with "<variant>"
    Then the replay selector exits with <status> and authorizes execution <calls> times with "<diagnostic>"

    Examples:
      | variant        | status | calls | diagnostic                         |
      | success        | 0      | 1     | AOS_REPLAY_PLAN_VALID               |
      | discovery      | 0      | 1     | AOS_REPLAY_PLAN_VALID              |
      | step failed    | 1      | 1     | AOS_REPLAY_PLAN_VALID               |
      | execution error | 1     | 1     | AOS_REPLAY_EXECUTION: Error: fixture execution failure |
      | format         | 2      | 0     | le profil de rejeu écrit un autre rapport |
      | profile absent | 2      | 0     | précontrôle Cucumber impossible    |
      | no profile     | 2      | 0     | arguments de rejeu invalides       |
      | no report      | 2      | 0     | arguments de rejeu invalides       |
      | no locations   | 2      | 0     | arguments de rejeu invalides       |
      | extra          | 2      | 0     | scénario de rejeu inattendu : specs/second.feature:3 |
      | missing        | 2      | 0     | scénario de rejeu manquant : specs/green.feature:9999 |
      | duplicate      | 2      | 0     | scénario de rejeu répété           |
      | syntax         | 2      | 0     | sources de rejeu illisibles        |
      | shard          | 2      | 0     | profil de rejeu invalide           |
      | retry          | 2      | 0     | profil de rejeu invalide           |
      | dryRun         | 2      | 0     | profil de rejeu invalide           |
      | failFast       | 2      | 0     | profil de rejeu invalide           |
      | parallel       | 2      | 0     | profil de rejeu invalide           |
      | plugins        | 2      | 0     | profil de rejeu invalide           |

  Scenario: a run is stopped at the limit it was given for its scenarios
    When a scenario that never ends is run within 20 ms
    Then the run was stopped, its selection confirmed

  Scenario Outline: a run has a bound for its start and another, its limit, for its scenarios: <what>
    When a run within 5000 ms <what>
    Then the bounds that held it are "<bounds>"
    And the run <outcome>

    Examples:
      | what                                | bounds                      | outcome                              |
      | goes to its end                     | 300000 lifted, 5000 lifted  | was not stopped                      |
      | is a discovery that goes to its end | 300000 lifted, 5000 lifted  | was not stopped                      |
      | is stopped in a scenario            | 300000 lifted, 5000 stopped | was stopped, its selection confirmed |
      | is stopped while it loads its steps | 300000 stopped, 5000 lifted | was stopped, its selection confirmed |

    Examples: it had not confirmed its selection: no scenario ever ran
      | what                                                   | bounds                      | outcome                                                                                     |
      | is stopped before it confirmed its selection           | 300000 stopped, 5000 lifted | was stopped, and "run coupé avant d’avoir confirmé sa sélection : il ne dit rien du mutant" |
      | is killed by another before it confirmed its selection | 300000 lifted, 5000 lifted  | was not stopped, and "précontrôle Cucumber non confirmé"                                    |

  Scenario: a bound stops what it holds once, at its time, and never once it is lifted
    Then a bound of 1000 ms stops after 1000 ms, and one lifted after 999 ms never does

  Scenario: a non-zero exit with fully successful steps names no scenario that failed
    When the replay child returns "non-zero exit after completion"
    Then the replay of the observed report records:
      """
      {"badExit":true}
      """

  Scenario: twenty thousand scenarios of one feature reach the child in a file, past what a command line can hold
    When the replay runner is given 20000 scenarios of one feature
    Then the replay child received them all, in order

  Scenario Outline: the scenarios of a feature are one path with all their lines: <locations>
    Then the paths of the scenarios "<locations>" are "<paths>"

    Examples:
      | locations                                                          | paths                                      |
      | specs/a.feature:3                                                  | specs/a.feature:3                          |
      | specs/a.feature:3, specs/a.feature:7                               | specs/a.feature:3:7                        |
      | specs/a.feature:3, specs/b.feature:4, specs/a.feature:12           | specs/a.feature:3:12, specs/b.feature:4    |
