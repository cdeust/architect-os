Feature: Reconstruct Step inputs exclusively from the approved Plan merge and launcher policy
  Scenario Outline: An offline reader binds the seven blobs to the trusted base and approved intent
    Then reading Build inputs with "<case>" yields "<result>"

    Examples:
      | case                       | result   |
      | original                   | prepared |
      | report                     | refused  |
      | execution report           | refused  |
      | unrelated report           | refused  |
      | reverted Plan              | prepared |
      | repository skills          | prepared |
      | invalid step               | refused  |
      | invalid execution          | refused  |
      | invalid base               | refused  |
      | same base                  | refused  |
      | second parent only         | refused  |
      | cycle                      | refused  |
      | substituted commit         | refused  |
      | truncated commit           | refused  |
      | code added in merge        | refused  |
      | code then revert           | refused  |
      | unreported input           | refused  |
      | invalid parent             | refused  |
      | wrong merge paths          | refused  |
      | unlisted change            | refused  |
      | base file removed          | refused  |
      | occupied base              | refused  |
      | occupied execution         | refused  |
      | occupied review            | refused  |
      | folded execution           | refused  |
      | folded review              | refused  |
      | review parent file         | refused  |
      | root file                  | refused  |
      | review path is a file      | refused  |
      | execution path is a file   | refused  |
      | existing sibling           | prepared |
      | alias in base              | refused  |
      | truncated base             | refused  |
      | truncated tree             | refused  |
      | truncated modes            | refused  |
      | duplicate path             | refused  |
      | duplicate mode             | refused  |
      | linked policy              | refused  |
      | executable report          | refused  |
      | shared report directory    | refused  |
      | ancestor alias             | refused  |
      | Unicode alias              | refused  |
      | parent file                | refused  |
      | parent alias               | refused  |
      | report alias               | refused  |
      | extra step path            | refused  |
      | another step               | refused  |
      | folded step                | refused  |
      | missing plan change        | refused  |
      | bad intent source          | refused  |
      | bad intent feature         | refused  |
      | other intent receipt       | refused  |
      | invalid intent UTF-8       | refused  |
      | oversized intent           | refused  |
      | oversized document         | refused  |
      | substituted policy         | refused  |
      | changed route              | refused  |
      | forge failure              | refused  |
      | changed intent.md          | refused  |
      | changed spec.md            | refused  |
      | changed define.json        | refused  |
      | changed define-review.json | refused  |
      | changed plan.md            | refused  |
      | changed reviewed-plan.json | refused  |
      | changed policy.json        | refused  |

  Scenario Outline: Every absent document prevents the handoff
    Then reading Build inputs with "missing <document>" yields "refused"

    Examples:
      | document           |
      | intent.md          |
      | spec.md            |
      | define.json        |
      | define-review.json |
      | plan.md            |
      | reviewed-plan.json |
      | policy.json        |
