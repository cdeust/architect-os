Feature: The gate of the specification commits the accepted specification, and only it

  # expected because: journal §333, the host commits `spec.md` on the work branch of the step, with its receipt, when the
  # operator typed accept after it was shown, and before Spec is answered; any other word answers stop and commits
  # nothing; a gate that refuses the commit stops the run by name, and Spec is answered nothing
  Scenario: accept commits the specification above the intent, with its receipt
    Given a run whose work branch holds "the accepted intent"
    When the operator types "accept" once the specification is shown
    Then the specification is committed above the intent, with its receipt

  Scenario: any other word answers stop and commits nothing
    Given a run whose work branch holds "the accepted intent"
    When the operator types "stop" once the specification is shown
    Then Spec is answered stop and nothing is committed

  Scenario: a work branch without the gate of the intent refuses the commit, and the run stops by name
    Given a run whose work branch holds "no gate"
    When the operator types "accept" once the specification is shown
    Then the run stops with "SPEC_GATE_REFUSED: STAGE_ORDER: spec" and nothing is committed

  Scenario: a work branch Git cannot read stops the run by name, without the text of Git
    Given a run whose work branch cannot be read
    When the operator types "accept" once the specification is shown
    Then the run stops with "SPEC_GATE_REFUSED: STAGE_UNREADABLE" and nothing is committed

  # expected because: journal §333, `npm run` moves to the launcher and keeps the folder it was started from in INIT_CWD:
  # the gates are those of the worktree the operator started plan:spec from, and only a worktree root opens them
  Scenario Outline: plan:spec opens the gates of the worktree it was started from: INIT_CWD <initial>, folder <folder>
    When plan:spec opens its gates with INIT_CWD "<initial>" from the folder "<folder>"
    Then the gates are those of "<opened>"

    Examples:
      | initial | folder                     | opened                       |
      | started | launcher                   | step/started                 |
      | unset   | launcher                   | step/launcher                |
      | unset   | a folder inside a worktree | STAGE_WORKTREE_ROOT_REQUIRED |
