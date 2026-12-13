Feature: the review policy of the repository is a file in the form of the playbook
  REVIEW.md, at the root, is the bar a review holds a change to (docs/design/journal/210.md): three passes, bugs,
  security and compliance, each ending with the rubric of packages/sandbox/rubrics that asks its questions; what
  Important means, against a Nit that never blocks; the cap on nits, which is the number of notes the answer of the CI
  review takes (.github/claude-review/review.schema.json); and what is not reported, each path in the tree or ignored
  by git. The list of what a review refuses stays in CLAUDE.md, which the policy names and which points back to it.

  The file is never read in the tree under review: the CI review is given the copy of the default branch's commit
  (features/descriptive/review-from-main.feature), a Step the one of the destination commit
  (packages/sandbox/features/review-policy.feature). This feature holds its form, so that a pass, a rubric or a
  section cannot leave it without the gate turning red. The root CLAUDE.md keeps the refusal list in one page
  of plain source (54 rows of 96 columns, no tabs or imports). See docs/design/journal/246.md.

  Scenario: the committed policy loads, and each of its passes names a rubric that loads
    Given the committed review policy
    Then the review policy holds
    And every dimension that has a rubric is the rubric of one pass

  Scenario Outline: a broken copy of the policy is refused: <defect>
    Given the committed review policy
    When the copy of the review policy is broken with <defect>
    Then the review policy is refused

    Examples:
      | defect                                                |
      | another title                                         |
      | the pass Security removed                             |
      | the passes in another order                           |
      | a pass that names the rubric of another               |
      | a pass without its rubric                             |
      | the section of the cap removed                        |
      | a section added                                       |
      | a cap the answer of the CI review does not take       |
      | a cap without a number                                |
      | a Nit that may block                                  |
      | Important defined without the refusals of CLAUDE.md   |
      | the pass Compliance without the refusals of CLAUDE.md |
      | an excluded path the tree does not hold               |
      | no exclusion                                          |
      | a rubric that does not load                           |
      | a rubric removed from the launcher                    |
      | a CLAUDE.md without the section of the refusals       |
      | a CLAUDE.md that no longer points to the policy       |
      | a CLAUDE.md longer than a page                        |
      | a CLAUDE.md with an overwide line                     |
      | a CLAUDE.md with a tab                                |
      | a CLAUDE.md that imports a second file                |
      | a CLAUDE.md that drops the reference path             |
      | a CLAUDE.md without its reference                     |
      | a CLAUDE.md with an incomplete refusal list           |
