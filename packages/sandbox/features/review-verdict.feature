Feature: the review verdict contract

  Scenario: the committed JSON schema is exactly the one the contract generates
    Then the committed review verdict schema is the JSON schema of the verdict contract

  Scenario: a valid verdict parses
    When I parse a valid verdict
    Then the parsed verdict is the valid verdict

  Scenario Outline: a broken verdict is refused: <defect>
    When I break a copy of the valid verdict with <defect>
    Then parsing the broken verdict fails

    Examples:
      | defect                       |
      | an unknown level             |
      | an unknown verdict           |
      | a missing verdict            |
      | a missing findings           |
      | a missing not_checked        |
      | a missing level              |
      | a missing file               |
      | a missing line               |
      | a missing quote              |
      | a missing reason             |
      | an extra key at the top      |
      | an extra key in a finding    |
      | a non-integer line           |
      | a missing criteria           |
      | an unknown criterion status  |
      | a criterion id that is not an acceptance id |
      | a missing evidence           |
      | a missing criterion reason   |
      | an extra key in a criterion  |
      | an evidence on line 0        |
      | an evidence quote on two lines |
      | an evidence quote with a carriage return |
      | an empty evidence quote      |
      | an evidence quote of 301 characters |
      | an empty evidence file       |
      | an evidence file of 301 characters |
      | eleven proofs for a criterion |
      | a scenario without its step  |
      | a scenario on line 0         |
      | a scenario step on two lines |
      | an empty scenario file       |
      | an extra key in a scenario   |
      | a missing claims             |
      | an unknown claim status      |
      | a claim id that is not a claim id |
      | a claim id with a suffix     |
      | a claim id with a prefix     |
      | a missing claim evidence     |
      | a missing claim reason       |
      | an extra key in a claim      |
      | a claim evidence quote on two lines |
      | eleven proofs for a claim    |
      | a finding reason with a right-to-left override |
      | a finding reason with a zero-width space       |
      | a criterion reason with a byte order mark      |
      | a claim reason with a line separator           |
      | a thing not checked with a tag character       |
      | a criterion reason with a tab                  |

  Scenario Outline: a verdict whose own words <case> parses: a person reads them as written
    When I parse a valid verdict whose finding reason is "<reason>"
    Then the parsed finding reason is "<reason>"

    Examples:
      | case                                   | reason                         |
      | run on several lines                   | first line\nsecond line        |
      | hold an emoji and an accent            | café 👍                         |

  Scenario: a quote of the repository is not refused for a character a person cannot see: the review quotes the change
    When I parse a valid verdict whose finding quote holds a zero-width space
    Then the parsed verdict keeps that quote as written

  Scenario Outline: blocks: <case>
    Given a verdict "<verdict>" with finding levels "<levels>"
    Then the verdict blocks is <blocks>

    Examples:
      | case                              | verdict         | levels                  | blocks |
      | accept without finding            | accept          |                         | false  |
      | accept with a proposal only       | accept          | proposal                | false  |
      | accept with a correctness         | accept          | proposal,correctness    | true   |
      | accept with a contradiction       | accept          | contradiction           | true   |
      | accept with a rule                | accept          | rule                    | true   |
      | request_changes                   | request_changes | proposal                | true   |

  Scenario: an evidence of 300 characters and ten proofs for a criterion parse
    Then a verdict of 300 quote characters on the boundary parses

  Scenario Outline: blocks on criteria: <case>
    Given a verdict "accept" with criteria statuses "<statuses>"
    Then the verdict blocks is <blocks>

    Examples:
      | case                         | statuses            | blocks |
      | every criterion met          | met,met             | false  |
      | one criterion unmet          | met,unmet           | true   |
      | one criterion not established | not_established,met | true   |

  Scenario Outline: blocks on claims: <case>
    Given a verdict "accept" with claim statuses "<statuses>"
    Then the verdict blocks is <blocks>

    Examples:
      | case                    | statuses             | blocks |
      | every claim verified    | verified,verified    | false  |
      | one claim refuted       | verified,refuted     | true   |
      | one claim not checked   | not_checked,verified | true   |

  Scenario Outline: the host checks the claims of a verdict against the build: <case>
    Then the claims of the valid verdict against "<ids>" are refused with: <reason>

    Examples:
      | case                 | ids       | reason                                                          |
      | exactly the build's  | CL-1      | none                                                            |
      | a build without claim |          | revendications du verdict ["CL-1"], attendues []                |
      | a claim left out     | CL-1 CL-2 | revendications du verdict ["CL-1"], attendues ["CL-1","CL-2"]   |
      | another claim        | CL-2      | revendications du verdict ["CL-1"], attendues ["CL-2"]          |

  Scenario Outline: the evidence of a claim: <case>
    Then a verdict whose claim "<status>" cites '<evidence>' is refused with: "<reason>"

    Examples:
      | case                                  | status      | evidence                                                      | reason                                               |
      | a verified claim with its line        | verified    | [{"file":"src/a.ts","line":12,"quote":"x = 1"}]               | none                                                 |
      | a verified claim without proof        | verified    | []                                                            | CL-1 verified sans preuve                            |
      | a refuted claim without proof         | refuted     | []                                                            | CL-1 refuted sans preuve                             |
      | a claim not checked without proof     | not_checked | []                                                            | none                                                 |
      | a refuted claim whose quote is absent | refuted     | [{"file":"src/a.ts","line":12,"quote":"y = 2"}]               | CL-1 : preuve refusée (citation absente de la ligne) |
      | a claim not checked citing a lost file | not_checked | [{"file":"src/b.ts","line":1,"quote":"x"}]                   | CL-1 : preuve refusée (fichier absent)               |
      | a second proof that is wrong          | verified    | [{"file":"src/a.ts","line":12,"quote":"x"},{"file":"src/a.ts","line":11,"quote":"x = 1"}] | CL-1 : preuve refusée (citation absente de la ligne) |

  Scenario Outline: the evidence of a criterion, whatever its status: <case>
    Then a verdict whose criterion "<status>" cites '<evidence>' is refused with: "<reason>"

    Examples:
      | case                                          | status          | evidence                                        | reason                                                 |
      | a met criterion with its line                 | met             | [{"file":"src/a.ts","line":12,"quote":"x = 1"}] | none                                                   |
      | a met criterion without proof                 | met             | []                                              | AC-001 satisfait sans preuve                           |
      | an unmet criterion without proof              | unmet           | []                                              | none                                                   |
      | a criterion not established without proof    | not_established | []                                              | none                                                   |
      | an unmet criterion citing a lost file         | unmet           | [{"file":"src/b.ts","line":1,"quote":"x"}]      | AC-001 : preuve refusée (fichier absent)               |
      | a criterion not established past the end      | not_established | [{"file":"src/a.ts","line":99,"quote":"x"}]     | AC-001 : preuve refusée (ligne absente)                |
      | an unmet criterion whose quote is absent      | unmet           | [{"file":"src/a.ts","line":12,"quote":"y = 2"}] | AC-001 : preuve refusée (citation absente de la ligne) |

  Scenario Outline: the evidence of a criterion under the rule of the recorded replays, which reads the met ones alone: <case>
    The committed replays of the review specimens were recorded before §287 (journal, §287): only the proofs of a met
    criterion are read again, in the worktree of the specimen.

    Then a verdict whose criterion "<status>" cites '<evidence>' is refused under the rule of the recorded replays with: "<reason>"

    Examples:
      | case                                      | status          | evidence                                        | reason                                                 |
      | a met criterion with its line             | met             | [{"file":"src/a.ts","line":12,"quote":"x = 1"}] | none                                                   |
      | a met criterion citing a lost file        | met             | [{"file":"src/b.ts","line":1,"quote":"x"}]      | AC-001 : preuve refusée (fichier absent)               |
      | a met criterion whose quote is absent     | met             | [{"file":"src/a.ts","line":12,"quote":"y = 2"}] | AC-001 : preuve refusée (citation absente de la ligne) |
      | an unmet criterion citing a lost file     | unmet           | [{"file":"src/b.ts","line":1,"quote":"x"}]      | none                                                   |
      | a criterion not established past the end  | not_established | [{"file":"src/a.ts","line":99,"quote":"x"}]     | none                                                   |

  Scenario: a verdict whose unmet criterion and proposal cite a line the change does not hold is refused
    Then a verdict whose criterion "AC-1" is unmet citing "ghost/never.ts" at line 999, with a proposal at that line, read where no file is, is refused with: "AC-1 : preuve refusée (fichier absent)"
    And its findings alone are refused with: "constat 1 : REVIEW_CITATION_NOT_FOUND (fichier absent)"

  Scenario: the host checks the proofs of every claim, not only of the first
    Then a verdict whose second claim cites a line the host does not find is refused with: "CL-2 : preuve refusée (citation absente de la ligne)"

  Scenario Outline: the host checks the criteria of a verdict against the Step: <case>
    Then the criteria of the valid verdict against "<ids>" are refused with: <reason>

    Examples:
      | case                     | ids           | reason                                                       |
      | exactly the Step's       | AC-001        | none                                                         |
      | a Step without criteria  |               | critères du verdict ["AC-001"], attendus []                  |
      | a criterion left out     | AC-001 AC-002 | critères du verdict ["AC-001"], attendus ["AC-001","AC-002"] |
      | another criterion        | AC-002        | critères du verdict ["AC-001"], attendus ["AC-002"]          |

  Scenario: the acceptance block lists each identifier as a JSON string, in order
    Then the acceptance block for "AC-002 AC-001" is:
      """
      ## Acceptance criteria the verdict covers

      The host requires `criteria` to give one entry for each identifier below, in this order, and no other.

      - "AC-002"
      - "AC-001"
      """

  Rule: the host finds the scenario that a correctness finding cites (O.3d)

    Scenario Outline: the cited scenario <case>
      Given the worktree feature "features/a.feature" of the verdict tests
      Then the cited scenario "<file>" at line <line> with the step "<step>" is refused with: <reason>

      Examples:
        | case                                      | file               | line | step                            | reason                                 |
        | is found by its title and its Then step   | features/a.feature | 3    | Then the sum is 3               | none                                   |
        | is found by an And step                   | features/a.feature | 3    | And the log says Scenario: done | none                                   |
        | is found by a But step                    | features/a.feature | 3    | But not the carry of Rule: one  | none                                   |
        | is found by a star step past two keywords | features/a.feature | 3    | * it is logged                  | none                                   |
        | is an outline found by its title          | features/a.feature | 9    | Then the sum is <sum>           | none                                   |
        | is found by a Given step and past a table | features/a.feature | 16   | Then the list is sorted         | none                                   |
        | is found by a Given step                  | features/a.feature | 16   | Given the list:                 | none                                   |
        | is an indented example found by a When    | features/a.feature | 24   | When it is called twice         | none                                   |
        | is a template found by its title          | features/a.feature | 27   | Then the template holds         | none                                   |
        | is not a feature file                     | src/a.ts           | 1    | Then the sum is 3               | pas un fichier .feature                |
        | has a step that is not Gherkin            | features/a.feature | 3    | the sum is 3                    | pas une étape Gherkin                  |
        | has a step that only starts with Then     | features/a.feature | 3    | Thence the sum                  | pas une étape Gherkin                  |
        | has a step without text                   | features/a.feature | 3    | Then                            | pas une étape Gherkin                  |
        | has a keyword inside the step only        | features/a.feature | 3    | x Then the sum is 3             | pas une étape Gherkin                  |
        | is in a file that is not there            | features/b.feature | 3    | Then the sum is 3               | fichier absent                         |
        | is in a path into git                     | .git/a.feature     | 1    | Then the sum is 3               | chemin refusé                          |
        | is past the end of the file               | features/a.feature | 40   | Then the sum is 3               | ligne absente                          |
        | cites a step line as its title            | features/a.feature | 4    | Then the sum is 3               | pas un titre de scénario à cette ligne |
        | cites a line that names Scenario inside   | features/a.feature | 5    | * it is logged                  | pas un titre de scénario à cette ligne |
        | cites the step of the next scenario       | features/a.feature | 3    | Then the sum is <sum>           | étape absente du scénario              |
        | cites a step that no scenario has         | features/a.feature | 3    | Given a calculator              | étape absente du scénario              |
        | cites part of a step                      | features/a.feature | 3    | Then the sum                    | étape absente du scénario              |
        | cites the description of a rule after it  | features/a.feature | 16   | Then the rule holds             | étape absente du scénario              |

    Scenario Outline: the findings of a verdict <case>
      Given the worktree feature "features/a.feature" of the verdict tests
      Then the findings "<findings>" with the levels "<levels>" and a cap of <cap> give: <result>

      Examples:
        | case                                               | findings                          | levels                                  | cap | result                                                      |
        | ask one replay for a found scenario                | correctness+scenario              | correctness,rule,contradiction,proposal | 1   | replay features/a.feature:3 for 1                            |
        | ask a replay per cited scenario, in order          | proposal,correctness+scenario,proposal+scenario | correctness,proposal      | 2   | replay features/a.feature:3 for 2, features/a.feature:3 for 3 |
        | ask none without a cited scenario                  | rule,proposal                     | correctness,rule,contradiction,proposal | 1   | no replay                                                   |
        | are refused for a correctness finding without one  | proposal,correctness              | correctness,rule,contradiction,proposal | 1   | constat 2 : REVIEW_SCENARIO_REQUIRED                        |
        | are refused for a level outside the rubric         | proposal,rule                     | correctness,proposal                    | 1   | constat 2 : REVIEW_LEVEL_OUT_OF_DIMENSION (rule)            |
        | are refused for a scenario that is not there       | correctness+missing               | correctness,proposal                    | 1   | constat 1 : REVIEW_SCENARIO_NOT_FOUND (fichier absent)      |
        | are refused for a scenario cited by a proposal     | proposal+missing                  | correctness,proposal                    | 1   | constat 1 : REVIEW_SCENARIO_NOT_FOUND (fichier absent)      |
        | are refused for a scenario read but not located    | correctness+unlocated             | correctness,proposal                    | 1   | constat 1 : REVIEW_SCENARIO_NOT_FOUND (chemin non localisé) |
        | are refused for a path the disk names unsafely     | correctness+renamed               | correctness,proposal                    | 1   | constat 1 : REVIEW_SCENARIO_UNSAFE                          |
        | are refused past the cap, before any replay        | correctness+scenario,correctness+scenario | correctness,proposal            | 1   | REVIEW_REPLAY_CAP (2 > 1)                                   |
        | ask replays up to the cap                          | correctness+scenario,correctness+scenario | correctness,proposal            | 2   | replay features/a.feature:3 for 1, features/a.feature:3 for 2 |
        | are refused for a proposal citing a lost file      | proposal@lost                     | correctness,rule,contradiction,proposal | 1   | constat 1 : REVIEW_CITATION_NOT_FOUND (fichier absent)      |
        | are refused for a rule citing past the end         | proposal,rule@end                 | correctness,rule,contradiction,proposal | 1   | constat 2 : REVIEW_CITATION_NOT_FOUND (ligne absente)       |
        | are refused for a contradiction quoting another text | contradiction@other             | correctness,rule,contradiction,proposal | 1   | constat 1 : REVIEW_CITATION_NOT_FOUND (citation absente de la ligne) |
        | are refused for a found scenario at a lost line    | correctness+scenario@lost         | correctness,proposal                    | 1   | constat 1 : REVIEW_CITATION_NOT_FOUND (fichier absent)      |
        | are refused for a citation on line 0               | proposal@zero                     | correctness,proposal                    | 1   | constat 1 : REVIEW_CITATION_NOT_FOUND (ligne absente)       |

    Scenario Outline: a cited path that cannot be one safe argument is refused before any read: <file>
      Then the scenario file "<file>" is refused as unsafe before the worktree is read

      Examples:
        | file                       |
        | features/a.feature:3       |
        | features/a b.feature       |
        | -x.feature                 |
        | features/../a.feature      |
        | features/.git/a.feature    |
        | features/.GIT/a.feature    |
        | features/a.feature;rm      |
        | features/'a'.feature        |
        | features/a.feat            |
        | features/a.featurex        |
        | /etc/a.feature             |
        | features\a.feature         |

    Scenario Outline: the replay of a cited scenario that <case>
      Then the replay of finding 2 that ends with <outcome> is refused with: <reason>

      Examples:
        | case                         | outcome                  | reason                                         |
        | failed is received           | the exit code 1          | none                                           |
        | failed with 2 is received    | the exit code 2          | none                                           |
        | passed is refused            | the exit code 0          | constat 2 : REVIEW_SCENARIO_PASSED             |
        | was stopped is refused       | a stop at its limit      | constat 2 : REVIEW_SCENARIO_NOT_RUN            |
        | ended on a signal is refused | a signal                 | constat 2 : REVIEW_SCENARIO_NOT_RUN            |
        | had no runner is refused     | no runner                | constat 2 : REVIEW_SCENARIO_NOT_RUN (aucun lanceur) |
