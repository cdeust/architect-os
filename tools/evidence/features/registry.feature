Feature: The registry of DOIs

  Scenario Outline: the Registry contract holds for <adapter>
    Given the evidence registry adapter "<adapter>"
    When the evidence registry looks up "<doi>"
    Then the evidence lookup is "<kind>" titled "<title>" of year "<year>", retracted "<retracted>"

    Examples:
      | adapter   | doi                            | kind        | title                                                                                                                  | year | retracted |
      | doi-org   | 10.1145/3597503.3639187        | found       | Using an LLM to Help With Code Understanding                                                                           | 2024 | false     |
      | doi-org   | 10.1016/S0140-6736(97)11096-0  | found       | RETRACTED: Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children | 1998 | true      |
      | doi-org   | 10.48550/arXiv.1706.03762      | found       | Attention Is All You Need                                                                                              | 2017 | false     |
      | doi-org   | 10.1234/does-not-exist-xyz     | unknown     |                                                                                                                        | none | false     |
      | doi-org   | 10.1234/down                   | unavailable |                                                                                                                        | none | false     |
      | doi-org   | 10.1234/elsewhere              | elsewhere   |                                                                                                                        | none | false     |
      | in-memory | 10.1145/3597503.3639187        | found       | Using an LLM to Help With Code Understanding                                                                           | 2024 | false     |
      | in-memory | 10.1016/S0140-6736(97)11096-0  | found       | RETRACTED: Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children | 1998 | true      |
      | in-memory | 10.48550/arXiv.1706.03762      | found       | Attention Is All You Need                                                                                              | 2017 | false     |
      | in-memory | 10.1234/does-not-exist-xyz     | unknown     |                                                                                                                        | none | false     |
      | in-memory | 10.1234/down                   | unavailable |                                                                                                                        | none | false     |
      | in-memory | 10.1234/elsewhere              | elsewhere   |                                                                                                                        | none | false     |

  Scenario: doi.org receives one plain GET with the two headers, no limit of time, and follows nothing by itself
    Given the evidence doi.org adapter over the recorded fetch
    When the evidence registry looks up "10.1145/3597503.3639187"
    Then the evidence fetch received one request to "https://doi.org/10.1145/3597503.3639187"
    And the evidence fetch request is a GET with exactly the two headers of the design note

  Scenario: the parentheses of a DOI are percent-encoded
    Given the evidence doi.org adapter over the recorded fetch
    When the evidence registry looks up "10.1016/S0140-6736(97)11096-0"
    Then the evidence fetch received one request to "https://doi.org/10.1016/S0140-6736%2897%2911096-0"

  Scenario: every character outside the unreserved set is encoded as upper case UTF-8 bytes
    Given the evidence doi.org adapter over the recorded fetch
    When the evidence registry looks up "10.1234/a!'*b+é?#%\u0001_~.-"
    Then the evidence fetch received one request to "https://doi.org/10.1234/a%21%27%2Ab%2B%C3%A9%3F%23%25%01_~.-"

  # expected because: https://url.spec.whatwg.org/#path-state removes the segments `.` and `..` of a path
  Scenario Outline: the DOI <doi>, whose address would name another DOI, is unknown and asks nothing
    Given the evidence doi.org adapter over the recorded fetch
    When the evidence registry looks up "<doi>"
    Then the evidence lookup is "unknown" titled "" of year "none", retracted "false"
    And the evidence fetch received no request

    Examples:
      | doi                                |
      | 10.1234/../10.1145/3597503.3639187 |
      | 10.1234/a/../b                     |
      | 10.1234/./b                        |
      | 10.1234/..                         |

  Scenario Outline: the DOI <doi>, whose dots are no segment of its address, is asked as it is
    Given the evidence doi.org adapter over the recorded fetch
    When the evidence registry looks up "<doi>"
    Then the evidence fetch received one request to "https://doi.org/<path>"

    Examples:
      | doi              | path                 |
      | 10.1234/...      | 10.1234/...          |
      | 10.1234/a..b//.c | 10.1234/a..b//.c     |
      | 10.1234/%2e%2e/b | 10.1234/%252e%252e/b |

  Scenario Outline: doi.org is unavailable when <cause>
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch answers "10.1234/odd" with status <status> and body '<body>'
    When the evidence registry looks up "10.1234/odd"
    Then the evidence lookup is unavailable with the detail "<detail>"

    Examples:
      | cause                        | status | body                                      | detail                                         |
      | the status is 500            | 500    | {}                                        | status 500                                     |
      | the status is 429            | 429    | {}                                        | status 429                                     |
      | the status is 201            | 201    | {"title":"A title"}                       | status 201                                     |
      | the body is not JSON         | 200    | <html>                                    | body is not JSON                               |
      | the body is null             | 200    | null                                      | title is missing or holds no letter or digit   |
      | the body is a list           | 200    | []                                        | title is missing or holds no letter or digit   |
      | the title is missing         | 200    | {"issued":{"date-parts":[[2024]]}}        | title is missing or holds no letter or digit   |
      | the title is not a string    | 200    | {"title":42}                              | title is missing or holds no letter or digit   |
      | the title holds no letter    | 200    | {"title":"-- ! --"}                       | title is missing or holds no letter or digit   |

  Scenario: a 200 without any body is unavailable
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch answers "10.1234/odd" with status 200 and no body
    When the evidence registry looks up "10.1234/odd"
    Then the evidence lookup is unavailable with the detail "body is not JSON"

  Scenario Outline: a body of <size> bytes sent in chunks of <chunk> bytes is read
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch answers "10.1234/odd" with a JSON body of <size> bytes sent in chunks of <chunk> bytes
    When the evidence registry looks up "10.1234/odd"
    Then the evidence lookup is found with the title "A title"

    Examples:
      | size    | chunk   |
      | 1048576 | 1048576 |
      | 1048576 | 4096    |
      | 5242880 | 614400  |

  Scenario: a thrown fetch is unavailable and names its cause
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch fails for "10.1234/odd" with "socket hang up"
    When the evidence registry looks up "10.1234/odd"
    Then the evidence lookup is unavailable with the detail "fetch failed: Error: socket hang up"

  Scenario Outline: the year is read only from an integer first date part (<case>)
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch answers "10.1234/odd" with status 200 and body '<body>'
    When the evidence registry looks up "10.1234/odd"
    Then the evidence lookup year is "<year>"

    Examples:
      | case             | body                                                    | year |
      | no issued        | {"title":"A title"}                                     | none |
      | empty date parts | {"title":"A title","issued":{"date-parts":[]}}          | none |
      | empty first part | {"title":"A title","issued":{"date-parts":[[]]}}        | none |
      | not an integer   | {"title":"A title","issued":{"date-parts":[[2024.5]]}}  | none |
      | a string         | {"title":"A title","issued":{"date-parts":[["2024"]]}}  | none |
      | year only        | {"title":"A title","issued":{"date-parts":[[2017]]}}    | 2017 |
      | year and month   | {"title":"A title","issued":{"date-parts":[[1998,2]]}}  | 1998 |

  Scenario Outline: a retraction is read from the entries of updated-by (<case>)
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch answers "10.1234/odd" with status 200 and body '<body>'
    When the evidence registry looks up "10.1234/odd"
    Then the evidence lookup retracted flag is "<retracted>"

    Examples:
      | case                  | body                                                                  | retracted |
      | no updated-by         | {"title":"A title"}                                                   | false     |
      | a correction only     | {"title":"A title","updated-by":[{"type":"correction"}]}              | false     |
      | not a list            | {"title":"A title","updated-by":{"type":"retraction"}}                | false     |
      | a retraction          | {"title":"A title","updated-by":[{"type":"retraction"}]}              | true      |
      | after malformed items | {"title":"A title","updated-by":[3,null,{"type":"retraction"}]}       | true      |

  # expected because: journal §492, a body cut in the middle is a registry that did not answer, for that DOI alone
  Scenario: a body cut before its end is unavailable
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch cuts the body of "10.1234/odd" with "terminated"
    When the evidence registry looks up "10.1234/odd"
    Then the evidence lookup is unavailable with the detail "fetch failed: Error: terminated"

  # expected because: journal §492, only a 200 carries the record, so only its body can fail the lookup
  Scenario Outline: the status <status> gives its verdict without its body, which is let go
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch answers "10.1234/odd" with status <status> and a body that fails with "terminated"
    When the evidence registry looks up "10.1234/odd"
    Then the evidence lookup is <verdict>
    And the evidence fetch let the body go

    Examples:
      | status | verdict                                      |
      | 404    | "unknown" titled "" of year "none", retracted "false" |
      | 503    | unavailable with the detail "status 503"     |

  Scenario: a redirection is followed without its body
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch redirects "https://doi.org/10.1234/a" to "https://api.crossref.org/a" with a body that fails
    And the evidence fetch answers the address "https://api.crossref.org/a" with the title "A title"
    When the evidence registry looks up "10.1234/a"
    Then the evidence lookup is found with the title "A title"

  Scenario: a 404 without any body is unknown
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch answers "10.1234/odd" with status 404 and no body
    When the evidence registry looks up "10.1234/odd"
    Then the evidence lookup is "unknown" titled "" of year "none", retracted "false"

  # source: https://citation.doi.org/docs.html, https://support.datacite.org/docs/datacite-content-resolver and
  # https://www.medra.org/en/guide.htm name the service each agency answers with
  Scenario Outline: the metadata service of <agency> is followed
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch redirects "https://doi.org/10.1234/a" to "<service>/10.1234/a"
    And the evidence fetch answers the address "<service>/10.1234/a" with the title "A title"
    When the evidence registry looks up "10.1234/a"
    Then the evidence lookup is found with the title "A title"
    And the evidence fetch asked, in order, for "https://doi.org/10.1234/a <service>/10.1234/a"

    Examples:
      | agency   | service                    |
      | Crossref | https://api.crossref.org   |
      | DataCite | https://data.crosscite.org |
      | mEDRA    | https://data.medra.org     |

  # source: https://fetch.spec.whatwg.org/#redirect-status
  Scenario Outline: an answer <status> sends the request on to its address
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch answers "10.1234/a" with status <status>, body '' and the address "https://api.crossref.org/a"
    And the evidence fetch answers the address "https://api.crossref.org/a" with the title "A title"
    When the evidence registry looks up "10.1234/a"
    Then the evidence lookup is found with the title "A title"

    Examples:
      | status |
      | 301    |
      | 302    |
      | 303    |
      | 307    |
      | 308    |

  Scenario Outline: an answer <status> is no redirection, whatever address it names
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch answers "10.1234/a" with status <status>, body '{"title":"A title"}' and the address "https://api.crossref.org/a"
    When the evidence registry looks up "10.1234/a"
    Then the evidence lookup is <verdict>
    And the evidence fetch received one request to "https://doi.org/10.1234/a"

    Examples:
      | status | verdict                                                  |
      | 200    | "found" titled "A title" of year "none", retracted "false" |
      | 300    | unavailable with the detail "status 300"                 |
      | 404    | "unknown" titled "" of year "none", retracted "false"      |

  Scenario: a redirection relative to doi.org is followed there
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch redirects "https://doi.org/10.1234/a" to "/10.1234/b"
    And the evidence fetch answers the address "https://doi.org/10.1234/b" with the title "A title"
    When the evidence registry looks up "10.1234/a"
    Then the evidence lookup is found with the title "A title"

  Scenario Outline: a redirection to <case> is not followed
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch redirects "https://doi.org/10.1234/a" to "<location>"
    When the evidence registry looks up "10.1234/a"
    Then the evidence lookup names the host "<host>"
    And the evidence fetch received one request to "https://doi.org/10.1234/a"

    Examples:
      | case                                | location                          | host                            |
      | an unknown host                     | https://elsewhere.invalid/a       | https://elsewhere.invalid       |
      | a loopback service                  | http://127.0.0.1:8080/a           | http://127.0.0.1:8080           |
      | a known host without encryption     | http://api.crossref.org/a         | http://api.crossref.org         |
      | a host that starts like a known one | https://doi.org.elsewhere.invalid | https://doi.org.elsewhere.invalid |

  Scenario: redirections that come back to an address already asked end there
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch redirects "https://doi.org/10.1234/a" to "https://api.crossref.org/a"
    And the evidence fetch redirects "https://api.crossref.org/a" to "https://doi.org/10.1234/a"
    When the evidence registry looks up "10.1234/a"
    Then the evidence lookup is unavailable with the detail "the redirections come back to https://doi.org/10.1234/a"
    And the evidence fetch asked, in order, for "https://doi.org/10.1234/a https://api.crossref.org/a"

  Scenario: a redirection without an address is unavailable
    Given the evidence doi.org adapter over the recorded fetch
    And the evidence fetch answers "10.1234/odd" with status 302 and body ''
    When the evidence registry looks up "10.1234/odd"
    Then the evidence lookup is unavailable with the detail "status 302"
