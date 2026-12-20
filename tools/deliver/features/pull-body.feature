Feature: A delivery receipt records only the text the forge actually returned
  Scenario Outline: A draft is held from the first request through reuse on <adapter>
    Then the <adapter> forge keeps a requested draft and refuses a ready replacement

    Examples:
      | adapter   |
      | gh        |
      | in-memory |

  Scenario Outline: An existing pull request keeps its original body across a retry on <adapter>
    Then the <adapter> forge resumes only an exact pull request body

    Examples:
      | adapter   |
      | gh        |
      | in-memory |

  Scenario Outline: Check raw Markdown at the matching SHA on <operation>
    Then the forge refuses a divergent or absent body on <operation> without editing the pull request

    Examples:
      | operation  |
      | creation   |
      | resumption |

  Scenario: An interrupted delivery cannot take credit for a report edited since the POST
    Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
    And the request for the delivery pull request is interrupted after the forge opens it
    When I deliver "step" until "end", and the run ends on the error "interrupted"
    And the author edits the open delivery report
    And I deliver "step" until "end"
    Then the delivery stopped at the phase "publication" because "le corps de la pull request diffère du texte demandé"
    And the delivery keeps the edited report without recording a published pull request
