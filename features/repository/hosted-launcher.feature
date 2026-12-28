Feature: the launcher of the hosted sessions keeps the credentials of the job to itself
  Journal 420. The hosted Spec, Plan and Build start Claude Code sessions as a workstation does. The launcher gives the
  subscription to the proxy of the host alone, starts each planning session in a linked worktree, and lets a public log
  read nothing but the status and the type of a refused answer, and the code of a refusal Step names.

  Scenario: The subscription leaves the environment of the job with the first read
    Then the launcher takes the subscription out of its environment, and a second read is refused

  Scenario: A session is started without the credentials of the job
    Then the process given to a session holds the admitted run and no credential of the job

  Scenario: A planning session runs in a linked worktree of the launcher's commit
    Then the planning worktree of a repository is a linked, detached and clean copy of its head

  Scenario: A planning worktree that cannot be made stops the job
    Then a second planning worktree of the same name is refused with "SPEC_WORKTREE_FAILED"

  Scenario Outline: The public log reads the refused answers of a session and nothing else: <line>
    Then the line "<line>" of a session gives the public log <report>

    Examples:
      | line                                                                                                           | report                                                       |
      | architect-os auth proxy: 1 answer of this session refused; the last: 429 rate_limit_error private request-id r | {"message_refusal":{"status":429,"type":"rate_limit_error"}} |
      | architect-os auth proxy: 12 answers of this session refused; the last: 400 no error type no error message      | {"message_refusal":{"status":400,"type":null}}               |
      | architect-os auth proxy: 0 answers of this session refused; the last: 400 no error type no error message       | nothing                                                      |
      | the session said: architect-os auth proxy: 1 answer of this session refused; the last: 429 rate_limit_error x  | nothing                                                      |
      | architect-os code: ISOLATION_UNAVAILABLE: private                                                              | nothing                                                      |
      | architect-os auth proxy: 1 answer of this session refused; the last: 429 Private_Words of a session            | nothing                                                      |
      | architect-os step: STEP_CLAIMS_UNREVIEWED                                                                      | nothing                                                      |

  # The errors of a session are on another stream: what it writes there in the shape of a refusal is not one of Step.
  Scenario Outline: The public log reads the code of a refusal Step names and nothing else: <line>
    Then the line "<line>" of Step gives the public log <report>

    Examples:
      | line                                                                      | report                                    |
      | architect-os step: STEP_CLAIMS_UNREVIEWED                                 | {"step_refusal":"STEP_CLAIMS_UNREVIEWED"} |
      | architect-os step: PASS_CREDENTIAL: private.txt contient la forme private | {"step_refusal":"PASS_CREDENTIAL"}        |
      | architect-os step: step.json introuvable dans /private                    | nothing                                   |
      | architect-os step: PRIVATE words of a session                             | nothing                                   |
      | a session says architect-os step: PASS_CREDENTIAL                         | nothing                                   |
