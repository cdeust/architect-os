Feature: Only the host's private OpenAI planning policy can select subscription models

  Scenario Outline: An untyped planning stream must satisfy the full subscription protocol
    Then the subscription planner processes a "<stream>" stream with result "<result>"

    Examples:
      | stream       | result   |
      | untyped      | accepted |
      | incomplete   | refused  |
      | wrong type   | refused  |
      | different id | refused  |

  Scenario: A native planning turn uses the registered host account and the bounded private policy
    Then the OpenAI planning host uses the admitted account and a private usage journal

  Scenario Outline: The local planning prompt cannot silently lose its acceptance rules
    Then the subscription planner refuses a prompt copy with "<damage>"

    Examples:
      | damage                   |
      | no base                  |
      | blank base               |
      | no supplement            |
      | invalid UTF-8            |
      | malformed JSON           |
      | missing heading          |
      | missing API rule         |
      | missing publication rule |
      | blank rule               |
      | non-text rule            |
      | unknown field            |

  Scenario Outline: Unavailable subscription planning routes are refused before any inference
    Then the OpenAI planning host refuses "<case>" without inference

    Examples:
      | case                    |
      | missing policy          |
      | missing model list      |
      | wrong mode              |
      | private review required |
      | invalid policy          |
      | duplicate model         |
      | missing registration    |
      | disallowed model        |
      | no usable grant         |

  Scenario Outline: An approved session cannot move to another account
    Then a native planning command refuses a changed "<identity>" before opening another grant

    Examples:
      | identity     |
      | host         |
      | client       |
      | account      |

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
      | closed               |

  Scenario: Native PR review has a separate host policy and prompt
    Then the native review account requires its own policy and retains native evidence

  Scenario: A registration with a missing host identity requires sign-in
    Then the OpenAI planning host refuses "missing host" without inference
