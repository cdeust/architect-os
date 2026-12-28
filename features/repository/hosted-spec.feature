Feature: A hosted Define starts only for a new proposal
  The runner knows the selected merge independently of the step branch. It provisions the released
  producer as three bounded files, before granting the generation command the subscription that pays its sessions.

  Scenario Outline: An unusable response cannot install producer code
    Then the hosted producer refuses "<response>" without writing a bundle

    Examples:
      | response        |
      | unavailable     |
      | redirect        |
      | wrong digest    |
      | oversized       |
      | truncated       |
      | occupied folder |

  Scenario Outline: A job with no new proposal to make never starts a session
    Then the hosted "<stage>" job with "<input>" reports "<outcome>" before inference

    Examples:
      | stage | input                  | outcome                 |
      | spec  | altered grounding      | SPEC_GROUNDING_INVALID  |
      | spec  | missing grounding      | SPEC_GROUNDING_INVALID  |
      | plan  | missing grounding      | SPEC_GROUNDING_INVALID  |
      | spec  | a moving reference     | SPEC_DECISION_INVALID   |
      | spec  | a partial rerun        | SPEC_ATTEMPT_MISMATCH   |
      | spec  | an existing proposal   | SPEC_PROPOSAL_EXISTS    |
      | spec  | an unreadable proposal | SPEC_GENERATION_FAILED  |
      | plan  | an existing proposal   | SPEC_PROPOSAL_EXISTS    |
      | plan  | a partial rerun        | SPEC_ATTEMPT_MISMATCH   |
      | plan  | a moving reference     | SPEC_DECISION_INVALID   |
      | plan  | an unreadable proposal | SPEC_GENERATION_FAILED  |
      | build | an existing proposal   | SPEC_DECISION_INVALID   |

  # journal 420: each request is one Claude Code session of a worktree, behind the auth proxy of the host, which alone
  # holds the token of the subscription; an answer refused is told by its status and its type, never by its message
  Scenario Outline: The job publishes only the refusal the proxy names when drafting fails
    Then the generation entry point reports "<refusal>" for "<fault>" and leaves no proposal

    Examples:
      | fault                | refusal                   |
      | rate limit           | 429 rate_limit_error      |
      | account              | 400 invalid_request_error |
      | expired subscription | 401 authentication_error  |
      | overload             | 529 overloaded_error      |
      | another model        | none                      |
      | cut session          | none                      |
      | wrong provider       | SPEC_INTENT_PROVIDER_MISMATCH |

  Scenario Outline: An accepted OpenAI Intent can only use the grant host and the selected role models
    Then the generation entry point reports "<refusal>" for "<fault>" and leaves no proposal

    Examples:
      | fault                    | refusal                           |
      | OpenAI mixed credentials | SPEC_PROVIDER_CREDENTIAL_MISMATCH |
      | OpenAI unavailable panel | SPEC_GENERATION_FAILED            |
      | OpenAI another model     | none                              |

  # The flag is read by Claude Code, so the pinned program answers: the one the launcher selects, before a local server
  # that refuses its request, with the settings of the reviewer profile and no credential.
  Scenario Outline: The pinned Claude Code offers the model of <tool> the tools "<tools>"
    Then the first request of "<tool>" offers the tools "<tools>" to the model

    Examples:
      | tool        | tools            |
      | spec.json   | none             |
      | review.json | Bash, Edit, Read |

  # journal 425: a count of turns stopped the producer in the middle of a repair; the size of one review has its own bound
  Scenario: No count of turns stops a repair, and one review has a bound of its own
    Then the planning roles of the launcher share one account without a count of turns, and one review asks for 60 verdicts at most

  # A Build that writes and runs tests lasts longer than the 900 seconds it had (journal, §122 and §16)
  Scenario: A session has the longest time a Step allows
    Then every session of the launcher may last 7200 seconds, and a Step admits no longer one

  # journal 452: the document said that two passes with a long build and a long review could end within the limit
  Scenario: The documentation says how long one pass of a hosted Build can take
    Then the limits of the launcher and of the checks of the target add up to the time docs/infrastructure.md gives one pass
    And a copy of the launcher whose checks have one more minute does not

  Scenario Outline: Only a reviewed result can proceed and no private text enters a public log
    Then the hosted Define outcome "<case>" emits only "<code>" and "<categories>"

    Examples:
      | case               | code                        | categories                                                     |
      | budget             | SPEC_DEFINE_FAILED          | verdict_budget                                                 |
      | capacity           | SPEC_DEFINE_FAILED          | review_capacity                                                |
      | route              | SPEC_DEFINE_FAILED          | model_route                                                    |
      | refused by the host | SPEC_DEFINE_FAILED         | host_limit                                                     |
      | reply              | SPEC_DEFINE_FAILED          | judge_reply                                                    |
      | unknown failure    | SPEC_DEFINE_FAILED          | unclassified                                                   |
      | scope and sections | SPEC_DEFINE_NEEDS_ATTENTION | scope_review,section_validation,critical_violation,hard_output |
      | judgments          | SPEC_DEFINE_NEEDS_ATTENTION | blocked_verdict,judge_disagreement,judge_coverage,unclassified |
      | blocked claims     | SPEC_DEFINE_NEEDS_ATTENTION | blocked_verdict,verification_policy                            |
      | unsafe reference   | SPEC_DEFINE_NEEDS_ATTENTION | blocked_verdict,verification_policy                            |
      | extra details      | SPEC_DEFINE_NEEDS_ATTENTION | blocked_verdict,verification_policy                            |
      | misleading policy  | SPEC_DEFINE_NEEDS_ATTENTION | unclassified                                                   |
      | no reason          | SPEC_DEFINE_NEEDS_ATTENTION | none                                                           |
      | unexpected status  | SPEC_GENERATION_FAILED      | none                                                           |
      | private exception  | SPEC_GENERATION_FAILED      | none                                                           |
      | plan review        | PLAN_REVIEW_REQUIRED        | none                                                           |
      | unknown plan error | SPEC_GENERATION_FAILED      | none                                                           |
      | no exception text  | SPEC_GENERATION_FAILED      | none                                                           |
      | reviewed           | publish                     | none                                                           |
