Feature: A hosted Define starts only for a new proposal
  The runner knows the selected merge independently of the step branch. It provisions the released
  producer as three bounded files, before granting the generation command the subscription that pays its sessions.

  Scenario Outline: An unusable response cannot install producer code
    Then the hosted producer refuses "<response>" without writing a bundle

    Examples:
      | response        |
      | wrong digest    |
      | oversized       |
      | truncated       |

  # Journal 445: no byte of the producer came, and nothing was paid.
  Scenario Outline: A producer that GitHub does not give is asked for again: <response>
    Then the hosted producer finds "<response>", writes no bundle and its job starts again

    Examples:
      | response    |
      | unavailable |
      | redirect    |

  Scenario: The pinned files replace an earlier installation whole, and one that holds them asks for nothing
    Given a Spec installation of another pin, which holds "mcp-server/index.js" and "earlier.js"
    When the pinned Spec is installed
    Then the installation holds the pinned files alone, private, after 3 downloads
    When the pinned Spec is installed
    Then the installation holds the pinned files alone, private, after 3 downloads

  Scenario Outline: A refused installation leaves what was there: <response>
    Given a Spec installation of another pin, which holds "mcp-server/index.js" and "earlier.js"
    When the pinned Spec is installed and its last file is <response>
    Then it is refused with "<refusal>", and the earlier installation is as it was, alone

    Examples:
      | response       | refusal                |
      | unavailable    | SPEC_DOWNLOAD_FAILED   |
      | another file   | SPEC_PRODUCER_MISMATCH |
      | of a pin moved | SPEC_PIN_INVALID       |

  Scenario Outline: A job with no new proposal to make never starts a session
    Then the hosted "<stage>" job with "<input>" reports "<outcome>" before inference

    Examples:
      | stage | input                  | outcome                 |
      | spec  | altered grounding      | SPEC_GROUNDING_INVALID  |
      | spec  | missing grounding      | SPEC_GROUNDING_INVALID  |
      | plan  | missing grounding      | SPEC_GROUNDING_INVALID  |
      | spec  | a moving reference     | SPEC_DECISION_INVALID   |
      | spec  | a rerun by a program, whose sessions are lost | SPEC_ATTEMPT_MISMATCH |
      | spec  | a rerun GitHub cannot explain | STAGE_HISTORY_UNREAD |
      | spec  | an existing proposal   | SPEC_PROPOSAL_EXISTS    |
      | spec  | an unreadable proposal | SPEC_GENERATION_FAILED  |
      | plan  | an existing proposal   | SPEC_PROPOSAL_EXISTS    |
      | plan  | a rerun by a program, whose sessions are lost | SPEC_ATTEMPT_MISMATCH |
      | plan  | a rerun GitHub cannot explain | STAGE_HISTORY_UNREAD |
      | plan  | a moving reference     | SPEC_DECISION_INVALID   |
      | plan  | an unreadable proposal | SPEC_GENERATION_FAILED  |
      | build | an existing proposal   | SPEC_DECISION_INVALID   |

  # journal 420: each request is one Claude Code session of a worktree, behind the auth proxy of the host, which alone
  # holds the token of the subscription; an answer refused is told by its status and its type, never by its message
  Scenario Outline: The job publishes only the refusal the proxy names when drafting fails
    Then the generation entry point reports "<refusal>" for "<fault>" and leaves no proposal

    Examples:
      | fault                | refusal                   |
      | account              | 400 invalid_request_error |
      | another model        | none                      |
      | cut session          | none                      |

  # journal 426: the retry of the CI reads the word, and runs the job again on another runner; for an account, a person
  # does, once it is put right (journal 428)
  Scenario Outline: The job the model did not answer keeps its session, and the job run again goes on from it: <fault>
    Then a job stopped by "<fault>" keeps its session with "<refusal>", says "<word>" for "<code>", and the job run again ends it by one turn

    Examples:
      | fault                | refusal                  | word      | code                   |
      | rate limit           | 429 rate_limit_error     | UNREACHED | SPEC_MODEL_UNAVAILABLE |
      | overload             | 529 overloaded_error     | UNREACHED | SPEC_MODEL_UNAVAILABLE |
      | expired subscription | 401 authentication_error | ACCOUNT   | SPEC_ACCOUNT_REFUSED   |

  # The flag is read by Claude Code, so the pinned program answers: the one the launcher selects, before a local server
  # that refuses its request, with the settings of the reviewer profile and no credential.
  Scenario Outline: The pinned Claude Code offers the model of <tool> the tools "<tools>"
    Then the first request of "<tool>" offers the tools "<tools>" to the model

    Examples:
      | tool        | tools            |
      | spec.json   | none             |
      | review.json | Bash, Edit, Read |

  # journal 426: the sections and the claims of a document decide its turns, and the machine is the one bound
  Scenario: The launcher counts no turn, and its sessions end before GitHub takes the machine back
    Then the planning roles of the launcher share one account, with no quota and no cap of verdicts
    And the sessions of the launcher end a quarter of an hour before the six hours of a job

  Scenario Outline: Only a reviewed result can proceed and no private text enters a public log
    Then the hosted Define outcome "<case>" emits only "<code>" and "<categories>"

    Examples:
      | case               | code                        | categories                                                     |
      | budget             | SPEC_DEFINE_FAILED          | verdict_budget                                                 |
      | capacity           | SPEC_DEFINE_FAILED          | review_capacity                                                |
      | route              | SPEC_DEFINE_FAILED          | model_route                                                    |
      | turns              | SPEC_DEFINE_FAILED          | host_limit                                                     |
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
