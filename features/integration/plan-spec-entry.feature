Feature: The entry of plan:spec, started as the operator starts it
  tools/define/features/plan-spec.feature runs the command with its sessions, its journals and its pricing given. Here
  the file that makes them is started as a process, without a model: it makes all of them, then refuses.

  Scenario: The entry of plan:spec makes its sessions, its journals and its pricing, then refuses a session by its name
    When the operator launches the entry of plan:spec "start" for the session "stand-in/.lease-9"
    Then the entry of plan:spec refuses with "SPEC_SESSION_INVALID" alone
