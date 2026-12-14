Feature: The publication selection covers the trial, work branch and pull request

  Background:
    Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"

  Scenario Outline: Observe the approved repository and bytes at each boundary
    Then a publication with "<change>" is "<effects>" before the next effect

    Examples:
      | change              | effects               |
      | operator            | delivered             |
      | no trial            | delivered             |
      | App                 | delivered             |
      | target              | none                  |
      | repository          | none                  |
      | visibility          | none                  |
      | id                  | none                  |
      | base                | none                  |
      | work                | none                  |
      | trial               | none                  |
      | absent intent.md    | none                  |
      | absent spec.md      | none                  |
      | absent plan.md      | none                  |
      | edited intent.md    | none                  |
      | edited spec.md      | none                  |
      | edited plan.md      | none                  |
      | before trial        | none                  |
      | before work         | push                  |
      | before pull request | push push             |
      | before cleanup      | push push pullRequest |
      | missing metadata    | none                  |
      | receipt target      | none                  |
      | second parent       | none                  |
      | refused Step        | none                  |
      | unchanged intent    | none                  |
      | incomplete listing  | none                  |
      | receipt gone        | none                  |
      | selection gone      | none                  |
      | receipt moved       | none                  |
      | before retry        | push                  |
      | retry               | delivered             |
      | before fetch        | push                  |
      | before create       | push push pullRequest |
      | before poll         | push push pullRequest |
