Feature: the launcher checkout is the same root from the source file and from the compiled file (journal §485)
  The reader of a receipt refuses an authority inside the launcher checkout. The compiled file sits one directory
  deeper than the source, so a root counted from the module differs between them; the manifest of the package is the
  anchor both share. The compiled file is the one `npm run typecheck` wrote: the regression never builds, and fails
  when that file is absent. It lives in features/repository, outside the mutation profile (cucumber.mjs).

  Scenario: the source file and the compiled file both give the root of the checkout
    When the step admission is loaded from its source file and from its compiled file
    Then the launcher checkout of the source file is the root of this checkout
    And the launcher checkout of the compiled file is the root of this checkout

  # Both authorities are private and separate from the worktree. Only the one directly under the checkout,
  # outside packages, must raise STEP_ADMISSION_REQUIRED. The external control must decode the same bytes.
  Scenario Outline: the default launcher checkout protects the admission reader
    Then the <reader> reader refuses the checkout authority but decodes the identical external JSON

    Examples:
      | reader   |
      | source   |
      | compiled |
