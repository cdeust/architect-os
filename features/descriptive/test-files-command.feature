Feature: The command that runs exactly the named features
  `cucumber-js <file>` runs the whole suite, because the default profile of cucumber.mjs has paths and Cucumber adds
  the paths of the command line to those of the profile; `./aos` also drops ad-hoc environment variables, so a
  filter by variable falls back to the whole suite. `npm run test:files -- <feature path or path:line>...`
  (scripts/test-files.mjs, profile `files` of cucumber.mjs) is the one command that runs the named features and
  nothing else. It never replaces `npm test` or the gate: it writes no Gate report.

  Scenario: the files profile has no path, no filter and no Gate report
    Given the committed cucumber configuration
    Then the files profile has no paths, no tags, no name, retry 0, strict and writes no report
    And the package script test:files runs scripts/test-files.mjs

  Scenario: a files profile that has paths is rejected
    Given the committed cucumber configuration
    Then a files profile with paths is rejected

  Scenario: a files profile that writes a report is rejected
    Given the committed cucumber configuration
    Then a files profile that writes a report is rejected

  Scenario: no argument is refused and the suite does not run
    When test:files is started with no argument
    Then it is refused with status 2 and runs nothing

  Scenario Outline: an argument that is not an existing feature file is refused
    When test:files is started with "<argument>"
    Then it is refused with status 2 and says <reason>

    Examples:
      | argument                                         | reason                    |
      | features/steps/helpers.ts                        | is not a .feature path    |
      | --profile                                        | is not a .feature path    |
      | features                                         | is not a .feature path    |
      | features/descriptive/no-such-file.feature        | does not exist            |
      | features/descriptive/ruleset-main.feature:0      | is not a .feature path    |
      | ../outside.feature                               | is outside the repository |
      | features/descriptive/ruleset-main.feature:9999   | hold no scenario to run   |

  Scenario: one named feature runs only its scenarios
    When test:files is started with "features/descriptive/ruleset-main.feature"
    Then it passes and ran exactly the scenarios of that feature file

  Scenario: a named line runs one scenario
    When test:files is started with "features/descriptive/ruleset-main.feature:8"
    Then it passes and ran exactly 1 scenarios
