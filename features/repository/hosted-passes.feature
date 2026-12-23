Feature: A hosted Build goes back when it is refused and goes on when it was interrupted
  The launcher, the Step, step:next, the issuer and Git are those of production. Each attempt is a new process on a new
  machine: only the artifacts of the run pass from one to the next. The provider answers what the scenario says.

  Scenario: The reviews refuse four passes, and the fifth is delivered
    Given a hosted Build of the accepted Plan
    When an attempt of its job plays "refused on 4, refused on 3, refused on 2, refused on 1, accepted"
    Then the attempt ends with "0" after the sessions "scout, build, review, scout, build, review, scout, build, review, scout, build, review, scout, build, review"
    And the attempt says nothing to the program that runs jobs again
    And the publisher delivers the pass 5 of the Build, from the commit of the Plan

  Scenario Outline: The publisher delivers no pass it cannot derive again: <what>
    Given a hosted Build of the accepted Plan
    When an attempt of its job plays "refused on 1, accepted"
    And its candidate reaches the publisher with <what>
    Then the publisher refuses it with "<code>"

    Examples:
      | what                            | code                        |
      | another verdict in its passes   | ADMIT_NEXT_RETAINED_REFUSED |
      | nothing of the pass it refused  | STEP_NEXT_RETAINED_REFUSED  |

  Scenario Outline: <what> while it builds waits, and the next attempt goes on from it
    Given a hosted Build of the accepted Plan
    When an attempt of its job plays "refused on 2, <what> at build"
    Then the attempt ends with "2" after the sessions "scout, build, review, scout, build"
    And the attempt says "<word>" to the program that runs jobs again
    And no candidate leaves the job
    When an attempt of its job plays "accepted"
    Then the attempt ends with "0" after the sessions "build, review"
    And the interrupted builder finds its work back
    And the publisher delivers the pass 2 of the Build, from the commit of the Plan

    Examples:
      | what                     | word       |
      | the limit of the account | UNREACHED  |
      | an overload              | UNREACHED  |
      | a refused account        | ACCOUNT    |
      | the end of the machine   | TIME_SPENT |

  Scenario: A review the runner cannot start waits for a machine that can
    Given a hosted Build of the accepted Plan
    When an attempt of its job plays "no sandbox at review"
    Then the attempt ends with "2" after the sessions "scout, build, review"
    And the attempt says "HOST_UNAVAILABLE" to the program that runs jobs again
    When an attempt of its job plays "accepted"
    Then the attempt ends with "0" after the sessions "review"
    And the publisher delivers the pass 1 of the Build, from the commit of the Plan

  Scenario: Three machines in a row are taken back, and the work of each one is kept
    Given a hosted Build of the accepted Plan
    When an attempt of its job plays "the end of the machine at build"
    Then the attempt ends with "2" after the sessions "scout, build"
    When an attempt of its job plays "refused on 2, the end of the machine at review"
    Then the attempt ends with "2" after the sessions "build, review, scout, build, review"
    When an attempt of its job plays "refused on 1, the end of the machine at build"
    Then the attempt ends with "2" after the sessions "review, scout, build"
    When an attempt of its job plays "accepted"
    Then the attempt ends with "0" after the sessions "build, review"
    And the publisher delivers the pass 3 of the Build, from the commit of the Plan

  Scenario: A pass that moved nothing ends the Build, and a person reads what each one built
    Given a hosted Build of the accepted Plan
    When an attempt of its job plays "refused on 3, refused on 2, the same"
    Then the attempt ends with "STEP_NEXT_NO_PROGRESS" after the sessions "scout, build, review, scout, build, review, scout, build, review"
    And the attempt says nothing to the program that runs jobs again
    And no candidate leaves the job
    And the job leaves to a person the 3 passes it refused

  Scenario: A pass the Step refuses by name ends the Build, and the refused ones before it stay readable
    Given a hosted Build of the accepted Plan
    When an attempt of its job plays "refused on 1, a credential"
    Then the attempt ends with "2" after the sessions "scout, build, review, scout, build, review"
    And the attempt says nothing to the program that runs jobs again
    And no candidate leaves the job
    And the job leaves to a person the 1 passes it refused
