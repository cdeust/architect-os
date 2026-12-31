Feature: A Build or a Review played with a model of the Responses API
  The session is the one of Claude Code: the same profile of the same sandbox, the same prompt, the same time limit. The
  model reads, searches, changes and runs what it wants there. The host answers its calls, keeps a receipt for each
  request, and takes the last message for the report or the verdict.

  Scenario: The model works in the worktree until it reports
    Then a Build session plays each call of the model and keeps its report

  Scenario: A long session is compacted, and pays for it like for any request
    Then a compaction is a request of the session like the others

  Scenario: The sandbox of a session comes from the frozen files of its launcher
    Then the place of a real session is made from the files of its launcher

  Scenario: The profile alone says which tools a session has
    Then a session offers the tools its profile allows, described for a strict call

  Scenario: A review reads and runs, and ends with a verdict
    Then a Review session gives the verdict of its last message

  Scenario: A session that says nothing the Step can use is a refused pass
    Then a session without a report, or whose model refuses, ends with exit code 1

  Scenario: A verdict that does not match its schema is corrected by the model that gave it
    Then a Review whose verdict does not match its schema is asked for it again in the same conversation

  Scenario: The time limit ends a session, not the host
    Then a session past its time limit is stopped and keeps what it already used

  Scenario: A request the network cuts is one more receipt, not the end of the session
    Then a session whose requests are cut goes on, and counts each of them as unanswered

  Scenario: The loss of the tools ends a session
    Then a session whose sandbox is lost ends with exit code 1, whatever the model said

  Scenario Outline: What the host refuses ends the session as a refused pass, under one public name
    Then a session the host ends with "<refusal>" is traced as "<status>"

    Examples:
      | refusal                        | status           |
      | HOSTED_OPENAI_CREDIT_EXHAUSTED | credit_exhausted |
      | HOSTED_OPENAI_LIMIT_REACHED    | rate_limited     |
      | HOSTED_OPENAI_BUDGET           | budget_refused   |
      | HOSTED_OPENAI_MODEL_MISMATCH   | model_mismatch   |
      | HOSTED_OPENAI_RESPONSE_REFUSED | interrupted      |

  Scenario: An answer the model could not finish ends the session, which keeps its work
    Then a session whose answer is incomplete ends as invalid, with the usage of that answer

  Scenario: The refusals of the launcher keep their own name
    Then a session refuses a stream past its bound and a sandbox that does not start

  Scenario: Only the models of the host are played
    Then the agent is ready for the OpenAI models its host still admits
