Feature: Recover a Spec host transaction from its durable artifacts

  Scenario: The host binds the accepted revision and both terminal artifacts to one run
    Then an accepted intent has one private chain to the terminal Plan, not a public acceptance field

  Scenario Outline: No Plan proceeds on an inconsistent acceptance
    Then the host rejects "<case>" in the accepted intent chain with "<reason>"

    Examples:
      | case                  | reason                       |
      | no verifier           | SPEC_INTENT_CHANGED          |
      | other source          | SPEC_INTENT_CHANGED          |
      | other input           | SPEC_INTENT_CHANGED          |
      | no acknowledgment     | SPEC_INTENT_ACK_MISMATCH     |
      | null acknowledgment   | SPEC_INTENT_ACK_MISMATCH     |
      | stale acknowledgment  | SPEC_INTENT_ACK_MISMATCH     |
      | stale journal         | SPEC_INTENT_JOURNAL_MISMATCH |
      | no journal acceptance | SPEC_INTENT_JOURNAL_MISMATCH |

  Scenario Outline: A single start reply is checked before recording its run
    Then the first invalid start field is "<field>" and the host reports "<error>"

    Examples:
      | field  | error                    |
      | intent | SPEC_INTENT_ACK_MISMATCH |
      | policy | SPEC_POLICY_ACK_MISMATCH |
      | run    | ZodError                 |

  Scenario Outline: Reject the first invalid part of a terminal projection before writing either file
    Then a Plan invalid from "<field>" onward is refused with "<error>"

    Examples:
      | field   | error                          |
      | schema  | ZodError                       |
      | policy  | SPEC_POLICY_PLAN_MISMATCH      |
      | route   | SPEC_PROJECTION_ROUTE_MISMATCH |
      | binding | PLAN_REVIEW_EVIDENCE_MISMATCH  |

  Scenario Outline: Bind both independent reviews and verify both artifacts on resume
    Then the Spec host verifies the "<case>" terminal projection

    Examples:
      | case           |
      | reviewed       |
      | Define author  |
      | Define review  |
      | Plan author    |
      | Plan review    |
      | changed Define |
      | changed Plan   |

  # expected because: journal §333, the Plan is drafted from the Define the operator accepted at its gate and from no other; a gate that is not Spec's contract (#494) asks nothing; an acceptance written in Spec's state on disk, with no accept in the host's journal, is refused (review R2 of #494)
  Scenario Outline: The gate of the specification refuses every other path
    Then the gate of the specification ends "<case>" with "<ending>"

    Examples:
      | case                                 | ending                           |
      | stopped at the gate                  | failed                           |
      | no gate                              | SPEC_TOOL_REFUSED: get_pipeline_state |
      | accepted on the disk of Spec         | SPEC_DEFINE_ACCEPTANCE_MISSING   |
      | Define changed after the gate        | SPEC_DEFINE_ACCEPTANCE_MISMATCH  |
      | specification changed after the gate | SPEC_DEFINE_ACCEPTANCE_MISMATCH  |
      | repeated gate                        | SPEC_DEFINE_ACCEPTANCE_REPEATED  |
      | reordered options                    | SPEC_DEFINE_ACCEPTANCE_INVALID   |
      | multi select                         | SPEC_DEFINE_ACCEPTANCE_INVALID   |
      | third option                         | SPEC_DEFINE_ACCEPTANCE_INVALID   |
      | free question                        | SPEC_DEFINE_ACCEPTANCE_INVALID   |
      | reworded question                    | SPEC_DEFINE_ACCEPTANCE_INVALID   |

  Scenario Outline: Resume only a matching pending transaction
    Then the Spec host handles the "<case>" transaction

    Examples:
      | case                 |
      | resume without state |
      | new with state       |
      | changed config       |
      | interrupted start    |
      | changed action       |
      | uncertain submission |
      | acknowledged submit  |
      | question without a terminal |
      | bound answer         |
      | foreign submit run   |

  Scenario Outline: Validate every page of a batch before reserving quota
    Then the Spec host refuses the "<case>" page

    Examples:
      | case                |
      | other run           |
      | initial offset      |
      | paginated question  |
      | count               |
      | total changed       |
      | excess turns        |
      | offset gap          |
      | past total          |
      | next run            |
      | next offset         |
      | next kind           |
      | next batch          |
      | next digest         |
      | next purpose        |
      | missing last page   |
      | duplicate turn      |
      | surplus duplicate   |

  Scenario Outline: Account for model turns across recovery and provider errors
    Then the Spec host checks "<case>" before accepting a native result

    Examples:
      | case                  |
      | conflicting quota     |
      | authorize error       |
      | changed model         |
      | native billing        |
      | native provider       |
      | native model          |
      | empty text            |
      | native exception      |
      | missing receipt       |
      | recover complete turn |

  Scenario: Persist the transaction before each external operation
    Then the Spec host checkpoints each side effect and safely resubmits recorded writes

  Scenario Outline: Admit every participant before a mixed batch
    Then the Spec host audits the "<case>" mixed batch

    Examples:
      | case                    |
      | exhausted reviewer      |
      | unauthenticated author  |
      | successful panel        |
      | partial receipt mapping |
      | surplus receipts        |
      | ambiguous earlier batch |

  Scenario: Reject a bad producer start before querying its state
    Then the Spec host rejects a malformed producer run identifier

  Scenario: Reuse an immutable written artifact when the producer repeats the request
    Then the Spec host acknowledges the same producer file twice

  Scenario Outline: Bind durable native evidence to the queued invocations before reuse
    Then the Spec host resumes "<case>" batch evidence as "<outcome>"

    Examples:
      | case                          | outcome        |
      | reversed completion order     | accepted       |
      | saved mixed outcomes          | accepted       |
      | pristine pending              | accepted       |
      | pending saved native          | mismatch       |
      | dispatching saved quota       | unknown        |
      | saved quota refusal           | accepted       |
      | wrong provider                | native refusal |
      | wrong route model             | native refusal |
      | wrong requested model         | native refusal |
      | saved wrong provider          | native refusal |
      | saved changed response route  | mismatch       |
      | saved changed native text     | mismatch       |
      | duplicate stored invocation   | mismatch       |
      | saved reordered responses     | mismatch       |
      | saved missing response        | mismatch       |
      | saved wrong batch             | mismatch       |
      | saved wrong result kind       | mismatch       |
      | saved response without calls  | mismatch       |
      | saved refusal after reserving | unknown        |
      | pending with receipts         | mismatch       |
      | pending with reservations     | mismatch       |
      | submitting without result     | mismatch       |
      | nonbatch with receipts        | mismatch       |
      | nonbatch with batch result    | mismatch       |

  Scenario: Load persisted native records through the host's private journal
    Then a stored invocation identifier alone cannot be submitted on recovery

  Scenario Outline: The host refuses a receipt whose session served another model in the run
    Then a Claude-only run with "<sessions>" submits the drafts as "<drafts>" and the review as "<review>"

    Examples:
      | sessions                                 | drafts   | review   |
      | separate sessions                        | accepted | accepted |
      | one draft session for two drafts         | accepted | accepted |
      | the review in the drafter's session      | accepted | refused  |
      | the review after refused drafts          | refused  | accepted |
      | an empty review session                  | accepted | refused  |

  Scenario Outline: Assemble all UTF-16 content pages before writing, then hash the bytes actually stored
    Then the Spec host checks the "<case>" write before receipt

    Examples:
      | case                   |
      | multipage              |
      | empty                  |
      | single                 |
      | missing action digest  |
      | missing content digest |
      | changed action digest  |
      | changed content digest |
      | changed content        |
      | changed kind           |
      | changed path           |
      | changed total          |
      | changed offset         |
      | changed run            |
      | missing continuation   |
      | extra continuation     |
      | zero continuation      |
      | no progress            |
      | overrun                |
      | bad count              |
      | unsigned action only   |
      | unsigned cursor only   |
      | progress past total    |
      | offset overlap             |
      | corrupt stored bytes   |
      | legacy with count      |
      | legacy with total      |
      | legacy with next       |

  Scenario Outline: Bind a saved write receipt to its immutable artifact before submitting on resume
    Then the Spec host checks a "<case>" saved write before resubmission

    Examples:
      | case           |
      | exact          |
      | old producer   |
      | missing digest |
      | changed path   |
      | changed bytes  |
      | changed digest |
      | changed disk   |
      | wrong kind                |
      | exact submitting          |
      | old producer submitting   |
      | wrong kind submitting     |
      | missing result submitting |
      | changed disk submitting   |
      | old producer wrong digest |

  Scenario Outline: Decode a whole SHA-256, not a substring
    Then the Spec wire decoder refuses a digest with a "<part>"

    Examples:
      | part   |
      | prefix |
      | suffix |

  Scenario: One target snapshot through the planning transaction
    Then the policy bound to Define reaches a reviewed Plan and a terminal replay

  Scenario Outline: No Plan proceeds on an inconsistent policy snapshot
    Then the policy host rejects "<case>" as "<reason>"

    Examples:
      | case                   | reason                       |
      | no reader              | SPEC_POLICY_UNAVAILABLE      |
      | missing                | SPEC_POLICY_CHANGED          |
      | unreadable             | SPEC_POLICY_CHANGED          |
      | other revision         | SPEC_POLICY_CHANGED          |
      | missing acknowledgment | SPEC_POLICY_ACK_MISMATCH     |
      | null acknowledgment    | SPEC_POLICY_ACK_MISMATCH     |
      | stale acknowledgment   | SPEC_POLICY_ACK_MISMATCH     |
      | stale journal          | SPEC_POLICY_JOURNAL_MISMATCH |
      | missing journal        | SPEC_POLICY_JOURNAL_MISMATCH |
      | legacy plan            | SPEC_POLICY_PLAN_MISMATCH    |
      | other plan             | SPEC_POLICY_PLAN_MISMATCH    |
      | unbound plan           | PLAN_REVIEW_EVIDENCE_MISMATCH |

  Scenario: The host receives a digest-only policy
    Then the policy receipt preserves only distinct names and ordered byte digests

  Scenario: An explicit target without skills is not an implicit request
    Then an empty declaration keeps the old wire but cannot silently gain a policy on start or resume
