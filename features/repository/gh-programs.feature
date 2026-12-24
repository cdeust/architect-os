Feature: Each program that reads what gh says is asked with a byte that is no text

  features/descriptive/gh-answers.feature asks each of them. A program that starts gh and is not there would read as it
  likes (journal 445).

  Scenario: no other program in Python of this repository starts gh
    Then the programs in Python that start gh are those that are asked with such a byte
