Feature: the gates of a planning run against the pinned Spec bundle (journal §333)
  The host plays the real bundle of Spec at the reviewed pin, built by the procedure of docs/define.md (Pin the Spec
  producer), over its real stdio transport, with the real entry of `npm run plan:spec` (`runPlanSpec`) and the real
  gate adapter of the work branch (`planningStageGate`). Only the model turns are canned: no model is called, and no
  key is read. The operator's terminal is a scripted one, a terminal on both ends, that types each line once the host
  has asked. It is a command of the owner, outside the gate and `npm test`, as the live profile is: the bundle is not
  in this tree. Without the root, or with other bytes, the scenarios fail; they never skip.

      ARCHITECT_OS_SPEC_ROOT=<staged root> ./aos -- npm run plan:pinned

  Background:
    Given the staged Spec root of ARCHITECT_OS_SPEC_ROOT, whose server has the SHA-256 "a1bba0d0ed4d35920c36fe223f9f75624a79bbc2e4e5fd8eeccf6bfe41eb20ee"
    And a new repository whose worktree is on the work branch "step/heading"

  Scenario: the operator accepts the intent, answers each question and accepts the specification at the terminal
    When the operator starts plan:spec for "Render the heading of the page in bold." from that worktree, typing at each prompt:
      | line   | prompt                                   |
      | accept | the intent shown, as Define will read it |
      | 2      | the kind of document: feature            |
      | 1      | question 1: the h1 element               |
      | 1      | question 2: the h1 element               |
      | 1      | question 3: the h1 element               |
      | 1      | question 4: the h1 element               |
      | 1      | proceed to the draft                     |
      | accept | the specification shown                  |
    Then the pinned run exits with 0 and prints the "reviewed" outcome
    And the terminal showed the specification before asking "Type accept to have the Plan drafted from this specification, or any other word to stop the planning: "
    And Spec was answered "accept" to its question "define_acceptance"
    And the work branch holds after its base the commits "Accept the intent of the step heading", "Accept the specification of the step heading"
    And each commit of a gate has its receipt in the host authority, with the digest of the file it commits
    And the journal keeps the answer "accept" with the digest of the Define read during the pause, which define.json and the reviewed Plan carry, and that of the specification committed
    And the standard error ends with the cost of 15 answers

  Scenario: any other word at the gate of the specification stops the run, and nothing of it is committed
    When the operator starts plan:spec for "Render the heading of the page in bold." from that worktree, typing at each prompt:
      | line   | prompt                                   |
      | accept | the intent shown, as Define will read it |
      | 2      | the kind of document: feature            |
      | 1      | question 1: the h1 element               |
      | 1      | question 2: the h1 element               |
      | 1      | question 3: the h1 element               |
      | 1      | question 4: the h1 element               |
      | 1      | proceed to the draft                     |
      | no     | the specification shown                  |
    Then the pinned run exits with 1 and prints the "failed" outcome "define_declined"
    And Spec was answered "stop" to its question "define_acceptance"
    And the work branch holds after its base the commits "Accept the intent of the step heading"
    And each commit of a gate has its receipt in the host authority, with the digest of the file it commits
    And the standard error ends with the cost of 13 answers

  Scenario: an input closed at a question of Spec, then a resume without a terminal, each refuse by name and answer nothing
    When the operator starts plan:spec for "Render the heading of the page in bold." from that worktree, typing at each prompt, then closes the input at the next:
      | line   | prompt                                   |
      | accept | the intent shown, as Define will read it |
      | 2      | the kind of document: feature            |
    Then the start refuses with "SPEC_ANSWER_UNREAD" and exit 2
    When the operator resumes that session with no terminal
    Then the resume refuses with "SPEC_ANSWER_TERMINAL_REQUIRED" and exit 2, and the journal of the session is as the start left it

  Scenario: an input closed at the gate of the specification, then a resume without a terminal, each refuse by name and answer nothing
    When the operator starts plan:spec for "Render the heading of the page in bold." from that worktree, typing at each prompt, then closes the input at the next:
      | line   | prompt                                   |
      | accept | the intent shown, as Define will read it |
      | 2      | the kind of document: feature            |
      | 1      | question 1: the h1 element               |
      | 1      | question 2: the h1 element               |
      | 1      | question 3: the h1 element               |
      | 1      | question 4: the h1 element               |
      | 1      | proceed to the draft                     |
    Then the start refuses with "SPEC_DEFINE_UNREAD" and exit 2
    When the operator resumes that session with no terminal
    Then the resume refuses with "SPEC_DEFINE_TERMINAL_REQUIRED" and exit 2, and the journal of the session is as the start left it
    And the work branch holds after its base the commits "Accept the intent of the step heading"
