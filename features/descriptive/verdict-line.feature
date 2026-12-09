Feature: The line of a verdict is written once, for the resolver that reads it and the guard that refuses it
  The merge resolver of pipeline-after-merge.yml reads a verdict of claude[bot] in a line `Verdict: approve` or
  `Verdict: block`. The guard of the comments of claude[bot] (.github/claude-review/comment-guard.py) refuses that
  line where it may not stand: anywhere in an answer of the @claude bot and in an inline comment, and anywhere but
  the end of the tracking comment of a review. The two used to hold a pattern each. They now read one file,
  .github/claude-review/verdict.json (a label, the word that approves, the word that blocks, each of ASCII letters):
  the review installs it beside the guard, the publisher of the @claude bot checks it out with the guard, and the
  job resolve checks it out from the commit of its run, the default branch's. A reader that cannot read the file
  decides nothing: the guard refuses every comment, the resolver fails without merging (journal §192).

  Scenario: the committed line of a verdict is the one the guard, the resolver and the prompt of the review hold
    Then the committed line of a verdict is read alike by the comment guard and by the merge resolver
    And the prompt of the Claude review asks for the two lines the committed line of a verdict gives
    And the prompt of the Claude review names the line the guard refuses by the label of the committed line of a verdict, and a prompt that names another is refused

  Scenario Outline: a line of a verdict <change> is refused by the guard and by the resolver
    Then a copy of the line of a verdict <change> makes the comment guard refuse every comment
    And a copy of the line of a verdict <change> makes the merge resolver fail without merging

    Examples:
      | change                                     |
      | that is not JSON                           |
      | that is a list                             |
      | with another key                           |
      | without its block                          |
      | whose label holds a space                  |
      | whose label is a regular expression        |
      | whose approval is not a string             |
      | whose approval is empty                    |
      | whose block ends with a newline            |
      | that approves and blocks with one word     |
      | that is missing                            |

  # One source, by behaviour and not by the equality of two patterns: a second valid file (Decision, accept, hold) is
  # given to the resolver of the workflow and to the committed guard, with no other change. Each then reads the second
  # line and no longer the committed one; with the committed file, in the same harness, each does the opposite.
  Scenario: a second line of a verdict changes what the resolver reads and what the guard refuses
    Then with a second line of a verdict the merge resolver merges on its approval, holds on its block and reads no verdict in the committed line
    And with a second line of a verdict the comment guard refuses its approval and its block in an answer and in an inline comment, accepts each at the end of a tracking comment and lets the committed line through

  # The guard holds more than the resolver reads: each outcome of the file, followed by nothing and by each character
  # the resolver takes for a space, alone, after a line, before one, between CRLF lines and after the link of a run.
  # The resolver of the workflow reads every one of these bodies as a verdict; the guard lets none through.
  Scenario: every line the resolver reads as a verdict is refused by the guard in an answer and in an inline comment
    Then every body the merge resolver reads as a verdict is refused by the comment guard in an answer of the @claude bot and in an inline comment

  Scenario Outline: the comparison of the resolver with the guard refuses <copy>
    Then the comparison of the merge resolver with the comment guard refuses <copy>

    Examples:
      | copy                                                  |
      | a guard that reads a line of a verdict of its own     |
      | a resolver that reads a line of a verdict of its own  |

  Scenario: the job resolve takes the line of a verdict from the commit of its run, before the resolver
    Then the job resolve of pipeline-after-merge.yml checks the review files out from the commit of its run, then resolves

  Scenario Outline: a job resolve <kind> is refused
    Then a job resolve of pipeline-after-merge.yml <kind> is refused

    Examples:
      | kind                                                            |
      | that takes the review files from the head of the pull request   |
      | that keeps the credential of its checkout                       |
      | that checks out the whole repository                            |
      | without the checkout of the review files                        |
      | that runs a step between the checkout and the resolver          |
