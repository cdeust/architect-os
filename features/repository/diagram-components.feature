Feature: every component of the tree has its group in the images of the catalogue
  The decidable form of the check "a change of code that leaves its diagram as it was" (journal, §129): each
  top-level component, the pattern COMPONENT of .dependency-cruiser.cjs (gateway, data, services/*, modules/*, tools/*)
  plus packages/*, is named by exactly one group of the images of docs/diagrams/catalogue/, one image per part
  of the catalogue read together (journal §414), through its attribute data-components (a list of component paths separated by spaces). A component added without its group, or a group
  that names a component the tree no longer has, turns the gate red. Whether a change alters what a group shows stays
  a judgment of the review.

  Scenario: the committed images name every component of the tree once, and nothing else
    Given the components of the tree and the committed images of the catalogue
    Then every component has its group in the image, and every group names a component

  Scenario Outline: a broken copy is refused: <defect>
    Given the components of the tree and the committed images of the catalogue
    When the diagram copy is broken with <defect>
    Then the diagram copy is refused, because "<reason>"

    Examples:
      | defect                                                        | reason                                                 |
      | a component added to the tree without its group               | tools/new-tool has no group in the image               |
      | the attribute of the group of data removed                    | data has no group in the image                         |
      | the attribute of the group of data moved into an XML comment  | data has no group in the image                         |
      | a group that names a component the tree has not               | the image names modules/gone, which is not a component |
      | a component named by two groups                               | gateway is named by 2 groups of the image              |
      | a component removed from the tree, its group kept             | the image names tools/watch, which is not a component  |

  Scenario: an empty group naming a component is refused
    Given the components of the tree and the committed images of the catalogue
    When the diagram copy is broken with an empty group naming data
    Then the diagram copy is refused, including "a group naming data has no visible element"
    And the diagram copy is refused, including "data has no group in the image"

  Scenario: the components are read from tracked files via COMPONENT of .dependency-cruiser.cjs and untracked directories are ignored
    Given the components of the tree and the committed images of the catalogue
    Then the components of the tree include "gateway data services/memory modules/broker tools/deliver packages/sandbox"
    And an untracked directory under tools/ is ignored by the component reader
