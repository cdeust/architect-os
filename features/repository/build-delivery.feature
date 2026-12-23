Feature: Each Build receiver checks the producer before extracting anything
  The Gate and delivery runners perform the same check independently. Neither receives
  an artifact ID, a path or a digest computed by the other receiver.

  Scenario Outline: Require a live artifact of the same trusted run
    Then Build artifact metadata with "<case>" gives "<result>" after <requests> requests

    Examples:
      | case                  | result                     | requests |
      | original              | verified                   | 1        |
      | the attempt that built it | verified               | 1        |
      | no build attempt      | BUILD_ARTIFACT_INVALID     | 0        |
      | later build           | BUILD_ARTIFACT_INVALID     | 0        |
      | no attempt            | BUILD_ARTIFACT_INVALID     | 0        |
      | another attempt       | BUILD_ARTIFACT_MISMATCH    | 1        |
      | extra path            | BUILD_ARTIFACT_INVALID     | 0        |
      | missing token         | BUILD_ARTIFACT_INVALID     | 0        |
      | bad step              | BUILD_ARTIFACT_INVALID     | 0        |
      | unpinned execution    | BUILD_ARTIFACT_INVALID     | 0        |
      | unpinned launcher     | BUILD_ARTIFACT_INVALID     | 0        |
      | missing run           | BUILD_ARTIFACT_INVALID     | 0        |
      | redirect              | BUILD_ARTIFACT_UNAVAILABLE | 1        |
      | missing               | BUILD_ARTIFACT_UNAVAILABLE | 1        |
      | expired               | BUILD_ARTIFACT_MISMATCH    | 1        |
      | ambiguous expiry      | BUILD_ARTIFACT_MISMATCH    | 1        |
      | another artifact      | BUILD_ARTIFACT_MISMATCH    | 1        |
      | string artifact ID    | BUILD_ARTIFACT_MISMATCH    | 1        |
      | wrong execution       | BUILD_ARTIFACT_MISMATCH    | 1        |
      | wrong step            | BUILD_ARTIFACT_MISMATCH    | 1        |
      | no run                | BUILD_ARTIFACT_MISMATCH    | 1        |
      | another run           | BUILD_ARTIFACT_MISMATCH    | 1        |
      | string run ID         | BUILD_ARTIFACT_MISMATCH    | 1        |
      | outside main          | BUILD_ARTIFACT_MISMATCH    | 1        |
      | different launcher    | BUILD_ARTIFACT_MISMATCH    | 1        |

  Scenario: Only the delivery port receives the App credential
    Then the Build publisher separates restoration from the delivery credential
