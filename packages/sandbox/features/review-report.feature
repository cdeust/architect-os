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

    Scenario: a step refused by a finding that blocks, a verdict the host refused and a check that failed
      Given the report source "refused"
      When the host lays out its report
      Then the report is the reference render "refused.report.md"

    Scenario: a step whose plan sets no review, no check and no acceptance criterion says so
      Given the report source "bare"
      When the host lays out its report
      Then the report is the reference render "bare.report.md"

  Rule: no text a session wrote leaves its block, on the terminal or on GitHub

    Scenario: the lines of the hostile corpus in every text a session wrote reach GitHub as the same text
      The renders are GitHub's own, captured with gh api markdown in mode gfm, once alone and once in the context of a
      repository, and committed beside the Markdown they were given: a change of the layout changes the Markdown, which
      then no longer matches the renders.

      Given the report source "passed", every text its sessions wrote reading the lines of "hostile.txt"
      When the host lays out its report
      Then the report is the reference render "hostile.report.md"
      And the GitHub renders of the report "hostile.report.gfm.html" and "hostile.report.context.html" hold no link, image, emoji, mention, issue reference or formula
      And each block of those renders is one text a session wrote, as written, and each such text is one block

    Scenario: no text a session writes moves a line of the host
      Given the report source "passed", every text its sessions wrote reading the lines of "hostile.txt"
      When the host lays out its report
      Then every line of the report a session wrote is empty or four spaces in at least, and each of its blocks follows an empty line of the host
      And the lines of the host are those of the report of the source "passed", in the same order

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
      When I run the step with the arguments "<folder>"
      Then the published files are exactly "brief.md record.json report.md step.json"
      And every input hash of the published record is the sha256 of the published file beside it
      And the published file "report.md" contains "# Report: `demo`"

    Scenario: a Plan form the step cannot read refuses it before any session
      Given a step folder
      And the step folder holds a step.json with a build and "a review"
      And the Plan form of the launcher is refused
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: STEP_FORM_INVALID: tools/plan/plan-form.json"
      And no session was started
