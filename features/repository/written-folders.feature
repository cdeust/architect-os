Feature: No committed file stands where a workflow writes

  A job writes some folders in its checkout: the input of a review, what an earlier job kept, a second checkout. The
  program that makes one ends when it is there already. A pull request that commits a file at such a path is judged by the
  files of main, where that path is free, and would stop every job after its merge. It is red here before it (journal 445).

  Scenario: no file of this repository stands in a folder that a job of its CI writes
    Then the folders that the jobs of the CI write are free, "review-input" and "oncall-input" among them

  Scenario Outline: the folder a/b is <taken> by the file <file>
    Then the folder "a/b" is <taken> by the file "<file>"

    Examples:
      | file    | taken     |
      | a/b     | taken     |
      | a/b/c/d | taken     |
      | a       | taken     |
      | a/bc    | not taken |
      | a/c     | not taken |
      | ab      | not taken |
      | c/a/b   | not taken |

  Scenario: a folder is one of the checkout, by its name in a step or in a program of the CI
    Then of these steps and of this program the folders "given last/of/it made second taken written" are read
