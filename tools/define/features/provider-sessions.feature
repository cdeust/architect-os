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
      | prefix on native id    |
      | suffix on native id    |
      | empty native reply     |

  Scenario: Every adapter is constrained by the host, including a permissive adapter
    Then the planning host rejects mismatched routes and billing before invoking an adapter

  Scenario: A failed account does not release the host while another probe is pending
    Then planning waits for every account probe before refusing the batch

  Scenario: Only the verified OpenAI route can reach the subscription
    Then the OpenAI adapter checks the account and invocation independently of the dispatcher

  Scenario: The host selects the funding route before authorizing a planning batch
    Then a hosted API grant cannot stand in for local subscription credentials in either direction

  Scenario: Provider dispatch refuses mixed billing until the host admits a per-provider billing policy
    Then a host with different billing is refused before the dispatcher starts

  Scenario: Native usage unknown on a refused OpenAI call is not priced as a free response
    Then the OpenAI planning cost distinguishes unpriced observed tokens from absent usage
    And the OpenAI planning cost accepts zero tokens but refuses invalid counts on either side

  Scenario Outline: The Spec driver binds the complete cross-provider batch before any turn
    Then the Spec driver records a provider batch with "<case>" through the actual adapters

    Examples:
      | case              |
      | both ready        |
      | missing credential |

  Scenario: Every account in a planning batch needs an affirmative probe
    Then planning refuses a batch with a missing account position before any model turn

  Scenario: Only the grant adapter can reserve the exact panel and return observed turns
    Then a planning grant binds each reserved reply to the counted prompt and model

  Scenario Outline: An unreserved grant cannot dispatch a subset of a panel
    Then Spec handles a panel with "<reservation>" before saving or spending either grant turn

    Examples:
      | reservation         |
      | both reserved       |
      | no budget port      |
      | mixed funding       |
      | refusal             |
      | incomplete          |
      | missing member      |
      | extra member        |
      | account exhausted   |
      | subscription        |
      | journal unavailable |
