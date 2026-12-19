Feature: The operators of a delivery target (packages/sandbox/src/launcher-delivery-target.ts)
  The accounts whose merge validates a document of the loop on GitHub (docs/design/journal/336.md): their numeric
  identifiers, one to eight, all different. Like the skills, a key a description may leave out, which then reads as
  "none", so that a description written before it keeps its bytes, its SHA-256 and its receipts; the loop refuses to
  decide for a target that declares none. The rest of the description is packages/sandbox/features/delivery-target.feature.

  Rule: the operators are one to eight different numeric identifiers, or "none"

    # expected because: journal §336, "none" or one to eight positive safe integers
    Scenario Outline: the operators <value> are accepted
      Given a delivery target of the base form
      And the delivery target field "operators" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is accepted

      Examples:
        | value                      |
        | "none"                     |
        | [1]                        |
        | [3167767,9007199254740991] |
        | [1,2,3,4,5,6,7,8]          |

    # expected because: journal §336, the operators are a key a description may leave out, like the skills: a
    # description written before it, and the receipt bound to its bytes, stay valid; the loop then refuses to decide
    Scenario Outline: a copy that leaves out the operators reads as one that writes "none", <parsed>
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"none"'
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "operators" is removed
      When the delivery target is <parsed>
      Then the parsed delivery target is the one of the same copy whose operators are written '"none"'

      Examples:
        | parsed                                   |
        | parsed                                   |
        | parsed as a description read on the host |

    # expected because: journal §336, an empty list, more than eight, a repeated account, an identifier that is not a
    # positive integer (a login among them), and any other value than a list or "none" are refused by their path
    Scenario Outline: the operators <value> are refused
      Given a delivery target of the base form
      And the delivery target field "operators" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "<reason>"

      Examples:
        | value               | reason                                      |
        | []                  | $.operators                                 |
        | [1,2,3,4,5,6,7,8,9] | $.operators                                 |
        | [1,1]               | $.operators the operators are all different |
        | [0]                 | $.operators.0                               |
        | [-1]                | $.operators.0                               |
        | [1.5]               | $.operators.0                               |
        | ["cdeust"]          | $.operators.0                               |
        | ["3167767"]         | $.operators.0                               |
        | "cdeust"            | $.operators a requirement is                |
        | null                | $.operators a requirement is                |
