Feature: the passes of a series whose gates the host committed on its work branch
  `plan:spec` and `plan approve` commit the accepted intent, its specification and its Plan on `step/<series>`, each with
  the receipt the host's issuer records (journal §333). Before any session, Step checks those gates on the branch it
  advances and the documents of its folder against them; the first pass of the series publishes into the folder of the
  gates, without writing their documents again, and its commit is the one commit of the pass (pass-commit.feature).

  Rule: the documents of a Plan are committed at their gates, before the pass, which writes none of them again (journal, §282 and §333)

    Scenario: the first pass of a series publishes into the folder of its gates, which keep the blobs they committed
      Given a throwaway linked worktree on the branch "step/series" for the passes
      And the host committed the gates of "series" on the branch: its intent, then "the spec.md of the Plan", then "the plan.md of the Plan"
      When the pass "series", from a Plan, is played, its build writing "src/one.txt"
      Then the pass "series" exits with 0
      And the commit of "series" leaves the documents of its gates as they were, and its record hashes them

    # expected because: journal §333, Step verifies that the documents of its folder are those the gates committed, else a named refusal before any session
    Scenario: a pass whose spec.md is not the one its gate committed is refused before any session
      Given a throwaway linked worktree on the branch "step/series" for the passes
      And the host committed the gates of "series" on the branch: its intent, then "another spec.md", then "the plan.md of the Plan"
      When the pass "series", from a Plan, is played, its build writing "src/one.txt"
      Then the pass "series" exits with 2 and the stderr "architect-os step: STEP_STAGE_DOCUMENT_MISMATCH: spec"
      And no session of the passes ran

    # expected because: journal §333, a branch without the gates of its series admits no Step
    Scenario: a pass from a Plan on a branch without its gates is refused before any session
      Given a throwaway linked worktree on the branch "step/series" for the passes
      And the passes of the worktree check the gates of their branch
      When the pass "series", from a Plan, is played, its build writing "src/one.txt"
      Then the pass "series" exits with 2 and the stderr "architect-os step: STEP_STAGE_CHAIN_MISSING: intent"
      And no session of the passes ran

    # expected because: journal §333, a file or a link in place of the folder of a pass takes its name, as a folder does
    Scenario: a pass whose folder in steps/ is a file is refused by name before any session
      Given a throwaway linked worktree on the branch "step/series" for the passes
      And the branch of the passes holds a file in place of the folder "steps/p1"
      When the pass "p1" is played, its build writing "src/one.txt"
      Then the pass "p1" exits with 2 and the stderr "architect-os step: l'étape p1 a déjà un dossier dans steps/"
      And no session of the passes ran
