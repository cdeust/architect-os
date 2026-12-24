Feature: The ports of the programs of the merge chain, one contract per adapter (infrastructure)
  Forge: `memory` answers from a map keyed by the exact call; `rest` calls the REST API of GitHub over a scripted
  fetch, never the network. AttestationVerifier: `memory` answers by predicate type and by subject; `gh` starts a
  program, here the stand-in tools/workflow-programs/fixtures/fake-gh.mjs, which records what gh would receive. An
  error names the method, the path and the status, or the fixed words of the verifier, never a token, a header or what
  the program printed. Decide: `memory` answers from the lines it is given; `table` reads those that a proved program
  of rattle/ printed (docs/design/journal/430.md). A question that no line answers is a failure, never an answer.

  Scenario: the decisions of rattle/gate_admission are those of its committed table, line by line
    Then the reader of the table answers what each line of "rattle/tables/gate_admission.tsv" says

  Scenario Outline: the decisions of the <adapter> answer their lines and refuse any other question: <case>
    Given the decisions of the "<adapter>" on "turn", from the facts "ended" and "due", whose lines are "<lines>"
    When the decision "<decision>" is asked with the facts "<facts>"
    Then the decision is "<answer>"

    Examples:
      | adapter | case                       | lines       | decision | facts               | answer                                              |
      | table   | none, every line is there  | 00 01 10 11 | turn     | ended=1 due=0       | waits                                               |
      | memory  | none, every line is there  | 00 01 10 11 | turn     | ended=1 due=0       | waits                                               |
      | table   | another decision           | 00 01 10 11 | due      | ended=1 due=0       | failed: no table answers due: ended due answer      |
      | memory  | another decision           | 00 01 10 11 | due      | ended=1 due=0       | failed: no table answers due: ended due answer      |
      | table   | the start of its name      | 00 01 10 11 | tur      | ended=1 due=0       | failed: no table answers tur: ended due answer      |
      | memory  | the start of its name      | 00 01 10 11 | tur      | ended=1 due=0       | failed: no table answers tur: ended due answer      |
      | table   | a fact less                | 00 01 10 11 | turn     | ended=1             | failed: no table answers turn: ended answer         |
      | memory  | a fact less                | 00 01 10 11 | turn     | ended=1             | failed: no table answers turn: ended answer         |
      | table   | a fact more                | 00 01 10 11 | turn     | ended=1 due=0 now=1 | failed: no table answers turn: ended due now answer |
      | memory  | a fact more                | 00 01 10 11 | turn     | ended=1 due=0 now=1 | failed: no table answers turn: ended due now answer |
      | table   | the facts in another order | 00 01 10 11 | turn     | due=0 ended=1       | failed: no table answers turn: due ended answer     |
      | memory  | the facts in another order | 00 01 10 11 | turn     | due=0 ended=1       | failed: no table answers turn: due ended answer     |
      | table   | a line missing             | 00 01 11    | turn     | ended=1 due=0       | failed: no table answers turn: ended due answer     |
      | memory  | a line missing             | 00 01 11    | turn     | ended=1 due=0       | failed: no table answers turn: ended due answer     |
      | table   | no line                    |             | turn     | ended=1 due=0       | failed: no table answers turn: ended due answer     |
      | memory  | no line                    |             | turn     | ended=1 due=0       | failed: no table answers turn: ended due answer     |

  Scenario Outline: the memory forge refuses for good, or for now: <answer>
    Given the memory forge answers "GET /repos/o/r/pulls/7" in turn with '[<answer>]'
    When the forge is asked "GET" "/repos/o/r/pulls/7"
    Then the forge answers '<said>: GitHub GET /repos/o/r/pulls/7: HTTP 405'

    Examples:
      | answer                                 | said    |
      | {"(http status)":405}                  | refused |
      | {"(http status)":405,"(for now)":true} | lost    |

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
      | memory  | 500    | {}                | lost: GitHub GET /repos/o/r/pulls/7: HTTP 500    |
      | rest    | 204    | (none)            | null                                             |
      | memory  | 403    | {}                | refused: GitHub GET /repos/o/r/pulls/7: HTTP 403 |
      | rest    | 403    | {}                | refused: GitHub GET /repos/o/r/pulls/7: HTTP 403 |
      | rest    | 500    | t0ken in the body | lost: GitHub GET /repos/o/r/pulls/7: HTTP 500    |
      | rest    | 302    | {}                | lost: GitHub GET /repos/o/r/pulls/7: HTTP 302    |

  Scenario Outline: the REST forge tells a refusal from an answer that did not come: <status>, <case>
    Given the REST forge answers with <status>, the headers "<headers>" and the body "<body>"
    When the forge is asked "GET" "/repos/o/r/pulls/7"
    Then the forge answers "<answer>: GitHub GET /repos/o/r/pulls/7: HTTP <status>"

    Examples:
      | status | case                                   | headers                  | body                                                                                          | answer  |
      | 403    | without a permission                   | (none)                   | Resource not accessible by integration                                                        | refused |
      | 403    | with requests left                     | x-ratelimit-remaining: 1 | Resource not accessible by integration                                                        | refused |
      | 403    | with none left                         | x-ratelimit-remaining: 0 | API rate limit exceeded                                                                       | lost    |
      | 403    | with a time to wait                    | retry-after: 60          | (none)                                                                                        | lost    |
      | 403    | with the name of a limit               | (none)                   | You have exceeded a secondary rate limit                                                      | lost    |
      | 429    | whatever it says                       | (none)                   | (none)                                                                                        | lost    |
      | 404    | with none left                         | x-ratelimit-remaining: 0 | Not Found                                                                                     | refused |
      | 405    | with a time to wait                    | retry-after: 60          | not mergeable                                                                                 | refused |
      | 403    | with none left and no word of it       | x-ratelimit-remaining: 0 | Forbidden                                                                                     | lost    |
      | 403    | with a time to wait and no word of it  | retry-after: 60          | Forbidden                                                                                     | lost    |
      | 422    | with the name of a limit               | (none)                   | was submitted too quickly                                                                     | lost    |
      | 405    | since main moved                       | (none)                   | Base branch was modified. Review and try the merge again.                                     | lost    |
      | 409    | since the head is not there yet        | (none)                   | Head branch was modified. Review and try the merge again.                                     | lost    |
      | 405    | since a check has not ended            | (none)                   | Required status check \"aos-verdict\" is expected.                                            | lost    |
      | 405    | since a check failed                   | (none)                   | 2 of 3 required status checks are expected.\nRequired status check \"gate-linux\" is failing. | refused |
      | 408    | whatever it says                       | (none)                   | (none)                                                                                        | lost    |
      | 400    | the first one that blames the call     | (none)                   | (none)                                                                                        | refused |
      | 499    | the last one that blames the call      | (none)                   | (none)                                                                                        | refused |
      | 399    | the last one before them               | (none)                   | (none)                                                                                        | lost    |
      | 500    | the first one that says that it failed | (none)                   | (none)                                                                                        | lost    |
      | 502    | without a word                         | (none)                   | (none)                                                                                        | lost    |

  Scenario Outline: the REST forge reads what GraphQL says beside its answer: <case>
    Given the forge "rest" answers "POST <path>" with 200 and '<body>'
    When the forge is asked "POST" "<path>" with the body '{"query":"{ viewer }"}'
    Then the forge answers '<answer>'

    Examples:
      | case                           | path     | body                                                                                                            | answer                                                 |
      | nothing                        | /graphql | {"data":{"a":1}}                                                                                                | {"data":{"a":1}}                                       |
      | a list of no error             | /graphql | {"data":{"a":1},"errors":[]}                                                                                    | {"data":{"a":1},"errors":[]}                           |
      | an answer that is no object    | /graphql | null                                                                                                            | null                                                   |
      | a refusal                      | /graphql | {"data":{"a":1},"errors":[{"type":"FORBIDDEN","message":"t0ken"}]}                                              | refused: GitHub POST /graphql: the answer holds errors |
      | a failure of GitHub            | /graphql | {"data":null,"errors":[{"message":"Something went wrong while executing your query on 2026-12-24T10:00:00Z."}]} | lost: GitHub POST /graphql: the answer holds errors    |
      | a limit                        | /graphql | {"errors":[{"type":"RATE_LIMIT","message":"API limit exceeded"}]}                                               | lost: GitHub POST /graphql: the answer holds errors    |
      | a refusal beside what it gives | /graphql | {"data":{"title":"a rate limit"},"errors":[{"type":"FORBIDDEN"}]}                                               | refused: GitHub POST /graphql: the answer holds errors |
      | a field of that name in REST   | /x       | {"errors":[{"message":"t0ken"}]}                                                                                | {"errors":[{"message":"t0ken"}]}                       |

  Scenario Outline: the REST forge takes an answer it cannot read for one that did not come: <body>
    Given the forge "rest" answers "GET /repos/o/r/pulls/7" with 200 and '<body>'
    When the forge is asked "GET" "/repos/o/r/pulls/7"
    Then the forge answers 'lost: GitHub GET /repos/o/r/pulls/7: unreadable response'

    Examples:
      | body           |
      | (none)         |
      | not JSON t0ken |
      | {"number":     |

  Scenario Outline: the REST forge loses a call without the words of fetch: <case>
    Given the REST forge whose <case>
    When the forge is asked "GET" "/repos/o/r/pulls/7"
    Then the forge answers 'lost: GitHub GET /repos/o/r/pulls/7: unreadable response'

    Examples:
      | case              |
      | fetch rejects     |
      | answer breaks off |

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

  Scenario Outline: the memory forge answers a key by what was asked before: after <asked>
    Given the memory forge answers "GET /repos/o/r/actions/runs/50" until "GET /repos/o/r/actions/runs/50/jobs" with '[{"status":"completed"},{"status":"in_progress"}]'
    When the forge is asked "<method>" "<asked>"
    And the forge is asked "GET" "/repos/o/r/actions/runs/50"
    Then the forge answers '<answer>'

    Examples:
      | method | asked                           | answer                   |
      | GET    | /repos/o/r/actions/runs/50/jobs | {"status":"in_progress"} |
      | GET    | /repos/o/r/actions/runs/50      | {"status":"completed"}   |
      | PUT    | /repos/o/r/actions/runs/50/jobs | {"status":"completed"}   |

  Scenario Outline: the verifier <adapter> answers with the JSON of the verification, refuses, or loses it: <mode>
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
      | memory  | (lost)              | lost: the words                                         |
      | gh      | json:not JSON t0ken | refused: gh attestation verify returned unreadable JSON |
      | gh      | sleep               | lost: gh attestation verify did not complete            |
      | gh      | signal              | lost: gh attestation verify did not complete            |
      | gh      | noisy               | []                                                      |
      | gh      | rootless            | lost: gh attestation trusted-root gave no trusted root  |
      | gh      | silent              | lost: gh attestation trusted-root gave no trusted root  |
      | missing | exit                | lost: gh attestation trusted-root gave no trusted root  |

  Scenario Outline: what GitHub says of the attestations is a refusal, or an answer that did not come: <case>
    Given GitHub answers the attestations of the subject with '<answer>'
    And the verifier "gh" answers "json:[]"
    When the verifier is asked for the subject '{"run_id":50}'
    Then the verifier answers '<said>'

    Examples:
      | case                          | answer                | said                                                                                                                                                                 |
      | the subject has none          | {"(http status)":404} | refused: GitHub GET /repos/o/r/attestations/sha256:e3a5d4b1db35bb31429e315a74432d694ce3648311ad5152ac14c31afa421908?per_page=100&predicate_type=the%20type: HTTP 404 |
      | GitHub fails                  | {"(http status)":502} | lost: GitHub GET /repos/o/r/attestations/sha256:e3a5d4b1db35bb31429e315a74432d694ce3648311ad5152ac14c31afa421908?per_page=100&predicate_type=the%20type: HTTP 502    |
      | an answer without its list    | {}                    | refused: an answer without the field attestations                                                                                                                    |
      | a list that is not one        | {"attestations":{}}   | refused: an answer that is not a list                                                                                                                                |
      | an attestation without bundle | {"attestations":[{}]} | refused: an answer without the field bundle                                                                                                                          |

  Scenario: gh verifies what was read before it, and asks nobody
    Given the verifier "gh" answers "json:[]"
    When the verifier is asked for the subject '{"run_id":50}'
    Then GitHub was asked "GET /repos/o/r/attestations/sha256:e3a5d4b1db35bb31429e315a74432d694ce3648311ad5152ac14c31afa421908?per_page=100&predicate_type=the%20type"
    And gh was given these files, all removed after it:
      | subject.json       | {"run_id":50}        |
      | bundles.jsonl      | {"a":1}\\n{"b":2}\\n |
      | trusted-root.jsonl | the root             |
    And gh was given the arguments "attestation verify <subject.json> --bundle <bundles.jsonl> --custom-trusted-root <trusted-root.jsonl> --repo o/r --cert-identity the identity --cert-oidc-issuer https://token.actions.githubusercontent.com --predicate-type the type --deny-self-hosted-runners --format json"

  Scenario Outline: the memory verifier answers for one subject alone, or for its type: <subject>
    Given the memory verifier answers "[1]" for the subject '{"run_id":50}', and "[2]" for any other
    When the verifier is asked for the subject '<subject>'
    Then the verifier answers '<answer>'

    Examples:
      | subject       | answer |
      | {"run_id":50} | [1]    |
      | {"run_id":51} | [2]    |

  Scenario: the memory verifier records the subject, the identity and the type
    Given the verifier "memory" answers "json:[]"
    When the verifier is asked for the subject '{"run_id":50}'
    Then the memory verifier recorded the subject '{"run_id":50}'
