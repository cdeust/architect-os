Feature: A planning dispatcher selects a host-admitted model provider

  Scenario: Claude and OpenAI share the planning port without sharing a native turn
    Then the planning dispatcher uses each selected native provider exactly once

  Scenario Outline: The selected route is never substituted or admitted by the other provider
    Then the planning dispatcher rejects "<case>" before another provider can be called

    Examples:
      | case                   |
      | missing provider       |
      | wrong account          |
      | wrong billing          |
      | unsupported model      |
      | missing credential     |
      | changed provider       |
      | changed requested model |
      | changed route model    |
      | upstream refused       |
      | wrong native model     |
      | wrong native id        |
      | empty native reply     |

  Scenario: Provider dispatch refuses mixed billing until the host admits a per-provider billing policy
    Then a host with different billing is refused before the dispatcher starts

  Scenario: Native usage unknown on a refused OpenAI call is not priced as a free response
    Then the OpenAI planning cost distinguishes unpriced observed tokens from absent usage

  Scenario Outline: The Spec driver binds the complete cross-provider batch before any turn
    Then the Spec driver records a provider batch with "<case>" through the actual adapters

    Examples:
      | case              |
      | both ready        |
      | missing credential |
