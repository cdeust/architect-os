Feature: The paths the loop owns in a target never reach the maintainer (tools/deliver/src/domain/loop-paths.ts)
  The loop works a fork with files of its own (docs/design/journal/510.md). The list is closed and in the code: a
  description cannot shorten it.

  Scenario: the closed list, whole
    Then the loop owns, in a target, exactly:
      | steps/                                |
      | reflection/                           |
      | .aos/                                 |
      | .github/workflows/loop-entry.yml      |
      | .github/workflows/loop-stage.yml      |
      | .github/workflows/intent-delivery.yml |
      | .github/workflows/upstream-branch.yml |

  Scenario Outline: "<path>" belongs to the loop
    Then the path "<path>" is held by the entry "<entry>" of the loop

    Examples:
      | path                                | entry                            |
      | steps/fix/record.json               | steps/                           |
      | steps                               | steps/                           |
      | Steps/fix/record.json               | steps/                           |
      | reflection/errors.jsonl             | reflection/                      |
      | .aos/target.json                    | .aos/                            |
      | .github/workflows/loop-stage.yml    | .github/workflows/loop-stage.yml |
      | .GitHub/workflows/Loop-Stage.yml    | .github/workflows/loop-stage.yml |

  Scenario Outline: "<path>" belongs to the project
    Then the path "<path>" is the project's

    Examples:
      | path                                  |
      | .github/workflows/build.yaml          |
      | .github/workflows/loop-stage.yml.orig |
      | .github/workflows/loop-stage.yml/x    |
      | .github                               |
      | stepsons/a                            |
      | src/steps/a                           |
      | .aosrc                                |
