Feature: how a pass ends, read from the table that rattle/pass_end is proved to print (docs/design/journal/452.md)
  A check of the launcher has three outcomes: nothing refuses the change (exit code 0), the change is refused (1), or the
  check could not judge it, because of the machine (75, a temporary failure in sysexits.h). The host keeps the third one
  apart: a pass whose check could not judge the change is neither accepted nor refused, and the job of a hosted Build pays
  for no other builder.

  Rule: only a program of the launcher can say that it could not judge the change

    Scenario Outline: <case>
      Then the check '<command>' that ended with "<code>", <stopped>, and printed "<output>", says of the change "<answer>"

      Examples:
        | case | command | code | stopped | output | answer |
        | a check of the launcher that found nothing | ["node","${launcher}/change-check.mjs","compile"] | 0 | not stopped | the tree it was given | passed |
        | a check of the launcher that refuses the change | ["node","${launcher}/change-check.mjs","scenarios"] | 1 | not stopped | the tree it was given | refused |
        | a check of the launcher that the machine stopped | ["node","${launcher}/change-check.mjs","witness"] | 75 | not stopped | the tree it was given | not_established |
        | a check of the launcher killed by a signal | ["node","${launcher}/change-check.mjs","compile"] | none | not stopped | nothing | not_established |
        | a check of the launcher that ended with no code of its own | ["node","${launcher}/change-check.mjs","compile"] | 2 | not stopped | the tree it was given | not_established |
        | a check of the launcher the host stopped at its limit | ["node","${launcher}/change-check.mjs","compile"] | none | stopped at its limit | nothing | not_established |
        | one the host stopped, which then ended with 1 | ["node","${launcher}/change-check.mjs","compile"] | 1 | stopped at its limit | the tree it was given | not_established |
        | one the host stopped, which then ended with 0 | ["node","${launcher}/change-check.mjs","compile"] | 0 | stopped at its limit | the tree it was given | not_established |
        | a command of the worktree that passes | ["npm","test"] | 0 | not stopped | nothing | passed |
        | a command of the worktree that fails | ["npm","test"] | 1 | not stopped | nothing | refused |
        | a command of the worktree that takes the code of the launcher | ["npm","test"] | 75 | not stopped | the tree it was given | refused |
        | a program of the worktree with the name of the launcher's | ["node","change-check.mjs","compile"] | 75 | not stopped | the tree it was given | refused |
        | a command of the worktree killed by a signal | ["npm","test"] | none | not stopped | nothing | refused |
        | a command of the worktree the host stopped at its limit | ["npm","test"] | 0 | stopped at its limit | nothing | refused |

  Rule: the sandbox ends with 0 and with 1 too, for reasons of its own: a check that judged the change names its tree

    Scenario Outline: <case>
      Then the check '["node","${launcher}/change-check.mjs","compile"]' that ended with "<code>", not stopped, and printed "<output>", says of the change "not_established"

      Examples:
        | case | code | output |
        | a sandbox stopped by SIGTERM, which ends with 0 and says nothing | 0 | nothing |
        | a sandbox killed by SIGKILL, which ends with 1 | 1 | Process killed by signal: SIGKILL |
        | a sandbox that cannot start | 1 | bwrap: Creating new namespace failed: Resource temporarily unavailable |
        | a program that judged another tree | 0 | another tree |

  Rule: a pass is not established before it is refused, and refused before it is accepted

    Scenario Outline: checks that say "<checks>", with <reason> that refuses the pass: <outcome>, exit code <code>
      Then a pass whose checks say "<checks>", with <reason> that refuses it, is "<outcome>" and Step ends with <code>
      And the exit code <code> of Step names the outcome "<outcome>"

      Examples:
        | checks                 | reason  | outcome         | code |
        |                        | nothing | passed          | 0    |
        | passed passed          | nothing | passed          | 0    |
        | passed                 | a reason | refused        | 1    |
        | passed refused         | a reason | refused        | 1    |
        | passed not_established | nothing | not_established | 75   |
        | not_established        | a reason | not_established | 75  |

    Scenario Outline: the exit code <code> of Step names no outcome: it left no pass to judge
      Then the exit code <code> of Step names no outcome

      Examples:
        | code |
        | 2    |
        | 3    |
        | 74   |
        | 143  |

  Rule: the job of a hosted Build pays for another builder only after a refusal, by sessions a model served

    Scenario Outline: a pass that is <outcome>, <served>: <turn>
      Then after a pass that is "<outcome>", <served>, the job does "<turn>"

      Examples:
        | outcome         | served                 | turn                        |
        | passed          | every session served   | deliver                     |
        | refused         | every session served   | relaunch                    |
        | refused         | with a session not served | BUILD_SESSION_NOT_SERVED |
        | not_established | every session served   | BUILD_CHECK_NOT_ESTABLISHED |
        | not_established | with a session not served | BUILD_CHECK_NOT_ESTABLISHED |
        | none            | every session served   | stop                        |

  Rule: a table that does not hold the question gives no answer

    Scenario: the committed table answers, and the answer is the one it writes
      Then the committed table answers "refused" to the question of a refused pass
      And a table that writes "passed" there answers "passed"

    Scenario Outline: a table with <case> is no answer
      Then a table with <case> refuses the question of a refused pass with "rattle/tables/pass_end.tsv does not answer: outcome"

      Examples:
        | case                            |
        | its facts in another order      |
        | the title of the decision gone  |
        | the line of these facts gone    |
        | nothing in it                   |
