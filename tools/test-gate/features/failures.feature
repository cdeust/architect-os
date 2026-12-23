Feature: What a part of the functional suite says of its failures
  A job of the hosted gate plays one part of the suite and stays green when its scenarios fail: it left a report, and
  gate-linux is the one that judges it (docs/design/platform-v3-srt.md §7). `src/failures.ts` names, in the job that played
  them, each scenario rule 2 refuses, with its place and its first error: in reports/suite-failures.md, whole, in
  the summary of the step, and as annotations. GitHub shows no summary longer than 1 MiB, ten error annotations of a
  step, and 4096 characters of one: past each, what is shown says where the rest is.

  Background:
    Given a gate repository

  Scenario: a scenario that failed is named with its place and its first error, in the summary and on its line
    Given the gate cucumber report is the fixture "failed"
    When the failures of this part of the suite are told
    Then the summary of the step is the file "reports/suite-failures.md", which reads:
      """
      ## Suite : 1 en échec, 1 scénario(s) joué(s)

      FAILED : 1

          specs/failed.feature:3 a failed step

      ### La première erreur de chacun

          specs/failed.feature:3 a failed step
            step « a failing step » : FAILED
            Error: fixture failure
                at World.<anonymous> (file://<suite>/specs/steps/steps.mjs:26:9)
      """
    And the annotations are:
      """
      ::error file=specs/failed.feature,line=3,title=Suite::specs/failed.feature:3 a failed step%0Astep « a failing step » : FAILED%0AError: fixture failure%0A    at World.<anonymous> (file://<suite>/specs/steps/steps.mjs:26:9)
      """

  Scenario: the job reads the report of its own run, and leaves the file beside it
    Given the gate cucumber report is the fixture "failed"
    When the command that tells them runs in the admitted process of the job
    Then the text of the failures holds the lines "Error: fixture failure"
    And the summary of the step is the file "reports/suite-failures.md"
    And 1 annotations are written

  Scenario: a name that holds the end of a line stays on the line of its scenario
    Given a report of the scenarios:
      | name      | steps      |
      | one\rtwo  | FAILED: no |
    When the failures of this part of the suite are told
    Then the summary of the step is the file "reports/suite-failures.md", which reads:
      """
      ## Suite : 1 en échec, 1 scénario(s) joué(s)

      FAILED : 1

          specs/many.feature:2 one two

      ### La première erreur de chacun

          specs/many.feature:2 one two
            step « step 1 » : FAILED
            no
      """
    And the annotation 1 starts with "::error file=specs/many.feature,line=2,title=Suite::specs/many.feature:2 one two%0A"

  Scenario: a part whose scenarios all passed says so, and annotates nothing
    Given the gate cucumber report is the fixture "green"
    When the failures of this part of the suite are told
    Then the summary of the step is the file "reports/suite-failures.md", which reads:
      """
      ## Suite : 0 en échec, 5 scénario(s) joué(s)
      """
    And no annotation is written

  Scenario Outline: a report that says nothing of its scenarios is not told as one without a failure: <case>
    Given the gate cucumber report <report>
    When the failures of this part of the suite are told
    Then the summary of the step is the file "reports/suite-failures.md", which reads:
      """
      ## Suite : rapport illisible

          <failure>
      """
    And the annotations are:
      """
      ::error title=Suite::Rapport illisible :%0A<failure>
      """

      Examples:
        | case                       | report                                  | failure                                    |
        | the run left none          | is absent                               | reports/cucumber.ndjson absent             |
        | the run stopped in it      | is the fixture "green" without its end  | lot Cucumber sans événement de fin unique  |

  Scenario: scenarios refused for different reasons are counted by reason, a hook of the run first
    Given a report of the scenarios:
      | name              | steps                            |
      | all is well       | PASSED PASSED                    |
      | one was not       | PASSED FAILED: no SKIPPED        |
      | nobody wrote it   | UNDEFINED                        |
      | another was not   | FAILED: first FAILED: second     |
      | it holds nothing  |                                  |
    And a hook of that run that FAILED with "no room"
    When the failures of this part of the suite are told
    Then the summary of the step is the file "reports/suite-failures.md", which reads:
      """
      ## Suite : 5 en échec, 5 scénario(s) joué(s)

      FAILED : 3, UNDEFINED : 1, REFUSÉ : 1

          hook support/hooks.ts:4
          specs/many.feature:3 one was not
          specs/many.feature:4 nobody wrote it
          specs/many.feature:5 another was not
          specs/many.feature:6 it holds nothing

      ### La première erreur de chacun

          hook support/hooks.ts:4
            hook support/hooks.ts:4 : FAILED
            no room

          specs/many.feature:3 one was not
            step « step 2 » : FAILED
            no

          specs/many.feature:4 nobody wrote it
            step « step 1 » : UNDEFINED

          specs/many.feature:5 another was not
            step « step 1 » : FAILED
            first

          specs/many.feature:6 it holds nothing
            ["specs/many.feature","Many",null,"it holds nothing",null,null] : scénario sans step : REFUSÉ
      """
    And the annotation 1 is "::error title=Suite::hook support/hooks.ts:4%0Ahook support/hooks.ts:4 : FAILED%0Ano room"
    And the annotation 2 is "::error file=specs/many.feature,line=3,title=Suite::specs/many.feature:3 one was not%0Astep « step 2 » : FAILED%0Ano"

  Scenario Outline: what a test wrote acts neither on the summary nor on the commands of the runner: <case>
    Given a scenario of the file "<file>" that failed with "<error>"
    When the failures of this part of the suite are told
    Then the text of the failures holds the lines "<lines>"
    And the annotation 1 starts with "::error file=<property>,line=2,title=Suite::"
    And the annotation 1 ends with "<message>"

    Examples:
      | case                              | file             | error                        | lines                                  | property               | message                          |
      | a fence and a heading             | specs/a.feature  | ```\n# title                 | ```\n# title                           | specs/a.feature        | ```%0A# title                    |
      | a command on a line of its own    | specs/a.feature  | a\n::error::b                | a\n::error::b                          | specs/a.feature        | a%0A::error::b                   |
      | the three ends of a line          | specs/a.feature  | a\r\nb\rc\nd                 | a\nb\nc\nd                             | specs/a.feature        | a%0Ab%0Ac%0Ad                    |
      | a colour and a hidden character   | specs/a.feature  | \u001b[31ma\u202eb\tc        | \\u{1b}[31ma\\u{202e}b\tc              | specs/a.feature        | \\u{1b}[31ma\\u{202e}b\tc        |
      | an escape already written         | specs/a.feature  | 100%0A%                      | 100%0A%                                | specs/a.feature        | 100%250A%25                      |
      | a path with the marks of a command | specs/a,b:c%\r.feature | no                       | no                                     | specs/a%2Cb%3Ac%25%0D.feature | no                           |

  Scenario Outline: a step has ten annotations: <case>
    Given a report of <failing> scenarios that failed
    When the failures of this part of the suite are told
    Then <count> annotations are written
    And the last annotation is "<last>"

    Examples:
      | case                                  | failing | count | last                                                                                                                                       |
      | ten failures have one each            | 10      | 10    | ::error file=specs/many.feature,line=11,title=Suite::specs/many.feature:11 scenario 10%0Astep « step 1 » : FAILED%0Ano                      |
      | past ten, the last names all the rest | 11      | 10    | ::error title=Suite::2 autres en échec :%0Aspecs/many.feature:11 scenario 10%0Aspecs/many.feature:12 scenario 11                                                                                           |

  Scenario Outline: an annotation holds 4096 bytes, and one that is full says where the rest is: <case>
    Given a scenario of the file "specs/a.feature" that failed with lines of "<lines>" letters
    When the failures of this part of the suite are told
    Then the message of the annotation 1 is <bytes> bytes long and ends with "<end>"
    And the text of the failures holds each line of the error

    Examples:
      | case                           | lines        | bytes | end                                    |
      | the longest whole              | 40x99, 39    | 4095  | z                                      |
      | one letter more                | 40x99, 40    | 3996  | La suite est dans le résumé de ce job. |
      | a cut that leaves no room      | 39x99, 98, 99 | 4095 | La suite est dans le résumé de ce job. |

  Scenario Outline: a summary holds 1 MiB, and one that is full says where the rest is: <case>
    Given a report of <failing> scenarios that failed, each with an error of <letters> letters
    When the failures of this part of the suite are told
    Then the summary of the step <is>
    And the file "reports/suite-failures.md" names each of the <failing> scenarios twice, with its error

    Examples:
      | case               | failing | letters | is                                                                            |
      | it holds           | 10      | 100000  | is the file "reports/suite-failures.md"                                       |
      | it does not        | 11      | 100000  | stops at a line before 1 MiB and says that the rest is in "reports/suite-failures.md" |
      | small ones, many   | 9000    | 10      | stops at a line before 1 MiB and says that the rest is in "reports/suite-failures.md" |

  Scenario: the report of the gate goes on in its artifact when the summary cannot hold it
    Given the gate first parent is committed
    And the gate repository holds a scenario whose name has 1100000 letters
    And the gate head is committed
    And the gate cucumber report is the fixture "green"
    When the gate checks the "macos" job
    Then the summary of the step stops at a line before 1 MiB and says that the rest is in "reports/gate-report.md"

  Scenario Outline: without a step summary the file and the annotations are still written: <case>
    Given the gate cucumber report is the fixture "failed"
    When the failures of this part of the suite are told with the step summary <case>
    Then 1 annotations are written
    And no GitHub step summary is written
    And the text of the failures holds the lines "Error: fixture failure"

    Examples:
      | case  |
      | unset |
      | empty |
