Feature: the reading rules of an intent are written once (journal, §191)
  How the host reads an intent and what it refuses is written in docs/design/journal/191.md and enforced by the code
  of tools/plan. Every other document points there: a rule restated in a README, a guide, a skill or the template is
  a second copy that drifts. The codes are not listed by hand: they are the INTENT_ codes the code of tools/plan
  defines, so a code added later is covered without editing this file.

  Scenario: no document outside journal 191 names an intent refusal code or restates a reading rule
    When I read every document of the README, docs and the plugin outside journal 191
    Then none of them names an INTENT_ code defined by the code of Plan
    And none of them restates a reading rule of the intent

  Scenario: a copy of a document that names an intent refusal code is refused
    When I read a copy of the plugin template that also names the code of a refusal defined by the code of Plan
    Then that copy is refused for naming an INTENT_ code

  Scenario: a copy of a document that restates a reading rule is refused
    When I read a copy of the plugin template that also says the host reads a line that starts with "## " as a part
    Then that copy is refused for restating a reading rule
