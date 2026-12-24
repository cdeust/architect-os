Feature: no committed file stands where a workflow writes
  A job writes some folders in its checkout: the input of a review, the files of the default branch beside what they
  judge, what another job handed on. The program that writes the input of a review stops when its folder is there. A
  pull request that commits a file at such a path is judged by the files of the default branch, where the folder is
  not there yet: every review after its merge would stop, and nothing would have said so. Here it is found before.

  Scenario: no file that git tracks or would track in the repository stands where its workflows write
    When I look for the files of the repository that stand where its workflows write
    Then "review-input" and "review-config" are among the folders that the workflows write
    And no file is found there

  Scenario Outline: a file "<file>" stands where a workflow writes "review-input" and "a/b"
    Given a repository that holds a workflow which writes "review-input" and "a/b", and the file "<file>"
    When I look for the files of that repository that stand where its workflows write
    Then the file "<file>" is found there

    Examples: in the folder, in its place, above it
      | file                 |
      | review-input/pull.md |
      | a/b/c/d              |
      | review-input         |
      | a/b                  |
      | a                    |

  Scenario Outline: a file "<file>" stands beside what a workflow writes
    Given a repository that holds a workflow which writes "review-input" and "a/b", and the file "<file>"
    When I look for the files of that repository that stand where its workflows write
    Then no file is found there

    Examples:
      | file                  |
      | review-inputs/pull.md |
      | docs/review-input     |
      | a/c                   |
      | ab                    |

  Scenario Outline: a step <step> writes, in its checkout, <folders>
    A path outside the checkout, or one that a step gives while it runs, is no name that a commit can choose.
    Then a workflow whose step is "<step>" with the path "<path>" writes "<folders>" in its checkout

    Examples:
      | step                         | path                         | folders           |
      | actions/upload-artifact@v0   | given/                       | given             |
      | actions/upload-artifact@v0   | ./given/                     | given             |
      | actions/upload-artifact@v0   | one.txt, last/of/it/, first/ | last/of/it, first |
      | actions/upload-artifact@v0   | reports/of-*.json            |                   |
      | actions/upload-artifact@v0   | ${{ runner.temp }}/x/        |                   |
      | actions/upload-artifact@v0   | /tmp/x/                      |                   |
      | actions/upload-artifact@v0   | ${{ github.workspace }}/x/   | x                 |
      | actions/download-artifact@v0 | taken                        | taken             |
      | actions/download-artifact@v0 | ${{ steps.a.outputs.path }}  |                   |
      | actions/checkout@v0          | beside                       | beside            |
      | actions/checkout@v0          |                              |                   |
      | actions/cache@v0             | kept/                        |                   |
