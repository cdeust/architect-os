Feature: The specification and the plan a person reads, laid out by the host from the validated contract

  The host lays out spec.md from the Define and plan.md from the whole Plan, in the words of the Plan form, without a
  model (journal, §282). spec.md is a file of the bundle, so the manifest binds it; plan.md shows the digest of that
  manifest and the approval binds its own bytes. A document is checked by laying it out again from its contract and
  comparing the bytes, never by reading a fingerprint out of it.

  Scenario: the documents of a small change to clsx are the reference renders
    Given the Plan fixture "clsx-set"
    When the host lays out its documents
    Then its "plan.md" is the reference render "clsx-set.plan.md"
    And its "spec.md" is the reference render "clsx-set.spec.md"

  Scenario: each document shows the fingerprint of the contract it was laid out from, and the approval binds both
    Given the Plan fixture "clsx-set"
    When the host lays out its documents
    Then spec.md shows the digest of the Define source, and the manifest binds the digest of spec.md
    And plan.md shows the digest of the manifest, and the approval of plan.md binds both digests

  Scenario Outline: a plan.md that is not the one laid out from its contract is not approved: <fault>
    Given the Plan fixture "clsx-set"
    When the host lays out its documents
    And its plan.md is replaced by <fault>
    Then the approval recorded for that plan.md does not approve the Plan

    Examples:
      | fault                                 |
      | the Markdown with one word changed    |
      | the Markdown without its fingerprint  |
      | the Markdown of another contract      |

  Scenario Outline: text a model wrote is quoted as written, in a block no line of it can close: <case>
    Given the Plan fixture "clsx-set"
    When its first requirement reads "<text>"
    And the host lays out its documents
    Then spec.md quotes the requirement line for line in a block fenced by <fence> backticks, and holds no heading, link or tag of its own

    Examples:
      | case                                   | text                                         | fence |
      | Markdown of every kind                 | # Fake heading \| [a link](http://e.test) <b> | 3     |
      | a run of two backticks                 | a ``span`` inside                            | 3     |
      | a run of three backticks               | a ```fence``` inside                         | 4     |
      | a line of tildes and a longer fence    | a line\n~~~\n`````text                       | 6     |
      | a blank line and leading spaces        | first\n\n    indented                        | 3     |

  Scenario: the glossary defines the words the page says, never a word only a quoted text or a value says
    Given the Plan fixture "clsx-set"
    When its first requirement reads "A Scout, its Effort, the Host and the Exact settings"
    And its step is named "build-scout"
    And the host lays out its documents
    Then the glossary of spec.md defines "Requirement, Acceptance criteria, Work item, Story points, Check, Review, Fingerprint, Planning run" and no other word

  Scenario: text a model wrote reaches GitHub as the same text: no link, image, emoji, mention, issue reference or formula
    GitHub reads links, mentions, references to the issues of any repository, emoji and formulas in the text of a
    page, and none of them in a fenced code block or a code span. The renders are GitHub's own, captured with gh api
    markdown in mode gfm, once alone and once in the context of a repository, and committed beside the Markdown they
    were given: a change of the layout changes the Markdown, which then no longer matches the renders.

    Given the Plan fixture "clsx-set"
    When its goal, its first requirement and the command of its first check read the lines of "hostile.txt"
    And the host lays out its documents
    Then its "plan.md" is the reference render "hostile.plan.md"
    And the GitHub renders "hostile.plan.gfm.html" and "hostile.plan.context.html" hold no link, image, emoji, mention, issue reference or formula
    And each of them quotes the lines of "hostile.txt" as written, in the goal, the requirement and the command

  Scenario Outline: the page says who drafted the texts the receipt binds and who reviewed them, from the receipt alone: <case>
    Given the Plan fixture "<fixture>"
    When <change>
    And the host lays out its documents
    Then plan.md says "<plan>"
    And spec.md says "<spec>"

    Examples:
      | case                        | fixture  | change                                                                         | plan                                                                                                                                                                                                                                         | spec                                                                                                                                                                   |
      | one drafter, one reviewer   | clsx-set | nothing changes                                                                | The requirements, criteria and work items, the goal, how it will be checked, the files and the risks on this page were drafted by the model `anthropic claude-sonnet-5-5` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted. | The requirements, criteria and work items on this page were drafted by the model `anthropic claude-sonnet-5-5` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted. |
      | two drafters, two reviewers | clsx-set | the plan was drafted by "openai gpt-5-2" and reviewed by "google gemini-3-pro" | The requirements, criteria and work items, the goal, how it will be checked, the files and the risks on this page were drafted by the models `anthropic claude-sonnet-5-5` and `openai gpt-5-2` and reviewed by the models `anthropic claude-opus-5-5` and `google gemini-3-pro`; no model reviewed a text it drafted. | The requirements, criteria and work items on this page were drafted by the model `anthropic claude-sonnet-5-5` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted. |
      | no receipt                  | clsx-set | its first requirement reads "unchanged"                                        | Who drafted the requirements, criteria and work items, the goal, how it will be checked, the files and the risks on this page is not recorded, and no review of them is recorded.                                                           | Who drafted the requirements, criteria and work items on this page is not recorded, and no review of them is recorded.                                                 |

  Scenario: what the policy file does not set is shown as the host's default, never as the operator's
    The host fills what a policy leaves out (`parseStepPolicy`: no scout, no check, no review, two sessions at a time).
    The page says which values the file set and which the host chose; the policy of the demonstration sets only these.
    Given the Plan fixture "clsx-set"
    When its policy sets only the build
    And the host lays out its documents
    Then plan.md says "The questions for the scouts and the settings of how the work is carried out, the skills of the target apart, come from the operator's policy file, or the host's defaults where the file sets nothing; no review receipt binds them."
    And the exact settings of plan.md are:
      """
      - `build`:
        - `model`: `claude-sonnet-5-5`
        - `effort`: `medium`
        - `limitSeconds`: 1200
      - `scouts` (host default): none
      - `checks` (host default): none
      - `reviews` (host default): none
      - `parallel` (host default): 2
      """

  Scenario: the skills of the target a reviewed Plan binds are said bound by its review, never set apart with the policy
    Spec's receipt binds the skills of the target with the proposal (`policy_skills` in `plan_sha256`); the policy file
    and its scout questions it does not bind. The page says what the host knows of each, and nothing more.
    Given the Plan fixture "clsx-set"
    When the plan's review bound the skills "release-notes" and "testing" of the target at its commit
    And the host lays out its documents
    Then plan.md says "The questions for the scouts and the settings of how the work is carried out, the skills of the target apart, come from the operator's policy file, or the host's defaults where the file sets nothing; no review receipt binds them."
    And plan.md holds the line "- The skills of the target listed under `policy_skills` in the exact settings, at the commit shown there, are bound by the receipt of that review of the plan."
    And plan.md lists the skills "release-notes" and "testing" under `policy_skills` in the exact settings

  Scenario: a scout question, which no receipt binds, is the operator's, never the reviewed models'
    The receipt binds the Define and the proposal, never the policy: the policy and its scout questions are the
    operator's, and the page says so in the words of the form.
    Given the Plan fixture "clsx-set"
    When its policy asks the scout "scope" "Which files hold the parser?"
    And the host lays out its documents
    Then plan.md says "The questions for the scouts and the settings of how the work is carried out, the skills of the target apart, come from the operator's policy file, or the host's defaults where the file sets nothing; no review receipt binds them."
    And plan.md says the review of the receipt covers only "the requirements, criteria and work items" and "the goal, how it will be checked, the files and the risks"

  Scenario: a value no contract lets through is still laid out as data: an empty value, a pipe in a table cell
    No reader lets an empty value or a pipe into a label; the layout does not rely on it. An empty value is said in
    words, outside any code span, and a pipe in a cell is escaped, which GitHub renders as the pipe inside its cell.
    Then an empty value is laid out as "(empty)"
    And a work item labelled "TICKET-001|x" is the table "cell.md", which GitHub renders in "cell.gfm.html" as one row of four cells, the first "TICKET-001|x"
