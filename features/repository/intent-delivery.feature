Feature: submit a ready intent from a Git worktree for independent developer review
  # Journal §354. No model or GitHub credential is needed to exercise the two jobs.
  Scenario Outline: the preparation job creates only a new pair of branches
    Then a hosted intent with "<case>" leaves "<result>" on the Git remote

    Examples:
      | case             | result     |
      | ready            | one commit |
      | retry            | one commit |
      | longest name     | one commit |
      | draft            | unchanged  |
      | invalid name     | unchanged  |
      | too long to deliver | unchanged |
      | occupied step    | unchanged  |
      | occupied intent  | unchanged  |
      | moved main       | unchanged  |
      | folded directory | unchanged  |
      | review occupied  | unchanged  |
      | review file      | unchanged  |
      | review alias     | unchanged  |
      | occupied path    | unchanged  |
      | oversized        | unchanged  |
      | rejected push    | unchanged  |

  # The job starts again for a silence (docs/design/journal/445.md): it takes the pull request that it opened again.
  Scenario Outline: the job of the <stage> that GitHub leaves without an answer at <call> says so
    Then the <stage> publisher without an answer at "<call>" says so, and not when GitHub refuses

    Examples:
      | stage         | call     |
      | intent        | main     |
      | intent        | step     |
      | intent        | intent   |
      | intent        | list     |
      | intent        | post     |
      | intent        | verify   |
      | artifact      | artifact |
      | plan artifact | artifact |
      | plan          | commit   |

  Scenario Outline: the App verifies the pull request on first publication and on retry
    Then the intent publisher with "<case>" stops after "<last>" with result "<result>"

    Examples:
      | case         | last   | result  |
      | new          | verify | success |
      | retry        | verify | success |
      | app          | none   | refusal |
      | no-token     | none   | refusal |
      | step         | none   | refusal |
      | sha          | none   | refusal |
      | api-main     | main   | refusal |
      | moved-main   | main   | refusal |
      | moved-step   | step   | refusal |
      | moved-intent | intent | refusal |
      | duplicate    | list   | refusal |
      | malformed    | list   | refusal |
      | unavailable  | list   | refusal |
      | reject       | post   | refusal |
      | closed       | verify | refusal |
      | author       | verify | refusal |
      | human        | verify | refusal |
      | draft        | verify | refusal |
      | parent       | verify | refusal |
      | target       | verify | refusal |
      | base         | verify | refusal |
      | fork         | verify | refusal |
      | branch       | verify | refusal |
      | head         | verify | refusal |
