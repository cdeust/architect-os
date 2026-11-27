Feature: the ports of the reflection keep one contract, in memory and on disk
  The base of errors is a store that gives its text and is replaced whole; the sources of a reflection give the files of
  a step folder and the kept attempts of a step. Each adapter, the in-memory one included, passes the same scenarios.

  Scenario Outline: a store of the base of errors gives nothing before its first replacement, then the last text written (<adapter>)
    Given an error base store <adapter>
    Then the error base store gives nothing
    When the error base store is replaced with "first"
    And the error base store is replaced with "second"
    Then the error base store gives "second"

    Examples:
      | adapter   |
      | in memory |
      | on disk   |

  Scenario Outline: the sources of a reflection give the files of a step folder, and nothing for a file or a step it lacks (<adapter>)
    Given reflection sources <adapter> with the step "demo" holding "brief.md" as "the brief"
    Then the reflection sources give "the brief" for "brief.md" of "demo"
    And the reflection sources give nothing for "record.json" of "demo"
    And the reflection sources give nothing for "brief.md" of "other"

    Examples:
      | adapter   |
      | in memory |
      | on disk   |

  Scenario Outline: the sources of a reflection give each kept attempt of a step (<adapter>)
    Given reflection sources <adapter> with the kept attempts "run-b run-a" of "demo", each holding "review.quality.verdict.json"
    Then the reflection sources give 2 attempts of "demo", one of them holding "run-a" for "review.quality.verdict.json"
    And the first attempt of "demo" gives nothing for "check.types.json"
    And the reflection sources give 0 attempts of "other"

    Examples:
      | adapter   |
      | in memory |
      | on disk   |

  Scenario: on disk, the store replaces the base by a renamed file: no temporary file is left beside it
    Given an error base store on disk
    When the error base store is replaced with "first"
    Then the folder of the error base store holds only "errors.json"

  Scenario: on disk, a link in place of the base, or of a file of a step folder, is not read
    Given an error base store on disk whose base is a link to a file holding "elsewhere"
    Then the error base store gives nothing
    Given reflection sources on disk with the step "demo" holding a link "brief.md" to a file holding "elsewhere"
    Then the reflection sources give nothing for "brief.md" of "demo"

  Scenario: on disk, a step folder that is a link is not read
    Given reflection sources on disk whose step folder "demo" is a link to a folder holding "brief.md"
    Then the reflection sources give nothing for "brief.md" of "demo"

  Scenario: on disk, a file of a step folder that is not UTF-8 is not read
    Given reflection sources on disk with the step "demo" holding "brief.md" as the bytes "ff fe"
    Then the reflection sources give nothing for "brief.md" of "demo"

  Scenario: on disk, a kept file that another user could read is not read
    Given reflection sources on disk with the kept attempts "run-a" of "demo", each holding "review.quality.verdict.json"
    When the kept file "review.quality.verdict.json" of "run-a" is made readable by the group
    Then the first attempt of "demo" gives nothing for "review.quality.verdict.json"

  Scenario: on disk, without a state folder, a step has no kept attempt; a file beside the runs is not one
    Given reflection sources on disk with no state folder
    Then the reflection sources give 0 attempts of "demo"
    Given reflection sources on disk with the kept attempts "run-a" of "demo", each holding "review.quality.verdict.json"
    When a file "notes" is written beside the runs
    Then the reflection sources give 1 attempts of "demo", one of them holding "run-a" for "review.quality.verdict.json"
