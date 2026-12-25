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
      | plan                 | GET POST | 2                          |
      | build                | GET POST | 2                          |
      | unknown stage        |          | ATTEMPT_HISTORY_INVALID    |
      | undeliverable name   |          | ATTEMPT_HISTORY_INVALID    |
      | prior attempt        | GET      | ATTEMPT_ALREADY_STARTED    |
      | several checks       | GET      | ATTEMPT_ALREADY_STARTED    |
      | missing count        | GET      | ATTEMPT_HISTORY_INVALID    |
      | missing list         | GET      | ATTEMPT_HISTORY_INVALID    |
      | hidden check         | GET      | ATTEMPT_HISTORY_INVALID    |
      | contradictory list   | GET      | ATTEMPT_HISTORY_INVALID    |
      | pagination           | GET      | ATTEMPT_HISTORY_INVALID    |
      | refused read         | GET      | ATTEMPT_HISTORY_INVALID    |
      | redirected read      | GET      | ATTEMPT_UNANSWERED         |
      | read failed          | GET      | ATTEMPT_UNANSWERED         |
      | unavailable read     | GET      | ATTEMPT_UNANSWERED         |
      | malformed read       | GET      | ATTEMPT_UNANSWERED         |
      | refused create       | GET POST | ATTEMPT_HISTORY_INVALID    |
      | create failed        | GET POST | ATTEMPT_UNANSWERED         |
      | unavailable create   | GET POST | ATTEMPT_UNANSWERED         |
      | malformed create     | GET POST | ATTEMPT_UNANSWERED         |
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

  # The job that starts again after a silence finds the reservation when GitHub took it, and makes it when it did not.
  Scenario Outline: only a verified creation exports the attempt of the decision job
    Then the Spec reservation command with "<case>" writes "<output>" and reports "<result>", and <then> its job again

    Examples:
      | case           | output          | result                       | then           |
      | fresh          | stage_attempt=2 | success                      | nothing starts |
      | prior attempt  |                 | SPEC_ATTEMPT_ALREADY_STARTED | nothing starts |
      | lost response  |                 | SPEC_ATTEMPT_UNANSWERED      | GitHub starts  |
      | refused create |                 | SPEC_ATTEMPT_HISTORY_INVALID | nothing starts |
      | missing output |                 | SPEC_ATTEMPT_HISTORY_INVALID | nothing starts |
