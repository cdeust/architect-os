Feature: Only the verified passes from the reviewed Plan travel between runners
  A second runner receives a Git bundle and a digest over a separate channel.
  The tests use two disposable repositories and no forge or credential.

  Scenario Outline: Import the result with <change>
    Then a Build bundle with "<change>" leaves the consumer at "<head>" and reports "<result>"

    Examples:
      | change                  | head   | result                        |
      | original bytes          | child  | transferred                   |
      | changed bytes           | parent | BUILD_BUNDLE_DIGEST_MISMATCH  |
      | linked file             | parent | BUILD_BUNDLE_FILE_INVALID     |
      | another claimed child   | parent | BUILD_BUNDLE_HEAD_MISMATCH    |
      | another parent          | parent | BUILD_BUNDLE_CHECKOUT_CHANGED |
      | another destination ref | parent | BUILD_BUNDLE_CONTEXT_INVALID  |
      | dirty destination       | parent | BUILD_BUNDLE_CHECKOUT_CHANGED |
      | dirty source            | parent | BUILD_BUNDLE_CHECKOUT_CHANGED |
      | two passes              | child  | transferred                   |
      | three passes            | child  | transferred                   |
      | no pass                 | parent | BUILD_BUNDLE_CONTEXT_INVALID  |
      | merge commit            | parent | BUILD_BUNDLE_PARENT_MISMATCH  |
