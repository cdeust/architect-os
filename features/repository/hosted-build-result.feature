Feature: Only the admitted and reviewed Step commit can leave a hosted Build
  A successful process alone does not establish that the Git object belongs to this admission. A pass its reviews or its
  checks refused is followed by another, so its commit is judged the same way, for a refusal.
  The examples use disposable Git repositories and the real admission seal and record schema.

  Scenario: Select a single commit for transport and reject inconsistent evidence
    Then the hosted Build selects only the verified commit in these cases
      | case                       | result               |
      | reviewed child             | selected             |
      | a refused pass             | selected             |
      | a pass its check refused   | selected             |
      | a later pass               | selected             |
      | branch of its own pass     | BUILD_RESULT_INVALID |
      | an accepted pass           | BUILD_RESULT_INVALID |
      | a base that is no name     | BUILD_RESULT_INVALID |
      | a step that is no name     | BUILD_RESULT_INVALID |
      | detached head              | BUILD_RESULT_INVALID |
      | wrong branch               | BUILD_RESULT_INVALID |
      | extra commit               | BUILD_RESULT_INVALID |
      | second parent              | BUILD_RESULT_INVALID |
      | untracked file             | BUILD_RESULT_INVALID |
      | staged change              | BUILD_RESULT_INVALID |
      | changed receipt            | BUILD_RESULT_INVALID |
      | other admission            | BUILD_RESULT_INVALID |
      | other worktree             | BUILD_RESULT_INVALID |
      | other execution            | BUILD_RESULT_INVALID |
      | missing record             | BUILD_RESULT_INVALID |
      | other step                 | BUILD_RESULT_INVALID |
      | other initial tree         | BUILD_RESULT_INVALID |
      | other recorded receipt     | BUILD_RESULT_INVALID |
      | other recorded inputs      | BUILD_RESULT_INVALID |
      | changed policy             | BUILD_RESULT_INVALID |
      | changed brief              | BUILD_RESULT_INVALID |
      | missing report             | BUILD_RESULT_INVALID |
      | changed report             | BUILD_RESULT_INVALID |
      | refused record             | BUILD_RESULT_INVALID |
      | missing check              | BUILD_RESULT_INVALID |
      | missing criterion          | BUILD_RESULT_INVALID |
      | other criterion            | BUILD_RESULT_INVALID |
      | missing review             | BUILD_RESULT_INVALID |
      | other reviewer             | BUILD_RESULT_INVALID |
      | changes requested          | BUILD_RESULT_INVALID |
