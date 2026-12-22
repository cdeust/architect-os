Feature: The ports of the programs of the merge chain, one contract per adapter (infrastructure)
  Forge: `memory` answers from a map keyed by the exact call; `rest` calls the REST API of GitHub over a scripted fetch,
  never the network. AttestationVerifier: `memory` answers by predicate type; `gh` starts a program, here the stand-in
  tools/workflow-programs/fixtures/fake-gh.mjs, which records what gh would receive. An error names the method, the
  path and the status, or the fixed words of the verifier, never a token, a header or what the program printed.

  Scenario Outline: the forge <adapter> answers a call of GitHub with its JSON, or refuses it with its status
    Given the forge "<adapter>" answers "GET /repos/o/r/pulls/7" with <status> and '<body>'
    When the forge is asked "GET" "/repos/o/r/pulls/7"
    Then the forge answers '<answer>'

    Examples:
      | adapter | status | body              | answer                                           |
      | memory  | 200    | {"number":7}      | {"number":7}                                     |
      | rest    | 200    | {"number":7}      | {"number":7}                                     |
      | memory  | 200    | null              | null                                             |
      | rest    | 201    | null              | null                                             |
      | memory  | 403    | {}                | refused: GitHub GET /repos/o/r/pulls/7: HTTP 403 |
      | rest    | 403    | {}                | refused: GitHub GET /repos/o/r/pulls/7: HTTP 403 |
      | rest    | 500    | t0ken in the body | refused: GitHub GET /repos/o/r/pulls/7: HTTP 500 |
      | rest    | 302    | {}                | refused: GitHub GET /repos/o/r/pulls/7: HTTP 302 |

  Scenario Outline: the REST forge refuses an answer it cannot read: <body>
    Given the forge "rest" answers "GET /repos/o/r/pulls/7" with 200 and '<body>'
    When the forge is asked "GET" "/repos/o/r/pulls/7"
    Then the forge answers 'refused: GitHub GET /repos/o/r/pulls/7: unreadable response'

    Examples:
      | body           |
      | (none)         |
      | not JSON t0ken |
      | {"number":     |

  Scenario: the REST forge refuses a call that does not reach GitHub, without the words of fetch
    Given the REST forge whose fetch rejects
    When the forge is asked "GET" "/repos/o/r/pulls/7"
    Then the forge answers 'refused: GitHub GET /repos/o/r/pulls/7: unreadable response'

  Scenario: the REST forge reads with the token of the job, and sends no body
    Given the forge "rest" answers "GET /repos/o/r/pulls/7" with 200 and "{}"
    When the forge is asked "GET" "/repos/o/r/pulls/7"
    Then the fetch was asked:
      """
      [{"url":"https://api.github.com/repos/o/r/pulls/7","method":"GET","headers":{"Authorization":"Bearer t0ken","Accept":"application/vnd.github+json"}}]
      """

  Scenario: the REST forge writes a body as JSON, and says so
    Given the forge "rest" answers "PUT /repos/o/r/pulls/7/merge" with 200 and '{"merged":true}'
    When the forge is asked "PUT" "/repos/o/r/pulls/7/merge" with the body '{"sha":"abc","merge_method":"squash"}'
    Then the forge answers '{"merged":true}'
    And the fetch was asked:
      """
      [{"url":"https://api.github.com/repos/o/r/pulls/7/merge","method":"PUT","headers":{"Authorization":"Bearer t0ken","Accept":"application/vnd.github+json","Content-Type":"application/json"},"body":"{\"sha\":\"abc\",\"merge_method\":\"squash\"}"}]
      """

  Scenario: the memory forge refuses a call it does not answer, and records every call
    Given the forge "memory" answers "GET /repos/o/r/pulls/7" with 200 and "{}"
    When the forge is asked "POST" "/repos/o/r/check-runs" with the body '{"name":"aos-verdict"}'
    Then the forge answers 'refused: the forge in memory answers no POST /repos/o/r/check-runs'
    And the memory forge recorded:
      | ["POST","/repos/o/r/check-runs",{"name":"aos-verdict"}] |

  Scenario: the memory forge answers a key in turn, the last answer at every later call
    Given the memory forge answers "GET /repos/o/r/pulls/7" in turn with '[{"merged":false},{"merged":true}]'
    When the forge is asked "GET" "/repos/o/r/pulls/7" 3 times
    Then the forge answers '{"merged":false} {"merged":true} {"merged":true}'
    And the memory forge recorded:
      | ["GET","/repos/o/r/pulls/7",null] |
      | ["GET","/repos/o/r/pulls/7",null] |
      | ["GET","/repos/o/r/pulls/7",null] |

  Scenario Outline: the verifier <adapter> answers with the JSON of the verification, or refuses: <mode>
    Given the verifier "<adapter>" answers '<mode>'
    When the verifier is asked for the subject '{"run_id":50}'
    Then the verifier answers '<answer>'

    Examples:
      | adapter | mode                | answer                                                  |
      | memory  | json:[{"a":1}]      | [{"a":1}]                                               |
      | gh      | json:[{"a":1}]      | [{"a":1}]                                               |
      | memory  | json:{"a":1}        | {"a":1}                                                 |
      | gh      | json:{"a":"é"}      | {"a":"é"}                                               |
      | memory  | exit                | refused: gh attestation verify refused the receipt      |
      | gh      | exit                | refused: gh attestation verify refused the receipt      |
      | memory  | (refusal)           | refused: the words                                      |
      | gh      | json:not JSON t0ken | refused: gh attestation verify returned unreadable JSON |
      | gh      | sleep               | refused: gh attestation verify did not complete         |
      | gh      | signal              | refused: gh attestation verify did not complete         |
      | gh      | noisy               | []                                                      |
      | missing | exit                | refused: gh attestation verify did not complete         |

  Scenario: gh is given the subject in a file it reads, its identity, issuer and type, and no self-hosted runner
    Given the verifier "gh" answers "json:[]"
    When the verifier is asked for the subject '{"run_id":50}'
    Then gh was given the subject '{"run_id":50}' in a file removed after it, with the arguments:
      | attestation                                 |
      | verify                                      |
      | <subject file>                              |
      | --repo                                      |
      | o/r                                         |
      | --cert-identity                             |
      | the identity                                |
      | --cert-oidc-issuer                          |
      | https://token.actions.githubusercontent.com |
      | --predicate-type                            |
      | the type                                    |
      | --deny-self-hosted-runners                  |
      | --format                                    |
      | json                                        |

  Scenario: the memory verifier records the subject, the identity and the type
    Given the verifier "memory" answers "json:[]"
    When the verifier is asked for the subject '{"run_id":50}'
    Then the memory verifier recorded the subject '{"run_id":50}'
