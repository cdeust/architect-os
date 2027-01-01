Feature: Only the verified passes from the reviewed Plan travel between runners
  A second runner receives a Git bundle and a digest over a separate channel.
  The tests use two disposable repositories and no forge or credential.

  Scenario Outline: Import the result with <change>
    Then a Build bundle with "<change>" leaves the consumer at the Plan and reports "<result>"

    Examples:
      | change                  | result                        |
      | original bytes          | transferred                   |
      | changed bytes           | BUILD_BUNDLE_DIGEST_MISMATCH  |
      | linked file             | BUILD_BUNDLE_FILE_INVALID     |
      | another claimed child   | BUILD_BUNDLE_HEAD_MISMATCH    |
      | another parent          | BUILD_BUNDLE_CHECKOUT_CHANGED |
      | another destination ref | BUILD_BUNDLE_CONTEXT_INVALID  |
      | dirty destination       | BUILD_BUNDLE_CHECKOUT_CHANGED |
      | dirty source            | BUILD_BUNDLE_CHECKOUT_CHANGED |
      | two passes              | transferred                   |
      | three passes            | transferred                   |
      | no pass                 | BUILD_BUNDLE_CONTEXT_INVALID  |
      | merge commit            | BUILD_BUNDLE_PARENT_MISMATCH  |
