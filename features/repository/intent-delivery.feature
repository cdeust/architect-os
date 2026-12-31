Feature: submit a ready intent from a Git worktree for independent developer review
  # Journal §354. No model or GitHub credential is needed to exercise the two jobs.
  Scenario Outline: the preparation job creates only a new pair of branches
    Then a hosted intent with "<case>" leaves "<result>" on the Git remote

    Examples:
      | case                | result     |
      | ready               | one commit |
      | long name           | one commit |
      | provider anthropic  | one commit |
      | provider openai     | unchanged  |
      | provider google     | unchanged  |
      | provider unknown    | unchanged  |
      | offline openai      | unchanged  |
      | offline anthropic   | unchanged  |
      | granted openai      | one commit |
      | unproven openai     | unchanged  |
      | paid openai         | unchanged  |
      | expired openai      | unchanged  |
      | wrong-idp openai    | unchanged  |
      | wrong-svc openai    | unchanged  |
      | missing-idp openai  | unchanged  |
      | missing-svc openai  | unchanged  |
      | retry               | one commit |
      | draft               | unchanged  |
      | invalid name        | unchanged  |
      | name too long       | unchanged  |
      | occupied step       | unchanged  |
      | occupied intent     | unchanged  |
      | moved main          | unchanged  |
      | folded directory    | unchanged  |
      | review occupied     | unchanged  |
      | review file         | unchanged  |
      | review alias        | unchanged  |
      | occupied path       | unchanged  |
      | above 64 KiB        | one commit |
      | rejected push       | unchanged  |

  Scenario Outline: the App verifies the pull request on first publication and on retry
    Then the intent publisher with "<case>" stops after "<last>" with result "<result>"

    Examples:
      | case         | last   | result  |
      | new          | verify | success |
      | foreign-new  | verify | success |
      | foreign-app  | none   | refusal |
      | no-application | none | refusal |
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
