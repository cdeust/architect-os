Feature: an answer of Claude travels whole from its session to the job that publishes it
  Journal §429. The job that holds the credential of the model writes nothing, so another job
  publishes its answer. A job output reached that job in one environment variable, which Linux holds to 128 KiB: past it
  no program starts, and the answer was lost whole. `.github/claude/answer.py` keeps the answer as a file, an artifact
  carries it, and the publishers cut a text at what GitHub takes in one comment, never at a number of findings.

  A session is a success only with an answer that its publisher takes. "Re-run failed jobs" starts the sessions that
  failed and no other, and the budget and the retry of the reviews read how each one ended: without this, a part without
  an answer would be held to be reviewed.

  Scenario: the answer of a session is kept as a file, past what one variable holds
    When a session that answers with 1000 findings hands its answer over
    Then the file of the answer holds the 1000 findings, over 131072 bytes
    And the log says nothing of the answer
    And the session is a success

  Scenario Outline: an empty answer is handed over by <session>, which fails, and the log says why without a byte of it
    A session can be started again. Without a file of its own, the answer of the attempt before would be published as
    the one of this attempt, and could approve.
    When <session> hands its answer over
    Then the file of the answer is empty, and the log says the error: "<error>"
    And the session is a failure

    Examples:
      | session                                                  | error                                                            |
      | a session without a structured output                    | the session gave no structured output, an empty answer is handed over |
      | a session whose answer quotes a credential               | withheld: the answer holds the shape of a credential             |
      | a session whose answer hides a credential in a key       | withheld: the answer holds the shape of a credential             |
      | a session whose answer cuts a credential with a hidden character | withheld: the answer holds the shape of a credential     |

  Scenario Outline: an answer that its publisher refuses is handed over by <session>, which fails, and the log says why
    The publisher reads the answer again and trusts nothing of it. The session asks it first, by the same function.
    When <session> hands its answer over
    Then the file of the answer holds it as it was given, and the log says the error: "<error>"
    And the session is a failure

    Examples:
      | session                                                  | error                                                            |
      | a session of the security review that names no findings  | the publisher does not take the answer: $: missing findings       |
      | a session of the review that gives a verdict of its own  | the publisher does not take the answer: $.verdict: not one of ['approve', 'block'] |

  Scenario: the last answer of a session is the one handed over
    When a session that answers twice hands its answer over
    Then the file of the answer holds the second answer
    And the session is a success

  Scenario: a session keeps its answer under the number of its part and of the attempt it answers in
    When a session that answers for part 12 in the attempt 3 hands its answer over
    Then the answer is in the file of the attempt 3 of part 12

  Scenario: no review gives its answer as a value
    When the workflows of the two reviews are read
    Then each session is followed by the program that keeps its answer, and hands that file over
    And no review reads the answer as an output of the action

  Scenario Outline: a part whose session <gives> has no answer, and its session is one that failed: <review>
    The first of the two sessions answers. The comment names the part, and "Re-run failed jobs" starts its session again.
    When the second of the two sessions of the <review> <gives>, and what both handed over is published
    Then the first session is a success and the second a failure
    And the one comment says that part 2 of 2 has no answer, and the review gives no verdict

    Examples:
      | review          | gives                              |
      | review          | gives no structured output         |
      | review          | quotes a credential                |
      | review          | gives a verdict of its own         |
      | security review | gives no structured output         |
      | security review | quotes a credential                |
      | security review | names no findings                  |

  Scenario: 1000 findings of the security review are all posted, in comments GitHub takes
    When the security review posts 1000 findings
    Then every comment holds at most 65536 characters
    And the 1000 findings are in the comments, in order and each once
    And each comment says its place among them

  Scenario Outline: what a session of the security review found stays when it is started again and <how>
    The session of the second attempt has the input of the first one, and nobody tells it what that one found.
    When a session of the security review is started again and "<how>"
    Then both findings are posted once, and the comment names "<unread>" as not read

    Examples:
      | how                        | unread      |
      | finds one of the two again | no part     |
      | finds nothing              | no part     |
      | gives no answer            | part 1 of 2 |
      | answers at last            | no part     |

  Scenario Outline: what a session of the security review found is published when no last answer can be: <attempts>
    Nothing of the last attempts can be published, and yet a session has named two flaws. The comment names them, and
    says which part has no answer.
    When the sessions of the security review answer <attempts>
    Then both findings are posted once, and the comment names "<unread>" as not read

    Examples:
      | attempts                                                  | unread                      |
      | two findings, then nothing                                | the whole                   |
      | two findings, then an answer that is refused              | the whole                   |
      | two findings, nothing, then an answer that is refused     | the whole                   |
      | two findings, then nothing, and nothing about a second part | part 1 of 2 and part 2 of 2 |

  Scenario Outline: a security review with neither a finding nor a last answer is replaced by a fixed notice: <attempts>
    When the sessions of the security review answer <attempts>
    Then the fixed notice of a refused answer is the one comment posted

    Examples:
      | attempts                                      |
      | no finding, then nothing                      |
      | no finding, then an answer that is refused    |
      | an answer that is refused, then nothing       |

  Scenario Outline: a session of the security review that ended "<result>" is said beside what the others found
    What it answered before is still there, and says nothing of the session that failed since.
    When the security review finds <count> of 2 parts to blame and its sessions end "<result>"
    Then its comment says: "<says>"

    Examples:
      | result    | count | says                        |
      | success   | 0     | nothing found               |
      | success   | 1     | the finding                 |
      | failure   | 0     | not whole, nothing found    |
      | failure   | 1     | not whole, the finding      |
      | cancelled | 0     | not whole, nothing found    |

  Scenario Outline: the security review of an input that <was> says so beside what it found: <count>
    No session was given a file that nobody can read. Without a word of it, "no finding" would speak of that file too.
    When the security review finds <count> of 2 parts to blame in an input that <was>
    Then its comment says: "<says>"

    Examples:
      | was                                         | count | says                                     |
      | was cut                                     | 0     | cut, nothing found                       |
      | was cut                                     | 1     | cut, the finding                         |
      | was not said to be whole                    | 0     | cut for an unknown reason, nothing found |
      | was cut in words that are not of its writer | 0     | cut for an unknown reason, nothing found |

  Scenario Outline: the security review that finds nothing says what its proved decision answers, beside <table>
    It is the decision `verdict` of rattle/pull_review, that of the other review: "no finding" is said of a pull request
    when that one would approve, and of the answers alone when it would not.
    When the security review finds nothing beside <table>
    Then its comment says: "<says>"

    Examples:
      | table                           | says                         |
      | the committed table             | nothing found                |
      | a table that approves no review | nothing found in the answers |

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

  Scenario: a line of code spans is cut into whole spans, in rooms so small that every place of it is cut at
    Then every line of up to four code spans and words is cut into pieces that hold whole spans, and loses nothing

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
