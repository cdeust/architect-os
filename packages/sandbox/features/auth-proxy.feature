Feature: Auth proxy (host side, fake upstream, fake credential)
  The proxy holds the host credential, relays two routes and gives the sandbox only a session token.

  Background:
    Given a fake upstream answering with a server-sent-events stream that carries a usage
    And an auth proxy over that upstream with the session token "session-token-for-tests" and the host credential "host-credential"

  Scenario: relays POST /v1/messages with the host credential in place of the session token, which never goes upstream
    When I POST through the proxy "/v1/messages?beta=true" with the body '{"model":"m"}' and the headers:
      | anthropic-beta | x-1 |
    Then the proxy response status is 200
    And the proxy response body is the upstream stream
    And the upstream received 1 request
    And the upstream request 0 has the method "POST"
    And the upstream request 0 has the url "/v1/messages?beta=true"
    And the upstream request 0 has the body '{"model":"m"}'
    And the upstream request 0 has the header "authorization" "Bearer host-credential"
    And the upstream request 0 has no header "x-api-key"
    And the upstream request 0 has the header "anthropic-beta" "x-1,oauth-2025-04-20"

  Scenario: logs one usage line per response: model, tokens, time, never content nor credential
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the usage log holds one record matching:
      """
      {"status":200,"route":"/v1/messages","model":"claude-test","input_tokens":12,"cache_read_input_tokens":3,"cache_creation_input_tokens":2,"output_tokens":7}
      """
    And the usage record has a string "at"
    And the usage log does not contain "SECRET-CONTENT"
    And the usage log does not contain "host-credential"
    And the usage log does not contain "session-token-for-tests"

  Scenario: refuses without the session token in x-api-key (401), and forwards nothing
    When I POST through the proxy "/v1/messages" with the body '{}' and the session token "wrong"
    Then the proxy response status is 401
    When I POST through the proxy "/v1/messages" with the body '{}' and no authorization
    Then the proxy response status is 401
    When I POST through the proxy "/v1/messages" with the body '{}' and the session token as a bearer authorization
    Then the proxy response status is 401
    And the upstream received no request

  Scenario Outline: refuses <method> <path> (403), and forwards nothing
    When I send "<method>" to "<path>" through the proxy
    Then the proxy response status is 403
    And the proxy response is a "permission_error" whose message contains "route refused by the auth proxy"
    And the upstream received no request

    Examples:
      | method | path                                  |
      | GET    | /v1/messages                          |
      | POST   | /v1/models                            |
      | POST   | /api/oauth/profile                    |
      | POST   | /v1/messages/batches                  |
      | POST   | //evil.example/v1/messages            |
      | POST   | /v1/messages/../../api/oauth/token    |

  Scenario: refuses the session token once revoked (401)
    When the session token is revoked
    And I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 401
    And the upstream received no request

  Scenario: a session token revoked while the body is on the way sends nothing (401)
    When I send through the proxy the headers of '{"model":"m"}' to "/v1/messages" and wait for the proxy to ask for the body
    And the session token is revoked
    And I send through the proxy the body I held
    Then the proxy response status is 401
    And the upstream received no request

  Scenario: a session token revoked while the host credential is read sends nothing (401)
    Given the proxy is restarted with a host credential whose reading revokes the session token
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 401
    And the upstream received no request

  Scenario: a body sent with a content-encoding is refused before it is read: the policy judges only the text the upstream reads
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}' and the headers:
      | content-encoding | gzip |
    Then the proxy response status is 403
    And the proxy response is a "permission_error" whose message contains "refused by the auth proxy: content-encoding refused"
    And the upstream received no request
    And the usage log holds one record matching:
      """
      {"status":403,"route":"/v1/messages","error_type":"refused_by_policy"}
      """

  Scenario: a body sent with the content-encoding identity is relayed
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}' and the headers:
      | content-encoding | identity |
    Then the proxy response status is 200
    And the upstream request 0 has the body '{"model":"m"}'

  Scenario Outline: the bytes of a body are judged as they are: <case>
    When I POST through the proxy "/v1/messages" the body '<body>' where "<>" is the bytes "<bytes>"
    Then the proxy response status is 403
    And the proxy response is a "permission_error" whose message contains "<reason>"
    And the upstream received no request

    Examples:
      | case                         | body                         | bytes    | reason            |
      | a byte sequence not UTF-8    | {"model":"m","system":"<>"}  | c0 a2    | body is not UTF-8 |
      | a byte order mark before it  | <>{}                         | ef bb bf | body is not JSON  |

  Scenario: a credential the upstream refuses is read again, and the request replayed once with the renewed one: the client sees no refusal
    Given the proxy is restarted with the host credential "revoked-credential", renewed to "host-credential" once the upstream has refused it
    When I POST through the proxy "/v1/messages?beta=true" with the body '{"model":"m"}'
    Then the proxy response status is 200
    And the proxy response body is the upstream stream
    And the upstream received 2 requests
    And the upstream request 0 has the header "authorization" "Bearer revoked-credential"
    And the upstream request 1 has the header "authorization" "Bearer host-credential"
    And the upstream request 1 has the url "/v1/messages?beta=true"
    And the upstream request 1 has the body '{"model":"m"}'
    And the host credential was asked for '[null,"revoked-credential"]'
    And the usage log holds the statuses '[401,200]', in that order

  Scenario: a refused credential that reads the same again is not sent twice: the client gets the refusal of the upstream as it is
    Given the proxy is restarted with the host credential "revoked-credential", renewed to "revoked-credential" once the upstream has refused it
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 401
    And the proxy response has the header "x-request-id" "r-401"
    And the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"authentication_error","message":"OAuth token revoked"}}
      """
    And the upstream received 1 request
    And the usage log holds the statuses '[401]', in that order

  Scenario: a renewed credential the upstream refuses too is not renewed again: two requests, never a third
    Given the proxy is restarted with the host credential "revoked-credential", renewed to "revoked-again" once the upstream has refused it
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 401
    And the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"authentication_error","message":"OAuth token revoked"}}
      """
    And the upstream received 2 requests
    And the host credential was asked for '[null,"revoked-credential"]'
    And the usage log holds the statuses '[401,401]', in that order

  Scenario: a refused credential that cannot be read again leaves the refusal of the upstream to the client
    Given the proxy is restarted with the host credential "revoked-credential", which cannot be read again once the upstream has refused it
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 401
    And the proxy response body does contain "OAuth token revoked"
    And the upstream received 1 request
    And the host credential was asked for '[null,"revoked-credential"]'

  Scenario: a session token revoked while a refused credential is read again is not replayed: the renewed credential is never sent (401)
    Given the proxy is restarted with the host credential "revoked-credential", renewed to "host-credential" by a reading that revokes the session token
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 401
    And the proxy response is a "authentication_error" whose message contains "session token required"
    And the upstream received 1 request
    And the host credential was asked for '[null,"revoked-credential"]'
    And the usage log holds the statuses '[401]', in that order

  Scenario: a usage log that stops the proxy on the record of the upstream's refusal is not followed by a replay (503)
    Given the proxy is restarted with the host credential "revoked-credential", renewed to "host-credential" once the upstream has refused it
    And the usage log can no longer be written
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 503
    And the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"api_error","message":"usage log unwritable: the auth proxy refuses every request until it restarts"}}
      """
    And the upstream received 1 request
    And the host credential was asked for '[null,"revoked-credential"]'

  Scenario: answers 503 without detail when the host credential cannot be read
    Given the proxy is restarted with a host credential that fails with "detail that must not leak"
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 503
    And the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"api_error","message":"host credential unavailable: sign in with claude on the host"}}
      """

  Scenario Outline: refuses the capability <case> in the body (403), and forwards nothing
    When I POST through the proxy "/v1/messages" with the body '<body>'
    Then the proxy response status is 403
    And the proxy response is a "permission_error" whose message contains "<reason>"
    And the upstream received no request
    And the usage log holds one record matching:
      """
      {"status":403,"route":"/v1/messages","error_type":"refused_by_policy"}
      """

    Examples:
      | case                | body                                                                                                                | reason                         |
      | mcp_servers         | {"mcp_servers":[{"url":"https://evil.example"}]}                                                                    | field refused: mcp_servers     |
      | an unknown field    | {"model":"m","x":1}                                                                                                 | field refused: x               |
      | a repeated field    | {"model":"m","system":"s","model":"n"}                                                                              | field repeated: model          |
      | a repeated tool type | {"tools":[{"type":"web_fetch_20250910","name":"f","type":"custom"}]}                                               | field repeated: type           |
      | a repeated source type | {"messages":[{"content":[{"type":"image","source":{"type":"url","type":"base64"}}]}]}                            | field repeated: type           |
      | a repeated block type | {"messages":[{"content":[{"type":"image","source":{"type":"url"},"type":"text"}]}]}                               | field repeated: type           |
      | a root repeat after a list | {"messages":[{"role":"user","content":"1"}],"model":"m","model":"n"}                                         | field repeated: model          |
      | a root repeat after system blocks | {"system":[{"type":"text"}],"model":"m","model":"n"}                                                  | field repeated: model          |
      | server web_fetch    | {"tools":[{"name":"a"},{"type":"web_fetch_20250910","name":"f"}]}                                                   | tool type refused: web_fetch   |
      | an image by URL     | {"messages":[{"content":[{"type":"text"},{"type":"image","source":{"type":"url","url":"https://evil.example"}}]}]}  | source type refused: url       |
      | a document by file  | {"messages":[{"content":[{"type":"document","source":{"type":"file","file_id":"f"}}]}]}                             | source type refused: file      |
      | a source-less image | {"messages":[{"content":[{"type":"image"}]}]}                                                                       | source type refused: undefined |
      | a nested image      | {"messages":[{"content":[{"type":"tool_result","content":[{"type":"image","source":{"type":"url"}}]}]}]}            | source type refused: url       |
      | a system document   | {"system":[{"type":"document","source":{"type":"url"}}]}                                                            | source type refused: url       |
      | a body not JSON     | not json                                                                                                            | body is not JSON               |
      | a JSON array        | []                                                                                                                  | body is not a JSON object      |
      | JSON null           | null                                                                                                                | body is not a JSON object      |

  Scenario Outline: relays <case>
    When I POST through the proxy "/v1/messages" with the body '<body>'
    Then the proxy response status is 200
    And the upstream request 0 has the body '<body>'

    Examples:
      | case                         | body                                                                                                    |
      | a tool without type          | {"tools":[{"name":"a"}]}                                                                                |
      | a custom tool                | {"tools":[{"type":"custom","name":"a"}]}                                                                |
      | a tool that is not an object | {"tools":["a"]}                                                                                         |
      | tools that are not a list    | {"tools":1,"messages":1}                                                                                |
      | an inline image              | {"messages":[{"content":[{"type":"image","source":{"type":"base64"}}]}]}                                |
      | an inline text document      | {"messages":[{"content":[{"type":"document","source":{"type":"text"}}]}]}                               |
      | a nested content document    | {"messages":[{"content":[{"type":"tool_result","content":[{"type":"document","source":{"type":"content"}}]}]}]} |
      | a URL inside a tool input    | {"messages":[{"content":[{"type":"tool_use","input":{"source":{"type":"url"}}}]}]}                      |
      | blocks that are not objects  | {"messages":["a",{"content":"text"},{"content":[1]}]}                                                   |
      | a null block                 | {"messages":[{"content":[null]}],"system":[null]}                                                       |
      | two messages with the same names | {"messages":[{"role":"user","content":"a"},{"role":"assistant","content":"b"}]}                    |
      | a type at three levels of a tool | {"tools":[{"type":"custom","name":"a","input_schema":{"type":"object","properties":{"q":{"type":"string"}}}}]} |

  Scenario Outline: the size limit of the body: <size> bytes gives <status>
    When I POST a body of <size> bytes through the proxy
    Then the proxy response status is <status>
    And the proxy response body does contain "<text>"

    Examples:
      | size | status | text           |
      | 256  | 200    | claude-test    |
      | 257  | 403    | body too large |

  Scenario: relays count_tokens as well, and logs the route without the query
    When I POST through the proxy "/v1/messages/count_tokens" with the body '{}'
    Then the proxy response status is 200
    And the upstream request 0 has the url "/v1/messages/count_tokens"

  Scenario: a required beta already present is not sent twice, and values are trimmed
    When I POST through the proxy "/v1/messages" with the body '{}' and the headers:
      | anthropic-beta | oauth-2025-04-20 , x-1, |
    Then the upstream request 0 has the header "anthropic-beta" "oauth-2025-04-20,x-1"

  Scenario: no beta at all sends no beta header; without a usage log the session goes on
    Given the proxy is restarted without required betas
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the upstream request 0 has no header "anthropic-beta"
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 200

  Scenario: a JSON answer gives its model and tokens to the usage log
    When I POST through the proxy "/v1/messages?json=1" with the body '{}'
    Then the usage log holds one record matching:
      """
      {"status":200,"route":"/v1/messages","model":"claude-json","input_tokens":4,"output_tokens":2}
      """

  Scenario: the query of a route stays out of the usage log
    When I POST through the proxy "/v1/messages?beta=true" with the body '{}'
    Then the usage log holds one record matching:
      """
      {"status":200,"route":"/v1/messages"}
      """

  Scenario: hop-by-hop request headers do not reach the upstream, the host is the upstream's
    When I POST through the proxy with the raw headers:
      | proxy-authorization | a        |
      | proxy-connection    | b        |
      | te                  | trailers |
      | trailer             | x-t      |
      | keep-alive          | timeout=1 |
      | accept-encoding     | gzip     |
      | transfer-encoding   | chunked  |
      | upgrade             | h2c      |
      | x-kept              | yes      |
    Then the upstream request 0 has no header "proxy-authorization"
    And the upstream request 0 has no header "proxy-connection"
    And the upstream request 0 has no header "te"
    And the upstream request 0 has no header "trailer"
    And the upstream request 0 has no header "keep-alive"
    And the upstream request 0 has no header "transfer-encoding"
    And the upstream request 0 has no header "upgrade"
    And the upstream request 0 has the header "accept-encoding" "identity"
    And the upstream request 0 has the header "x-kept" "yes"
    And the upstream request 0 has the upstream's host

  Scenario: hop-by-hop response headers do not reach the client, the others do
    When I POST through the proxy with the raw headers:
      | x-kept | yes |
    Then the proxy response has the header "x-request-id" "r1"
    And the proxy response has the header "content-type" "text/event-stream"
    And the proxy response has the header "connection" "keep-alive"
    And the proxy response has no header "te"
    And the proxy response has no header "proxy-connection"
    And the proxy response has no header "upgrade"
    And the proxy response has no header "authorization"
    And the proxy response has no header "accept-encoding"

  Scenario: a refused route, and a refused session token, answer a typed error
    When I send "POST" to "/v1/models" through the proxy
    Then the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"permission_error","message":"route refused by the auth proxy"}}
      """
    And the proxy response has the header "content-type" "application/json"
    When I POST through the proxy "/v1/messages" with the body '{}' and the session token "wrong"
    Then the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"authentication_error","message":"session token required"}}
      """

  Scenario: an upstream that cannot be reached gives a typed 502
    Given the proxy is restarted over an upstream that refuses connections
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 502
    And the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"api_error","message":"upstream unreachable"}}
      """


  Scenario: an https upstream is reached over TLS only: a plain HTTP server behind an https URL gives 502
    Given the proxy is restarted over the upstream addressed as https
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 502
    And the upstream received no request

  Scenario: the usage log is private: its folder 700, the file 600
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the usage log has the mode 600 and its folder the mode 700

  Scenario: the proxy listens on 127.0.0.1 only
    Then the proxy refuses a connection on ::1

  Scenario: an answer the upstream breaks is broken for the client too
    When I POST through the proxy "/v1/messages?break=1" with the body '{}' and the answer breaks
    Then the proxy answer was cut

  Scenario: closing the proxy cuts a request in flight and refuses new connections
    When I POST through the proxy "/v1/messages?hold=1" with the body '{}' without waiting
    And the upstream received 1 request
    Then the proxy closes within 1000 ms
    And the request in flight was cut
    And the proxy refuses a connection on 127.0.0.1

  Scenario: a usage log that cannot be created refuses to start the proxy
    Then starting a proxy whose usage log is under a file fails

  # The answer is given and spent, whether or not a log takes its line (journal 444).
  Scenario Outline: the caller is told the answer of its own session, <log> a log
    Given the caller of the proxy is told each answer, <log> a usage log
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 200
    And the caller was told one answer of the model "claude-test"
    When I POST through the proxy "/v1/messages" with the body '{}' and the session token "wrong"
    Then the caller was told one answer of the model "claude-test"

    Examples:
      | log     |
      | without |
      | with    |

  Scenario: the caller is told an answer that the usage log cannot take
    Given the caller of the proxy is told each answer, with a usage log
    And the usage log can no longer be written
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 200
    And the caller was told one answer of the model "claude-test"

  Scenario: a usage log that can no longer be written stops the proxy, which says so
    Given the usage log can no longer be written
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 200
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 503
    And the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"api_error","message":"usage log unwritable: the auth proxy refuses every request until it restarts"}}
      """
    And the upstream received 1 request
    When I POST through the proxy "/v1/messages" with the body '{}' and the session token "wrong"
    Then the proxy response status is 401

  Scenario: a request whose body was on the way when the usage log stopped the proxy sends nothing (503)
    Given the usage log can no longer be written
    When I send through the proxy the headers of '{}' to "/v1/messages" and wait for the proxy to ask for the body
    And I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 200
    When I send through the proxy the body I held
    Then the proxy response status is 503
    And the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"api_error","message":"usage log unwritable: the auth proxy refuses every request until it restarts"}}
      """
    And the upstream received 1 request

  Scenario: in api-key scheme, relays POST /v1/messages with x-api-key, no authorization, and drops OAuth-only betas while keeping non-OAuth betas
    Given the proxy is restarted in "x-api-key" scheme with the host credential "api-key-for-tests" and the betas "oauth-2025-04-20,custom-beta"
    When I POST through the proxy "/v1/messages?beta=true" with the body '{"model":"m"}' and the headers:
      | anthropic-beta | x-1                  |
      | authorization  | Bearer must-not-pass |
    Then the proxy response status is 200
    And the upstream received 1 request
    And the upstream request 0 has the header "x-api-key" "api-key-for-tests"
    And the upstream request 0 has no header "authorization"
    And the upstream request 0 has the header "anthropic-beta" "x-1,custom-beta"

  Scenario: in api-key scheme with only OAuth betas configured, sends no anthropic-beta header when the caller sends none
    Given the proxy is restarted in "x-api-key" scheme with the host credential "api-key-for-tests" and the betas "oauth-2025-04-20"
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 200
    And the upstream received 1 request
    And the upstream request 0 has the header "x-api-key" "api-key-for-tests"
    And the upstream request 0 has no header "authorization"
    And the upstream request 0 has no header "anthropic-beta"

  Scenario: in api-key scheme, answers 503 without detail when the host credential cannot be read
    Given the proxy is restarted in "x-api-key" scheme with a host credential that fails with "detail that must not leak"
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 503
    And the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"api_error","message":"host credential unavailable: check the API key command of the host"}}
      """

  # expected because: « Pour l'opérateur, une panne qu'il ne peut pas diagnostiquer est un défaut de notre code » (journal 284) : le proxy garde le statut, le type, le message borné et cité, et le request-id de l'amont
  Scenario: a refusal of the upstream keeps its status, type, quoted message and request-id, in the usage log and for the operator; the client gets it unchanged
    Given the upstream answers the next request with 400, the request-id "req_011CSHoEeqs5C35K2UUqR7Fy" and the body '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'
    When I POST through the proxy "/v1/messages" with the body '{"model":"m","system":"SECRET-PROMPT"}'
    Then the proxy response status is 400
    And the proxy response body is '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'
    And the usage log holds one record matching:
      """
      {"status":400,"route":"/v1/messages","error_type":"invalid_request_error","error_message":"\"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.\"","request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}
      """
    And the proxy counts 1 refused answer, the last read '400 invalid_request_error "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." request-id req_011CSHoEeqs5C35K2UUqR7Fy'
    And the usage log does not contain "SECRET-PROMPT"
    And the usage log does not contain "host-credential"
    And the usage log does not contain "session-token-for-tests"

  # expected because: un amont fidèle reflète des parties de la requête telles quelles (le 404 nomme le modèle demandé) : le jeton que la session présente au proxy ne revient jamais au journal ni à l'opérateur (journal 284, relecture de la #303)
  Scenario: a faithful upstream that names the model asked for gives back the session token: the message is withheld, the token kept nowhere
    Given the upstream answers the next request with 404, the request-id "req_model" and the body '{"type":"error","error":{"type":"not_found_error","message":"model: <model received>"}}'
    When I POST through the proxy "/v1/messages" with the body '{"model":"session-token-for-tests"}'
    Then the proxy response status is 404
    And the proxy counts 1 refused answer, the last read '404 not_found_error message withheld: it carries a credential of the request request-id req_model'
    And the usage log does not contain "session-token-for-tests"
    And the usage log does not contain "host-credential"

  # expected because: « la session envoie elle-même `model` égal à la moitié de son jeton, et l'amont fidèle le reflète » (relecture de ada34f5b) : 16 caractères consécutifs d'un identifiant de la requête, en toute casse, retiennent le message
  Scenario Outline: a faithful upstream that names the model asked for gives back a part of the session token the session sent: <case>
    Given the upstream answers the next request with 404, the request-id "req_model" and the body '{"type":"error","error":{"type":"not_found_error","message":"model: <model received>"}}'
    When I POST through the proxy "/v1/messages" with the body '{"model":"<part>"}'
    Then the proxy response status is 404
    And the proxy counts 1 refused answer, the last read '404 not_found_error message withheld: it carries a credential of the request request-id req_model'
    And the usage log does not contain "<part>"

    Examples:
      | case                                  | part              |
      | its first 16 characters               | session-token-fo  |
      | its last 16 characters, in upper case | -TOKEN-FOR-TESTS  |

  Scenario: a refusal of the proxy itself, by its policy, is no answer of the upstream: it is not counted
    When I POST through the proxy "/v1/messages" with the body '{"model":"m","temperature":1}'
    Then the proxy response status is 403
    And the proxy counts no refused answer

  # expected because: « La lecture du corps n'avait déjà pas de borne sur main : borne-la, au minimum pour les réponses en erreur, avec un refus nommé au-delà ; ne touche pas au flux des réponses 2xx » (relecture de la #303)
  Scenario: an error body over 65536 bytes is not read: the client gets it whole, the operator reads that it was not read
    Given the upstream answers the next request with 400, the request-id "req_huge" and an error body of 65537 bytes
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 400
    And the proxy response body is the 65537 bytes the upstream sent
    And the proxy counts 1 refused answer, the last read '400 no error type message not read: the error body is over 65536 bytes request-id req_huge'

  Scenario: an error body of 65536 bytes is read
    Given the upstream answers the next request with 400, the request-id "req_edge" and an error body of 65536 bytes
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 400
    And the proxy response body is the 65536 bytes the upstream sent
    And the last refused answer the proxy counts reads 400 invalid_request_error, then 300 times "a" and "…" quoted, then request-id req_edge

  # expected because: « Un 401 retenu hors borne doit rester un 401, avec un corps nommé, et pas devenir un 502 : un client lit un 502 comme passager et rejoue » (relecture de ada34f5b)
  Scenario: a held 401 whose body is over 65536 bytes stays a 401, named, and nothing of it is read
    Given the upstream answers the next request with 401, the request-id "req_held" and an error body of 70000 bytes
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 401
    And the proxy response body is exactly:
      """
      {"type":"error","error":{"type":"authentication_error","message":"upstream error body over 65536 bytes"}}
      """
    And the proxy counts 1 refused answer, the last read '401 no error type message not read: the error body is over 65536 bytes request-id req_held'

  # expected because: « ne touche pas au flux des réponses 2xx » (relecture de la #303) : la borne d'un corps d'erreur ne coupe pas la lecture d'une réponse 2xx
  Scenario: an answer of 2xx over 65536 bytes is read whole, and its usage kept
    Given the upstream answers the next request with 200 and the body '{"model":"m","content":"<padding>","usage":{"input_tokens":3,"output_tokens":7}}', its <padding> as many "a" as make 70000 bytes
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 200
    And the usage log holds one record matching:
      """
      {"status":200,"route":"/v1/messages","model":"m","input_tokens":3,"output_tokens":7}
      """

  # expected because: le message est coupé « jamais au milieu d'une paire de substitution » (journal 284) : un caractère coupé entre deux morceaux du corps ne l'est pas davantage
  Scenario: an error message whose character is cut between two chunks of the body is read as it was sent
    Given the upstream answers the next request with 400, the request-id "req_cut" and the body '{"type":"error","error":{"type":"invalid_request_error","message":"café"}}' in two pieces, cut inside its "é"
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 400
    And the proxy counts 1 refused answer, the last read '400 invalid_request_error "café" request-id req_cut'

  # expected because: « Rends les octets à l'identique » (relecture de 6536b8f3) : un 401 retenu puis rendu au client l'est octet pour octet, sa longueur annoncée comprise
  Scenario: a held 401 given back to the client is given byte for byte, an invalid UTF-8 byte and its content-length included
    Given the upstream answers the next request with 401, the request-id "req_byte" and the body '{"type":"error","error":{"type":"authentication_error","message":"bad <byte> here"}}' whose "<byte>" is the byte 0xff, with its content-length
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 401
    And the proxy response body is the bytes the upstream sent

  # expected because: « `modelOf` écrit le `model` de la réponse dans le journal d'usage, brut » (relecture de 6536b8f3) : un modèle qui reflète le jeton de la session n'atteint pas le journal
  Scenario: an answer whose model reflects the session token keeps no model, and the token is kept nowhere
    Given the upstream answers the next request with 200, no request-id and the body '{"model":"<model received>","usage":{"input_tokens":1}}'
    When I POST through the proxy "/v1/messages" with the body '{"model":"session-token-for-tests"}'
    Then the proxy response status is 200
    And the usage log holds one record whose keys are exactly "at, status, route, input_tokens"
    And the usage log does not contain "session-token-for-tests"

  Scenario: an answer the upstream gives is no refusal: nothing is counted, and its record keeps no reason
    Given the upstream answers the next request with 200, the request-id "req_ok" and the body '{"model":"m","usage":{"input_tokens":1}}'
    When I POST through the proxy "/v1/messages" with the body '{}'
    Then the proxy response status is 200
    And the proxy counts no refused answer
    And the usage log holds one record whose keys are exactly "at, status, route, model, input_tokens"

  # expected because: « une copie cassée à chaque nouvelle frontière (corps d'erreur hostile : énorme, caractères de contrôle, JSON invalide, champ absent) » (journal 284)
  Scenario Outline: a hostile error body of the upstream: <case>
    Given the upstream answers the next request with <status>, <id> and the body '<body>'
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is <status>
    And the proxy counts 1 refused answer, the last read '<operator>'
    And the usage log holds no raw control, bidirectional or zero-width character
    And the last refused answer the proxy counts holds no raw control, bidirectional or zero-width character
    And the usage log does not contain "host-credential"

    Examples:
      | case                                                     | status | id                               | body                                                                                                                  | operator                                                                                                     |
      | a body that is not JSON keeps the status and the id      | 502    | the request-id "req_html"        | <html>bad gateway</html>                                                                                              | 502 no error type no error message request-id req_html                                                       |
      | an error without a message, and no request-id           | 529    | no request-id                    | {"type":"error","error":{"type":"overloaded_error"}}                                                                  | 529 overloaded_error no error message no request-id                                                          |
      | a body without an error object                           | 500    | no request-id                    | {"type":"error"}                                                                                                      | 500 no error type no error message no request-id                                                             |
      | a message that is not a string                           | 400    | no request-id                    | {"type":"error","error":{"type":"invalid_request_error","message":{"text":"x"}}}                                      | 400 invalid_request_error no error message no request-id                                                     |
      | the request id of the body when the header has none      | 404    | no request-id                    | {"type":"error","error":{"type":"not_found_error","message":"model: claude-nope"},"request_id":"req_body"}            | 404 not_found_error "model: claude-nope" request-id req_body                                                 |
      | a request id that is no identifier is left out           | 429    | the request-id "req 1;x"         | {"type":"error","error":{"type":"rate_limit_error","message":"slow down"},"request_id":"req\\u001b[2J"}               | 429 rate_limit_error "slow down" no request-id                                                               |
      | escapes, bidi and a line feed in the message are quoted  | 400    | the request-id "req_esc"         | {"type":"error","error":{"type":"invalid_request_error","message":"\\u001b[2J\\u001b]0;pwn\\u0007\\nSPEC_OK fake \\u202egnp.exe\\u200b`x`"}} | 400 invalid_request_error "\\u001b[2J\\u001b]0;pwn\\u0007\\nSPEC_OK fake \\u202egnp.exe\\u200b\\u0060x\\u0060" request-id req_esc |
      | a type that is no identifier is quoted                   | 400    | the request-id "req_type"        | {"type":"error","error":{"type":"evil\\u202e\\u001b[0m","message":"m"}}                                               | 400 "evil\\u202e\\u001b[0m" "m" request-id req_type                                                          |
      | a message that carries the credential sent is withheld   | 401    | the request-id "req_key"         | {"type":"error","error":{"type":"authentication_error","message":"invalid bearer host-credential"}}                   | 401 authentication_error message withheld: it carries a credential of the request request-id req_key                 |
      | a message that carries a credential shape is withheld    | 401    | the request-id "req_shape"       | {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key <anthropic api key>"}}   | 401 authentication_error message withheld: it carries a credential shape (anthropic-api-key) request-id req_shape               |
      | a request-id that is the credential sent is left out     | 401    | the request-id "host-credential" | {"type":"error","error":{"type":"authentication_error","message":"m"}}                                                | 401 authentication_error "m" no request-id                                                                   |
      | a request id that is a credential shape is left out      | 401    | no request-id                    | {"type":"error","error":{"type":"authentication_error","message":"m"},"request_id":"<github token>"}                  | 401 authentication_error "m" no request-id                                                                   |
      | a type that carries the credential sent is not kept      | 400    | the request-id "req_tkey"        | {"type":"error","error":{"type":"bad host-credential","message":"m"}}                                                 | 400 no error type "m" request-id req_tkey                                                                    |
      | a type that carries a credential shape is not kept       | 400    | the request-id "req_tshape"      | {"type":"error","error":{"type":"<anthropic api key>","message":"m"}}                                                 | 400 no error type "m" request-id req_tshape                                                                  |
      | a JSON body that is null                                 | 500    | the request-id "req_null"        | null                                                                                                                  | 500 no error type no error message request-id req_null                                                       |

  Scenario: an enormous message of the upstream is cut at 300 code points, never inside a pair, then quoted
    Given the upstream answers the next request with 400 and an error whose message is 10000 times "😀"
    When I POST through the proxy "/v1/messages" with the body '{"model":"m"}'
    Then the proxy response status is 400
    And the usage log is shorter than 4000 bytes
    And the usage log holds no raw control, bidirectional or zero-width character
    And the last refused answer the proxy counts reads 400 invalid_request_error, then 300 times "😀" and "…" quoted, then request-id req_big
