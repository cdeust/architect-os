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

  Scenario Outline: text a model wrote is quoted as written, in an indented code block: <case>
    Given the Plan fixture "clsx-set"
    When its first requirement reads "<text>"
    And the host lays out its documents
    Then spec.md quotes the requirement line for line in an indented code block, and holds no heading, link or tag of its own

    Examples:
      | case                                   | text                                         |
      | Markdown of every kind                 | # Fake heading \| [a link](http://e.test) <b> |
      | a run of two backticks                 | a ``span`` inside                            |
      | a run of three backticks               | a ```fence``` inside                         |
      | a line of tildes and a fence           | a line\n~~~\n`````text                       |
      | a blank line and leading spaces        | first\n\n    indented                        |
      | a blank line first and last            | \n\nfirst\n\n                                |
      | a line of spaces only                  | first\n   \nlast                             |

  Scenario: the glossary defines the words the page says, never a word only a quoted text or a value says
    Given the Plan fixture "clsx-set"
    When its first requirement reads "A Scout, its Effort, the Host and the Exact settings"
    And its step is named "build-scout"
    And the host lays out its documents
    Then the glossary of spec.md defines "Requirement, Acceptance criteria, Work item, Story points, Check, Review, Fingerprint, Planning run" and no other word

  Scenario: text a model wrote reaches GitHub as the same text: no link, image, emoji, mention, issue reference or formula
    GitHub reads links, mentions, references to the issues of any repository, emoji and formulas in the text of a
    page, and none of them in an indented code block or a code span. The renders are GitHub's own, captured with gh api
    markdown in mode gfm, once alone and once in the context of a repository, and committed beside the Markdown they
    were given: a change of the layout changes the Markdown, which then no longer matches the renders.

    Given the Plan fixture "clsx-set"
    When its goal, its first requirement and the command of its first check read the lines of "hostile.txt"
    And the host lays out its documents
    Then its "plan.md" is the reference render "hostile.plan.md"
    And the GitHub renders "hostile.plan.gfm.html" and "hostile.plan.context.html" hold no link, image, emoji, mention, issue reference or formula
    And each of them quotes the lines of "hostile.txt" as written, in the goal, the requirement and the command

  Scenario: a goal that forges the end of its block, a review and a note to the operator stays in its block on the terminal
    On the terminal of plan approve, a fence would only be a line of backticks: a goal that writes a longer one, then
    a heading of the host, could pass for the end of its block and for a review of the plan. A text a model wrote is
    shown in an indented code block of CommonMark: each of its lines four spaces in, after an empty line.
    Given the Plan fixture "clsx-set"
    When its goal forges the end of its block, an independent review of the plan and a note to the operator
    And plan summary prints its plan.md
    Then every line of its goal is printed four spaces in, after an empty line, and every other line is the one printed for the same Plan whose goal is one sentence

  Scenario: no text a model writes moves a line of the host, and no line of the host is a code block
    Given the Plan fixture "clsx-set"
    Then for the lines of "hostile.txt", the edge cases and 200 generated texts in the goal, the check, a requirement, a criterion and a risk, every line of plan.md and spec.md a model wrote is four spaces in, after an empty line, and every other line is the host's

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
        - `provider` (host default): `anthropic`
      - `scouts` (host default): none
      - `checks` (host default): none
      - `reviews` (host default): none
      - `parallel` (host default): 2
      """

  Scenario: a provider the policy file names is the file's, and one it leaves out is the host's
    Step gives a build or a review that names no provider the host's, `anthropic` (`DEFAULT_SESSION_PROVIDER`): the
    page shows it, marked as the host's, and a provider the file names unmarked.
    Given the Plan fixture "clsx-set"
    When its policy names the provider of the build and of its first review, and not of its second
    And the host lays out its documents
    Then the exact settings of plan.md are:
      """
      - `build`:
        - `model`: `claude-sonnet-5-5`
        - `effort`: `medium`
        - `limitSeconds`: 1200
        - `provider`: `anthropic`
      - `scouts` (host default): none
      - `checks` (host default): none
      - `reviews`:
        - item 1:
          - `model`: `claude-opus-5-5`
          - `effort`: `high`
          - `limitSeconds`: 900
          - `name`: `conformance`
          - `provider`: `anthropic`
        - item 2:
          - `model`: `claude-opus-5-5`
          - `effort`: `high`
          - `limitSeconds`: 900
          - `name`: `security`
          - `provider` (host default): `anthropic`
      - `parallel` (host default): 2
      """

  Scenario: a build the policy file gives to another provider is shown with that provider, and nothing of it as the host's
    Given the Plan fixture "clsx-set"
    When its policy gives the build to the provider "openai" with the model "gpt-6.2-astra"
    And the host lays out its documents
    Then plan.md holds the line "The change is written by the model `gpt-6.2-astra` of `openai`, with `medium` effort, for at most 20 minutes."
    And the exact settings of plan.md are:
      """
      - `build`:
        - `model`: `gpt-6.2-astra`
        - `effort`: `medium`
        - `limitSeconds`: 1200
        - `provider`: `openai`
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
    And plan.md holds the line "- `scope`: the model `claude-haiku-4-5`, with `low` effort, for at most 1 minute."
    And plan.md says the review of the receipt covers only "the requirements, criteria and work items" and "the goal, how it will be checked, the files and the risks"

  Scenario Outline: each code the host shows stands for one character it coded, never for one a text typed: <case>
    A character a person cannot see is shown as its code, `{bs}u{…}`. A text may type the same six characters: a
    backslash it holds before `u{` is coded in turn, `{bs}u{5c}`, so a page reads back to one text only (journal,
    §287). Here `{bs}` is a backslash and `{zwsp}` a zero-width space, in the text and in what is shown.
    Then the text "<text>" is shown as "<shown>" in a code span and in a block

    Examples:
      | case                                 | text                | shown                   |
      | a zero-width space                   | a{zwsp}b            | a{bs}u{200b}b           |
      | a code the text typed                | a{bs}u{200b}b       | a{bs}u{5c}u{200b}b      |
      | a backslash before a coded character | {bs}{zwsp}          | {bs}{bs}u{200b}         |
      | two backslashes before a typed code  | {bs}{bs}u{2e}       | {bs}{bs}u{5c}u{2e}      |
      | a backslash before another letter    | C:{bs}users{bs}u    | C:{bs}users{bs}u        |

  Scenario Outline: a duration is said in words: <seconds> seconds
    Then a duration of <seconds> seconds is said "<words>"

    Examples:
      | seconds | words              |
      | 0       | less than a second |
      | 1       | 1 second           |
      | 59      | 59 seconds         |
      | 60      | 1 minute           |
      | 150     | 150 seconds        |
      | 180     | 3 minutes          |

  Scenario: a value no contract lets through is still laid out as data: an empty value, a pipe in a table cell
    No reader lets an empty value or a pipe into a label; the layout does not rely on it. An empty value is said in
    words, outside any code span, and a pipe in a cell is escaped, which GitHub renders as the pipe inside its cell.
    Then an empty value is laid out as "(empty)"
    And a work item labelled "TICKET-001|x" is the table "cell.md", which GitHub renders in "cell.gfm.html" as one row of four cells, the first "TICKET-001|x"

  Rule: each rule of the layout holds on its own, function by function

    Scenario Outline: the value "<value>" is the code span "<span>"
      Then the value "<value>" is the code span "<span>"

      Examples:
        | value | span        |
        | a     | `a`         |
        | `a    | `` `a ``    |
        | a`    | `` a` ``    |
        | a ``b | ```a ``b``` |

    Scenario Outline: the command <argv> is shown as "<shown>"
      Here `{bs}` is a backslash.

      Then the command <argv> is shown as "<shown>"

      Examples:
        | argv                | shown                  |
        | ["npm","run","x"]   | `npm run x`            |
        | ["echo","a b"]      | `echo 'a b'`           |
        | ["echo","it's"]     | `echo 'it'{bs}''s'`    |

    Scenario Outline: the words of the host on the lines <lines> are <words>
      A code span is not the host's words, whatever it holds; the lines stay apart.

      Then the words of the host on the lines '<lines>' are '<words>'

      Examples:
        | lines                | words         |
        | ["x `a b` y"]        | "x  y"        |
        | ["x ``a ` b`` y"]    | "x  y"        |
        | ["a","b"]            | "a\\nb"       |

    Scenario Outline: the line "<line>" is <whose>, read from the bytes of a page
      A text a session wrote stands four spaces in at least, and the host writes none of its own lines there; an empty
      line holds no word.

      Then the line "<line>" is read as <whose>

      Examples:
        | line            | whose                    |
        | {sp4}fixes #1   | a line a session wrote   |
        | {sp4}{sp4}a     | a line a session wrote   |
        | {sp3}fix        | a line of the host       |
        | {sp2}Its reason: | a line of the host      |
        | - `fix`: passed | a line of the host       |
        |                 | a line of the host       |

    Scenario Outline: the values <values> are said "<words>"
      Then the values '<values>' are said "<words>"

      Examples:
        | values        | words               |
        | []            |                     |
        | ["a"]         | `a`                 |
        | ["a","b"]     | `a` and `b`         |
        | ["a","b","c"] | `a`, `b` and `c`    |

    Scenario Outline: a page whose host lines are <lines> defines <terms>
      A term is said as whole words, alone or in the plural, whatever stands between its words; a code span says none.

      Then a page whose host lines are '<lines>' defines "<terms>"

      Examples:
        | lines                      | terms              |
        | ["the build ends"]         | Build              |
        | ["two builds"]             | Build              |
        | ["the rebuild ends"]       | nothing            |
        | ["the builder"]            | nothing            |
        | ["a **work** item"]        | Work item          |
        | ["the build","check"]      | Build, Check       |
        | ["a `build check` value"]  | nothing            |
        | ["nothing here"]           | nothing            |

    Scenario Outline: the setting <value> is laid out as <lines>
      A list of strings is one command line; any other list is a nested list, item by item.

      Then the setting '<value>' is laid out as '<lines>'

      Examples:
        | value              | lines                                                  |
        | {"cmd":["npm","x"]} | ["- `cmd`: `npm x`"]                                  |
        | {"cmd":["npm",1]}   | ["- `cmd`:","  - item 1: `npm`","  - item 2: 1"]      |
        | {"cmd":[]}          | ["- `cmd`: none"]                                     |
        | {"strict":true}    | ["- `strict`: true"]                                   |
        | {"strict":false}   | ["- `strict`: false"]                                  |
        | {"none":null}      | ["- `none`: null"]                                     |

  Scenario: only the layout of the contracts makes words of the host out of a text
    The type of the words of the host (`Said`) keeps a value out of them: a value enters a line of the host only in a
    code span or a quoted block (`Quoted`, which `textBlock` alone makes), and a free text does not compile there. The
    type checker of TypeScript reads every production source of the components and finds no way around the types
    outside the three files of the contracts that make them: no conversion to a type that carries `Said`, `Quoted` or
    `PageLine`, and none where one is expected (a value between the parts of a template of `say` is one); no value
    typed `any` or `unknown`, or a list or a union that holds one, where one is expected; in a source that
    lays out a page, no conversion to `any` or `never`; no `say`, by any name or namespace, used otherwise than as the
    tag of a template; no `worded`. It reads types, so it sees what a pattern over the text missed (an alias, a namespace, `any` from JSON).

    This check is a guard of maintenance, not the boundary: it keeps an honest change from writing a free text among the
    words of the host. TypeScript does not hold a brand against code that goes around it on purpose, and a list of ways
    around it always misses one more. It does not see a generic function that converts in its body, a type predicate
    or an assertion function that says a text is `Said`, an overload that declares `Said` and returns any text, a
    value converted to `never` in a module that lays out no page and used in one that does, or a way that crosses no
    type at all, such as a value the host prints without a page. The boundary is where the text leaves the host:
    Deliver makes inert every word that ends an issue in the whole title and body it sends to GitHub
    (`tools/deliver/features/body.feature`), whatever wrote them.

    Then the check of the words of the host finds nothing in the production sources, but in "packages/contracts/src/forms.ts, packages/contracts/src/markdown.ts, packages/contracts/src/said.ts"

  Scenario Outline: a source that goes around the types of the words of the host on purpose is not seen: <way>
    The limits of the guard, written down: each source compiles and goes around the types, and the check finds
    nothing in it. The boundary at the exit of Deliver holds what these let through.

    Then the check of the words of the host finds nothing in the sources "<sources>"

    Examples:
      | way                                                         | sources                                          |
      | a generic function that converts in its body                | unseen-generic-cast.ts                           |
      | a type predicate that says a text is Said                   | unseen-predicate.ts                              |
      | an assertion function that says a text is Said              | unseen-assertion.ts                              |
      | an overload that declares Said and returns any text         | unseen-overload.ts                               |
      | a value converted to never in a module that lays out no page | unseen-never-source.ts, unseen-never-page.ts     |

  Scenario Outline: a source that goes around the types of the words of the host is refused: <way>
    Then the check of the words of the host refuses the source "<source>"

    Examples:
      | way                                                  | source                     |
      | a value typed any where a line is expected           | any-value.ts               |
      | a line of a page converted from an object            | page-line-cast.ts          |
      | a line converted inside a list                       | page-line-in-list.ts       |
      | a value converted to never                           | never-cast.ts              |
      | say through a namespace, called as a function        | namespace-say.ts           |
      | say under another name, called as a function         | renamed-say.ts             |
      | a value converted in a template of say               | converted-interpolation.ts |
      | worded on a text                                     | worded-text.ts             |
      | a value converted to never in a list                 | never-in-list.ts           |
      | a value typed any in a list                          | any-in-list.ts             |
      | a line converted to a type written out              | structural-line.ts         |
      | a text converted to the brand under no name         | unnamed-brand.ts           |
