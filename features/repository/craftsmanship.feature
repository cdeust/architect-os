Feature: The craftsmanship gate: a pinned checker, a configuration without exemption, a strict verdict
  The checker of rules/coding-standards.md §4 of its source repository is copied under tools/test-gate/craftsmanship/,
  held to the SHA-256 of tools/test-gate/craftsmanship/pin.json, and run from this copy alone. .craftsmanship.conf sets
  each threshold and severity to its default, excludes no path, and adds to the extensions the checker skips only kinds
  of file that are not code. tools/test-gate/craftsmanship.sh runs it on the files of a change, then on every tracked
  file, with an empty environment and in the C locale: an error blocks, a warning informs (docs/design/journal/296.md).
  The list of the files of a change is judged in tools/test-gate/features/craftsmanship.feature. Every scenario here
  reads files of the tree or runs bash in a child process, which is why it is in features/repository, outside the
  mutation profile (cucumber.mjs).

  Rule: the copy is the pinned one, and nothing that runs the gate names a checkout of its source

    Scenario: each committed file of the copy has the SHA-256 its pin records
      Given the committed pin of the craftsmanship checker
      Then the craftsmanship pin is accepted

    Scenario Outline: a copy where <file> has one byte changed is refused
      Given the committed pin of the craftsmanship checker
      When one byte of the copied file "<file>" is changed
      Then the craftsmanship pin is refused: "tools/test-gate/craftsmanship/<file> does not have the SHA-256 its pin records"

      Examples:
        | file                           |
        | craftsmanship-checker.sh       |
        | lib/craftsmanship-detectors.sh |
        | lib/craftsmanship-code.awk     |
        | lib/craftsmanship-params.awk   |
        | lib/diff-scope.sh              |
        | LICENSE                        |

    Scenario: a pinned file absent from the copy is refused
      Given the committed pin of the craftsmanship checker
      When the copied file "lib/diff-scope.sh" is absent
      Then the craftsmanship pin is refused: "tools/test-gate/craftsmanship/lib/diff-scope.sh is absent"

    Scenario Outline: a broken copy of the pin is refused: <fault>
      Given the committed pin of the craftsmanship checker
      When the field "<field>" of the pin is set to "<value>"
      Then the craftsmanship pin is refused: "<refusal>"

      Examples:
        | fault                         | field                | value                                                            | refusal                                                                                                                                                  |
        | an abbreviated commit         | commit               | 62856cf                                                          | pin.json does not name the commit of the source by its 40 hexadecimal digits                                                                             |
        | another source                | source               | https://github.com/cdeust/other                                  | pin.json does not name the source https://github.com/cdeust/zetetic-team-subagents                                                                       |
        | another licence               | license              | GPL-3.0                                                          | pin.json does not name the licence MIT                                                                                                                   |
        | an empty description          | description          |                                                                  | pin.json has no description                                                                                                                              |
        | a key added                   | mode                 | 755                                                              | pin.json does not hold exactly the keys description, source, commit, license, files                                                                      |
        | a file added                  | files.NOTICE         | x                                                                | pin.json does not pin exactly the files craftsmanship-checker.sh, lib/craftsmanship-detectors.sh, lib/craftsmanship-code.awk, lib/craftsmanship-params.awk, lib/diff-scope.sh, LICENSE |
        | a digest in capitals          | files.LICENSE.sha256 | F993AA1FA35F3719BA5AF3BFEC7D348A3311064823329FA4B2D5967CA9EE0607 | the pin of LICENSE has no SHA-256 of 64 lowercase hexadecimal digits                                                                                     |
        | a file entry without its path | files.LICENSE.from   |                                                                  | the pin of LICENSE has no source path                                                                                                                    |
        | a file entry with a third key | files.LICENSE.mode   | 644                                                              | the pin of LICENSE does not hold exactly from and sha256                                                                                                 |

    Scenario: a pin that is not JSON is refused
      Given the committed pin of the craftsmanship checker
      When the pin is cut after its first 100 characters
      Then the craftsmanship pin is refused: "pin.json is not JSON"

    Scenario: the runner, the command and the job name no checkout of the source repository
      Then no file that runs the craftsmanship gate names "zetetic-team-subagents"

  Rule: the configuration keeps every default, exempts no path, and skips only what is not code

    Scenario: the committed configuration, sourced by bash as the checker sources it, sets exactly its settings
      Then the committed .craftsmanship.conf is accepted
      And the committed .craftsmanship.conf, sourced by bash, sets each setting of the gate to its value

    Scenario: each list of extensions the configuration extends keeps the default of the pinned checker first
      Then each list of extensions of the configuration starts with the default of the pinned checker

    Scenario: no tracked HTML file holds a script, so that skipping HTML skips no code
      Then no file git tracks with the extension ".html" holds "<script"

    Scenario Outline: a copy of the configuration where <fault> is refused
      Given the committed .craftsmanship.conf
      When its line starting with "<line>" is replaced by "<replacement>"
      Then the .craftsmanship.conf is refused: "<refusal>"

      Examples:
        | fault                        | line                  | replacement                         | refusal                                                                                                                            |
        | a threshold is raised        | FILE_MAX=             | FILE_MAX=600                        | FILE_MAX is 600, not 500                                                                                                           |
        | a rule no longer blocks      | SEV_FUNCTION_TOO_LONG | SEV_FUNCTION_TOO_LONG=advise        | SEV_FUNCTION_TOO_LONG is advise, not block                                                                                         |
        | the profile is permissive    | CRAFTSMANSHIP_PROFILE | CRAFTSMANSHIP_PROFILE=permissive    | CRAFTSMANSHIP_PROFILE is permissive, not standard                                                                                  |
        | a path is excluded           | NEST_MAX=             | NEST_MAX=3\nCRAFT_SKIP_PATHS='src/' | CRAFT_SKIP_PATHS is not a setting of this repository                                                                               |
        | code is skipped by extension | CRAFT_SKIP_EXT=       | CRAFT_SKIP_EXT='\\.(lock\|ts)$'     | CRAFT_SKIP_EXT is '\\.(lock\|ts)$', not '\\.(lock\|svg\|png\|jpg\|jpeg\|gif\|webp\|pdf\|min\\.js\|min\\.css\|txt\|html\|patch)$' |
        | a rule is turned off         | NEST_MAX=             | NEST_MAX=3\nSEV_LAYER_VIOLATION=off | SEV_LAYER_VIOLATION is not a setting of this repository                                                                            |
        | a value is computed          | PARAM_MAX=            | PARAM_MAX=$(echo 9)                 | line 17 is not an assignment of a plain value; PARAM_MAX is not set                                                                |
        | a value bash would expand    | PARAM_MAX=            | PARAM_MAX=$X                        | line 17 is not an assignment of a plain value; PARAM_MAX is not set                                                                |
        | another file is sourced      | NEST_MAX=             | NEST_MAX=3\nsource other.conf       | line 19 is not an assignment of a plain value                                                                                      |
        | a setting is given twice     | NEST_MAX=             | NEST_MAX=3\nNEST_MAX=3              | NEST_MAX is set 2 times                                                                                                            |
        | a setting is left out        | CLASS_MAX=            |                                     | CLASS_MAX is not set                                                                                                               |

  Rule: the runner judges the files of the change and the whole tree, and an error blocks

    Background:
      Given a repository holding the committed craftsmanship gate

    Scenario Outline: a tracked <file> of <lines> lines: <verdict>
      Given the craftsmanship repository commits "<file>" of <lines> lines
      When the craftsmanship gate runs on the files ""
      Then the craftsmanship gate exits with <exit>
      And its report holds <errors> error(s) and <warnings> warning(s)

      Examples:
        | file          | lines | verdict                                  | exit | errors | warnings |
        | module.ts     | 500   | within the threshold                     | 0    | 0      | 0        |
        | module.ts     | 600   | a warning, within the band of 1.2        | 0    | 0      | 1        |
        | module.ts     | 601   | an error, beyond the band                | 1    | 1      | 0        |
        | spec.feature  | 601   | an error: a feature is held to the limit | 1    | 1      | 0        |
        | notes.txt     | 700   | not code, not judged                     | 0    | 0      | 0        |
        | page.html     | 700   | not code, not judged                     | 0    | 0      | 0        |
        | change.patch  | 700   | not code, not judged                     | 0    | 0      | 0        |
        | events.ndjson | 700   | not code, not judged                     | 0    | 0      | 0        |

    Scenario: a function of 61 lines blocks, one of 50 does not
      Given the craftsmanship repository commits a TypeScript file with functions of 50 and 61 lines
      When the craftsmanship gate runs on the files ""
      Then the craftsmanship gate exits with 1
      And its report holds 1 error(s) and 0 warning(s)

    Scenario: an untracked file of the change is judged, though the whole tree does not hold it
      Given the craftsmanship repository holds the untracked "draft.ts" of 700 lines
      When the craftsmanship gate runs on the files "draft.ts"
      Then the craftsmanship gate exits with 1
      And its report holds 1 error(s) and 0 warning(s)

    Scenario Outline: the environment of the caller relaxes nothing: <environment>
      Given the craftsmanship repository holds the untracked "draft.ts" of 700 lines
      When the craftsmanship gate runs on the files "draft.ts" with the environment "<environment>"
      Then the craftsmanship gate exits with 1
      And its report holds 1 error(s) and 0 warning(s)

      Examples:
        | environment                      |
        | FILE_MAX=9999                    |
        | CRAFTSMANSHIP_PROFILE=permissive |
        | SEV_FILE_TOO_LONG=off            |
        | TEST_FILE_RE=draft               |
        | ZETETIC_DIFF_RANGES=draft.ts:    |

    Scenario: a snippet cut inside a character, under a UTF-8 locale, does not stop the count of the files after it
      Given the craftsmanship repository commits "a.ts" whose function of 61 lines opens on a line cut inside a character
      And the craftsmanship repository commits "b.ts" of 700 lines
      When the craftsmanship gate runs on the files "" with the environment "LC_ALL=en_US.UTF-8"
      Then the craftsmanship gate exits with 1
      And its report holds 2 error(s) and 0 warning(s)

    Scenario: a list cut inside a path is refused
      When the craftsmanship gate runs on a list that ends inside the path "draft.ts"
      Then the craftsmanship gate exits with 2
      And its error output is "craftsmanship: the list ends inside a path: draft.ts"

  Rule: the committed tree holds no blocking violation

    Scenario: the committed tree passes the craftsmanship gate
      When the craftsmanship gate runs on the committed tree
      Then the committed tree has no blocking violation of the craftsmanship rules
