Feature: The trusted Spec job exchanges its GitHub identity without writing credentials
  Scenario: Concurrent turns use the same live access token only until its expiry
    Then Spec exchanges once for concurrent turns and refreshes at the expiry boundary

  Scenario: The trusted job binds the two requests to the intended parties
    Then Spec sends the runner credential only to Actions and the assertion only to Anthropic

  Scenario: Only the trusted endpoint and complete settings are admitted
    Then Spec refuses missing federation settings and destinations outside Actions

  Scenario Outline: An exchange rejects unusable responses without leaking their content
    Then Spec rejects an unusable "<response>" from "<issuer>" without retrying

    Examples:
      | issuer    | response         |
      | Actions   | malformed        |
      | Actions   | missing          |
      | Actions   | empty            |
      | Actions   | spaces           |
      | Actions   | non-ASCII        |
      | Actions   | no body          |
      | Actions   | rejected         |
      | Actions   | redirect         |
      | Actions   | cancel failed    |
      | Actions   | no error body    |
      | Actions   | transport failed |
      | Actions   | oversized        |
      | Anthropic | oversized        |
      | Anthropic | malformed        |
      | Anthropic | missing          |
      | Anthropic | empty            |
      | Anthropic | spaces           |
      | Anthropic | non-ASCII        |
      | Anthropic | no body          |
      | Anthropic | rejected         |
      | Anthropic | redirect         |
      | Anthropic | cancel failed    |
      | Anthropic | no error body    |
      | Anthropic | transport failed |
      | Anthropic | no lifetime      |
      | Anthropic | zero lifetime    |
      | Anthropic | expired          |
      | Anthropic | fractional       |
      | Anthropic | negative         |

  Scenario: Both issuers may answer up to the credential limit
    Then Spec accepts both responses at exactly the credential byte limit

  Scenario: A failed exchange is forgotten and a new turn may request its own token
    Then Spec shares one refusal and only a later turn can start another exchange

  Scenario: Cancellation only affects the turn that requested it
    Then Spec stops the exchange only when its last waiting turn is cancelled

  Scenario: A cancelled turn never starts an exchange or consumes a cached token
    Then Spec refuses a cancelled turn before consulting the token cache

  Scenario: The turn deadline applies to the whole response
    Then Spec cancels an unfinished credential stream on the turn deadline

  Scenario: Cancellation at the end of the assertion prevents the second request
    Then Spec sends no assertion if its last caller leaves at the end of the first response

  Scenario: A turn may be cancelled as another takes delivery
    Then Spec checks each deadline when the shared access token is delivered
