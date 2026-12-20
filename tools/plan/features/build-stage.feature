Feature: Reconstruct Step inputs exclusively from the approved Plan merge and launcher policy
  Scenario Outline: An offline reader binds the seven blobs to the trusted base and approved intent
    Then reading Build inputs with "<case>" yields "<result>"

    Examples:
      | case                       | result   |
      | original                   | prepared |
      | intent at byte limit       | prepared |
      | final spaces in intent     | prepared |
      | report                     | refused  |
      | execution report           | refused  |
      | unrelated report           | refused  |
      | reverted Plan              | prepared |
      | repository skills          | prepared |
      | second parent only         | refused  |
      | substituted commit         | refused  |
      | truncated commit           | refused  |
      | code added in merge        | refused  |
      | intent edited in Plan      | refused  |
      | code then revert           | refused  |
      | unreported input           | refused  |
      | invalid parent             | refused  |
      | wrong merge paths          | refused  |
      | unlisted change            | refused  |
      | replaced source path       | refused  |
      | replacement delta          | refused  |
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
      | empty mode path            | refused  |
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

  Scenario Outline: Check the merge coordinates before consulting the forge
    Then Build refuses "<case>" before asking the forge for a tree

    Examples:
      | case               |
      | invalid step       |
      | invalid execution  |
      | invalid base       |
      | prefixed revision  |
      | suffixed revision  |
      | same base          |

  Scenario: The forge returns a Define larger than the requested limit
    Then Build refuses the oversized Define before fetching another document

  Scenario: The first-parent history returns to the Plan merge
    Then Build refuses the cycle before requesting the same commit twice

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
