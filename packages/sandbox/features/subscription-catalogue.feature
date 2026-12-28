Feature: A private subscription worker can observe its model catalogue without inference
  Scenario Outline: Only visible model identifiers are returned by the installed grant
    Then the installed subscription catalogue fixture "<case>" yields the required metadata only
    Examples:
      | case              |
      | visible models    |
      | foreign identity  |
      | missing grant     |
      | missing models    |
      | cancelled         |
      | invalid catalogue |
      | transport failure |

  Scenario: Invalid model identifiers never start a host transaction
    Then a subscription transaction refuses a malformed planning model before transport

  Scenario Outline: Catalogue command never starts account consent
    Then the private catalogue command handles "<case>" without a new session
    Examples:
      | case              |
      | installed         |
      | missing identity  |
      | missing host      |
      | missing registration |
      | unsupported model |
      | account refusal   |
      | foreign prefix    |
      | private suffix    |
      | unknown error     |

  Scenario: OpenAI review prompt provenance retains its actual provider
    Then the declared subscription Step names OpenAI for both build and review prompt routes
