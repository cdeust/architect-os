Feature: an answer of Claude travels whole from its session to the job that publishes it
  Journals §426, "Inventaire des plafonds", and §429. The job that holds the credential of the model writes nothing,
  so another job publishes its answer. A job output reached that job in one environment variable, which Linux holds to
  128 KiB: past it no program starts, and the answer was lost whole. `.github/claude/answer.py` keeps the answer as a
  file, an artifact carries it, and the publishers cut a text at what GitHub takes in one comment, never at a number
  of findings.

  Scenario: the answer of a session is kept as a file, past what one variable holds
    When a session that answers with 1000 findings hands its answer over
    Then the file of the answer holds the 1000 findings, over 131072 bytes
    And the log says nothing of the answer

  Scenario Outline: nothing is handed over by <session>, and the log says why without a byte of it
    When <session> hands its answer over
    Then no file is written, and the log warns: "<warning>"

    Examples:
      | session                                                          | warning                                                       |
      | a session without a structured output                            | the session gave no structured output, nothing is handed over |
      | a session whose answer quotes a credential                       | withheld: the answer holds the shape of a credential          |
      | a session whose answer hides a credential in a key               | withheld: the answer holds the shape of a credential          |
      | a session whose answer cuts a credential with a hidden character | withheld: the answer holds the shape of a credential          |

  Scenario: the last answer of a session is the one handed over
    When a session that answers twice hands its answer over
    Then the file of the answer holds the second answer

  Scenario: a session that answers for one part of a pull request keeps its answer under the number of the part
    When a session that answers for part 12 hands its answer over
    Then the answer is in the file of part 12

  Scenario: no workflow gives an answer of Claude as a value, and each one takes it by the number of its file
    When the workflows that call Claude are read
    Then each session is followed by the program that keeps its answer, then by its artifact
    And each job that publishes the answer takes the artifact by its number, outside the checkout
    And no workflow reads the answer as an output of the action

  Scenario: the two reviews hand over one answer for each part of the pull request
    When the workflows of the two reviews are read
    Then each session is followed by the program that keeps its answer, and hands that file over

  Scenario: 1000 findings of the security review are all posted, in comments GitHub takes
    When the security review posts 1000 findings
    Then every comment holds at most 65536 characters
    And the 1000 findings are in the comments, in order and each once
    And each comment says its place among them

  Scenario: a finding longer than a comment is posted whole, and no piece of it leaves its code span
    When the security review posts a finding of 200000 characters
    Then every comment holds at most 65536 characters
    And the 200000 characters are in the code spans of the comments, and nowhere else

  Scenario Outline: a line longer than a comment is cut whole: <line>
    When a line of 200000 characters, "<line>", is cut for the comments
    Then every comment holds at most 65536 characters
    And the comments hold the line, whole

    Examples:
      | line                |
      | without a code span |
      | of backticks alone  |

  Scenario: the comments of a review end with one verdict, after the link of its run
    When the review posts 20 blockers of 4000 characters
    Then every comment holds at most 65536 characters
    And the last comment alone gives a verdict, after the link of the run

  Scenario: a credential between two comments is seen before the text is cut
    When the security review posts a finding with a credential where a comment ends
    Then the fixed notice of a refused answer is the one comment posted, each time

  Scenario: GitHub refuses one comment of several, and the review gives no verdict
    When GitHub refuses the second comment of a review
    Then the review posted 1 comment and gives no verdict
