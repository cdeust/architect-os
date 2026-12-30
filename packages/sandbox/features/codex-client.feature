Feature: The pinned Codex client serves every admitted model
  A client that does not know a model calls it with fallback settings instead of refusing it. A paid observation would
  then measure another route than the admitted one, so an older client is refused by name before anything is reserved.

  Scenario Outline: A client is refused when it is older than the first one that serves the model
    Then the client "<client>" <outcome> the model "<model>"

    Examples:
      | client            | outcome      | model         |
      | codex-cli 0.99.0  | cannot serve | gpt-6.3-astra |
      | codex-cli 0.170.0 | cannot serve | gpt-6.3-astra |
      | codex-cli 0.177.0 | cannot serve | gpt-6.3-astra |
      | codex-cli 0.177.1 | serves       | gpt-6.3-astra |
      | codex-cli 0.180.0 | serves       | gpt-6.3-astra |
      | codex-cli 1.0.0   | serves       | gpt-6.3-astra |
      | codex-cli 0.99.0  | cannot serve | gpt-6.2-sol   |
      | codex-cli 0.165.9 | cannot serve | gpt-6.2-sol   |
      | codex-cli 0.166.0 | serves       | gpt-6.2-sol   |
      | codex-cli 0.170.0 | serves       | gpt-6.2-sol   |

  Scenario Outline: The client pinned for each engine serves the admitted models
    Then the client pinned for "<engine>" serves the admitted models

    Examples:
      | engine |
      | docker |
      | sbx    |
