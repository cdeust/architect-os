Feature: The command that runs exactly the named features
  `cucumber-js <file>` runs the whole suite, because the default profile of cucumber.mjs has paths and Cucumber adds
  the paths of the command line to those of the profile; `./aos` also drops ad-hoc environment variables, so a
  filter by variable falls back to the whole suite. `npm run test:files -- <feature path or path:line>...`
  (scripts/test-files.mjs, profile `files` of cucumber.mjs) is the one command that runs the named features and
  nothing else. It never hands an argument to Cucumber as typed: each selector is a literal path, identified by
  the real path it reaches (a link or another case followed, a real path outside the repository refused), resolved by the
  script to its own scenarios before anything runs (a whole file, or the line of a scenario or of an example row, the
  header of a Scenario Outline selecting all its rows); a selector that selects nothing is refused; selectors combine
  by union; Cucumber keeps exactly the planned scenarios, and the run must be the plan. A path the filesystem will not
  give (unreadable, or through a file or a directory it may not search) is refused by name with its error code. The
  script sets the one format of the run itself, progress on stdout, so no report is written whatever the profile names.
  It exits 0 when every planned scenario passed, 1 when a scenario failed or the run was not the plan, 2 when an input
  is refused, nothing run. It never replaces `npm test` or the gate: it writes no Gate report.

  Scenario: the files profile has no path, no filter and no format
    Given the committed cucumber configuration
    Then the files profile has no paths, no tags, no name, retry 0, strict and names no format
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
      | features/descriptive/ruleset-main.feature:9999   | selects no scenario       |

  Scenario: one named feature runs only its scenarios
    When test:files is started with "features/descriptive/ruleset-main.feature"
    Then it passes and ran exactly the scenarios of that feature file

  Scenario: a named line runs one scenario
    When test:files is started with "features/descriptive/ruleset-main.feature:8"
    Then it passes and ran exactly 1 scenarios

  Scenario Outline: a selector selects its own scenarios, literally, and selectors combine by union
    When test:files is started in a fixture repository with "<arguments>"
    Then it exits 0 and ran exactly "<ran>"

    Examples:
      | arguments                                                | ran                                    |
      | features/x[1].feature                                    | bracket-first,bracket-second           |
      | features/x[1].feature:5                                  | bracket-second                         |
      | features/multi.feature features/multi.feature:5          | first,second,outline-a,outline-b       |
      | features/multi.feature:5 features/multi.feature          | first,second,outline-a,outline-b       |
      | features/multi.feature:5 features/multi.feature:5        | second                                 |
      | features/multi.feature:8                                 | outline-a,outline-b                    |
      | features/multi.feature:13                                | outline-a                              |
      | features/multi.feature:8 features/multi.feature:14       | outline-a,outline-b                    |
      | features/@at.feature                                     | at                                     |
      | features/x[1].feature:5 features/x1.feature              | bracket-second,other-x1                |
      | features/link.feature features/plain.feature             | plain                                  |
      | features/link.feature:2 features/plain.feature:2         | plain                                  |
      | features/plain.feature features/link.feature:2           | plain                                  |
      | ..x.feature                                              | dotdot                                 |

  Scenario Outline: the script and an absolute selector reached through a link to the root are judged by their real path
    When test:files is started by a link to a fixture repository with "<arguments>"
    Then it exits 0 and ran exactly "<ran>"

    Examples:
      | arguments                                             | ran   |
      | features/plain.feature                                | plain |
      | <alias>/features/plain.feature                        | plain |
      | <alias>/features/plain.feature features/plain.feature | plain |

  Scenario: the other case of a name is the same file where the filesystem folds case
    When test:files is started in a fixture repository with "features/PLAIN.feature features/plain.feature"
    Then it ran "plain" once where the filesystem folds case, else refused "features/PLAIN.feature" as missing

  Scenario: the plugin keeps exactly the planned scenarios and refuses a plan Cucumber did not parse
    Then the test:files plugin keeps only the planned pickles
    And the test:files plugin refuses a planned pickle that Cucumber did not parse

  Scenario Outline: a selector that selects nothing, or that Cucumber cannot read literally, is refused before any run
    When test:files is started in a fixture repository with "<arguments>"
    Then it exits 2, ran nothing and says <refusal>

    Examples:
      | arguments                                          | refusal                                                            |
      | features/multi.feature:2 features/multi.feature:99 | "features/multi.feature:99" selects no scenario                    |
      | features/multi.feature:2 features/x1.feature:99    | "features/x1.feature:99" selects no scenario                       |
      | features/multi.feature:11                          | "features/multi.feature:11" selects no scenario                    |
      | features/empty.feature                             | "features/empty.feature" holds no scenario                         |
      | features/x{1,2}.feature                            | missing features/x{1,2}.feature                                    |
      | features/back\\slash.feature                       | missing features/back\\slash.feature                               |
      | features/outlink/o.feature                         | "features/outlink/o.feature" is outside the repository             |
      | features/outfile.feature                           | "features/outfile.feature" is outside the repository               |
      | features/notes.feature                             | "features/notes.feature" is not a .feature path                    |
      | features/hard.feature features/plain.feature       | "features/plain.feature" names the file of "features/hard.feature" |

  Scenario Outline: a path the filesystem will not give is refused by name, alone or beside a readable one, before any run
    When test:files is started in a fixture repository with "<arguments>"
    Then it exits 2, ran nothing and says <refusal>

    Examples:
      | arguments                                      | refusal                                                    |
      | features/locked.feature                        | "features/locked.feature" cannot be read: EACCES           |
      | features/plain.feature features/locked.feature | "features/locked.feature" cannot be read: EACCES           |
      | features/locked.feature features/plain.feature | "features/locked.feature" cannot be read: EACCES           |
      | features/plain.feature/x.feature               | "features/plain.feature/x.feature" cannot be read: ENOTDIR |
      | features/sealed/s.feature                      | "features/sealed/s.feature" cannot be read: EACCES         |

  Scenario Outline: a files profile that names a file formatter writes no report: the script sets the one format
    When test:files is started in a fixture repository whose files profile names the formats "<formats>", with "features/plain.feature"
    Then it exits 0, ran exactly "plain" and wrote no file

    Examples:
      | formats                                         |
      | message:report.ndjson                           |
      | progress json:report.json html:reports/run.html |

  Scenario: a failed scenario exits 1, which no refused input shares
    When test:files is started in a fixture repository with "features/fails.feature features/plain.feature"
    Then it exits 1, ran exactly "fails,plain", reported the failed scenario and refused nothing
