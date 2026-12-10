Feature: The approval of a Plan is an act a session cannot write
  The decision that approves a Plan carries no secret: both its digests are computed from the three sources. It is
  read in the host authority directory alone, which every srt profile denies to the sessions, under the name of the
  approval digest re-derived from the sources (journal, §172). A decision a session wrote anywhere it can write never
  reaches the issuer, and no command takes the path of a decision any more.

  Background:
    Given a recorded delivery Plan input
    And the recorded proposal carries independent Define and Plan reviews
    When I prepare the Plan once

  Scenario: A decision a session wrote never reaches the issuer: admit and its proof refuse the path by name and write no receipt
    Given the operator records an approval of the preview
    And I materialize the Plan
    And a launcher checkout whose specimens hold for the materialized Plan
    When a session writes, where it can write, a decision that approves the preview
    And the host runs npm run admit proof, then npm run admit, with the decision the session wrote
    Then both refuse with "ADMIT_DECISION_ARGUMENT_REFUSED", print nothing, and the authority directory holds no receipt

  Scenario: A proposal a session replaced after the approval finds no approval in the authority: admit refuses it and writes no receipt
    Given the operator records an approval of the preview
    And I materialize the Plan
    And a launcher checkout whose specimens hold for the materialized Plan
    When a session replaces the proposal and writes, where it can write, a decision that approves the replaced preview
    And the host runs npm run admit proof, then npm run admit, for the Plan sources
    Then both refuse with "ADMIT_NOT_APPROVED", print nothing, and the authority directory holds no receipt

  Scenario Outline: An approval under the worktree the act judges is never opened: admit and its proof refuse the place of the authority, the approval <state>
    Given the operator records an approval of the preview
    And I materialize the Plan
    And a launcher checkout whose specimens hold for the materialized Plan
    And the approval the authority holds is <state>
    When the host runs npm run admit proof, then npm run admit, for the Plan sources, the home of the host being the worktree the act judges
    Then both refuse with "ADMIT_AUTHORITY_UNSAFE", print nothing, and the authority directory holds no receipt

    Examples:
      | state                               |
      | left as recorded                    |
      | removed                             |
      | changed to approve another document |

  Scenario: Without the authority directory, npm run admit proof refuses ADMIT_NOT_APPROVED and creates nothing
    Given the operator records an approval of the preview
    And I materialize the Plan
    And a launcher checkout whose specimens hold for the materialized Plan
    When the authority directory of the host is removed
    And the host runs npm run admit proof for the materialized Plan
    Then npm run admit proof refuses with "ADMIT_NOT_APPROVED", prints no proof, and creates nothing in the home
