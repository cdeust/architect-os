Feature: the time a job of the CI may take finds a hang, and never holds back work
  Journal §426, "Inventaire des plafonds". A session of Claude takes the time its work asks for: a job that runs one has
  no limit of its own, and GitHub ends it after six hours. Any other job may have a limit, to find a hang: at least ten
  times the longest success measured, on 23 December 2026, over the runs GitHub keeps.

  Scenario: a job that runs a session of Claude has no time limit of its own
    When the jobs of every workflow file are read
    Then these run a session of Claude: "bands diagnose, claude claude, claude-review review, claude-security-review security-review, codebase-scan-part scan, codebase-scan-report validate, live diagnose, loop-stage build, loop-stage generate-spec, oncall draft, specimens replay"
    And none of them has a time limit of its own, nor a step with one

  Scenario: every other time limit is at least ten times the longest success measured
    The gate's own limits are in workflows.feature, from the numbers of tools/test-gate/hosted-work.json, and the loop's in
    loop-workflows.feature.

    When the jobs of every workflow file are read
    Then the limits of the jobs outside the gate and the loop, in minutes, hold these durations ten times:
      | workflow               | job            | longest measured |
      | bands                  | detect         | 1.5              |
      | bands                  | explain        | none yet         |
      | bands                  | hold           | none yet         |
      | bands                  | report         | none yet         |
      | bands                  | returned       | none yet         |
      | bands                  | revert         | none yet         |
      | bench-sandbox          | bench          | 2.0              |
      | broker-live            | broker-live    | 0.5              |
      | claude-review          | attest         | 0.2              |
      | claude-review          | budget         | 0.2              |
      | claude-review          | input          | none yet         |
      | claude-review          | publish        | 0.2              |
      | claude-review-request  | request        | 0.1              |
      | claude-security-review | budget         | 0.2              |
      | claude-security-review | input          | none yet         |
      | claude-security-review | publish        | 0.2              |
      | codebase-scan          | select         | none yet         |
      | codebase-scan-part     | hold           | none yet         |
      | codebase-scan-part     | unsent         | none yet         |
      | codebase-scan-part     | whole          | none yet         |
      | codebase-scan-publish  | alerts         | none yet         |
      | live                   | explain        | none yet         |
      | live                   | judge          | none yet         |
      | live                   | read           | none yet         |
      | live                   | report         | none yet         |
      | live                   | rules          | none yet         |
      | loop-entry             | enter          | 0.1              |
      | oncall                 | confirm        | none yet         |
      | oncall                 | decide         | none yet         |
      | oncall                 | learn          | none yet         |
      | owner-approval         | notice         | 0.1              |
      | pipeline-after-merge   | close-issues   | 0.1              |
      | pipeline-after-merge   | decide-again   | none yet         |
      | pipeline-after-merge   | merge          | 0.3              |
      | pipeline-after-merge   | resolve        | 0.5              |
      | pipeline-after-merge   | test           | 0.1              |
      | pipeline-after-merge   | verdict        | 0.3              |
      | preview-bundle         | preview-bundle | 1.8              |
      | pull-request-delivery  | publish        | 0.2              |
      | release                | apply          | none yet         |
      | release                | authorise      | none yet         |
      | release                | build          | none yet         |
      | release                | plan           | none yet         |
      | release                | publish        | none yet         |
      | release-try            | install        | none yet         |
      | specimens              | deliver        | none yet         |
      | specimens              | plan           | none yet         |
      | watch                  | advisories     | 0.5              |
      | watch                  | maintain       | 0.5              |
      | watch                  | watch          | 0.5              |
