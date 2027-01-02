@openai-offline
Feature: The host relays the native Responses protocol

  Scenario: Native tool calls, results and a new notification retain their wire bytes
    Then the host relays two native Responses requests byte for byte

  Scenario: Only the final two CRLFs need to be retained across chunks
    Then the stream verifier keeps at most four trailing characters across every split

  Scenario: A deadline reached during a request is distinguished from revocation
    Then the response log identifies a transport timeout without an HTTP status

  Scenario Outline: A refusal records bounded diagnostics outside the receipt
    Then only the host sees the failure at "<phase>" with HTTP status "<status>" for "<case>"

    Examples:
      | case                  | phase       | status |
      | account failure       | account     |        |
      | network failure       | transport   |        |
      | bodyless refusal      | http        | 403    |
      | invalid HTTP status   | http        |        |
      | cut before the answer | transport   |        |
      | http error            | http        | 403    |
      | rate limit            | http        | 429    |
      | wrong type            | envelope    | 200    |
      | cut                   | stream      | 200    |
      | cut in the answer     | stream      | 200    |
      | named error           | error-event | 200    |
      | anonymous error       | error-event | 200    |
      | invalid usage         | terminal    | 200    |
      | wrong model           | model       | 200    |
      | client start          | client      | 200    |
      | client write          | client      | 200    |
      | token excess          | tokens      | 200    |
      | output excess         | bytes       | 200    |

  Scenario Outline: Only an admitted run can dispatch to the upstream
    Then the Responses proxy rejects "<request>" before upstream access

    Examples:
      | request         |
      | wrong method    |
      | wrong route     |
      | wrong token     |
      | other run       |
      | revoked run     |
      | other model     |
      | duplicate model |
      | store true      |
      | stream false    |
      | hosted tool     |
      | hosted input tool |
      | bytes           |

  Scenario Outline: Terminal truth comes from the provider
    Then the host records "<wire>" as "<result>" and refuses another dispatch

    Examples:
      | wire           | result             |
      | failed         | failed             |
      | incomplete     | incomplete         |
      | cut            | MODEL_REQUEST_CUT  |
      | wrong model    | RESPONSES_MODEL    |
      | invalid usage  | RESPONSES_STREAM   |
      | token excess   | RESPONSES_BUDGET   |
      | output excess  | RESPONSES_STREAM   |
      | http error     | RESPONSES_STREAM   |
      | wrong type     | RESPONSES_STREAM   |

  Scenario Outline: An answer for another model names it only when it has the form of a name
    Then an answer for the model "<received>" is refused and shows "<shown>"

    Examples:
      | received          | shown         |
      | gpt-6.9-other     | gpt-6.9-other |
      | Bearer of a token |               |

  Scenario Outline: The host learns that a request was cut, and how long to wait
    Then a request "<kind>" keeps its own name, and its receipt says that nothing was observed

    Examples:
      | kind                  |
      | cut before the answer |
      | cut in the answer     |

  Scenario Outline: What comes after a whole answer does not lose it, unless it is wrong
    Then an answer followed by "<what>" is "<result>"

    Examples:
      | what                    | result           |
      | a lost connection       | completed        |
      | an unknown failure      | RESPONSES_STREAM |
      | the end of the session  | RESPONSES_STREAM |

  Scenario Outline: The observer meters only the documented terminal
    Then the proxy observes the "<stream>" fixture as "<status>"

    Examples:
      | stream                 | status      |
      | named completed        | completed   |
      | both terminal events   | interrupted |
      | label mismatch         | interrupted |
      | other model without usage | interrupted |
      | payload mismatch       | interrupted |
      | named malformed        | interrupted |
      | failed without usage   | failed      |
      | incomplete without usage | incomplete |
      | completed without usage | interrupted |
      | invalid UTF8           | interrupted |
      | interrupted body       | interrupted |
      | orphan terminal bytes  | cut         |
      | end in a character     | cut         |
      | unknown extension      | completed   |
      | unknown SSE field      | completed   |
      | trailing invalid UTF8  | interrupted |

  Scenario Outline: A run reserves and meters each resource independently
    Then the proxy enforces the "<boundary>" limit with an upstream witness

    Examples:
      | boundary |
      | requests |
      | tokens |
      | no token bound |
      | request bytes |
      | total bytes |
      | concurrent |
      | revoke during access |
      | revoke during fetch |
      | revoke during stream |
      | revoke at EOF |
      | invalid budget |
      | deadline |

  Scenario: The native namespace and custom tool are preserved with quoted input
    Then the host forwards namespaced custom tools and escaped JSON input

  Scenario: Malformed UTF-8 in a native request cannot dispatch
    Then the host refuses an invalid UTF-8 request before retrieving the account token

  Scenario: Event stream media types are case-insensitive
    Then a mixed-case Responses stream reaches the client unchanged

  Scenario Outline: Only an SSE response with a body can begin delivery
    Then a response with "<envelope>" is disposed with only "<reason>" in the private diagnostic

    Examples:
      | envelope                            | reason       |
      | missing content type                | missing-type |
      | empty body                          | missing-body |
      | application/json                    | json         |
      | TEXT/HTML                           | html         |
      | text/plain                          | plain        |
      | application/octet-stream            | binary       |
      | text/event-stream-other             | other        |
      | text/event-stream, application/json | other        |
      | application/private-marker          | other        |

  Scenario Outline: A subscription response without a declared type must be verified before delivery
    Then the subscription relay handles "<case>" as "<result>" before exposing any bytes

    Examples:
      | case                 | result    |
      | named events         | completed |
      | data only            | completed |
      | final marker         | completed |
      | early marker         | refused   |
      | named marker         | refused   |
      | invalid marker       | refused   |
      | late delta           | refused   |
      | duplicate start      | refused   |
      | incomplete delimiter | refused   |
      | unfinished suffix    | refused   |
      | wrong delta label    | refused   |
      | missing creation     | refused   |
      | empty creation       | refused   |
      | empty chunks         | completed |
      | revoked at delivery  | revoked   |
      | empty stream         | refused   |
      | JSON body            | refused   |
      | HTML body            | refused   |
      | non-SSE prefix       | refused   |
      | missing start        | refused   |
      | wrong start status   | refused   |
      | wrong object         | refused   |
      | empty id             | refused   |
      | wrong start model    | refused   |
      | wrong label          | refused   |
      | foreign event        | refused   |
      | missing terminal     | refused   |
      | duplicate terminal   | refused   |
      | changed id           | refused   |
      | changed model        | refused   |
      | invalid usage        | refused   |
      | error event          | refused   |
      | failed               | refused   |
      | incomplete           | refused   |
      | cut after terminal   | refused   |
      | invalid UTF-8        | refused   |
      | byte limit           | refused   |
      | token limit          | refused   |
      | explicit JSON        | refused   |
      | explicit empty type  | refused   |
      | compressed           | refused   |
      | HTTP refusal         | refused   |

  Scenario Outline: The scoped host listener authenticates before admitting a body
    Then the HTTP Responses listener observes "<case>" at the host boundary

    Examples:
      | case |
      | native bytes |
      | missing authorization |
      | wrong scheme |
      | wrong token |
      | unknown route |
      | other method |
      | request too large |
      | bad JSON |
      | cut response |
      | token limit |

  Scenario Outline: Each HTTP listener admits one bounded exchange
    Then the Responses listener handles "<operation>" while the first upload is incomplete

    Examples:
      | operation |
      | concurrent request |
      | builder exits |

  Scenario: The host listener binds only to loopback and closes outstanding connections
    Then the host binds and tears down the Step listener on loopback

  Scenario: Native response headers can precede the first event
    Then the HTTP relay delivers headers before the first provider chunk and omits an absent turn state
