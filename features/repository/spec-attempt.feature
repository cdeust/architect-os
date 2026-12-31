Feature: Reserve one hosted Spec attempt at the selected merge (§366)

  # expected because: a fresh hosted runner has no prior planning journal. The check is written before
  # inference. A failed job or a lost create response must never grant a second attempt on that merge.
  Scenario: the same decision cannot spend again after the create response is lost
    Then only a new execution commit can reserve Spec after a lost reservation response

  Scenario: A stale Build cannot silently skip or consume a reservation
    Then a Build against a different or unnamed destination stops before reservation

  Scenario Outline: the reservation protocol fails closed for <case>
    Then a Spec reservation with "<case>" makes "<requests>" and returns "<result>"

    Examples:
      | case                 | requests | result                     |
      | fresh                | GET POST | 2                          |
      | long name            | GET POST | 2                          |
      | plan                 | GET POST | 2                          |
      | build                | GET POST | 2                          |
      | unknown stage        |          | ATTEMPT_HISTORY_INVALID    |
      | openai without runner |         | PROVIDER_RUNNER_UNAVAILABLE |
      | google without runner |         | PROVIDER_RUNNER_UNAVAILABLE |
      | undeliverable name   |          | ATTEMPT_HISTORY_INVALID    |
      | name too long        |          | ATTEMPT_HISTORY_INVALID    |
      | prior attempt        | GET      | ATTEMPT_ALREADY_STARTED    |
      | several checks       | GET      | ATTEMPT_ALREADY_STARTED    |
      | missing count        | GET      | ATTEMPT_HISTORY_INVALID    |
      | missing list         | GET      | ATTEMPT_HISTORY_INVALID    |
      | hidden check         | GET      | ATTEMPT_HISTORY_INVALID    |
      | contradictory list   | GET      | ATTEMPT_HISTORY_INVALID    |
      | pagination           | GET      | ATTEMPT_HISTORY_INVALID    |
      | redirected read      | GET      | ATTEMPT_HISTORY_INVALID    |
      | read failed          | GET      | ATTEMPT_HISTORY_INVALID    |
      | malformed read       | GET      | ATTEMPT_HISTORY_INVALID    |
      | refused create       | GET POST | ATTEMPT_HISTORY_INVALID    |
      | malformed create     | GET POST | ATTEMPT_HISTORY_INVALID    |
      | wrong id             | GET POST | ATTEMPT_HISTORY_INVALID    |
      | wrong name           | GET POST | ATTEMPT_HISTORY_INVALID    |
      | wrong sha            | GET POST | ATTEMPT_HISTORY_INVALID    |
      | wrong attempt        | GET POST | ATTEMPT_HISTORY_INVALID    |
      | wrong run            | GET POST | ATTEMPT_HISTORY_INVALID    |
      | wrong status         | GET POST | ATTEMPT_HISTORY_INVALID    |
      | wrong conclusion     | GET POST | ATTEMPT_HISTORY_INVALID    |
      | bad repository       |          | ATTEMPT_HISTORY_INVALID    |
      | legacy grounding     |          | ATTEMPT_HISTORY_INVALID    |
      | missing grounding    |          | ATTEMPT_HISTORY_INVALID    |
      | missing token        |          | ATTEMPT_HISTORY_INVALID    |
      | invalid execution    |          | ATTEMPT_HISTORY_INVALID    |
      | invalid run          |          | ATTEMPT_HISTORY_INVALID    |
      | invalid attempt      |          | ATTEMPT_HISTORY_INVALID    |

  Scenario Outline: only a verified creation exports the attempt of the decision job
    Then the Spec reservation command with "<case>" writes "<output>" and reports "<result>"

    Examples:
      | case           | output         | result                       |
      | fresh          | stage_attempt=2 | success                      |
      | prior attempt  |                | SPEC_ATTEMPT_ALREADY_STARTED |
      | lost response  |                | SPEC_ATTEMPT_HISTORY_INVALID |
      | missing output |                | SPEC_ATTEMPT_HISTORY_INVALID |

  Scenario Outline: An OpenAI job checks the execution proof before contacting Checks
    Then the Spec reservation command with "<case>" writes "<output>" and reports "<result>"

    Examples:
      | case              | output          | result                           |
      | granted spec      | stage_attempt=2 | success                          |
      | granted plan      | stage_attempt=2 | success                          |
      | granted build     | stage_attempt=2 | success                          |
      | unproven spec     |                 | SPEC_PROVIDER_RUNNER_UNAVAILABLE |
      | unproven plan     |                 | SPEC_PROVIDER_RUNNER_UNAVAILABLE |
      | unproven build    |                 | SPEC_PROVIDER_RUNNER_UNAVAILABLE |
      | paid spec         |                 | SPEC_PROVIDER_RUNNER_UNAVAILABLE |
      | expired plan      |                 | SPEC_PROVIDER_RUNNER_UNAVAILABLE |
      | wrong-idp spec    |                 | SPEC_PROVIDER_RUNNER_UNAVAILABLE |
      | wrong-svc build   |                 | SPEC_PROVIDER_RUNNER_UNAVAILABLE |
      | missing-idp plan  |                 | SPEC_PROVIDER_RUNNER_UNAVAILABLE |
      | missing-svc build |                 | SPEC_PROVIDER_RUNNER_UNAVAILABLE |
      | granted spec in a target |          | SPEC_PROVIDER_RUNNER_UNAVAILABLE |
