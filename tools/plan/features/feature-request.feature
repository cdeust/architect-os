Feature: Delivery intake uses Plan's canonical preset and the Step admission evidence
  Scenario: the normal request yields a concrete policy and unprivileged files
    When Plan feature intake is invoked with "normal"
    Then Plan feature intake produces the normal binding in new private files

  Scenario: an intent file in the intent form becomes the description Spec receives
    When Plan feature intake is invoked with "intent"
    Then Plan feature intake produces the normal binding in new private files

  Scenario: an intent file of exactly the size bound is read
    When Plan feature intake is invoked with "intent at the size limit"
    Then Plan feature intake accepts the intent at its size limit

  Scenario: an intent far over the size bound is refused without a byte read past the bound
    When Plan feature intake is invoked with "intent of a mebibyte"
    Then Plan feature intake refuses with "INTENT_FILE_REFUSED" and no files of its own
    And Plan feature intake read at most 65537 bytes of the intent, through one descriptor opened without following a link or waiting, then closed

  Scenario: the intent reader names its own refusal of a file over the bound
    Then the intent reader itself refuses an intent one byte over the bound with "INTENT_FILE_REFUSED"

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

  Scenario: the launcher's own target, whose gate judges the change, needs no check of the Step
    When Plan feature intake is invoked with "gated launcher target"
    Then Plan feature intake writes a policy without a check

  Scenario Outline: Plan feature intake refuses before returning files or preserves occupied paths
    When Plan feature intake is invoked with "<case>"
    Then Plan feature intake refuses with "<reason>" and no files of its own

    Examples:
      | case                | reason                  |
      | fast                | ADMIT_SPECIMENS_NOT_HELD |
      | supplied policy     | FEATURE_REQUEST_INVALID: "policy_source" |
      | supplied panel and routes | FEATURE_REQUEST_INVALID: "panel_reviewer", "drafter.route", "reviewer.billing", "reviewer.route" |
      | no size             | FEATURE_REQUEST_SIZE_REQUIRED |
      | no target           | FEATURE_TARGET_REQUIRED: "target", "worktree" |
      | no check            | FEATURE_TARGET_CHECKS_REQUIRED |
      | undeclared check    | FEATURE_TARGET_CHECK_UNDECLARED: test |
      | undeclared checks around a declared one | FEATURE_TARGET_CHECK_UNDECLARED: lint, types |
      | worktree alone      | FEATURE_TARGET_REQUIRED: "target" |
      | target alone        | FEATURE_TARGET_REQUIRED: "worktree" |
      | invalid target      | FEATURE_POLICY_INVALID   |
      | route read error    | FEATURE_ROUTE_UNVERIFIED |
      | prefixed route error| FEATURE_ROUTE_UNVERIFIED |
      | suffixed route error| FEATURE_ROUTE_UNVERIFIED |
      | route value error   | FEATURE_ROUTE_UNVERIFIED |
      | uppercase preset    | MODEL_PRESET_INVALID: "planning.drafter.model" |
      | extra preset key    | MODEL_PRESET_INVALID: "note", "\\u001b[2J" |
      | preset without a panel | MODEL_PRESET_INVALID: "planning.panel_reviewer" |
      | preset of another shape | MODEL_PRESET_INVALID: "root" |
      | no preset file      | MODEL_PRESET_INVALID     |
      | invalid JSON        | FEATURE_REQUEST_INVALID  |
      | invalid context     | FEATURE_REQUEST_INVALID: "prd_context" |
      | no account | FEATURE_REQUEST_INVALID: "drafter.account" |
      | text input | FEATURE_REQUEST_INVALID: "input" |
      | null input | FEATURE_REQUEST_INVALID: "input" |
      | invalid limits      | FEATURE_REQUEST_INVALID: "reviews.0.limitSeconds" |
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
      | intent with supplied source   | FEATURE_REQUEST_INVALID: "intent_source" |
      | intent without Problem        | INTENT_SECTION_MISSING: Problem |
      | intent and description        | FEATURE_REQUEST_INVALID: "intent", "feature_description" |
      | relative intent               | FEATURE_REQUEST_INVALID: "intent" |
      | intent without input          | FEATURE_REQUEST_INVALID: "input" |
      | numeric intent                | FEATURE_REQUEST_INVALID: "intent" |
      | null descriptor               | FEATURE_REQUEST_INVALID: "input" |
      | linked intent                 | INTENT_FILE_REFUSED             |
      | intent directory              | INTENT_FILE_REFUSED             |
      | intent in a public directory  | INTENT_DIRECTORY_NOT_PRIVATE    |
      | intent in a group-readable directory | INTENT_DIRECTORY_NOT_PRIVATE |
      | intent in a directory others can enter | INTENT_DIRECTORY_NOT_PRIVATE |
      | intent in a linked directory  | INTENT_DIRECTORY_NOT_PRIVATE    |
      | intent inside a checkout      | INTENT_INSIDE_CHECKOUT          |
      | intent in a missing directory | INTENT_FILE_REFUSED             |
      | intent over the size limit    | INTENT_FILE_REFUSED             |
      | intent in ill-formed UTF-8    | INTENT_FILE_REFUSED             |
      | intent with an unreadable form | INTENT_FORM_INVALID            |
      | billing in the descriptor     | FEATURE_REQUEST_INVALID: "drafter.billing" |
      | unknown Claude mode           | FEATURE_CLAUDE_AUTH_INVALID     |

  Scenario: the Plan entry delegates its feature-request subcommand
    When the Plan command receives feature-request without arguments
    Then the Plan command returns a feature-request usage refusal

  Scenario: the Plan entry retains the established prepare and summary usage
    When the Plan command receives summary without arguments
    Then the Plan command returns the established summary usage refusal
