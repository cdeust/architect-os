Feature: Human-piloted deliver-feature plugin skill and unified architect-os-deliver tool
  Internal host primitives (plan:spec, plan:grounded, plan prepare/materialize, admit proof, admit auto, admit, admit next,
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

  Scenario Outline: only a planning start with a real terminal hands it to Define
    Given a stubbed Architect OS deliver workspace
    Then planning "<mode>" with "<input>" input and "<output>" error stream uses "<stdio>" stdio

    Examples:
      | mode     | input    | output   | stdio    |
      | start    | terminal | terminal | inherit  |
      | resume   | terminal | terminal | captured |
      | start    | pipe     | terminal | captured |
      | start    | terminal | pipe     | captured |
      | start    | pipe     | pipe     | captured |
      | grounded | terminal | terminal | inherit  |
      | grounded | pipe     | terminal | captured |
      | grounded | terminal | pipe     | captured |

  Scenario Outline: One noninteractive OpenAI launch follows the approved Plan through the passed commit
    Then the OpenAI review cycle with "<mode>" stops after "<calls>"

    Examples:
      | mode              | calls                                                        |
      | default           | plan:grounded plan admit step deliver                       |
      | resume-reviewed   | plan:grounded plan admit step deliver                       |
      | relaunch-pass-2   | plan:grounded plan admit step step:next admit step deliver  |
      | missing-approval  | plan:grounded                                                |
      | admit-auto-refuse | plan:grounded plan admit                                    |
      | step-refuse-2     | plan:grounded plan admit step                               |
      | step-wrong-commit | plan:grounded plan admit step                               |

  Scenario Outline: A missing or relative runtime root stops the command before planning or Step
    Given a stubbed delivery workspace with a "<root>" runtime root
    When architect-os-deliver runs "<command>"
    Then the deliver tool exits with code 2 and stderr containing "ARCHITECT_OS_RUNTIME_ROOT must be set to an absolute path."
    And the delivery adapter called no launcher

    Examples:
      | command                           | root     |
      | openai-delivery                   | missing  |
      | openai-delivery                   | relative |
      | openai-delivery --resume-reviewed | missing  |
      | openai-delivery --resume-reviewed | relative |
      | run-step                          | missing  |
      | run-step                          | relative |

  Scenario Outline: An incomplete OpenAI handoff stops before the next host command
    Then the OpenAI handoff refuses "<fault>" after <calls> calls with exit <status> and "<reason>"

    Examples:
      | fault                | calls | status | reason                            |
      | absent session       | 0     | 2      | SPEC_SESSION_INVALID              |
      | invalid session      | 0     | 2      | SPEC_SESSION_INVALID              |
      | planning failed      | 1     | 7      |                                   |
      | null decision        | 1     | 2      | PLAN_NOT_APPROVED                 |
      | no approval          | 1     | 2      | PLAN_NOT_APPROVED                 |
      | non-text step        | 1     | 2      | PLAN_NOT_APPROVED                 |
      | invalid step         | 1     | 2      | PLAN_NOT_APPROVED                 |
      | relative define      | 1     | 2      | Reviewed source must be absolute. |
      | relative plan        | 1     | 2      | Reviewed source must be absolute. |
      | relative policy      | 1     | 2      | Reviewed source must be absolute. |
      | publication failed   | 2     | 7      | PLAN_NOT_APPROVED                 |
      | null materialization | 2     | 2      | PLAN_PUBLISH_REFUSED              |
      | unpublished inputs   | 2     | 2      | PLAN_PUBLISH_REFUSED              |
      | another folder       | 2     | 2      | PLAN_PUBLISH_REFUSED              |
      | admission failed     | 3     | 7      | PLAN_NOT_APPROVED                 |
      | null receipt         | 3     | 2      | ADMIT_RECEIPT_MISSING             |
      | unissued receipt     | 3     | 2      | ADMIT_RECEIPT_MISSING             |
      | another step         | 3     | 2      | ADMIT_RECEIPT_MISSING             |
      | non-text receipt     | 3     | 2      | ADMIT_RECEIPT_MISSING             |
      | relative receipt     | 3     | 2      | ADMIT_RECEIPT_MISSING             |

  Scenario: the installed command advertises the grounded route
    Then the delivery adapter includes plan-grounded in its usage

  Scenario: a private OpenAI request selects the reviewed Spec and delegates every planning and execution role
    Given a stubbed Architect OS deliver workspace
    When the operator requests the OpenAI subscription with a private preset
    Then the deliver tool exits with code 0
    And the launcher receives the exact OpenAI account, preset, intent and current producer pin
    And the generated policy JSON uses build model "gpt-6.3-astra" and review model "gpt-6.2-sol"

  Scenario Outline: a provider or grounding choice cannot be ignored or replaced
    Given a stubbed Architect OS deliver workspace
    When the delivery adapter takes "<command>" with options "<options>"
    Then the deliver tool exits with code 2 and stderr containing "<reason>"
    And the delivery adapter called no launcher
    And no planning inputs were published by the delivery adapter

    Examples:
      | command       | options                                                                               | reason                                        |
      | request       | --provider openai --feature Widget                                                    | OPENAI_INTENT_REQUIRED                        |
      | request       | --provider openai --intent /private/intent                                            | OPENAI_SUBSCRIPTION_REQUIRED                  |
      | request       | --provider openai --intent /private/intent --account operator                         | OPENAI_SUBSCRIPTION_REQUIRED                  |
      | request       | --provider openai --intent /private/intent --account openai-subscription              | OpenAI model preset path must be absolute.    |
      | request       | --provider openai --intent /intent --account openai-subscription --model-preset local | OpenAI model preset path must be absolute.    |
      | request       | --provider google --feature Widget                                                    | FEATURE_PROVIDER_UNAVAILABLE                  |
      | request       | --provider openai --provider anthropic --feature Widget                               | duplicate option: --provider                  |
      | request       | --provider anthropic --provider anthropic --feature Widget                            | duplicate option: --provider                  |
      | request       | --prd-context bug --prd-context feature --feature Widget                              | duplicate option: --prd-context               |
      | request       | --draft --feature Widget                                                              | unexpected option for request: --draft        |
      | request       | --feature Widget --quota 0                                                            | --quota must be a positive integer.           |
      | request       | --feature Widget --build-limit none                                                   | --build-limit must be a positive integer.     |
      | request       | --feature Widget --review-limit 1.5                                                   | --review-limit must be a positive integer.    |
      | plan-start    | --codebase /codebase                                                                  | unexpected option for plan-start: --codebase  |
      | plan-resume   | --provider openai                                                                     | unexpected option for plan-resume: --provider |
      | plan-grounded | --resume-reviewed                                                                     | unexpected option for plan-grounded: --resume-reviewed |
      | openai-delivery | --resume-reviewed --resume-reviewed                                                 | duplicate option: --resume-reviewed |
      | openai-delivery | --resume-reviewed false                                                             | unexpected positional argument: false |
      | plan-grounded | --codebase /codebase --policy /policy --answer /answer                                | unexpected option for plan-grounded: --answer |
      | plan-grounded | --codebase relative                                                                   | Codebase binary path must be absolute.        |
      | plan-grounded | --codebase /one --codebase /two                                                       | duplicate option: --codebase                  |
      | plan-grounded | --codebase /codebase                                                                  | Policy file path must be absolute.            |
      | plan-grounded | --codebase /codebase --policy                                                         | missing value for --policy                    |
      | plan-grounded | --codebase /codebase --policy relative                                                | Policy file path must be absolute.            |
      | plan-grounded | --codebase /codebase --policy /one --policy /two                                      | duplicate option: --policy                    |
      | plan-grounded | --codebase /codebase --policy /one /two                                               | unexpected positional argument: /two          |

  Scenario Outline: draft publication must be explicit and unambiguous
    Given a stubbed Architect OS deliver workspace
    When the delivery adapter takes "deliver" with options "<options>"
    Then the deliver tool exits with code 2 and stderr containing "<reason>"
    And the delivery adapter called no launcher

    Examples:
      | options            | reason                                    |
      | --draft true       | unexpected positional argument: true      |
      | --draft false      | unexpected positional argument: false     |
      | --draft --draft    | duplicate option: --draft                 |
      | --draft --until ci | --draft cannot be combined with --until.  |
      | --until ci --draft | --draft cannot be combined with --until.  |
      | --draFt true       | unexpected option for deliver: --draFt    |
      | --provider openai  | unexpected option for deliver: --provider |

  # source: packages/contracts/src/steps.ts, `StepNameSchema`
  Scenario Outline: a name that no Step can have is refused before the launcher is asked: <command> <name>
    Given a stubbed Architect OS deliver workspace
    When the delivery adapter takes "<command>" for the Step "<name>"
    Then the deliver tool exits with code 2 and stderr containing "Step name must match ^[a-z][a-z0-9-]*$."
    And the delivery adapter called no launcher

    Examples:
      | command | name        |
      | request | 1-widget    |
      | request | add-widget/ |
      | request |             |
      | deliver | 1-widget    |
      | deliver | add-widget/ |
      | deliver |             |

  Scenario: delivering a draft passes an explicit --draft to the trusted launcher
    Given a stubbed Architect OS deliver workspace
    When the delivery adapter takes "deliver" with options "--draft"
    Then the deliver tool exits with code 0
    And the host receives a single draft delivery for the selected step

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
    And the generated policy JSON uses build model "claude-sonnet-5-6" and review model "claude-opus-5-6"

  Scenario: explicit operator settings reach the sole host feature preparation entry
    Given a stubbed Architect OS deliver workspace
    When the operator supplies explicit feature preparation settings
    Then the deliver tool exits with code 0
    And the launcher receives the exact feature, policy settings, and preset path

  Scenario: an explicitly selected legacy Spec revision still resolves to its original digest
    Given a stubbed Architect OS deliver workspace
    When the operator passes "request" the Spec pins "--spec-revision 2ef5006e3575d58d1e522b448583ac000561327d"
    Then the deliver tool exits with code 0
    And the generated request JSON matches the default Anthropic planning models and pinned bundle SHA-256
    And the generated policy JSON uses build model "claude-sonnet-5-6" and review model "claude-opus-5-6"

  Scenario Outline: a Spec revision cannot be inferred, combined or selected again after request
    Given a stubbed Architect OS deliver workspace
    When the operator passes "<operation>" the Spec pins "<pins>"
    Then the deliver tool exits with code 2 and stderr containing "<reason>"
    And the delivery adapter called no launcher
    And no planning inputs were published by the delivery adapter

    Examples:
      | operation   | pins                                                                            | reason                |
      | request     | --spec-revision main                                                            | SPEC_REVISION_UNKNOWN |
      | request     | --spec-revision 2ef5006e                                                        | SPEC_REVISION_UNKNOWN |
      | request     | --spec-revision 2ef5006e3575d58d1e522b448583ac000561327c                        | SPEC_REVISION_UNKNOWN |
      | request     | --bundle-sha256 manual --spec-revision 2ef5006e3575d58d1e522b448583ac000561327d | SPEC_PIN_CONFLICT     |
      | request     | --spec-revision 2ef5006e3575d58d1e522b448583ac000561327d --bundle-sha256 manual | SPEC_PIN_CONFLICT     |
      | request     | --spec-revision main --spec-revision 2ef5006e3575d58d1e522b448583ac000561327d   | SPEC_PIN_CONFLICT     |
      | request     | --bundle-sha256 manual --bundle-sha256 manual                                   | SPEC_PIN_CONFLICT     |
      | plan-start  | --spec-revision 2ef5006e3575d58d1e522b448583ac000561327d                        | SPEC_PIN_REQUEST_ONLY |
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
    When architect-os-deliver runs "request" with an incomplete model preset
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
