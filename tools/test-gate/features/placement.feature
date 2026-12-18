Feature: The placement of the hosted lanes visits only the spans of its own file

  The planner places groups of mutants in lanes (tools/test-gate/src/infrastructure/hosted-lots.ts). A group may not
  share a lane with a group of its file whose span holds its own. It finds those groups along the chain of spans that
  hold it, never among the groups of other files, so its work grows with the groups of the change and the depth of
  their nesting, not with the square of the groups (journal 272).

  Scenario Outline: <groups> groups, four to a file, are placed by visiting <visits> spans, all of their own file
    When the hosted planner places <groups> groups, four to a file: an outer span of two mutants, a span inside it, a span inside that one and a span beside the second
    Then no span of another file is visited
    And the spans are visited <visits> times
    And every mutant is placed once and every lane mutates the canary
    And the lanes are those of the planner that compares each group with every group placed before it

    Examples:
      | groups | visits |
      | 1000   | 2250   |
      | 2000   | 4500   |

  Scenario Outline: the full pass of <groups> groups fills the count of lanes it keeps once, by visiting <visits> spans
    The count of lanes the full pass keeps was filled when it was tried: filled again, its parents would be walked
    twice, 1000 more visits for 1000 groups.

    When the full planner places <groups> groups, four to a file, with twelve free jobs
    Then no span of another file is visited
    And the spans are visited <visits> times
    And every mutant is placed once and every lane mutates the canary

    Examples:
      | groups | visits |
      | 1000   | 2250   |
      | 2000   | 4500   |

  Scenario: two spans of one file that cross are refused by name
    When the hosted planner places a file whose spans 2:1-6:2 and 4:1-8:2 cross
    Then the planner refuses the crossing spans of that file

  Scenario: two spans of one file that touch are placed apart, not refused
    When the hosted planner places a file whose spans 2:1-4:1 and 4:1-6:2 touch
    Then every mutant is placed once and every lane mutates the canary
