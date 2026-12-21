Feature: A hosted Define starts only for a new proposal
  The runner knows the selected merge independently of the step branch. It provisions the released
  producer as three bounded files, before granting the generation command its federation settings.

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

  Scenario Outline: A job with no new proposal to make never exchanges its identity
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

  Scenario Outline: The job publishes only the proxy code when drafting fails
    Then the generation entry point reports "<code>" for "<fault>" and leaves no proposal

    Examples:
      | fault        | code                   |
      | rate limit   | http_429               |
      | private stop | other_stop             |
      | truncation   | max_tokens             |
      | long prompt  | http_400_prompt_length |
      | account      | http_400_account       |

  Scenario Outline: Only a reviewed result can proceed and no private text enters a public log
    Then the hosted Define outcome "<case>" emits only "<code>" and "<categories>"

    Examples:
      | case               | code                        | categories                                                     |
      | budget             | SPEC_DEFINE_FAILED          | verdict_budget                                                 |
      | capacity           | SPEC_DEFINE_FAILED          | review_capacity                                                |
      | route              | SPEC_DEFINE_FAILED          | model_route                                                    |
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
