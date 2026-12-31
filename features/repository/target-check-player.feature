Feature: the upstream command of this checkout plays a check of a target in the real sandbox (journal §506)
  The command composes its own sandbox from the process, its canary included. The profile `checker` hides the folder of
  the run, where the mutation tool plays its copy of the tree: that composition starts from the checkout alone. This
  scenario lives in features/repository, outside the mutation profile (cucumber.mjs); features/sandbox/checker.feature
  judges what the player answers, in both.

  Scenario: a check that passes, played by what the command builds from its process
    Given an srt runner over a throwaway git repository
    And the worktree holds a file "marker" containing "worktree"
    When the upstream command of this checkout plays the target check "node -e process.stdout.write(require('fs').readFileSync('marker','utf8'))" in the worktree
    Then the target check was passed, with the output "worktree"
