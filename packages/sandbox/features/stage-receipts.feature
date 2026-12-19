Feature: the receipts of the gates, recorded by the host's issuer in its authority directory
  The author of a commit proves nothing (journal §333): what makes a commit of the work branch a gate is the receipt
  the host's issuer records, when the operator accepts the gate at the terminal, in the host authority directory, under
  the name of the commit: its series, its gate, the SHA-256 of its document and the commit. The port StageAuthority
  (packages/sandbox/src/stage-commit.ts) reads and records them; its adapters, the issuer on the authority directory
  (stage-issuer.ts, read through stage-receipts.ts) and the in-memory one, play one contract.

  Scenario Outline: a receipt recorded is read back under its commit, once, and another under that commit is refused (<adapter>)
    Given the receipts of the gates "<adapter>"
    When the issuer records the receipt of the gate "spec" of the series "demo" for the commit "a"
    Then the receipt of the commit "a" is the one recorded, and the commit "b" has none
    When the issuer records the receipt of the gate "spec" of the series "demo" for the commit "a"
    Then the receipt of the commit "a" is the one recorded, and the commit "b" has none
    When the issuer records the receipt of the gate "plan" of the series "demo" for the commit "a"
    Then recording is refused with "STAGE_RECEIPT_UNWRITTEN: plan"
    And the receipt of the commit "a" is still the first one recorded

    Examples:
      | adapter   |
      | in memory |
      | authority |

  Scenario: the issuer writes each receipt as a private file of the authority, under the name of its commit
    Given the receipts of the gates "authority"
    When the issuer records the receipt of the gate "intent" of the series "demo" for the commit "a"
    Then the authority holds the receipt of the commit "a" alone, as a private file of one line

  # expected because: journal §333, a receipt is read only from a held authority, as a private regular file of one
  # link that is a receipt; a name that is not a commit never leaves the authority
  Scenario Outline: the reader refuses a receipt or an authority it does not hold by name, and reads none it was not given: <case>
    Given the receipts of the gates "authority"
    And the issuer records the receipt of the gate "intent" of the series "demo" for the commit "a"
    And the authority has <case>
    Then reading the receipt of the commit "<commit>" gives "<outcome>"

    Examples:
      | case                                             | commit | outcome                           |
      | nothing more                                     | a      | the receipt                       |
      | no directory                                     | a      | no receipt, and no directory made |
      | the receipt of "a" replaced by text              | a      | STAGE_RECEIPT_UNREADABLE          |
      | the receipt of "a" with a field more             | a      | STAGE_RECEIPT_UNREADABLE          |
      | the receipt of "a" with a text before its commit | a      | STAGE_RECEIPT_UNREADABLE          |
      | the receipt of "a" with a text after its commit  | a      | STAGE_RECEIPT_UNREADABLE          |
      | the receipt of "a" readable by the group         | a      | STAGE_RECEIPT_UNREADABLE          |
      | the receipt of "a" with a second link            | a      | STAGE_RECEIPT_UNREADABLE          |
      | the receipt of "a" as a link to a copy           | a      | STAGE_RECEIPT_UNREADABLE          |
      | its directory writable by the group              | a      | STAGE_RECEIPT_UNREADABLE          |

  Scenario Outline: a name that is not a commit never leads out of the receipts: <name>
    Given the receipts of the gates "authority"
    And the issuer records the receipt of the gate "intent" of the series "demo" for the commit "a"
    And a copy of the receipt of the commit "a" lies where the name "<name>" leads
    Then reading the receipt of the commit "<name>" gives "no receipt"

    Examples:
      | name        |
      | ../../x     |
      | <a>/../../x |
      | /../../x<a> |

  Scenario: a receipt of a repository whose commits are SHA-256 is read back under its commit
    Given the receipts of the gates "authority"
    When the issuer records the receipt of the gate "spec" of the series "demo" for the commit "<sha-256>"
    Then the receipt of the commit "<sha-256>" is the one recorded, and the commit "b" has none

  Scenario: the issuer records nothing in an authority it does not hold
    Given the receipts of the gates "authority"
    And the authority has its directory writable by the group
    When the issuer records the receipt of the gate "intent" of the series "demo" for the commit "a"
    Then recording is refused with "STAGE_RECEIPT_UNWRITTEN: intent"
