Feature: the broker against the real upstream, with a test key (T-04R, docs/design/platform-v3-srt.md, §2, Broker)
  The one scenario that reaches api.anthropic.com. It is a command of the owner, never the gate nor `npm test`:
  gate.yml holds no secret (§7), since the gate runs the code of every branch. The credential is in a file only its
  owner reads (0600), named by ANTHROPIC_TEST_KEY_FILE; without it the scenario fails. It is either a test key of the
  owner, with a low spending limit, sent in x-api-key, or the short-lived access token that broker-live.yml obtains by
  identity federation, sent as a bearer (ANTHROPIC_TEST_KEY_SCHEME=bearer). Each request asks for one token of the
  smallest model. A model outside the bound of broker.json, or a request without `max_tokens`, is refused by the broker
  itself (403), in the turn the request would leave; the upstream sees only what the bound admits.

      ANTHROPIC_TEST_KEY_FILE=<file 0600> npm run broker:live
      ANTHROPIC_TEST_KEY_FILE=<file 0600> ANTHROPIC_TEST_KEY_SCHEME=bearer npm run broker:live

  Background:
    Given a broker over api.anthropic.com with the test key of ANTHROPIC_TEST_KEY_FILE
    And the gateway grants a live token to the task "live-task" called by "live-call"

  Scenario: a valid request, then invalid ones, each answered by the upstream or refused by the bound of the broker, and recorded for its task
    When the worker sends the live request "one token of the smallest model"
    Then the live answer is 200 and the usage record has the model and input tokens
    When the worker sends the live request "one token as a stream"
    Then the live answer is 200 and the usage record has the model and input tokens
    When the worker sends the live request "an empty conversation"
    Then the live answer is 400 and the usage record has the error type "invalid_request_error"
    When the worker sends the live request "an unknown model"
    Then the live answer is 403 and the usage record has the error type "MODEL_NOT_ALLOWED"
    When the worker sends the live request "no max_tokens"
    Then the live answer is 403 and the usage record has the error type "MAX_TOKENS_MISSING"
    And the gateway got 5 live usage records, all for the task "live-task" called by "live-call"
    And no live answer, header or body, reflects the key or the token
