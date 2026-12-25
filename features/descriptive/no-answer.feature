Feature: a program that GitHub leaves without an answer says so, its job starts again, and nothing is done twice
  Journal 445. A refusal of GitHub is an answer, that a wait does not change; a silence says nothing of what was asked. The
  table `reply` of rattle/github_wait says which is which, and .github/claude/silence.py gives it the words of `gh`. A
  program that ends for want of an answer writes one fixed line, and scripts/ci_job_retry.py runs its job again
  (job-retry.feature). What the job did before stays, the write whose answer was lost too: it is found again.

  Scenario: a message of gh about what GitHub refused is an answer
    Then gh had an answer about what it asked for when it writes:
      | gh: Not Found (HTTP 404)                                                                              |
      | gh: Reference exists (HTTP 422)                                                                       |
      | gh: Conflict (HTTP 409)                                                                               |
      | gh: Problems parsing JSON (HTTP 400)                                                                  |
      | gh: Bad credentials (HTTP 401)                                                                        |
      | gh: Resource not accessible by integration (HTTP 403)                                                 |
      | gh: Pull Request is not mergeable (HTTP 405)                                                          |
      | gh: Required status check "merge" is failing. (HTTP 405)                                              |
      | gh: 7 of 11 required status checks have not succeeded: 5 expected and 1 failing. (HTTP 405)           |
      | gh: 2 of 3 required status checks are expected.\nRequired status check "merge" is failing. (HTTP 405) |
      | HTTP 499: no name (https://api.github.com/x)                                                          |
      | GraphQL: Could not resolve to a PullRequest with the number of 7. (repository.pullRequest)            |
      | GraphQL: Resource not accessible by integration (addComment)                                          |
      | gh: Expected branch to point to another commit                                                        |

  Scenario: a message of gh about what GitHub did not say is a silence
    Then gh had no answer about what it asked for when it writes:
      | gh: HTTP 502                                                                                             |
      | gh: Server Error (HTTP 500)                                                                              |
      | gh: API rate limit exceeded for installation ID 7. (HTTP 403)                                            |
      | gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403) |
      | gh: Base branch was modified. Review and try the merge again. (HTTP 405)                                 |
      | gh: Head branch was modified. Review and try the merge again. (HTTP 409)                                 |
      | gh: HTTP 408                                                                                             |
      | gh: Too Many Requests (HTTP 429)                                                                         |
      | gh: Moved (HTTP 399)                                                                                     |
      | GraphQL: API rate limit already exceeded for user ID 7.                                                  |
      | GraphQL: Something went wrong while executing your query on 2026-12-24T10:00:00Z.                        |
      | GraphQL: was submitted too quickly (addComment)                                                          |
      | gh: Required status check "merge" is expected. (HTTP 405)                                                |
      | gh: Required status check "merge" is pending. (HTTP 405)                                                 |
      | gh: 2 of 2 required status checks are expected. (HTTP 405)                                               |
      | gh: Repository rule violations found\n\n2 of 3 required status checks are expected.\n\n (HTTP 405)       |
      | gh: 11 of 12 required status checks have not succeeded: 10 expected and 1 pending. (HTTP 405)            |
      | HTTP 429: too many requests, asked for HTTP 404 (https://api.github.com/graphql)\nHTTP 504               |
      | error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com           |
      |                                                                                                          |

  Scenario Outline: a program that <what> goes on, or ends, as it has to
    Then a program that asks GitHub and <what> takes it for <taken>

    Examples:
      | what                           | taken                           |
      | is answered                    | answer b'it\\n'                 |
      | is told HTTP 502 as gh exits 4 | silence sh exited 4 4 True      |
      | is told HTTP 404 as gh exits 4 | refusal CalledProcessError      |
      | hears nothing until its limit  | silence sh was silent None True |

  Scenario Outline: a script that asks through the same program, and <what>, reads what the shell would have read
    Then a script that asks through silence.py and <what> ends with <code>, reads "<read>" and says "<says>"

    Examples:
      | what                           | code | read | says                                                                           |
      | is answered                    | 0    | one  | sh said: aside                                                                 |
      | is told HTTP 502 as gh exits 4 | 4    |      | sh said: ::error::a \| sh said: � HTTP 502 \| ::notice title=No answer::GITHUB |
      | is told HTTP 404 as gh exits 1 | 1    |      | sh said: HTTP 404                                                              |

  Scenario: a message is taken for one of GitHub only when it is known to be
    Then a message without a status, of which nothing is known, is a silence

  Scenario: an answer past a limit is a silence by its header alone
    Then an answer past a limit, as its header says, is a silence whatever its message, and a refusal without it

  Scenario: tools/workflow-programs, which asks GitHub itself, tells the same refusals from the same silences
    Then the merge chain reads the same words and the same statuses as the other programs

  Scenario: each word of a tool that no service answered counts by itself
    Then no service answered a tool that writes:
      | Failed to connect to x                                                     |
      | Couldn't connect to x                                                      |
      | Could not resolve host: github.com                                         |
      | Recv failure: Connection reset by peer                                     |
      | Connection refused                                                         |
      | Connection died, tried 5 times before giving up                            |
      | Action 'x' download has timed out.                                         |
      | Operation too slow. Less than 1 bytes/sec transferred the last 120 seconds |
      | Request timeout: /twirp                                                    |
      | early EOF                                                                  |
      | the remote end hung up unexpectedly                                        |
      | Empty reply from server                                                    |
      | HTTP/2 stream 1 was not closed cleanly: CANCEL (err 8)                     |
      | OpenSSL SSL_read: SSL_ERROR_SYSCALL, errno 0                               |
      | GnuTLS recv error (-110): cut                                              |
      | gnutls_handshake() failed: cut                                             |
      | Failure when receiving data from the peer                                  |
      | read ECONNRESET                                                            |
      | connect ECONNREFUSED 140.82.121.3:443                                      |
      | write ECONNABORTED                                                         |
      | connect ETIMEDOUT                                                          |
      | getaddrinfo ENOTFOUND api.github.com                                       |
      | getaddrinfo EAI_AGAIN api.github.com                                       |
      | write EPIPE                                                                |
      | The requested URL returned error: 429                                      |
      | The requested URL returned error: 503                                      |
      | Unexpected HTTP response: 502                                              |
      | Failed request: (503) No                                                   |
      | Unexpected status 500                                                      |
      | HTTP 504                                                                   |
      | Failed to download archive 'x' after 3 attempts.                           |
      | Artifact download failed after 5 retries.                                  |
      | x after 12 attempts                                                        |
      | Upload progress stalled.                                                   |
      | The server is busy.\nRequestId:1                                           |
      | Ingress is over the account limit.                                         |
      | Operation could not be completed within the specified time.\nR             |
      | InternalError: error retrieving identity token                             |
      | InternalError: error creating signing certificate                          |
      | InternalError: error creating tlog entry\n                                 |
      | InternalError: error creating timestamp                                    |
      | InternalError: error creating signing certificate - (429) x                |
      | InternalError: error creating signing certificate - (500) x                |
      | InternalError: error creating signing certificate - (503) x                |
      | Docker pull failed with exit code 1                                        |
      | Failed to resolve action download info.                                    |
      | Can't use 'tar -xzf' extract archive file: /x.tar.gz                       |

  Scenario: a tool that was refused, or that found nothing, was answered
    Then a service answered a tool that writes:
      | Unable to resolve action `actions/checkout@5`, unable to find version `5`                            |
      | An action could not be found at the URI 'https://codeload.github.com/o/r/tar.gz/x' (1F40:3E8)        |
      | Failed to download archive 'https://codeload.github.com/o/r/tar.gz/x' after 1 attempts.              |
      | InternalError: error creating signing certificate - (400) Bad Request                                |
      | InternalError: error creating tlog entry - (409) Conflict                                            |
      | missing "id-token" permission. Please add "permissions: id-token: write" to your workflow.           |
      | No files were found with the provided path: reports/timeout-503.json. No artifacts will be uploaded. |
      | Failed to CreateArtifact: Received non-retryable error: Failed request: (409) Conflict               |
      | Unable to download artifact(s): Artifact not found for name: review                                  |
      | A branch or tag with the name 'claude/fix-error-503' could not be found                              |
      | couldn't find remote ref refs/pull/7/merge                                                           |
      | remote error: upload-pack: not our ref 5555                                                          |
      | The requested URL returned error: 403                                                                |
      | The process '/usr/bin/git' failed with exit code 128                                                 |
      | Resource not accessible by integration                                                               |
      | Process completed with exit code 1.                                                                  |

  # These scripts of the hosted loop only ask: nothing is paid when they start again.
  Scenario Outline: a job of the hosted loop that only asks, and is answered with <what>
    Then the script <script>, whose question GitHub answers with <what>, says "<refusal>" and its job <then>

    Examples:
      | script                   | what                                         | refusal                | then               |
      | hosted-grounding.mjs     | 502                                          | SPEC_GROUNDING_INVALID | starts again       |
      | hosted-grounding.mjs     | nothing                                      | SPEC_GROUNDING_INVALID | starts again       |
      | hosted-grounding.mjs     | 404 Not Found                                | SPEC_GROUNDING_INVALID | waits for a person |
      | check-build-artifact.mjs | 502                                          | BUILD_ARTIFACT_REFUSED | starts again       |
      | check-build-artifact.mjs | nothing                                      | BUILD_ARTIFACT_REFUSED | starts again       |
      | check-build-artifact.mjs | a page                                       | BUILD_ARTIFACT_REFUSED | starts again       |
      | check-build-artifact.mjs | 403 You have exceeded a secondary rate limit | BUILD_ARTIFACT_REFUSED | starts again       |
      | check-build-artifact.mjs | 403 Resource not accessible by integration   | BUILD_ARTIFACT_REFUSED | waits for a person |
      | provision-spec.mjs       | 503                                          | SPEC_PROVISION_FAILED  | starts again       |
      | provision-spec.mjs       | nothing                                      | SPEC_PROVISION_FAILED  | starts again       |
      | provision-spec.mjs       | 404 Not Found                                | SPEC_PROVISION_FAILED  | waits for a person |

  Scenario: the retry reads the line that the programs write
    Then the line that starts a job again is the one that the retry reads

  Scenario Outline: the comments of <publisher> are there once, though the answer about the <rank> is lost, which GitHub <did>
    Given a pull request where <publisher> posts <count> comments, and gets no answer about the <rank>, which GitHub <did>
    Then its job ends without a verdict and starts again
    When it is started again
    Then the comments of the run are those of a run that lost no answer, and a third attempt posts nothing

    Examples:
      | publisher           | count | rank   | did              |
      | the review          | 2     | first  | did all the same |
      | the review          | 2     | first  | did not do       |
      | the review          | 2     | last   | did all the same |
      | the security review | 4     | first  | did not do       |
      | the security review | 4     | second | did all the same |
      | the security review | 4     | last   | did not do       |

  Scenario: what a run posts is what it says last
    Then the first attempt of a run lists no comment
    And a later attempt that says something else says the whole of it, after what the first one said

  Scenario Outline: the job of <publisher> that gh leaves with "<says>" <then>
    Then the job of <publisher> ends without a verdict when gh writes "<says>", and <then>

    Examples:
      | publisher           | says                                                         | then                    |
      | the review          | gh: HTTP 502                                                 | starts again            |
      | the review          | gh: Not Found (HTTP 404)                                     | nothing starts it again |
      | the security review | GraphQL: was submitted too quickly (addComment)              | starts again            |
      | the security review | GraphQL: Resource not accessible by integration (addComment) | nothing starts it again |

  Scenario Outline: the bot writes once on <where>, though the answer about <what> is lost, which GitHub <did>
    Then the bot, asked on <where>, leaves the same when it gets no answer about <what>, which GitHub <did>

    Examples:
      | where          | what             | did              |
      | an issue       | the branch       | did all the same |
      | an issue       | the branch       | did not do       |
      | an issue       | the commit       | did all the same |
      | an issue       | the commit       | did not do       |
      | an issue       | a comment        | did all the same |
      | an issue       | the last comment | did not do       |
      | a pull request | the commit       | did all the same |
      | a pull request | the commit       | did not do       |
      | a pull request | a comment        | did not do       |
      | a pull request | the last comment | did all the same |

  # Others are merged while the job waits for its next attempt: what it wrote stands on the commit of its run.
  Scenario Outline: the bot whose commit is there on <where>, and main <moves> before the next attempt, <ends>
    Then the bot, asked on <where>, ends <ends> when main <moves>

    Examples:
      | where          | moves                               | ends          |
      | an issue       | has another commit                  | what it began |
      | a pull request | has another commit                  | what it began |
      | an issue       | no longer has the commit of the run | there         |
      | a pull request | no longer has the commit of the run | there         |

  Scenario Outline: the bot takes no commit for its own on <where>: <what>
    Then the bot, asked on <where> and started again, writes nothing when it finds there <what>

    Examples:
      | where          | what                                |
      | an issue       | the commit of somebody else on it   |
      | an issue       | another text under the same message |
      | an issue       | a merge under the same message      |
      | an issue       | the same change on another head     |
      | a pull request | the commit of somebody else on it   |
      | a pull request | another text under the same message |
      | a pull request | a merge under the same message      |
      | a pull request | the same change on another head     |

  Scenario Outline: the bot whose commit is answered "<message>" was given a <kind>
    Then the bot takes "<message>", said about its commit, for a <kind>

    Examples:
      | message                                             | kind    |
      | Not Found (HTTP 404)                                | refusal |
      | Bad Gateway (HTTP 502)                              | silence |
      | API rate limit exceeded for installation (HTTP 403) | silence |
      | Expected branch to point to another commit          | refusal |
      | Something went wrong while executing your query     | silence |
      | the commit is the head it stands on                 | refusal |
      | the commit is main                                  | refusal |
