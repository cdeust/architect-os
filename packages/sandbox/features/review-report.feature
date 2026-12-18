Feature: the report of a step, once its last review is over (journal, §287)
  The host lays out report.md beside record.json at the end of the pass, without a model, from the record, the step
  file, the departures the build declared and the verdict each review gave, in the words of the Plan form
  (tools/plan/plan-form.json, report). It is what a person reads after review: what was built against the approved
  plan, the proof each review gave for each acceptance criterion, the checks played, who reviewed with which model and
  verdict, the findings left open, what is not proved, and the SHA-256 of each receipt it was laid out from. Every text
  a session wrote is quoted as written in an indented code block of CommonMark (§4.4), as on the pages of the Plan
  (journal, §282). The record binds the SHA-256 of the page, and the delivery opens its pull request with it.

  Rule: the page says what the step did, in the words of the form

    Scenario: a step that passed, reviewed twice, with a departure, two work items and a check
      Given the report source "passed"
      When the host lays out its report
      Then the report is the reference render "passed.report.md"
      And the host receives each verdict the page shows, against the worktree its lines cite

    Scenario: a step refused by a finding that blocks, a verdict the host refused and a check that failed
      Given the report source "refused"
      When the host lays out its report
      Then the report is the reference render "refused.report.md"
      And the host receives each verdict the page shows, against the worktree its lines cite

    Scenario: a step whose plan sets no review, no check and no acceptance criterion says so
      Given the report source "bare"
      When the host lays out its report
      Then the report is the reference render "bare.report.md"
      And the host receives each verdict the page shows, against the worktree its lines cite

  Rule: the page says what the admitted target asks of the delivery, from its fields, and promises nothing else

    Scenario Outline: a target that asks for <case>
      Given the report source "bare", whose admitted target asks the delivery for '<demands>'
      When the host lays out its report
      Then the report holds the line "- The target description admitted for this step asks the delivery for <asked>"
      And the report holds the line "- The delivery applies the description it reads when it runs, and its part of the pull request says what it required."
      And the report does not say "mutation"

      Examples:
        | case                     | demands                                                       | asked |
        | nothing                  | {"gate":"none","ci":"none"}                                   | no gate of the host, and for no continuous integration. |
        | a gate alone             | {"gate":"declared","ci":"none"}                               | a gate of the host, green for the delivered commit, and for no continuous integration. This page, laid out before the delivery, holds none of its results. |
        | one job of a workflow    | {"gate":"none","ci":{"workflow":"ci","jobs":["test"]}}        | no gate of the host, and for the jobs `test` of the workflow `ci` of continuous integration, green for the delivered commit before the work branch is pushed. This page, laid out before the delivery, holds none of its results. |
        | a gate and two jobs      | {"gate":"declared","ci":{"workflow":"ci","jobs":["a","b"]}}   | a gate of the host, green for the delivered commit, and for the jobs `a` and `b` of the workflow `ci` of continuous integration, green for the delivered commit before the work branch is pushed. This page, laid out before the delivery, holds none of its results. |

  Rule: no text a session wrote leaves its block, on the terminal or on GitHub

    Scenario: the lines of the hostile corpus in every text a session wrote reach GitHub as the same text
      The renders are GitHub's own, captured with gh api markdown in mode gfm, once alone and once in the context of a
      repository, and committed beside the Markdown they were given: a change of the layout changes the Markdown, which
      then no longer matches the renders.

      Given the report source "passed", every text its sessions wrote reading the lines of "hostile.txt"
      When the host lays out its report
      Then the report is the reference render "hostile.report.md"
      And the host receives each verdict the page shows, against the worktree its lines cite
      And the GitHub renders of the report "hostile.report.gfm.html" and "hostile.report.context.html" hold no link, image, emoji, mention, issue reference or formula
      And each block of those renders is one text a session wrote, as written, and each such text is one block

    Scenario: no text a session writes moves a line of the host
      Given the report source "passed", every text its sessions wrote reading the lines of "hostile.txt"
      When the host lays out its report
      Then every line of the report a session wrote is empty or four spaces in at least, and each of its blocks follows an empty line of the host
      And the lines of the host are those of the report of the source "passed", in the same order

    Scenario Outline: a value the step gives the host stands in a code span, never in its words: "<argument>"
      Deliver makes inert each word that ends an issue in a value, and only there (`eachValue`): a value the host
      took from the step must stand in a code span, the words of its form outside any.

      Given the report source "passed", whose check "types" runs with the argument "<argument>"
      When the host lays out its report
      Then the report shows the command "npm run typecheck '<argument>'" in a code span
      And the words of the host outside its code spans are those of the report of the source "passed"

      Examples:
        | argument            |
        | fixes #12           |
        | closes owner/repo#3 |
        | RESOLVED: #8        |

    Scenario Outline: the bytes of the page tell each line a session wrote from the lines of the host: <case>
      Deliver holds only the bytes of the page, and makes inert the words that end an issue in the lines a session
      wrote alone (`quotedLine`): the host writes no line of its own four spaces in.

      Given the report source "<source>"<texts>
      When the host lays out its report
      Then the lines its bytes show as quoted are the lines a session wrote, its empty lines apart

      Examples:
        | case                  | source  | texts                                                            |
        | a step that passed    | passed  |                                                                  |
        | a step refused        | refused |                                                                  |
        | a bare step           | bare    |                                                                  |
        | the hostile corpus    | passed  | , every text its sessions wrote reading the lines of "hostile.txt" |

    Scenario: an invisible character a build wrote in a departure is shown by its code
      Given the report source "passed", whose departure leaves the brief item "Keep{rlo} it{zw}{ls}one"
      When the host lays out its report
      Then the report holds the line "      Keep\u{202e} it\u{200b}\u{2028}one"
      And the report holds no character a person cannot read as written, but the line feed

    Scenario Outline: the glossary defines what the host says: <case>
      Given the report source "<source>"
      When the host lays out its report
      Then the glossary of the report defines "<terms>" and no other word

      Examples:
        | case                                 | source | terms                                                                                                        |
        | reviews, a departure and work items  | passed | Acceptance criteria, Work item, Story points, Build, Check, Review, Effort, Host, Verdict, Finding, Departure, Receipt |
        | no review, no check and no criterion | bare   | Acceptance criteria, Build, Check, Review, Effort, Host, Verdict, Finding, Departure, Receipt                |

    Scenario: a word of the glossary that only a session wrote is not defined: it is the data's
      Given the report source "passed", every text its sessions wrote reading "A Scout, a Requirement, a Fingerprint, the Planning run and the Exact settings."
      When the host lays out its report
      Then the glossary of the report defines "Acceptance criteria, Work item, Story points, Build, Check, Review, Effort, Host, Verdict, Finding, Departure, Receipt" and no other word

  Rule: the step publishes the page beside its record, which binds it

    Scenario: a step that passed publishes its report, and the record binds the SHA-256 of the page
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types" and the reviews "quality=claude-opus-5-5"
      And the review session writes the fixture "review-marker.jsonl"
      And the worktree of the step holds the file "src/MARKER-7f3a.ts":
        """
        // The file the review fixture cites.
        export const marker = 1;
        // MARKER-7f3a quote
        """
      When I run the step with the arguments "<folder>"
      Then the published files are exactly "brief.md record.json report.md step.json"
      And every input hash of the published record is the sha256 of the published file beside it
      And the published file "report.md" contains "# Report: `demo`"
      And the published record binds the Plan form of the launcher among its files, by the SHA-256 of its text
      And the published report holds the line "- `tools/plan/plan-form.json`, the words of this page, in the launcher: " and the SHA-256 of the Plan form

    Scenario: a target description that is no longer the admitted one refuses the step before any session
      Given a step folder
      And the step folder holds a step.json with a build and "a review"
      And the target description of the admission has changed since
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: STEP_REPORT_TARGET"
      And no session was started

    Scenario: a Plan form the step cannot read refuses it before any session
      Given a step folder
      And the step folder holds a step.json with a build and "a review"
      And the Plan form of the launcher is refused
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: STEP_FORM_INVALID: tools/plan/plan-form.json"
      And no session was started
