Feature: Every feature file of the tree is played
  A feature file that no workflow plays can stay red unseen: bench/sbx/guest-contract.py, the witness of the SBX guest,
  was broken from 27 November to 18 December 2026 because its scenario lived in a feature no profile of the CI runs
  (journal §295, §296). A feature file is played by a profile of cucumber.mjs that a workflow runs, through
  `cucumber-js` or an npm script that is one, or it is a spec that the configuration of a fixture suite names
  (tools/test-gate/fixtures/suite/generate.cucumber.mjs): data that scenarios of the tree run, red on purpose. The
  files are found by a walk of the disk, as the copy of the mutation tool holds no git.

  # expected because: the gate's Linux job runs the default profile (gate-run.yml) and broker-live.yml the live one
  Scenario: the workflows run the default profile and the live profile
    Given the feature files of the tree, the profiles the workflows run and the fixture suites
    Then the workflows run the default profile and the live profile

  # expected because: a feature file that no workflow plays proves nothing, and nobody sees it turn red
  Scenario: every feature file is played by a profile a workflow runs or named by a fixture suite
    Given the feature files of the tree, the profiles the workflows run and the fixture suites
    Then every feature file is played by a profile a workflow runs or named by a fixture suite

  # expected because: a file outside the paths of every played scope is named, not passed over
  Scenario: a feature file outside every played scope is refused
    Then a feature file outside every played scope is refused

  # expected because: a profile that no command runs plays nothing, whatever a comment says of it
  Scenario: a profile that only a comment names is not run
    Then a profile that only a comment names is not run
