Feature: what the production host of a Step wires to its machine
  `npm run step` composes its ports in one place, `stepDependencies` (packages/sandbox/src/step-tool.ts): the hour its
  machine is taken back, the state of its run, the worktree it is launched from. The rules of each port have their own
  features; this one holds that the host gives each of them the right thing.

  Rule: a machine that is taken back has an hour, and nothing starts once it is there

    Scenario Outline: on a machine taken back <when>, a <part> is refused by "<code>"
      No admission is played: a part the clock lets start asks for the admitted launcher, and stops there.
      Given the production host of a Step on a machine taken back <when>
      Then its <part> is refused by "<code>"

      Examples: less than one whole second is no time to start anything
        | when             | part    | code                    |
        | one second ago   | session | STEP_TIME_SPENT         |
        | one second ago   | check   | STEP_TIME_SPENT         |
        | in half a second | session | STEP_TIME_SPENT         |
        | in half a second | check   | STEP_TIME_SPENT         |
        | in one hour      | session | STEP_ADMISSION_REQUIRED |
        | in one hour      | check   | STEP_ADMISSION_REQUIRED |
        | never            | session | STEP_ADMISSION_REQUIRED |
        | never            | check   | STEP_ADMISSION_REQUIRED |

  Rule: the journal of a pass is in the state of its run, and a later run of the same root finds it

    Scenario: a pass that waits in the state of another run of the root is taken up by the host
      Given a bound run for the runtime entry check
      And private directories for an admitted step
      And the production host of a Step on that run
      When the host opens the journal of the Step "demo", keeps an effect in it and pauses
      Then the state of its run holds the journal of "demo", with its effect and its pause
      When that state is the one of another run of the root, and the host opens the journal of "demo" again
      Then the pause and the effect of the other run are the ones it gives back

  Rule: the work a pass leaves is read in the worktree the Step is launched from

    Scenario: the host reads the work of its worktree, and a change there changes it
      Given a throwaway git worktree
      When I build the step dependencies of a process whose INIT_CWD is that worktree
      Then the host reads the work of that worktree, and another one once a file is written there
