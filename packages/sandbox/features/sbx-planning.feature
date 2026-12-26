Feature: Only the host's private OpenAI planning policy can select subscription models

  Scenario: A native planning turn uses the registered host account and the bounded private policy
    Then the OpenAI planning host uses the admitted account and a private usage journal

  Scenario Outline: Unavailable subscription planning routes are refused before any inference
    Then the OpenAI planning host refuses "<case>" without inference

    Examples:
      | case                    |
      | missing policy          |
      | wrong mode              |
      | invalid policy          |
      | duplicate model         |
      | missing registration    |
      | disallowed model        |
      | no usable grant         |

  Scenario Outline: The native subscription preflight observes the registered account without a network request
    Then the native subscription preflight accepts only the bound grant: "<case>"

    Examples:
      | case                 |
      | bound                |
      | wrong client         |
      | wrong account        |
      | missing grant        |
      | malformed grant      |
      | keyring unavailable  |
      | missing registration |
