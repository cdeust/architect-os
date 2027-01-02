Feature: Delivery intake uses Plan's canonical preset and the Step admission evidence
  Scenario: the normal request yields a concrete policy and unprivileged files
    When Plan feature intake is invoked with "normal"
    Then Plan feature intake produces the normal binding in new private files

  Scenario: an intent file in the intent form becomes the description Spec receives
    When Plan feature intake is invoked with "intent"
    Then Plan feature intake produces the normal binding in new private files

  Scenario: an intent of more than a mebibyte is read whole
    When Plan feature intake is invoked with "intent of a mebibyte"
    Then Plan feature intake gives Spec the whole of the intent
    And Plan feature intake read the intent once, through one descriptor opened without following a link or waiting, then closed

  Scenario: a check the target declares by its command is written into the policy as the target writes it
    When Plan feature intake is invoked with "declared check"
    Then Plan feature intake produces the normal binding in new private files

  Scenario: a compatible explicit model preset is respected without a fallback
    When Plan feature intake is invoked with "custom normal"
    Then Plan feature intake produces the normal binding in new private files

  Scenario Outline: every account of the request is billed as the host's Claude mode pays: <mode>
    When Plan feature intake is invoked with "normal" under the Claude mode "<mode>"
    Then every account of the written request is billed "<billing>"

    Examples:
      | mode    | billing      |
      | unset   | subscription |
      | oauth   | subscription |
      | api-key | api-key      |

  Scenario: the policy of the launcher's own target holds the checks it asks of the Step, as they are written there
    When Plan feature intake is invoked with "launcher target"
    Then Plan feature intake writes a policy with the checks of the committed target, read from the launcher's own

  Scenario: a target of the launcher that asks no check of the Step needs none, since its gate judges the change
    When Plan feature intake is invoked with "gated launcher target"
    Then Plan feature intake writes a policy without a check, read from the launcher's own target

  Scenario: A local OpenAI Intent selects its subscription for the three planning roles and both Step sessions
    When Plan feature intake is invoked with "openai intent"
    Then the prepared subscription request and Step use only OpenAI

  Scenario: An API-billed launcher cannot accept the OpenAI subscription Intent
    When Plan feature intake is invoked with "openai intent" under the Claude mode "api-key"
    Then Plan feature intake refuses with "OPENAI_SUBSCRIPTION_REQUIRED" and no files of its own

  Scenario: Every local OpenAI role requires a compatible host before verification
    When Plan feature intake is invoked with "normal"
    Then the local route checks the host before evidence for every OpenAI role and no other

  Scenario Outline: Plan feature intake refuses before returning files or preserves occupied paths
    When Plan feature intake is invoked with "<case>"
    Then Plan feature intake refuses with "<reason>" and no files of its own

    Examples:
      | case                | reason                  |
      | fast                | ADMIT_SPECIMENS_NOT_HELD |
      | explicit unknown provider | FEATURE_PROVIDER_UNAVAILABLE |
      | openai feature       | OPENAI_INTENT_REQUIRED |
      | openai intent missing provider | FEATURE_INTENT_PROVIDER_MISMATCH |
      | openai intent missing provider implicit preset | FEATURE_INTENT_PROVIDER_MISMATCH |
      | openai intent absent implicit preset | OPENAI_INTENT_REQUIRED |
      | openai intent absent mixed implicit preset | OPENAI_INTENT_REQUIRED |
      | openai intent wrong account | OPENAI_SUBSCRIPTION_REQUIRED |
      | openai intent without runtime | ADMIT_LOCAL_DOCKER_REQUIRED |
      | openai intent wrong reviewer | OPENAI_SUBSCRIPTION_REQUIRED |
      | openai intent no drafter | OPENAI_SUBSCRIPTION_REQUIRED |
      | openai intent no reviewer | OPENAI_SUBSCRIPTION_REQUIRED |
      | openai intent with Claude preset | FEATURE_INTENT_PROVIDER_MISMATCH |
      | openai intent with Claude descriptor | FEATURE_INTENT_PROVIDER_MISMATCH |
      | openai intent with mixed panel | FEATURE_INTENT_PROVIDER_MISMATCH |
      | openai intent with mixed build | FEATURE_INTENT_PROVIDER_MISMATCH |
      | openai intent with mixed review | FEATURE_INTENT_PROVIDER_MISMATCH |
      | claimed Claude intent | FEATURE_INTENT_PROVIDER_MISMATCH |
      | supplied policy     | FEATURE_REQUEST_INVALID  |
      | no size             | FEATURE_REQUEST_SIZE_REQUIRED |
      | no target           | FEATURE_TARGET_REQUIRED  |
      | no check            | FEATURE_TARGET_CHECKS_REQUIRED |
      | undeclared check    | FEATURE_TARGET_CHECK_UNDECLARED: test |
      | undeclared checks around a declared one | FEATURE_TARGET_CHECK_UNDECLARED: lint, types |
      | worktree alone      | FEATURE_POLICY_INVALID   |
      | target alone        | FEATURE_POLICY_INVALID   |
      | invalid target      | FEATURE_POLICY_INVALID   |
      | route read error    | FEATURE_ROUTE_UNVERIFIED |
      | prefixed route error| FEATURE_ROUTE_UNVERIFIED |
      | suffixed route error| FEATURE_ROUTE_UNVERIFIED |
      | route value error   | FEATURE_ROUTE_UNVERIFIED |
      | uppercase preset    | MODEL_PRESET_INVALID     |
      | extra preset key    | MODEL_PRESET_INVALID     |
      | no preset file      | MODEL_PRESET_INVALID     |
      | invalid JSON        | FEATURE_REQUEST_INVALID  |
      | invalid context     | FEATURE_REQUEST_INVALID  |
      | invalid limits      | FEATURE_REQUEST_INVALID  |
      | relative preset     | FEATURE_REQUEST_USAGE    |
      | invalid mode        | FEATURE_REQUEST_USAGE    |
      | extra argument      | FEATURE_REQUEST_USAGE    |
      | missing request     | FEATURE_REQUEST_USAGE    |
      | missing policy      | FEATURE_REQUEST_USAGE    |
      | missing preset      | FEATURE_REQUEST_USAGE    |
      | empty description   | FEATURE_REQUEST_USAGE    |
      | relative request    | FEATURE_OUTPUT_ABSOLUTE_REQUIRED   |
      | relative policy     | FEATURE_OUTPUT_ABSOLUTE_REQUIRED   |
      | dirty request path  | FEATURE_OUTPUT_CANONICAL_REQUIRED   |
      | dirty policy path   | FEATURE_OUTPUT_CANONICAL_REQUIRED   |
      | different parents   | FEATURE_OUTPUT_PARENT_MISMATCH   |
      | public directory    | FEATURE_OUTPUT_REFUSED   |
      | linked directory    | FEATURE_OUTPUT_REFUSED   |
      | checkout directory  | FEATURE_OUTPUT_INSIDE_CHECKOUT   |
      | occupied request    | FEATURE_OUTPUT_REFUSED   |
      | occupied policy     | FEATURE_OUTPUT_REFUSED   |
      | identical paths     | FEATURE_OUTPUT_REFUSED   |
      | intent with supplied source   | FEATURE_REQUEST_INVALID         |
      | intent without Problem        | INTENT_SECTION_MISSING: Problem |
      | intent and description        | FEATURE_REQUEST_INVALID         |
      | relative intent               | FEATURE_REQUEST_INVALID         |
      | intent without input          | FEATURE_REQUEST_INVALID         |
      | numeric intent                | FEATURE_REQUEST_INVALID         |
      | null descriptor               | FEATURE_REQUEST_INVALID         |
      | linked intent                 | INTENT_FILE_REFUSED             |
      | intent directory              | INTENT_FILE_REFUSED             |
      | intent in a public directory  | INTENT_DIRECTORY_NOT_PRIVATE    |
      | intent in a group-readable directory | INTENT_DIRECTORY_NOT_PRIVATE |
      | intent in a directory others can enter | INTENT_DIRECTORY_NOT_PRIVATE |
      | intent in a linked directory  | INTENT_DIRECTORY_NOT_PRIVATE    |
      | intent inside a checkout      | INTENT_INSIDE_CHECKOUT          |
      | intent in a missing directory | INTENT_FILE_REFUSED             |
      | intent in ill-formed UTF-8    | INTENT_FILE_REFUSED             |
      | intent with an unreadable form | INTENT_FORM_INVALID            |
      | billing in the descriptor     | FEATURE_REQUEST_INVALID         |
      | unknown Claude mode           | FEATURE_CLAUDE_AUTH_INVALID     |

  Scenario: the Plan entry delegates its feature-request subcommand
    When the Plan command receives feature-request without arguments
    Then the Plan command returns a feature-request usage refusal

  Scenario: the Plan entry retains the established prepare and summary usage
    When the Plan command receives summary without arguments
    Then the Plan command returns the established summary usage refusal
