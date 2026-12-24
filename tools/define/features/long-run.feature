Feature: A planning run is as long as its document, and a limit of the account stops it only for a while

  The number of sections and claims decides the number of turns, never the host (journal 426). What the host bounds is what
  it holds at once: the sessions that the memory of the machine can carry. When the account has no room left, or the API is
  overloaded, no model has read the request: the run stops there with every answer it was given, and asks the others when
  it resumes.

  Scenario Outline: A run of 1,000 turns ends when its producer ends it, <quota>
    Given a producer that asks 25 batches of 40 turns
    And an operator who gives <quota>
    When the run is driven to its end
    Then it ended as its producer said, after 1000 turns, each asked once
    And 25 results were submitted, each with the answers of its batch in the order asked

    Examples:
      | quota                |
      | no quota             |
      | a quota of 1000      |

  Scenario: An operator who gives a quota has it kept
    Given a producer that asks 25 batches of 40 turns
    And an operator who gives a quota of 999
    When the run is driven to its end
    Then it ended as its producer said, after 960 turns, each asked once

  Scenario Outline: A batch the model stopped is asked again only for the turns that wait, <quota>
    Given a producer that asks 2 batches of 5 turns
    And an operator who gives <quota>
    And a model that becomes unavailable after 7 turns
    When the run is driven until it stops
    Then it stopped with "SPEC_MODEL_UNAVAILABLE", and 3 turns of its last batch wait
    When the model is available again and the run resumes
    Then it ended as its producer said, after 10 turns, each asked once
    And 2 results were submitted, each with the answers of its batch in the order asked

    Examples:
      | quota           |
      | no quota        |
      | a quota of 10   |

  Scenario: A run can stop as often as the account does
    Given a producer that asks 1 batch of 5 turns
    And an operator who gives no quota
    And a model that becomes unavailable after 2 turns
    When the run is driven until it stops
    And the model has room for 1 turn more and the run resumes
    Then it stopped with "SPEC_MODEL_UNAVAILABLE", and 2 turns of its last batch wait
    When the model is available again and the run resumes
    Then it ended as its producer said, after 5 turns, each asked once

  Scenario: A refused answer beside a turn that waits is not asked again
    Given a producer that asks 1 batch of 5 turns
    And an operator who gives no quota
    And a model that refuses the first turn, then becomes unavailable after 2 turns
    When the run is driven until it stops
    And the model is available again and the run resumes
    Then it ended as its producer said, after 5 turns, each asked once

  # A run that stopped without saying which turns wait may have paid for them: it is never asked again.
  Scenario Outline: A journal that does not say exactly which turns wait does not resume: <change>
    Given a producer that asks 1 batch of 5 turns
    And an operator who gives no quota
    And a model that becomes unavailable after 2 turns
    When the run is driven until it stops
    And its journal is changed: <change>
    Then the run does not resume: "<code>", and no turn is asked

    Examples:
      | change                          | code                             |
      | nothing waits                   | SPEC_INVOCATION_OUTCOME_UNKNOWN  |
      | an answered turn waits too      | SPEC_INVOCATION_OUTCOME_UNKNOWN  |
      | one turn of the three waits     | SPEC_INVOCATION_OUTCOME_UNKNOWN  |
      | a turn nobody asked waits       | SPEC_SAVED_RESULT_MISMATCH       |
      | the batch is already submitted  | SPEC_SAVED_RESULT_MISMATCH       |
      | the batch has a result          | SPEC_SAVED_RESULT_MISMATCH       |

  Scenario: A Plan that stopped on one runner goes on on another, whose projection the first cannot read
    Then a hosted Plan that stopped under the admission "one" resumes under "two" for its last turn alone
    And its lost projection is read again under "two" and not under "one"

  Scenario: 1,000 requests wait for a place, and as many sessions run as the machine holds
    Given a Claude session that takes a moment, on a machine that holds 3
    When 1000 requests are made at once
    Then never more than 3 sessions ran at once, and the 1000 requests are answered in the order made

  Scenario: A session that fails gives its place back
    Given a Claude session that takes a moment, on a machine that holds 1
    When 3 requests are made at once and the first session fails
    Then the first request is refused with "SPEC_SESSION_REFUSED" and the 2 others are answered

  Scenario: The one place of a machine serves every request made after the other
    Given a Claude session that takes a moment, on a machine that holds 1
    When 3 requests are made one after the other
    Then never more than 1 session ran at once, and the 3 requests are answered in the order made

  Scenario Outline: A <platform> machine of <total> MiB, <free> of them free, the kernel's limit at <limit>, holds <sessions> sessions
    Then a "<platform>" machine of <total> MiB, <free> of them free, the kernel's limit at <limit>, holds <sessions> sessions

    Examples:
      | platform | total | free  | limit | sessions |
      | linux    | 16384 | 0     | 0     | 1        |
      | linux    | 16384 | 242   | 0     | 1        |
      | linux    | 16384 | 485   | 0     | 1        |
      | linux    | 16384 | 486   | 0     | 2        |
      | linux    | 16384 | 14580 | 0     | 60       |
      | linux    | 16384 | 14580 | 485   | 1        |
      | linux    | 16384 | 14580 | 486   | 2        |
      | darwin   | 486   | 0     | 0     | 2        |
      | darwin   | 14580 | 100   | 0     | 60       |

  Scenario Outline: A session has the time the machine has left, and what it cuts waits: <left> s left
    Given a Claude session that lasts <lasts> seconds, on a machine that is taken back after <left>
    When 3 requests are made one after the other
    Then they end as "<ends>", after sessions given "<limits>" seconds

    Examples:
      | lasts | left | ends                                            | limits      |
      | 100   | 900  | answered answered answered                      | 600 600 600 |
      | 100   | 250  | answered answered SPEC_TIME_SPENT               | 250 150 50  |
      | 100   | 200  | answered answered SPEC_TIME_SPENT               | 200 100     |
      | 1     | 1    | answered SPEC_TIME_SPENT SPEC_TIME_SPENT        | 1           |
      | 700   | 600  | SPEC_TIME_SPENT SPEC_TIME_SPENT SPEC_TIME_SPENT | 600         |
      | 700   | 1300 | SPEC_SESSION_REFUSED SPEC_SESSION_REFUSED SPEC_TIME_SPENT | 600 600 100 |

  Scenario: A run that stops says why, and that it can go on
    Then a run that stops for "SPEC_MODEL_UNAVAILABLE" says "limit of the account or overload; what is answered is kept, resume the run later"
    And a run that stops for "SPEC_TIME_SPENT" says "the machine is taken back; what is answered is kept, resume the run"
    And a run that stops for "SPEC_ACCOUNT_REFUSED" says "the API refuses the account; what is answered is kept, sign in again or settle its bill, then resume the run"
    And a run that stops for "SPEC_HOST_UNAVAILABLE" says "the host could not start the session; what is answered is kept, put that right, then resume the run"

  # A login that ended, or an isolation that is missing, is no answer of a model: recorded as a refused turn, it ended the run.
  Scenario: A session the host cannot start stops the run, which says why in the words of the host
    Given a host that cannot start a Claude session: "keychain locked"
    When 5 requests are made one after the other
    Then every one is refused with "SPEC_HOST_UNAVAILABLE", after 1 session
    And the last line of each refusal is "ISOLATION_UNAVAILABLE: keychain locked"

  Scenario: A fault of the launcher itself is neither a refusal of the host nor a pause
    Given a launcher whose Claude session throws "unknown tool"
    When 2 requests are made one after the other
    Then every one is refused with "unknown tool", after 2 sessions

  # The stream is what the Claude Code of the lockfile wrote on 23 December 2026 to an API that answered 429.
  Scenario Outline: A request that no model read for <reason> is told apart from a refused one, and no other is started
    Given a Claude session that ends as the client does when the API answers <reason>
    When 5 requests are made one after the other
    Then every one is refused with "<code>", after <sessions> sessions

    Examples:
      | reason                 | code                   | sessions |
      | a limit of the account | SPEC_MODEL_UNAVAILABLE | 1        |
      | an overload            | SPEC_MODEL_UNAVAILABLE | 1        |
      | a fault of its own     | SPEC_MODEL_UNAVAILABLE | 1        |
      | a login that ended     | SPEC_ACCOUNT_REFUSED   | 1        |
      | another organization   | SPEC_ACCOUNT_REFUSED   | 1        |
      | an account on hold     | SPEC_ACCOUNT_REFUSED   | 1        |
      | an account to verify   | SPEC_ACCOUNT_REFUSED   | 1        |
      | a bill to settle       | SPEC_ACCOUNT_REFUSED   | 1        |
      | an unknown model       | SPEC_SESSION_REFUSED   | 5        |
      | a list in place of one | SPEC_SESSION_REFUSED   | 5        |
