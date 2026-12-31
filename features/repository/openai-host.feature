Feature: Only the trusted GitHub host can spend the authorized OpenAI grant
  No account, external network or issued credential is used by these cases. The fake server checks
  the two identity endpoints, input counter and Responses stream separately.

  Scenario: A PR can check the Linux host and historical inputs without a provider identity
    Then the OpenAI host check has only read access and probes the scoped sandbox

  Scenario: The hosted TypeScript loader also needs a private runtime
    Then the OpenAI launchers refuse a direct tsx invocation before loading their payloads

  Scenario: Test the GitHub identity without requesting a model
    Then the direct OpenAI host passes the "identity" contract

  Scenario: Only the identity probe can name the stage of a refusal, and it shows no text of a reply but permission names
    Then the direct OpenAI host passes the "diagnostics" contract

  Scenario: Keep a wrong runner, claim, mapping or credential out of the model path
    Then the direct OpenAI host passes the "authority" contract

  Scenario: Accept a permission to create a response with others of the same resource, and name any other in the refusal
    Then the direct OpenAI host passes the "scopes" contract

  Scenario: Stop every OpenAI job before its input is counted when the permissions do not allow a response or reach another resource
    Then the direct OpenAI host passes the "scopedJobs" contract

  Scenario: Accept a token that ends with the job identity, and refuse one that is over
    Then the direct OpenAI host passes the "lifetimes" contract

  Scenario: Read a reply only with its status, its type and its shape
    Then the direct OpenAI host passes the "replies" contract

  Scenario: Reserve every request once, hold no chosen ceiling and stop when the credit is empty
    Then the direct OpenAI host passes the "budget" contract

  Scenario: Wait for a model that thinks in silence longer than Node's own client does
    Then the direct OpenAI host passes the "silence" contract

  Scenario: Reserve both reviewers before submitting either prompt
    Then the direct OpenAI host passes the "panels" contract

  Scenario: Send a reserved turn once, whether it is in flight, served or refused
    Then the direct OpenAI host passes the "singleUse" contract

  Scenario: Send no reserved review once the declaration has expired, and hold its answer to its own count
    Then the direct OpenAI host passes the "heldPanel" contract

  Scenario: Interrupt a request at its time limit, when the declaration ends or when another is refused
    Then the direct OpenAI host passes the "deadlines" contract

  Scenario: Stop every turn at the status of a limit, before its text has come, and still name its reason
    Then the direct OpenAI host passes the "limits" contract

  Scenario: Refuse a reply at its status, without waiting for its text
    Then the direct OpenAI host passes the "refusedReplies" contract

  Scenario: Ask for nothing when the journal of the job does not hold one answer for each reservation
    Then the direct OpenAI host passes the "journals" contract

  Scenario: Refuse an oversized panel before any identity is requested
    Then the direct OpenAI host passes the "oversizedPanel" contract

  Scenario: Bind a build and an independent review to the actual Git tree and their receipts
    Then the direct OpenAI host passes the "edits" contract

  Scenario: Reject an out of scope or ambiguous edit and undo a failed publication
    Then the direct OpenAI host passes the "isolation" contract

  Scenario: Compare a retry with the approved starting tree and keep earlier edits in review
    Then the direct OpenAI host passes the "relaunch" contract

  Scenario: A served malformed Build refuses a real Step with no source edit and known usage
    Then the direct OpenAI host passes the "invalidBuild" contract

  Scenario: A served invalid Review keeps the checked Build and both receipts through pass_end
    Then the direct OpenAI host passes the "invalidReview" contract

  Scenario: A transport failure or limit leaves a safe first-stop receipt and never retries
    Then the direct OpenAI host passes the "interruptions" contract
