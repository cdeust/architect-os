Feature: Spec planning host wire protocol

  Scenario Outline: Preserve each supported batch purpose and effort on a multi-invocation page
    Then a Spec action page preserves two "<effort>" invocations for "<purpose>"

    Examples:
      | purpose | effort |
      | draft   | low    |
      | judge   | medium |
      | review  | high   |
      | probe   | low    |

  Scenario: A clarification defaults to one selection and preserves explicit multiple selection
    Then a Spec clarification defaults to single selection
    And the Spec host action round-trips the wire document
      """
      {"kind":"ask_user","question_id":"scope","header":"Scope","description":"Which teams?","options":[{"label":"one","description":"First team"},{"label":"two"}],"multi_select":true}
      """

  Scenario Outline: Preserve producer action fields
    Then the Spec host action round-trips the wire document
      """
      <document>
      """

    Examples:
      | document                                                                                 |
      | {"kind":"write_file","path":"part.md","content":"é"}                                      |
      | {"kind":"failed","reason":"source missing","step":"review"}                               |
      | {"kind":"done","summary":"complete","outcome":{"status":"passed","reasons":[]}}            |
      | {"kind":"done","summary":"review","outcome":{"status":"needs_attention","reasons":["x"]}} |

  Scenario: A refused Define identifies only the blocked claims on its action page
    Then a Spec refusal preserves public claim references and rejects private or ambiguous diagnostics

  Scenario Outline: Preserve operator answers and file write acknowledgments
    Then the Spec host result round-trips the wire document
      """
      <document>
      """

    Examples:
      | document                                                                                 |
      | {"kind":"user_answer","question_id":"scope","selected":["one"],"freeform":"why"}         |
      | {"kind":"file_written","path":"part.md","bytes":2}                                       |

  Scenario: Preserve each model receipt or reported failure when submitting a batch
    Then the Spec host result round-trips the wire document
      """
      {
        "kind": "subagent_batch_result",
        "batch_id": "drafts",
        "responses": [
          {"invocation_id":"first","raw_text":"é","model_receipt":{"provider":"google","model":"gemini-1.5","session_id":"s-1"}},
          {"invocation_id":"second","error":"refused"}
        ]
      }
      """

  Scenario Outline: Reject malformed pagination on an otherwise valid action
    Then a Spec action page rejects "<field>" set to <value>

    Examples:
      | field       | value |
      | offset      | -1    |
      | count       | 0.5   |
      | total       | null  |
      | next_offset | -1    |

  Scenario: Retain the operator's answer and its binding to the exact action
    Then the Spec host answer round-trips its run, digest, selections and freeform

  Scenario Outline: Reject ambiguous or malformed operator answers
    Then the Spec host answer rejects "<change>"

    Examples:
      | change               |
      | prefixed run         |
      | suffixed run         |
      | prefixed digest      |
      | suffixed digest      |
      | unrecognized field   |

  Scenario Outline: Restore each durable journal phase with its receipts and published digests
    Then the saved Spec journal preserves phase "<phase>" and its full record

    Examples:
      | phase        |
      | pending      |
      | dispatching  |
      | submitting   |
      | acknowledged |

  Scenario: A saved Spec journal says which turns wait, or does not speak of it
    Then a saved Spec journal where "3" turns wait is kept as it is
    And a saved Spec journal where "0" turns wait is refused

  Scenario Outline: Reject a malformed model route on a stored receipt
    Then a Spec journal receipt rejects model "<model>"

    Examples:
      | model  |
      | !draft |
      | draft! |

  Scenario Outline: A receipt names the session it answered in, as Spec bounds it
    Then a Spec receipt with "<session>" is "<outcome>"

    Examples:
      | session                        | outcome  |
      | an empty session               | rejected |
      | a space in the session         | rejected |
      | a session of 129 characters    | rejected |
      | a delete character             | rejected |
      | a non-ASCII session            | rejected |
      | a line feed after the session  | rejected |
      | an exclamation mark            | accepted |
      | a tilde                        | accepted |
      | a session of 128 characters    | accepted |
      | a UUID                         | accepted |

  Scenario: A receipt carries the route and the session, nothing else
    Then a Spec receipt with an unrecognized field is rejected

  Scenario Outline: Keep the producer's PRD context and request size while normalizing its description
    Then a Spec request preserves "<context>" and "<size>" and trims its description

    Examples:
      | context  | size     |
      | proposal | tiny     |
      | feature  | standard |
      | bug      | tiny     |
      | incident | standard |
      | poc      | tiny     |
      | mvp      | standard |
      | release  | tiny     |
      | cicd     | standard |

  Scenario Outline: Reject malformed request parameters before planning
    Then a Spec request rejects field "<field>" with value "<value>"

    Examples:
      | field               | value       |
      | feature_description |             |
      | plan_step           | !draft      |
      | plan_step           | draft!      |
      | prd_context         | unknown     |
      | request_size        | unbounded   |

  Scenario Outline: Bound each model session of a planning run
    Then a Spec request takes a session limit of <limit> seconds as "<outcome>"

    Examples:
      | limit | outcome  |
      | -1    | rejected |
      | 0     | rejected |
      | 1     | accepted |
      | 7201  | accepted |

  Scenario: A planning request names its session limit as a whole number of seconds
    Then a Spec request without a session limit is rejected

  Scenario Outline: Bound the verdicts of a planning review
    Then a Spec request takes a verdict cap of <cap> as "<outcome>"

    Examples:
      | cap              | outcome  |
      | -1               | rejected |
      | 0                | rejected |
      | 1                | accepted |
      | 1.5              | rejected |
      | 9007199254740991 | accepted |
      | 9007199254740992 | rejected |

  Scenario Outline: Bound the model sessions of one account
    Then a Spec request takes a quota of <quota> as "<outcome>"

    Examples:
      | quota            | outcome  |
      | -1               | rejected |
      | 0                | rejected |
      | 1                | accepted |
      | 1.5              | rejected |
      | 9007199254740991 | accepted |
      | 9007199254740992 | rejected |

  Scenario: An operator who bounds nothing gives no number
    Then a Spec request without a verdict cap or a quota is accepted, and names neither

  Scenario: A bound that is not a number is refused
    Then a Spec request refuses a verdict cap or a quota that is not a number

  Scenario Outline: A planning account names how the host pays its turns: <billing>
    Then a Spec request whose accounts are billed "<billing>" is "<outcome>"

    Examples:
      | billing      | outcome  |
      | subscription | accepted |
      | api-key      | accepted |
      | federated    | rejected |
      | metered      | rejected |
      | API-KEY      | rejected |
      |              | rejected |

  Scenario: A planning account names its billing, with no default
    Then a Spec request whose drafter names no billing is rejected

  Scenario Outline: Decode the same exclusive native outcome in a journal and a submitted response
    Then the Spec wire result and persisted receipts both reject the "<case>" native outcome

    Examples:
      | case              |
      | missing outcome   |
      | missing route     |
      | missing session   |
      | missing text      |
      | blank text        |
      | blank error       |
      | success and error |
      | error with route  |
      | error with text   |
      | empty identity    |
