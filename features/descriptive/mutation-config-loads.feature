Feature: the configurations of the mutation tool load the way they are started

  The mutation tool imports its configuration with plain Node. A source file that imports another by its `.js` name does
  not resolve there: on 24 November 2026 the sixteen hosted lanes stopped at this import while the whole suite was
  green, because no scenario loaded the file.

  Scenario Outline: plain Node imports <file>
    Then plain Node imports "<file>", whose test runner is "<runner>" and whose Cucumber profile is "<profile>"

    Examples:
      | file                                 | runner         | profile  |
      | stryker.config.mjs                   | cucumber       | mutation |
      | tools/test-gate/first-run.config.mjs | gate-first-run | replay   |

  Scenario Outline: the first run is chosen by its file, in <place>, and by no variable that its scenarios would inherit
    The first run plays the whole mutation profile. A variable that turned stryker.config.mjs into its configuration made
    the scenarios that load that file read the wrong one, and every first run fail.

    Then "<place>" starts the first run with its own file and gives it no variable
    And the first run chosen by a variable in "<place>" is refused

    Examples:
      | place                           |
      | .github/workflows/gate-lane.yml |
      | tools/test-gate/gate.sh         |
