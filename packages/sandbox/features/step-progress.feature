Feature: A Step says what it plays while it runs

  A Step can last hours. Each part says when it starts and how it ends, on a line of its own, as soon as the host knows it:
  the person who waits, the plugin that forwards the lines and the hosted Build all see where it is. A line holds words
  of the host, names of `step.json` and numbers: never a text of a model (docs/design/journal/427.md).

  Rule: each part has a line when it starts and one when it ends

    Background:
      Given a pass of two scouts, a build, two checks, two invented inputs and two reviews, two sessions at once

    Scenario: the lines of a Step that passes, in order
      Given "build" takes 5400 seconds
      And "check.unit" takes 61 seconds
      When the pass is launched
      Then it exits 0, published and committed
      And it says, in this order:
        """
        reservation started
        reservation done, 0 s
        scout map started
        scout tests started
        scout map done, 0 s
        scout tests done, 0 s
        build started
        build done, 5400 s
        check unit started
        check unit passed, 61 s
        check lint started
        check lint passed, 0 s
        fresh inputs started
        fresh inputs done, 0 s
        fresh input fresh-1 started
        fresh input fresh-1 passed, 0 s
        fresh input fresh-2 started
        fresh input fresh-2 passed, 0 s
        review quality started
        review security started
        review quality passed, 0 s
        review security passed, 0 s
        """

    Scenario: the line of a start is out before the work it names
      When the pass is launched
      Then the last line was "build started" when "build" began
      And the last line was "check unit started" when "check.unit" began
      And the last line was "fresh input fresh-2 started" when "valid-2" began

    Scenario: the lines of a Step whose check fails end with it
      Given "check.unit" fails
      When the pass is launched
      Then it exits 1, published and committed
      And its last lines are:
        """
        build done, 0 s
        check unit started
        check unit failed, 0 s
        """

    Scenario Outline: an invented input that <what> says so, and no review starts
      Given "<name>" fails
      When the pass is launched
      Then it exits 1, published and committed
      And its last lines are:
        """
        fresh input fresh-2 started
        fresh input fresh-2 <outcome>, 0 s
        """

      Examples:
        | what                      | name    | outcome |
        | the validator refuses     | valid-2 | invalid |
        | does not do what is asked | fresh-2 | failed  |

    Scenario: the lines of a refused Step hold no word of its sessions
      Given each session writes the words "the model says" wherever its form lets it
      And the session "review.security" refuses the work
      When the pass is launched
      Then it exits 1, published and committed
      And its last lines are:
        """
        review quality started
        review security started
        review quality passed, 0 s
        review security refused, 0 s
        """
      And no line holds "the model says"

    Scenario Outline: a session whose answer the host refuses says <line>
      Given the session "<session>" gives an answer of another form
      When the pass is launched
      Then it exits 1, published and committed
      And one line is "<line>"

      Examples:
        | session        | line                        |
        | fresh          | fresh inputs refused, 0 s   |
        | review.quality | review quality invalid, 0 s |

    Scenario Outline: a session that fails or is stopped at its own limit says <line>
      Given the session "<session>" <ends>
      When the pass is launched
      Then one line is "<line>"

      Examples:
        | session   | ends                                | line                   |
        | build     | ends without a word of any model    | build failed, 0 s      |
        | scout.map | ends without a word of any model    | scout map failed, 0 s  |
        | build     | is stopped at its own limit         | build stopped, 0 s     |

    Scenario: a pass that waits says it, and the next launch says what it takes back
      Given the provider answers the session "review.quality" with the limit of the account
      When the pass is launched
      Then it exits 2 with "STEP_MODEL_UNAVAILABLE", and nothing is published or committed
      And its last lines are:
        """
        review quality paused, 0 s
        review security passed, 0 s
        pause started
        pause kept, 0 s
        """
      When the pass is launched again
      Then it exits 0, published and committed
      And it says, in this order:
        """
        reservation started
        reservation done, 0 s
        scout map kept from before the pause
        scout tests kept from before the pause
        build kept from before the pause
        check unit kept from before the pause
        check lint kept from before the pause
        fresh inputs kept from before the pause
        fresh input fresh-1 kept from before the pause
        fresh input fresh-2 kept from before the pause
        review quality started
        review security kept from before the pause
        review quality passed, 0 s
        """

    Scenario: a review whose answer is kept says that it started, for the scenario it cites is replayed now
      Given one review at a time, and "review.quality" cites "features/cited.feature:3", which fails when it is replayed
      And the machine is taken back during "cited.feature:3"
      When the pass is launched
      And the pass is launched again
      Then it exits 1, published and committed
      And its last lines are:
        """
        fresh input fresh-2 kept from before the pause
        review quality started
        review quality refused, 0 s
        review security started
        review security passed, 0 s
        """

  Rule: a part is said once, whatever it does

    Scenario: a part that starts twice has one line of start, and its time to the nearest second
      When a part starts, starts again after 1 second, and ends "done" after 2.5 seconds
      Then the part said "part started" then "part done, 3 s"

    Scenario Outline: a part that <what> says "<said>", and its error goes on
      When a part <what>
      Then the part said "<said>"
      And its error is the one the part had

      Examples:
        | what                     | said                                 |
        | fails once it started    | part started, then part failed, 0 s  |
        | pauses once it started   | part started, then part paused, 0 s  |
        | fails before it started  | nothing                              |

  Rule: the lines go to the standard error, or to the stream the host gives them

    Scenario Outline: the lines of a process <with> go to its <where>
      Given a process <with>
      When its step says a line
      Then the line is on its <where> alone

      Examples:
        | with                            | where           |
        | without a stream of its own     | standard error  |
        | with a stream for its progress  | progress stream |
