Feature: A Build and its Review on the host that holds the OpenAI credential
  The session is the one of the Claude route, with the same tools in the same sandbox. The host reaches the model for it:
  each request has its own token, count, reservation and row in the journal of the job. The endpoints here are in memory,
  the agent, the journal and the tools are real.

  Scenario: The credentialled host keeps the contract every session relies on
    Then a session on the OpenAI host passes the "contract" trial

  Scenario: A Build changes the worktree and a Review reads it, each request paid for by its own reservation
    Then a session on the OpenAI host passes the "session" trial

  Scenario: A session that ends before an answer leaves its reservation closed with an unknown usage
    Then a session on the OpenAI host passes the "limit" trial

  Scenario: What refuses a request in the middle of a session ends it as a refused pass that keeps its work
    Then a session on the OpenAI host passes the "interruptions" trial

  Scenario: A journal that no longer says what was spent stops the host, not only the session that found it out
    Then a session on the OpenAI host passes the "falseJournal" trial

  Scenario: A Build without a report is a refused pass, whose work the next one starts from
    Then a session on the OpenAI host passes the "emptyBuild" trial

  Scenario: A Build that meets a limit of the account is a refused pass that keeps its work, and no builder follows it
    Then a session on the OpenAI host passes the "limitedBuild" trial

  Scenario: A command that answers in the place of the tools gives neither a success nor a receipt
    Then a session on the OpenAI host passes the "lostTools" trial

  Scenario: A Review without a valid verdict keeps the checked Build and every receipt through pass_end
    Then a session on the OpenAI host passes the "invalidReview" trial
