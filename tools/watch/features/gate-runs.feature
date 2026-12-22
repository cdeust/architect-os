Feature: What one attempt of the gate says about its commit (journal §406)
  Jobs are written `name:conclusion:runner[steps]`, runner 0 when none took the job. A job of the
  runner 7 ends at 07:00; a step is `name=conclusion`.
  The step names are those of the committed definition of the metric.

  Scenario Outline: <case>
    Then an attempt that ended in "<conclusion>" with the jobs "<jobs>" is "<judgement>"

    Examples:
      | case                                              | conclusion | jobs                                                                                                                      | judgement                      |
      | a green attempt                                   | success    |                                                                                                                           | passed                         |
      | an attempt somebody stopped                       | cancelled  | linux:cancelled:7[Gate=cancelled]                                                                                         | unjudged cancelled             |
      | a red step on a runner                            | failure    | linux:failure:7[Checkout=success,Gate=failure]                                                                            | failed at 2026-03-01T07:00:00Z |
      | a step out of time                                | timed_out  | linux:cancelled:7[Gate=timed_out]                                                                                         | failed at 2026-03-01T07:00:00Z |
      | a step cancelled in a red attempt                 | failure    | linux:cancelled:7[Gate=cancelled]                                                                                         | failed at 2026-03-01T07:00:00Z |
      | a setup step that fails is a failure of the CI    | failure    | linux:failure:7[Checkout=failure]                                                                                         | failed at 2026-03-01T07:00:00Z |
      | a job no runner took                              | failure    | macos:cancelled:0[];verdict:failure:8[Repeat the macOS verdict of the called gate=failure]                                | unjudged no-runner             |
      | a job no runner took beside a real failure        | failure    | macos:cancelled:0[];lane:failure:8[Run mutation producer=failure];linux:failure:9[Require all producers=failure]          | failed at 2026-03-01T08:00:00Z |
      | a step out of time beside a job no runner took    | failure    | macos:cancelled:0[];linux:failure:7[Gate=timed_out];verdict:failure:8[Require all producers=failure]                      | failed at 2026-03-01T07:00:00Z |
      | a step cut short beside a job no runner took      | failure    | macos:cancelled:0[];linux:cancelled:7[Gate=cancelled];verdict:failure:8[Require all producers=failure]                    | failed at 2026-03-01T07:00:00Z |
      | a job its runner lost before any step             | failure    | linux:cancelled:7[];verdict:failure:8[Require all producers=failure]                                                      | failed at 2026-03-01T08:00:00Z |
      | a dispatch for another commit                     | failure    | plan:failure:7[Refuse a dispatch for another commit=failure];linux:failure:8[Require all producers=failure]               | unjudged other-commit          |
      | a job skipped, which no runner takes either       | failure    | extra:skipped:0[];verdict:failure:8[Require all producers=failure]                                                        | failed at 2026-03-01T08:00:00Z |
      | red with nothing that explains it                 | failure    | linux:failure:7[Gate=success]                                                                                             | failed at 2026-03-01T07:00:00Z |
      | two failures: the last one closes it              | failure    | a:failure:8[Gate=failure];b:failure:7[Gate=failure];c:success:9[Gate=success]                                             | failed at 2026-03-01T08:00:00Z |

  Scenario Outline: <conclusion> is left to a person
    Then an attempt that ended in "<conclusion>" is refused as "<refusal>"

    Examples:
      | conclusion      | refusal                                   |
      | startup_failure | BANDS_CONCLUSION_UNKNOWN: startup_failure |
      | neutral         | BANDS_CONCLUSION_UNKNOWN: neutral         |
      | none            | BANDS_CONCLUSION_UNKNOWN: null            |
      | failure         | BANDS_FAILURE_UNDATED                     |

  Scenario: a day counts each commit once, and a day without a commit has no point
    Then the commits "a1:2026-03-02:refused b1:2026-03-01:passed c1:2026-03-02:passed" make the points:
      | 2026-03-01 | 0/1 |
      | 2026-03-02 | 1/2 |
