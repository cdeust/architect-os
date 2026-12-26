Feature: A private subscription worker can observe its model catalogue without inference
  Scenario Outline: Only visible model identifiers are returned by the installed grant
    Then the installed subscription catalogue fixture "<case>" yields the required metadata only
    Examples:
      | case              |
      | visible models    |
      | foreign identity  |
      | missing grant     |
      | invalid catalogue |
      | transport failure |
  Scenario Outline: Catalogue command never starts account consent
    Then the private catalogue command handles "<case>" without a new session
    Examples:
      | case              |
      | installed         |
      | missing identity  |
      | unsupported model |

  Scenario: OpenAI review prompt provenance retains its actual provider
    Then the declared subscription Step names OpenAI for both build and review prompt routes
