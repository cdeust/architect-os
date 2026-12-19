Feature: Human-piloted deliver-feature plugin skill and unified architect-os-deliver tool
  Internal host primitives (plan:spec, plan prepare/materialize, admit proof, admit auto, admit, admit next,
  step, step:next, deliver, specimens.json, ARCHITECT_OS_STEP_EVIDENCE) stay hidden
  behind the plugins/architect-os/ deliver-feature skill and architect-os-deliver executable.

  Scenario: deliver-feature skill exists with valid frontmatter and human-first contract
    Given the committed plugin skill "plugins/architect-os/skills/deliver-feature/SKILL.md"
    Then the plugin skill has valid frontmatter named "deliver-feature" with manual invocation
    And the plugin skill enforces the human-first delivery contract

  Scenario: a broken copy of deliver-feature skill frontmatter is rejected
    Then a plugin skill copy with missing manual invocation or unknown frontmatter field is rejected

  Scenario: capture-intent skill exists with valid frontmatter and leaves the decision to the host
    Given the committed plugin skill "plugins/architect-os/skills/capture-intent/SKILL.md"
    Then the plugin skill has valid frontmatter named "capture-intent" with manual invocation
    And the plugin skill helps capture an intent without deciding it

  Scenario Outline: only an interactive planning run hands the real terminal to Define and to Spec's questions
    Given a stubbed Architect OS deliver workspace
    Then planning "<mode>" with "<input>" input and "<output>" error stream uses "<stdio>" stdio

    Examples:
      | mode   | input    | output   | stdio    |
      | start  | terminal | terminal | inherit  |
      | resume | terminal | terminal | inherit  |
      | resume | pipe     | terminal | captured |
      | start  | pipe     | terminal | captured |
      | start  | terminal | pipe     | captured |
      | start  | pipe     | pipe     | captured |

  Scenario: architect-os-deliver request hands an intent file to the host instead of a description
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver runs "request" with intent flags "intent only"
    Then the deliver tool exits with code 0
    And the launcher receives the intent path and no feature description

  Scenario Outline: architect-os-deliver request takes a description or an intent file, never both nor neither
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver runs "request" with intent flags "<shape>"
    Then the deliver tool exits with code 2 and stderr containing "<reason>"
    And the delivery adapter called no launcher

    Examples:
      | shape              | reason                                           |
      | intent and feature | FEATURE_OR_INTENT                                |
      | target only        | Worktree path must be absolute.                  |
      | worktree only      | Delivery target path must be absolute.           |
      | relative intent    | Intent file path must be absolute.               |
      | neither            | Feature description or intent file is required.  |

  Scenario: architect-os-deliver refuses a relative launcher path
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver runs "request" with a relative launcher path
    Then the deliver tool exits with code 2 and stderr containing "must be absolute"

  Scenario: architect-os-deliver refuses a symlinked aos launcher
    Given a stubbed Architect OS deliver workspace with a symlinked aos launcher
    When architect-os-deliver runs "plan-summary" against the symlinked launcher
    Then the deliver tool exits with code 2 and stderr containing "symbolic links are not accepted"

  Scenario: architect-os-deliver request uses default Anthropic model preset and operator-pinned bundle SHA-256
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver runs "request" with default models
    Then the deliver tool exits with code 0
    And the generated request JSON matches the default Anthropic planning models and pinned bundle SHA-256
    And the generated policy JSON uses build model "claude-sonnet-5-5" and review model "claude-opus-5-5"

  Scenario: explicit operator settings reach the sole host feature preparation entry
    Given a stubbed Architect OS deliver workspace
    When the operator supplies explicit feature preparation settings
    Then the deliver tool exits with code 0
    And the launcher receives the exact feature, policy settings, and preset path

  Scenario: a selected Spec revision resolves to the reviewed SHA-256 through the same feature request
    Given a stubbed Architect OS deliver workspace
    When the operator passes "request" the Spec pins "--spec-revision aca8e7d9eabbad1c4c246874d142571bc08e1213"
    Then the deliver tool exits with code 0
    And the generated request JSON matches the default Anthropic planning models and pinned bundle SHA-256
    And the generated policy JSON uses build model "claude-sonnet-5-5" and review model "claude-opus-5-5"

  Scenario Outline: a Spec revision cannot be inferred, combined or selected again after request
    Given a stubbed Architect OS deliver workspace
    When the operator passes "<operation>" the Spec pins "<pins>"
    Then the deliver tool exits with code 2 and stderr containing "<reason>"
    And the delivery adapter called no launcher
    And no planning inputs were published by the delivery adapter

    Examples:
      | operation   | pins                                                                            | reason                |
      | request     | --spec-revision main                                                            | SPEC_REVISION_UNKNOWN |
      | request     | --spec-revision aca8e7d9                                                        | SPEC_REVISION_UNKNOWN |
      | request     | --spec-revision aca8e7d9eabbad1c4c246874d142571bc08e1212                        | SPEC_REVISION_UNKNOWN |
      | request     | --bundle-sha256 manual --spec-revision aca8e7d9eabbad1c4c246874d142571bc08e1213 | SPEC_PIN_CONFLICT     |
      | request     | --spec-revision aca8e7d9eabbad1c4c246874d142571bc08e1213 --bundle-sha256 manual | SPEC_PIN_CONFLICT     |
      | request     | --spec-revision main --spec-revision aca8e7d9eabbad1c4c246874d142571bc08e1213   | SPEC_PIN_CONFLICT     |
      | request     | --bundle-sha256 manual --bundle-sha256 manual                                   | SPEC_PIN_CONFLICT     |
      | plan-start  | --spec-revision aca8e7d9eabbad1c4c246874d142571bc08e1213                        | SPEC_PIN_REQUEST_ONLY |
      | plan-resume | --bundle-sha256 manual                                                          | SPEC_PIN_REQUEST_ONLY |

  Scenario: architect-os-deliver request refuses when neither Spec revision nor bundle SHA-256 is selected
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver runs "request" without "--bundle-sha256"
    Then the deliver tool exits with code 2 and stderr containing "BUNDLE_SHA256_REQUIRED"

  Scenario: repeating an unrelated context does not create a second Spec pin
    Given a stubbed Architect OS deliver workspace
    When the operator repeats the same PRD context with one manual pin
    Then the deliver tool exits with code 0
    And the generated request JSON matches the default Anthropic planning models and pinned bundle SHA-256

  Scenario: architect-os-deliver propagates the host’s refusal of an unverified fast route
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver runs "request" with "--fast"
    Then the deliver tool exits with code 2 and stderr containing "ADMIT_SPECIMENS_NOT_HELD"
    And no planning inputs were published by the delivery adapter

  Scenario: architect-os-deliver request supports --model-preset override and refuses invalid presets
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver runs "request" with a non-Anthropic model preset
    Then the deliver tool exits with code 2 and stderr containing "MODEL_PRESET_INVALID"

  Scenario: architect-os-deliver plan subcommands delegate cleanly to host primitives
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver runs the planning and delivery wrappers
    Then every planning and delivery wrapper delegates to the launcher with the expected arguments

  Scenario Outline: approval prompt is handed off only with terminal input and output
    Given a stubbed Architect OS deliver workspace
    When the adapter hands off the approval prompt with terminal input "<input>" and output "<output>"
    Then the approval prompt is delegated "<delegation>"

    Examples:
      | input    | output   | delegation |
      | terminal | terminal | once       |
      | terminal | stream   | never      |
      | stream   | terminal | never      |

  # expected because: journal §333, every question of Spec is answered at the terminal and the approved Plan is committed
  # on the work branch of a named worktree: a file of answers, or an approval without its worktree, delegates nothing
  Scenario Outline: a file of answers or an approval without its worktree is refused and nothing is delegated: <case>
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver is given <case>
    Then the deliver tool exits with code 2 and stderr containing "<message>"
    And nothing was delegated to the launcher and the decision file is as it was

    Examples:
      | case                                     | message                           |
      | a file of answers for plan-resume        | SPEC_ANSWER_ARGUMENT_REFUSED      |
      | a plan-approve without its worktree      | Worktree path must be absolute.   |
      | a plan-approve with a relative worktree  | Worktree path must be absolute.   |

  Scenario Outline: the path of a decision file is refused by name and nothing is delegated: <subcommand>
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver is given the path of a decision file for "<subcommand>"
    Then the deliver tool exits with code 2 and stderr containing "<code>"
    And nothing was delegated to the launcher and the decision file is as it was

    Examples:
      | subcommand       | code                            |
      | plan-approve     | PLAN_DECISION_ARGUMENT_REFUSED  |
      | plan-materialize | PLAN_DECISION_ARGUMENT_REFUSED  |
      | admit            | ADMIT_DECISION_ARGUMENT_REFUSED |

  Scenario: architect-os-deliver delegates admission once without an intermediate proof file
    Given a stubbed Architect OS deliver workspace
    When architect-os-deliver runs "admit"
    Then the deliver tool exits with code 0
    And the host received one automatic admission and the adapter printed only the receipt

  Scenario: The adapter refuses by name the retired selection of operator summaries, before any launch
    Given a stubbed Architect OS deliver workspace
    Then every subcommand refuses a selection of operator summaries by name and launches nothing

  Scenario: an existing file chosen for the specimens output is not replaced
    Given a stubbed Architect OS deliver workspace
    When the operator names an occupied specimens output
    Then the deliver tool exits with code 2 and stderr containing "ADMIT_SPECIMENS_OUTPUT_REFUSED"
    And the operator notes remain unchanged and no receipt is issued

  Scenario: a specimens output the operator names in a private directory receives the proof the receipt is issued on
    Given a stubbed Architect OS deliver workspace
    When the operator names a new specimens output in the private staging directory
    Then the deliver tool exits with code 0
    And the named specimens output holds the proof, mode 0600, and the receipt was issued on it

  Scenario: a specimens output the operator names must be absolute, and the adapter then calls nothing
    Given a stubbed Architect OS deliver workspace
    When the operator names a relative specimens output
    Then the deliver tool exits with code 2 and stderr containing "Specimens output path must be absolute"
    And no specimens file was created and the launcher was never called

  Scenario: an empty explicit output cannot fall back to automatic admission
    Given a stubbed Architect OS deliver workspace
    When the operator names an empty specimens output
    Then the deliver tool exits with code 2 and stderr containing "Specimens output path must be absolute"
    And no specimens file was created and the launcher was never called

  Scenario: architect-os-deliver admit propagates refusal when automatic admission fails
    Given a stubbed Architect OS deliver workspace where "admit auto" refuses with "ADMIT_SPECIMENS_DISAGREE"
    When architect-os-deliver runs "admit"
    Then the deliver tool exits with code 2 and stderr containing "ADMIT_SPECIMENS_DISAGREE"
    And automatic admission stopped at the first refusal without output

  Scenario: architect-os-deliver run-step automatically relaunches via step:next and admit next on refusal
    Given a stubbed Architect OS deliver workspace where pass 1 is refused and pass 2 passes
    When architect-os-deliver runs "run-step"
    Then the deliver tool exits with code 0
    And the run-step output reports status "passed" after 2 passes with automatic relaunch

  Scenario: architect-os-deliver run-step escalates cleanly when host passes are exhausted
    Given a stubbed Architect OS deliver workspace where step:next refuses with "STEP_NEXT_PASSES_EXHAUSTED"
    When architect-os-deliver runs "run-step"
    Then the deliver tool exits with code 1
    And the run-step output reports status "exhausted" with reason "STEP_NEXT_PASSES_EXHAUSTED"

  Scenario: architect-os-deliver run-step refuses unsafe kept.run path traversal in record.json
    Given a stubbed Architect OS deliver workspace where record.json carries a traversal kept.run
    When architect-os-deliver runs "run-step"
    Then the deliver tool exits with code 2 and stderr containing "STEP_RETAINED_RUN_INVALID"

  Scenario: architect-os-deliver run-step propagates host refusal without retrying
    Given a stubbed Architect OS deliver workspace where step refuses with code 2
    When architect-os-deliver runs "run-step"
    Then the deliver tool exits with code 2 and stderr containing "STEP_ADMISSION_INVALID"

  Scenario Outline: Step cost is honest across known and unknown pass costs
    Given the delivery adapter is wired to the host fixture "<host>"
    When architect-os-deliver runs "run-step"
    Then the deliver tool exits with code 0
    And the delivery adapter reports Step cost "<cost>" and a positive elapsed duration

    Examples:
      | host                    | cost |
      | step-zero               | 0    |
      | step-unknown-cost       | null |
      | step-negative-cost      | null |
      | relaunch-pass-2-unknown | null |

  Scenario Outline: malformed host summaries never enable a new pass
    Given the delivery adapter is wired to the host fixture "<host>"
    When architect-os-deliver runs "run-step"
    Then the deliver tool exits with code 3 and stderr containing "<reason>"

    Examples:
      | host                          | reason                       |
      | step-unexpected               | STEP_SUMMARY_UNREADABLE      |
      | step-wrong-record             | STEP_SUMMARY_UNREADABLE      |
      | step-wrong-commit             | STEP_SUMMARY_UNREADABLE      |
      | step-number-commit            | STEP_SUMMARY_UNREADABLE      |
      | step-array-commit             | STEP_SUMMARY_UNREADABLE      |
      | step-json-null                | STEP_SUMMARY_UNREADABLE      |
      | step-commit-long-prefix       | STEP_SUMMARY_UNREADABLE      |
      | step-commit-long-suffix       | STEP_SUMMARY_UNREADABLE      |
      | relaunch-pass-2-null-prepared | STEP_NEXT_SUMMARY_UNREADABLE |
      | step-refused-but-zero         | STEP_SUMMARY_UNREADABLE      |
      | relaunch-pass-2-not-written   | STEP_NEXT_SUMMARY_UNREADABLE |
      | relaunch-pass-2-wrong-pass    | STEP_NEXT_SUMMARY_UNREADABLE |
      | relaunch-pass-2-wrong-folder  | STEP_NEXT_SUMMARY_UNREADABLE |

  Scenario Outline: a refusal or unusable receipt stops before another Step
    Given the delivery adapter is wired to the host fixture "<host>"
    When architect-os-deliver runs "run-step"
    Then the deliver tool exits with code <code> and stderr containing "<reason>"
    And the delivery adapter has called Step exactly once

    Examples:
      | host                                 | code | reason                     |
      | relaunch-pass-2-admit-refuses          | 2    | ADMIT_SPECIMENS_NOT_HELD    |
      | relaunch-pass-2-wrong-receipt-status   | 3    | ADMIT_NEXT_RECEIPT_MISSING |
      | relaunch-pass-2-wrong-receipt-step     | 3    | ADMIT_NEXT_RECEIPT_MISSING |
      | relaunch-pass-2-missing-receipt        | 3    | ADMIT_NEXT_RECEIPT_MISSING |
      | relaunch-pass-2-null-receipt           | 3    | ADMIT_NEXT_RECEIPT_MISSING |
      | relaunch-pass-2-relative-receipt       | 3    | ADMIT_NEXT_RECEIPT_MISSING |
