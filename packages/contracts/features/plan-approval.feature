Feature: A Plan approval attests exact digests under its own version

  Scenario Outline: An approval retains the evidence fields required by its version
    Given a valid Plan approval contract for version <version>
    Then the Plan approval schema accepts the evidence byte for byte

    Examples:
      | version |
      | 1       |
      | 2       |

  Scenario Outline: Digests cannot contain a valid hash substring with extra bytes
    Given a valid Plan approval contract for version <version>
    When I add a "<position>" byte to its "<field>"
    Then the Plan approval schema refuses the evidence

    Examples:
      | version | position | field           |
      | 1       | leading  | approval_sha256 |
      | 1       | trailing | approval_sha256 |
      | 2       | leading  | document_sha256 |
      | 2       | trailing | document_sha256 |
