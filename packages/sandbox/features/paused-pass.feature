Feature: A pass that cannot finish now waits, and goes on from what it had finished

  A provider that serves no session, an account it refuses, a host that cannot start one, or a machine that is taken back
  say nothing of the work of a pass. The host then publishes and commits nothing: it keeps what the pass finished, sets the work of the build
  aside, and exits 2 with the reason. The same pass, launched again, here or on another machine, goes on from there: a
  session that ended is never paid twice (docs/design/journal/427.md).

  Background:
    Given a pass of two scouts, a build, two checks, two invented inputs and two reviews, two sessions at once

  Rule: what the pass finished is not played again

    Scenario Outline: the pass waits when the provider refuses the session <cut>, then goes on from it
      Given the provider answers the session "<cut>" with the limit of the account
      When the pass is launched
      Then it exits 2 with "STEP_MODEL_UNAVAILABLE", and nothing is published or committed
      And the worktree is clean, at the commit the pass starts from
      And it started "<first>"
      When the pass is launched again
      Then it exits 0, published and committed
      And it started "<second>"
      And its record is the one of a pass that never waited, but for the session "<cut>", cut by "STEP_MODEL_UNAVAILABLE"
      And nothing is left to take up

      Examples:
        | cut             | first                                                                                                        | second                                                                                           |
        | scout.map       | scout.map scout.tests                                                                                        | scout.map build check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security       |
        | scout.tests     | scout.map scout.tests                                                                                        | scout.tests build check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security     |
        | fresh           | scout.map scout.tests build check.unit check.lint fresh                                                      | fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security                                             |
        | review.quality  | scout.map scout.tests build check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security       | review.quality                                                                                   |
        | review.security | scout.map scout.tests build check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security       | review.security                                                                                  |

    Scenario Outline: the pass waits when the machine is taken back during <cut>, then goes on from it
      Given the machine is taken back during "<cut>"
      When the pass is launched
      Then it exits 2 with "STEP_TIME_SPENT", and nothing is published or committed
      And the worktree is clean, at the commit the pass starts from
      When the pass is launched again
      Then it exits 0, published and committed
      And it started "<second>"
      And its record has <cuts>

      Examples: a check that is cut is no session: it costs nothing
        | cut            | second                                                                                     | cuts |
        | scout.tests    | scout.tests build check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security | 1 cut session |
        | check.lint     | check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security                            | 0 cut sessions |
        | fresh-2        | fresh-2 review.quality review.security                                                     | 0 cut sessions |
        | review.quality | review.quality                                                                             | 1 cut session |

    Scenario Outline: the pass waits when the host cannot start <cut>, then goes on from it
      Given the host cannot start "<cut>": its sandbox is not there
      When the pass is launched
      Then it exits 2 with "STEP_HOST_UNAVAILABLE: ISOLATION_UNAVAILABLE: no sandbox", and nothing is published or committed
      And the worktree is clean, at the commit the pass starts from
      When the pass is launched again
      Then it exits 0, published and committed
      And it started "<second>"
      And its record has 0 cut sessions

      Examples:
        | cut        | second                                                                                                          |
        | build      | build check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security |
        | check.lint | check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security                                 |

    Scenario: a pass waits as many times as it must, and its record counts each session that was cut
      Given the provider answers the session "scout.map" with the limit of the account
      When the pass is launched
      And the provider answers the session "review.quality" with an overload
      And the pass is launched again
      And the provider answers the session "review.quality" with a refusal of the account
      And the pass is launched again
      Then it exits 2 with "STEP_ACCOUNT_REFUSED", and nothing is published or committed
      When the pass is launched again
      Then it exits 0, published and committed
      And it started "review.quality"
      And its record has the cut sessions "scout map STEP_MODEL_UNAVAILABLE, review quality STEP_MODEL_UNAVAILABLE, review quality STEP_ACCOUNT_REFUSED"
      And its record and its commit bear the date of the first launch
      And nothing is left to take up

    Scenario: the summary counts what the cut sessions cost
      Given the provider answers the session "review.quality" with an overload after 0.75 dollars
      When the pass is launched
      And the pass is launched again
      Then its summary counts 1 cut session, and 0.75 dollars more than its other sessions

    Scenario: the summary of a pass that never waited says what each part cost, and counts no cut session
      When the pass is launched
      Then it exits 0, published and committed
      And its summary says what each part cost, and that nothing was cut

    Scenario: the time a scout spent before the pause is taken from its limit
      Given the scout "map" answers by pages, and its second session meets the limit of the account
      When the pass is launched
      And the pass is launched again
      Then the first session of the second launch had 290 seconds, of the 300 of the scout

    Scenario: a session that failed by itself is not a pause
      Given the session "review.quality" ends without a word of any model
      When the pass is launched
      Then it exits 1, published and committed

  Rule: the work of a build that was cut is taken up by the next one

    Scenario: a build that was cut leaves its work, and the next one is told so
      Given the provider answers the session "build" with the limit of the account, after it wrote "src/part.ts" and removed "gone.txt"
      When the pass is launched
      Then it exits 2 with "STEP_MODEL_UNAVAILABLE", and nothing is published or committed
      And the worktree is clean, at the commit the pass starts from
      When the pass is launched again
      Then it exits 0, published and committed
      And it started "build check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security"
      And its build found "src/part.ts" in the worktree and "gone.txt" absent, and its brief says that a session was cut
      And the commit of the pass holds "src/part.ts" and "src/done.ts", and not "gone.txt"

    Scenario: the build that took up a cut one is not played again when the reviews wait
      Given the provider answers the session "build" with the limit of the account, after it wrote "src/part.ts" and removed "gone.txt"
      When the pass is launched
      And the provider answers the session "review.quality" with the limit of the account
      And the pass is launched again
      And the pass is launched again
      Then it exits 0, published and committed
      And it started "review.quality"
      And the commit of the pass holds "src/part.ts" and "src/done.ts", and not "gone.txt"

    Scenario: a build that was never cut is not told that one was
      When the pass is launched
      Then it exits 0, published and committed
      And the brief of its build says nothing of a cut session

    Scenario: a pass cut again before its build keeps the work set aside
      Given the provider answers the session "review.quality" with the limit of the account
      When the pass is launched
      And what the scout "map" gave is lost, and the provider answers it with the limit of the account
      And the pass is launched again
      Then it exits 2 with "STEP_MODEL_UNAVAILABLE", and nothing is published or committed
      When the pass is launched again
      Then it exits 0, published and committed
      And it started "scout.map review.quality"
      And the commit of the pass holds "src/done.ts"

    Scenario Outline: work that the commit of the pass would refuse is not set aside: <refusal>
      Given the provider answers the session "build" with the limit of the account, after it wrote <what>
      When the pass is launched
      Then it exits 2 with '<refusal>', and nothing is published or committed
      And the work is where the build left it

      Examples:
        | what                              | refusal                |
        | a credential in "src/part.ts"     | PASS_CREDENTIAL: "src/part.ts" contient la forme anthropic-api-key |
        | a file of "steps/other"           | PASS_OUTSIDE_CHANGE    |
        | a rule that ignores a file of its | PASS_UNRECORDED_IGNORE |
        | a commit on another branch        | PASS_BRANCH_MOVED      |

  Rule: what judged another tree, or the work of another build, is not taken up

    Scenario: whoever changes the work set aside has it judged again, and the build that made it is not paid twice
      Given the provider answers the session "review.quality" with the limit of the account
      When the pass is launched
      And someone changes "src/done.ts" in the work set aside, and in what the state of the step says of it
      And the pass is launched again
      Then it exits 0, published and committed
      And it started "check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security"

    Scenario: a worktree someone changed since the pass waited is refused before any session
      Given the provider answers the session "review.quality" with the limit of the account
      When the pass is launched
      And someone changes "src/long.ts" in the worktree
      And the pass is launched again
      Then it exits 2 with "PASS_START_DIRTY", and nothing is published or committed
      And it started nothing

    Scenario: a work that does not come back as it was set aside is refused by its name
      Given the provider answers the session "review.quality" with the limit of the account
      When the pass is launched
      And someone changes "src/done.ts" while the work set aside comes back
      And the pass is launched again
      Then it exits 2 with "PASS_WORK_CHANGED", and nothing is published or committed
      And it started nothing

    Scenario: an input that another session invents is played, though one of its number was before the pause
      Given the provider answers the session "review.security" with the limit of the account
      When the pass is launched
      And what the invented inputs gave is lost, and the next session invents others
      And the pass is launched again
      Then it exits 0, published and committed
      And it started "fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security"

    Scenario: a build whose brief another scout session changed is played again
      Given the provider answers the session "review.quality" with the limit of the account
      When the pass is launched
      And what the scout "map" gave is lost, and its next session gives another fact
      And the pass is launched again
      Then it exits 0, published and committed
      And it started "scout.map build check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security"

    Scenario: a scenario that a review cites again is replayed on a work that changed
      Given one review at a time, and "review.quality" cites "features/cited.feature:3", which fails when it is replayed
      And the provider answers the session "review.security" with the limit of the account
      When the pass is launched
      And someone changes "src/done.ts" in the work set aside, and in what the state of the step says of it
      And the pass is launched again
      Then it exits 1, published and committed
      And it started "check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality cited.feature:3 review.security"

    Scenario: a build that runs again has its work judged again, were it the same to the byte
      Given the provider answers the session "review.quality" with the limit of the account
      When the pass is launched
      And what the build gave is lost
      And the pass is launched again
      Then it exits 0, published and committed
      And it started "build check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security"

    Scenario: a scenario that a review cited is not replayed twice on the same tree
      Given one review at a time, and "review.quality" cites "features/cited.feature:3", which fails when it is replayed
      And the provider answers the session "review.security" with the limit of the account
      When the pass is launched
      Then it exits 2 with "STEP_MODEL_UNAVAILABLE", and nothing is published or committed
      And it replayed "cited.feature:3" 1 time
      When the pass is launched again
      Then it exits 1, published and committed
      And it started "review.security"

    Scenario: a replay that is cut is played again, and the session that cited it is not
      Given one review at a time, and "review.quality" cites "features/cited.feature:3", which fails when it is replayed
      And the machine is taken back during "cited.feature:3"
      When the pass is launched
      Then it exits 2 with "STEP_TIME_SPENT", and nothing is published or committed
      When the pass is launched again
      Then it exits 1, published and committed
      And it started "cited.feature:3 review.security"

    Scenario: a check that changes the worktree runs again on what it left, and what followed it does not
      Given the check "unit" writes "src/generated.ts"
      And the provider answers the session "review.quality" with the limit of the account
      When the pass is launched
      And the pass is launched again
      Then it exits 0, published and committed
      And it started "check.unit review.quality"
      And the commit of the pass holds "src/generated.ts"

  Rule: only the same pass is taken up

    Scenario Outline: the pass starts again when <what> since it waited
      Given the provider answers the session "review.quality" with the limit of the account
      When the pass is launched
      And <what> since it waited
      And the pass is launched again
      Then it exits 0, published and committed
      And it started "scout.map scout.tests build check.unit check.lint fresh valid-1 fresh-1 valid-2 fresh-2 review.quality review.security"
      And its record has 0 cut sessions
      And the worktree keeps no work of a paused pass

      Examples:
        | what                                         |
        | its brief changed                            |
        | the branch moved                             |
        | the work set aside was lost                  |

    Scenario: another machine takes the pass up, from what the first one kept
      Given the provider answers the session "review.quality" with the limit of the account
      When the pass is launched
      And another machine gets a clone of the repository, the state of the step and the work set aside
      And the pass is launched there
      Then it exits 0, published and committed
      And it started "review.quality"
      And the commit of the pass holds "src/done.ts"

  Rule: once a pass waits, nothing more starts, and what runs ends

    Scenario Outline: a session that ended with the error "<error>" of the API and <how> <then>
      When a session ends with the error "<error>" of the API and <how>
      Then <then>

      Examples: what the API says of itself or of the account is a pause, once the client has given up
        | error                 | how                    | then                                  |
        | rate_limit            | the exit code 1        | it paused with STEP_MODEL_UNAVAILABLE |
        | overloaded            | the exit code 1        | it paused with STEP_MODEL_UNAVAILABLE |
        | server_error          | the exit code 1        | it paused with STEP_MODEL_UNAVAILABLE |
        | authentication_failed | the exit code 1        | it paused with STEP_ACCOUNT_REFUSED   |
        | oauth_org_not_allowed | the exit code 1        | it paused with STEP_ACCOUNT_REFUSED   |
        | account_on_hold       | the exit code 1        | it paused with STEP_ACCOUNT_REFUSED   |
        | verification_required | the exit code 1        | it paused with STEP_ACCOUNT_REFUSED   |
        | billing_error         | the exit code 1        | it paused with STEP_ACCOUNT_REFUSED   |
        | rate_limit            | a stop at its limit    | it paused with STEP_MODEL_UNAVAILABLE |
        | rate_limit            | a result in error      | it paused with STEP_MODEL_UNAVAILABLE |

      Examples: what it says of the request is a failure of the session, and what the client got over is nothing
        | error                 | how                    | then                                  |
        | invalid_request       | the exit code 1        | it ended, and nothing is paused       |
        | max_output_tokens     | the exit code 1        | it ended, and nothing is paused       |
        | rate_limit            | an answer all the same | it ended, and nothing is paused       |

    Scenario Outline: a <kind> whose sandbox says <code> <then>
      When a <kind> cannot run: its sandbox says <code>
      Then <then>

      Examples:
        | kind    | code                  | then                                                                      |
        | session | ISOLATION_UNAVAILABLE | it paused with STEP_HOST_UNAVAILABLE, and the reason of its sandbox       |
        | check   | COMMAND_NOT_FOUND     | it paused with STEP_HOST_UNAVAILABLE, and the reason of its sandbox       |
        | session | OUTPUT_TOO_LARGE      | it failed with the refusal of its sandbox                                 |
        | check   | OUTPUT_TOO_LARGE      | it failed with the refusal of its sandbox                                 |

    Scenario: an error that is not of the sandbox is not a pause
      When a session cannot run: the host has a fault of its own
      Then it failed with that fault

    Scenario: the sessions that wait for a place do not start, and the one that runs is not lost
      Given four sessions, two at once, of which the first is refused by the provider while the second still runs
      When they are all asked for
      Then the sessions 1 and 2 were started, and the session 2 gave its answer
      And the sessions 1, 3 and 4 say "STEP_MODEL_UNAVAILABLE", and only the first brings what it measured

    Scenario Outline: a <kind> asked <asked> seconds on a machine that has <left> left gets <given>
      When a <kind> asks for <asked> seconds on a machine taken back in <left> seconds
      Then <given>

      Examples:
        | kind    | asked | left  | given                           |
        | session | 60    | 61.5  | it had 60 seconds               |
        | session | 60    | 60    | it had 60 seconds               |
        | session | 60    | 59.9  | it had 59 seconds               |
        | session | 60    | 1     | it had 1 seconds                |
        | session | 60    | 0.9   | it paused with STEP_TIME_SPENT  |
        | check   | 60    | 61.5  | it had 60 seconds               |
        | check   | 60    | 59.9  | it had 59 seconds               |
        | check   | 60    | 0.9   | it paused with STEP_TIME_SPENT  |

    Scenario Outline: a <kind> that the end of the machine stopped before its own limit is a pause
      When a <kind> asks for 60 seconds on a machine taken back in 30 seconds, and is stopped at its limit
      Then it had 30 seconds, and paused with STEP_TIME_SPENT

      Examples:
        | kind    |
        | session |
        | check   |

    Scenario: what a session says reaches its caller as it says it
      When a session asks for 60 seconds on a machine taken back in 60 seconds, and is stopped at its limit
      Then its caller heard its whole stream as it came

    Scenario Outline: a <kind> stopped at its own limit is not a pause
      When a <kind> asks for 60 seconds on a machine taken back in 60 seconds, and is stopped at its limit
      Then it ended, and nothing is paused

      Examples:
        | kind    |
        | session |
        | check   |
