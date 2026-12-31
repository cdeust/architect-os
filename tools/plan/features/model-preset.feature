Feature: Configurable model preset with an unchanged Anthropic default

  Scenario: the committed model preset routes Fable 5.2, Sonnet/Haiku, and Opus 5.6
    When I load the default model preset
    Then the model preset defines the Anthropic Fable 5.2, Sonnet/Haiku, and Opus 5.6 routing

  Scenario: a custom override path replaces the default model preset without code changes
    Given a custom model preset override file
    When I load the model preset from the override path
    Then the loaded model preset matches the custom override
    And the Anthropic preset accepts the full supported effort range

  Scenario: The host may configure OpenAI for independent planning roles
    Then a custom preset can select three independently named OpenAI planning models without changing execution

  Scenario: An alternative preset explicitly selects independent Codex Step models
    Then the host accepts OpenAI execution roles with their pinned models and effort

  Scenario: The hosted OpenAI planning roles come from the trusted Responses preset
    Then the committed hosted OpenAI preset keeps three planning models and distinct Build and Review roles

  Scenario Outline: A model the hosted OpenAI route builds or reviews with comes with the input its page publishes
    Then the hosted OpenAI preset is refused with "<defect>"

    Examples:
      | defect                               |
      | no published figure                  |
      | no figure for the model that builds  |
      | no figure for the model that reviews |
      | an empty figure                      |
      | a fractional figure                  |
      | a page without https                 |
      | a page of another scheme             |
      | a page of a longer scheme            |
      | no page                              |
      | another field                        |

  Scenario Outline: malformed or missing model presets are rejected
    Given a broken model preset "<defect>"
    When I attempt to load that model preset
    Then loading the model preset fails

    Examples:
      | defect              |
      | missing file        |
      | malformed json      |
      | byte order mark     |
      | wrong version       |
      | extra field         |
      | invalid provider    |
      | wrong id prefix     |
      | wrong id suffix     |
      | google execution    |
      | other provider review |
      | invalid effort      |
      | same planning model |
      | no panel reviewer   |
      | panel as the drafter |
      | panel as the reviewer |
      | other provider panel |

  Scenario: invalid UTF-8 is refused by the decoder before parsing
    Given a broken model preset "invalid utf8"
    When I attempt to load that model preset
    Then the model loader refuses to repair the invalid UTF-8

  Scenario Outline: A hosted route cannot fall back to the default provider
    Then the hosted preset enforces exclusive provider case "<case>"

    Examples:
      | case |
      | legacy |
      | dedicated |
      | missing |
      | wrong provider |
      | mixed providers |
      | unavailable |
