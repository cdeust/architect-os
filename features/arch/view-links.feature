Feature: the README shows the views, and every document opens a view at a size where its smallest text reads
  The README embeds the views that tell the product and links to the rest; the technical reference puts what is proven.

  The rule also holds how the documents open the views (journal §270): every link of a Markdown document
  git tracks to a view of docs/diagrams/ opens the file with ?raw=true, at the width it declares, never GitHub's file
  view, and the smallest text of each view so linked reaches the floor of the README, 10.18 px. The views the README
  embeds are drawn at the width of its column, and are not held to that floor.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: the README embeds the view the three repositories share, the overview, the explanations and the view of the playbook, and links to the catalogue and the profile details

    Scenario: the README shows the view the three repositories share, the overview, each explanation under its question and the view of the playbook
      Given the text of the committed file "README.md"
      Then the README embeds the view the three repositories share, the overview, the five explanations and the view of the playbook, and links to the catalogue

    Scenario: every view a document links opens at its size, where its smallest text reads at the floor of the README
      GitHub's file view draws an SVG at 600 px wide at most (measured in Chrome on 17 December 2026, at viewports of
      1280, 1440 and 1920 px: 602 px). A view is 720 units wide, so its texts of 19 units would read at 15.8 px
      there. A link with ?raw=true opens the file as image/svg+xml at the width it declares, one unit to a pixel: its
      texts of 19 units read at 19 px. The floor is that of the README: its smallest text, 17 units in an image of
      1400 (journal §204), drawn in its column, measured at 838 px in Chrome on 17 December 2026 (journal §270), so
      10.18 px. Every Markdown document git tracks is read but the journal, sealed once on main, and the records of
      steps/, which the host writes. A view the README embeds is drawn at the column, which this rule does not hold
      (docs/technical-reference.md, What is not proven).
      Given a copy of the documents of the tree and of the committed views
      Then the copy holds the documents that link a view, among them "docs/technical-reference.md"
      And every view a document links opens at its size, where its smallest text reads at the floor of the README, 10.18 px

    Scenario Outline: a view a document links that would not read at the floor is refused: <defect>
      Given a copy of the documents of the tree and of the committed views
      When the copy of the <copy> "<file>" is changed with '<drawn>' replaced by '<edited>'
      Then the legibility of the views is refused, because "<reason>"

      Examples:
        | defect                                            | copy     | file                           | drawn                                                                  | edited                                                                     | reason                                                                                                                                                                              |
        | a README link to GitHub's file view               | document | README.md                      | (docs/diagrams/architecture.svg?raw=true)                              | (docs/diagrams/architecture.svg)                                           | README.md links docs/diagrams/architecture.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                             |
        | a link of another document to GitHub's file view  | document | docs/technical-reference.md    | (diagrams/overview.svg?raw=true)                                       | (diagrams/overview.svg)                                                    | docs/technical-reference.md links diagrams/overview.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                    |
        | a link by reference to GitHub's file view         | document | docs/bricks.md                 | ](diagrams/architecture.svg?raw=true))                                 | ][catalogue])\n\n[catalogue]: diagrams/architecture.svg\n                  | docs/bricks.md links diagrams/architecture.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                             |
        | a link in an anchor of HTML to GitHub's file view | document | docs/bricks.md                 | [`docs/diagrams/architecture.svg`](diagrams/architecture.svg?raw=true) | <a href="diagrams/architecture.svg">the catalogue</a>                      | docs/bricks.md links diagrams/architecture.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                             |
        | a link by its address to GitHub's file view       | document | docs/technical-reference.md    | (diagrams/playbook.svg?raw=true)                                       | (https://github.com/owner/repository/blob/main/docs/diagrams/playbook.svg) | docs/technical-reference.md links https://github.com/owner/repository/blob/main/docs/diagrams/playbook.svg, which opens GitHub's file view, not the view at its size with ?raw=true |
        | a link to a view the tree does not hold           | document | docs/technical-reference.md    | (diagrams/overview.svg?raw=true)                                       | (diagrams/absent.svg?raw=true)                                             | docs/diagrams/absent.svg is linked and is no view of the tree                                                                                                                       |
        | a view that declares half its width               | view     | docs/diagrams/architecture.svg | width="720" height                                                     | width="360" height                                                         | the smallest text of docs/diagrams/architecture.svg is 9.50 px wide open, 10.18 px at least                                                                                         |
        | a text of 10 units                                | view     | docs/diagrams/architecture.svg | font-size="19" fill                                                    | font-size="10" fill                                                        | the smallest text of docs/diagrams/architecture.svg is 10.00 px wide open, 10.18 px at least                                                                                        |
        | no link of the README to the catalogue            | document | README.md                      | (docs/diagrams/architecture.svg?raw=true)                              | (docs/diagrams/overview.svg?raw=true)                                      | the README does not link the catalogue                                                                                                                                              |

    Scenario Outline: a link no hand edits is not held: <document>
      Given a copy of the documents of the tree and of the committed views
      When the copy of the document "<file>" ends with "[the catalogue](<link>)"
      Then the legibility of the views finds nothing to refuse in the copy

      Examples:
        | document                   | file                       | link                                 |
        | a record of a step         | steps/briefs-b/brief.md    | ../../docs/diagrams/architecture.svg |
        | a section of the journal   | docs/design/journal/270.md | ../../diagrams/architecture.svg      |

  Scenario: The linked reference puts the SBX builder with its proof, and no row of the roadmap names it
    Whether a next row of the builder's trial is still on the roadmap is no business of this scenario: a next brick and
    its next row are held to each other by the reading of the bricks (architecture-diagram.feature, journal §227).
    Given the text of the committed file "README.md"
    Then the linked technical reference puts the SBX builder with its proof, and no row of the roadmap names it
