Feature: gate-linux judges what its four producers made, and nothing else (docs/design/journal/430.md)
  The answer is a decision of rattle/gate_admission, whose theorem says that it is given only when each of the four
  producers succeeded and the commit that was proved is the one that is judged. The script .github/claude/admit.py, which
  gate-run.yml runs from the commit of main that the file itself comes from, hands it the facts. GitHub writes a result as
  success, failure, cancelled or skipped, and an output that a job did not set as nothing.

  Scenario Outline: the admission is <answer> when the suite is "<suite>", the plan "<plan>", the lanes "<lanes>", the proof "<proof>" and that of <commit>
    When the admission reads the results "<suite>", "<plan>", "<lanes>" and "<proof>", and the proof of <commit>
    Then it answers "<answer>", says "<said>" and ends with 0

    Examples:
      | suite   | plan      | lanes     | proof     | commit            | answer   | said                                                                                                                                                        |
      | success | success   | success   | success   | the judged commit | admitted | suite success, plan success, lanes success, proof success; proved 1111111111111111111111111111111111111111, judged 1111111111111111111111111111111111111111 |
      | success | success   | success   | success   | another commit    | refused  | proved 2222222222222222222222222222222222222222, judged 1111111111111111111111111111111111111111                                                            |
      | success | success   | success   | success   | no commit         | refused  | proof success; proved no commit                                                                                                                             |
      | success | success   | success   | failure   | no commit         | refused  | proof failure; proved no commit                                                                                                                             |
      | success | success   | success   | failure   | the judged commit | refused  | proof failure                                                                                                                                               |
      | success | success   | success   | cancelled | no commit         | refused  | proof cancelled                                                                                                                                             |
      | success | success   | success   | skipped   | no commit         | refused  | proof skipped                                                                                                                                               |
      | success | success   | success   |           | no commit         | refused  | proof absent                                                                                                                                                |
      | success | failure   | skipped   | success   | the judged commit | refused  | plan failure, lanes skipped                                                                                                                                 |
      | success | cancelled | cancelled | success   | the judged commit | refused  | plan cancelled, lanes cancelled                                                                                                                             |
      | success | success   | skipped   | success   | the judged commit | refused  | lanes skipped                                                                                                                                               |
      | success | success   | failure   | success   | the judged commit | refused  | lanes failure                                                                                                                                               |
      | success | success   | cancelled | success   | the judged commit | refused  | lanes cancelled                                                                                                                                             |
      | success | failure   | success   | success   | the judged commit | refused  | plan failure                                                                                                                                                |
      | failure | success   | success   | success   | the judged commit | refused  | suite failure                                                                                                                                               |
      | success |           |           |           | no commit         | refused  | suite success, plan absent, lanes absent, proof absent                                                                                                      |

  Scenario Outline: the admission answers nothing without <variable>
    An answer that is missing is not admitted: gate-linux is red on it (features/descriptive/workflows.feature).
    When the admission reads four successes and the judged commit, without <variable>
    Then it fails and answers nothing

    Examples:
      | variable      |
      | SUITE_RESULT  |
      | PLAN_RESULT   |
      | LANES_RESULT  |
      | PROOF_RESULT  |
      | PROVED_COMMIT |
      | GITHUB_SHA    |

  Scenario: nothing of the directory it runs in is imported
    When the admission reads four successes and the judged commit, in a directory with modules named as those it imports
    Then it answers "admitted", says "admitted: " and ends with 0
