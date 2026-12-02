Feature: npm run admit derives the specimen proof from the replays committed in the launcher, and nothing else
  The issuer of the Step receipt no longer takes the operator's specimens file on trust (journal, §140): it derives the
  proof of every role the Step launches from the committed specimens/results.jsonl and specimens/evidence/ of its
  launcher checkout, verified as `npm run specimens -- check` verifies them, held for the model of each role, and
  refuses an operator file that disagrees. It reads those files from the commit of the launcher checkout, in its object
  store, never from the disk: an index flag that hides a change from git, a committed link and a swap of the files
  during admission change nothing it reads. Each attack below is played at the boundary of the command, on a launcher
  checkout of the scenario whose files are committed, and the refusal is named on stderr with exit code 2.
  `npm run admit -- proof` (journal, §151) prints that derived proof for the same inputs, by the same derivation, and
  writes nothing: saved, its standard output is the operator's file. The comparison stays: a proof saved before the
  replays of the launcher changed is refused.

  Background:
    Given a recorded delivery Plan input
    And the recorded proposal carries independent Define and Plan reviews
    When I prepare the Plan once
    And the operator records an approval of the preview
    And I materialize the Plan

  Scenario: The replays this repository commits hold for the models of its specimens only: a Plan whose build model none names is not admitted
    Given a launcher checkout that commits the specimens of this repository
    When the launcher checkout carries "nothing more" and the host runs npm run admit
    Then npm run admit refuses with "ADMIT_SPECIMENS_NOT_HELD" and writes no receipt

  Scenario Outline: An attack on the provenance of the specimens is refused by name: <attack>
    Given a launcher checkout whose specimens hold for the materialized Plan
    When the launcher checkout carries "<attack>" and the host runs npm run admit
    Then npm run admit refuses with "<code>" and writes no receipt

    Examples:
      | attack                                                            | code                        |
      | a forged results line                                             | ADMIT_SPECIMENS_REFUSED     |
      | evidence with one changed byte                                    | ADMIT_SPECIMENS_REFUSED     |
      | a stale prompt hash                                               | ADMIT_SPECIMENS_NOT_HELD    |
      | a launcher that is not a git checkout                             | ADMIT_SPECIMENS_UNCOMMITTED |
      | a recorded submodule under the specimens                          | ADMIT_SPECIMENS_REFUSED     |
      | a stale tool hash                                                 | ADMIT_SPECIMENS_NOT_HELD    |
      | a stale profile hash                                              | ADMIT_SPECIMENS_NOT_HELD    |
      | held replays hidden from git by assume-unchanged                  | ADMIT_SPECIMENS_NOT_HELD    |
      | held replays hidden from git by skip-worktree                     | ADMIT_SPECIMENS_NOT_HELD    |
      | a results file committed as a link to a file outside the checkout | ADMIT_SPECIMENS_REFUSED     |
      | the specimens folder committed as a link to an excluded folder    | ADMIT_SPECIMENS_REFUSED     |
      | held replays written on disk right after the commit check         | ADMIT_SPECIMENS_NOT_HELD    |
      | a replay recorded for another model than the build role           | ADMIT_SPECIMENS_REFUSED     |
      | replays held only for another model than the build role           | ADMIT_SPECIMENS_NOT_HELD    |
      | held replays that were never committed                            | ADMIT_SPECIMENS_UNCOMMITTED |
      | an operator file that disagrees with the held replays             | ADMIT_SPECIMENS_DISAGREE    |

  Scenario: npm run admit proof prints the proof the held replays give, as the operator's file, and writes nothing
    Given a launcher checkout whose specimens hold for the materialized Plan
    When the operator saves the specimen proof npm run admit proof prints for the materialized Plan on a clean linked worktree
    Then the saved proof is one line of JSON, the proof the held replays of the launcher give, and names no path of the host
    And npm run admit proof made no authority directory and left the home, the launcher checkout, the repository of the worktree, the Step folder and the Plan sources as they were

  Scenario: A proof saved before the replays of the launcher changed is refused, and the proof printed anew is accepted
    Given a launcher checkout whose specimens hold for the materialized Plan
    When the operator saves the specimen proof npm run admit proof prints for the materialized Plan on a clean linked worktree
    And the launcher checkout then commits a second build specimen held for the build model
    And the host runs npm run admit with the proof saved before that commit
    Then npm run admit refuses with "ADMIT_SPECIMENS_DISAGREE" and writes no receipt
    When the operator saves the specimen proof npm run admit proof prints for the materialized Plan on a clean linked worktree
    And the host runs npm run admit for the materialized Plan with the saved proof
    Then the production Step host admits the materialized folder with the issued receipt

  Scenario: npm run admit proof gives no proof on the replays this repository commits, for a Plan whose build model none names
    Given a launcher checkout that commits the specimens of this repository
    When the launcher checkout carries "nothing more" and the host runs npm run admit proof
    Then npm run admit proof refuses with "ADMIT_SPECIMENS_NOT_HELD", prints no proof and writes nothing

  Scenario Outline: npm run admit proof refuses by name what the derivation refuses, and prints no proof: <attack>
    Given a launcher checkout whose specimens hold for the materialized Plan
    When the launcher checkout carries "<attack>" and the host runs npm run admit proof
    Then npm run admit proof refuses with "<code>", prints no proof and writes nothing

    Examples:
      | attack                                                            | code                        |
      | a forged results line                                             | ADMIT_SPECIMENS_REFUSED     |
      | evidence with one changed byte                                    | ADMIT_SPECIMENS_REFUSED     |
      | a stale prompt hash                                               | ADMIT_SPECIMENS_NOT_HELD    |
      | a launcher that is not a git checkout                             | ADMIT_SPECIMENS_UNCOMMITTED |
      | a recorded submodule under the specimens                          | ADMIT_SPECIMENS_REFUSED     |
      | a stale tool hash                                                 | ADMIT_SPECIMENS_NOT_HELD    |
      | a stale profile hash                                              | ADMIT_SPECIMENS_NOT_HELD    |
      | held replays hidden from git by assume-unchanged                  | ADMIT_SPECIMENS_NOT_HELD    |
      | held replays hidden from git by skip-worktree                     | ADMIT_SPECIMENS_NOT_HELD    |
      | a results file committed as a link to a file outside the checkout | ADMIT_SPECIMENS_REFUSED     |
      | the specimens folder committed as a link to an excluded folder    | ADMIT_SPECIMENS_REFUSED     |
      | held replays written on disk right after the commit check         | ADMIT_SPECIMENS_NOT_HELD    |
      | a replay recorded for another model than the build role           | ADMIT_SPECIMENS_REFUSED     |
      | replays held only for another model than the build role           | ADMIT_SPECIMENS_NOT_HELD    |
      | held replays that were never committed                            | ADMIT_SPECIMENS_UNCOMMITTED |

  Scenario: A specimen receipt issued by npm run admit specimen never admits a product Step
    Given a launcher checkout whose specimens hold for the materialized Plan
    When the host runs npm run admit specimen for the build specimen of the launcher checkout
    Then the production Step host refuses the materialized folder with "STEP_ADMISSION_SPECIMEN_KIND"

  Scenario: npm run admit specimen refuses a specimen the committed launcher does not hold, and writes nothing
    Given a launcher checkout whose specimens hold for the materialized Plan
    When the host runs npm run admit specimen "ghost-anchor" on the launcher checkout
    Then npm run admit refuses with "ADMIT_SPECIMEN_UNKNOWN" and writes no receipt
