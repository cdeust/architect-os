Feature: A hosted stage that stopped before its end goes on in a later attempt of its run

  GitHub keeps the outputs of the jobs that succeeded, so an attempt that runs the failed job again has the reservation of
  the first (docs/design/journal/426.md). It pays again for nothing an earlier attempt paid for, unless a person asks for it.

  Scenario Outline: An attempt takes the merge up from what the earlier ones did: <case>
    Given a stage reserved by the attempt <reserved>, whose paid step ended as "<ends>" in the attempts from the first
    And the session kept is the one of the attempt "<kept>"
    When the attempt <attempt> takes it up, started by "<actor>"
    Then it answers "<answer>" after reading the pages "<read>"

    Examples:
      | case                                     | reserved | ends               | kept | attempt | actor               | answer                | read  |
      | the first attempt                        | 1        |                    | none | 1       | owner               | start                 |       |
      | the whole run was started again          | 2        | failure            | none | 2       | owner               | start                 |       |
      | nothing was paid before                  | 1        | skipped            | none | 2       | github-actions[bot] | start                 | 1     |
      | no runner took the job                   | 1        | absent             | none | 2       | github-actions[bot] | start                 | 1     |
      | the last attempt kept its session        | 1        | failure            | 1    | 2       | github-actions[bot] | resume session-1      | 1     |
      | an attempt between them never reached it | 1        | failure skipped    | 1    | 3       | github-actions[bot] | resume session-1      | 1     |
      | an attempt between them ran another job  | 1        | failure copied     | 1    | 3       | github-actions[bot] | resume session-1      | 1     |
      | the run was started again after a pause  | 2        | failure skipped    | 1    | 3       | github-actions[bot] | start                 | 1     |
      | the session kept is not the last one     | 1        | failure failure    | 1    | 3       | github-actions[bot] | SPEC_ATTEMPT_MISMATCH | 1     |
      | the runner was lost, and a program asks  | 1        | cancelled          | none | 2       | github-actions[bot] | SPEC_ATTEMPT_MISMATCH | 1     |
      | the runner was lost, and a person asks   | 1        | cancelled          | none | 2       | owner               | start                 | 1     |
      | nobody is named                          | 1        | failure            | none | 2       |                     | SPEC_ATTEMPT_MISMATCH | 1     |
      | what was kept cannot be read             | 1        | failure            | cut  | 2       | github-actions[bot] | SPEC_ATTEMPT_MISMATCH | 1     |
      | the reservation is of a later attempt    | 3        | failure            | none | 2       | owner               | SPEC_ATTEMPT_MISMATCH |       |
      | the reservation is no number             | 01       | failure            | none | 2       | owner               | SPEC_ATTEMPT_MISMATCH |       |
      | the reservation is missing               | none     | failure            | none | 2       | owner               | SPEC_ATTEMPT_MISMATCH |       |
      | GitHub does not answer                   | 1        | unread             | 1    | 2       | owner               | STAGE_HISTORY_UNREAD  | 1     |
      | the jobs of the run take three pages     | 1        | failure*120        | 120  | 121     | github-actions[bot] | resume session-120    | 1 2 3 |
      | its last start is on the last page       | 1        | failure copied*119 | 1    | 121     | github-actions[bot] | resume session-1      | 1 2 3 |

  Scenario: A session of 1,000 files comes back whole on another runner
    Given a session of 1000 files in folders, the first of which is hidden
    When it is kept and read on another runner
    Then the files are the same, byte for byte, and only their owner may read them

  Scenario Outline: What must not leave the runner does not: <what>
    Given a session of 3 files in folders, the first of which is hidden
    And it holds <what>
    Then it is not kept, by "<code>", and no folder is left

    Examples:
      | what               | code                   |
      | a credential shape | STAGE_SESSION_WITHHELD |
      | a link             | STAGE_SESSION_UNSAFE   |

  Scenario: What was kept never writes over a session
    Given a session of 3 files in folders, the first of which is hidden
    When it is kept and read where a session already is
    Then it is refused, and the session that was there is as it was
