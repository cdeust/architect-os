Feature: Select a target once before planning and remember only its digests
  Scenario Outline: Plan intake reads the destination commit, not the working copy
    Then the target policy intake for "<case>" yields "<result>" before dispatch

    Examples:
      | case                | result                 |
      | normal              | bound                  |
      | exactly at limit    | bound                  |
      | over limit          | SPEC_POLICY_TOO_LARGE  |
      | eight full skills   | SPEC_POLICY_TOO_LARGE  |
      | blank               | FEATURE_POLICY_INVALID |
      | mixed blank         | FEATURE_POLICY_INVALID |
      | missing             | FEATURE_POLICY_INVALID |
      | none                | empty                  |
      | relative checkout   | FEATURE_POLICY_INVALID |

  Scenario: A target outside the declared schema never supplies a policy
    Then invalid planning sources return a stable refusal
