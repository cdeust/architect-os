Feature: the README shows the views, and every document opens a view at a size where its smallest text reads
  The README embeds the three views a newcomer needs, and links the page that shows the others, one question each; the
  technical reference puts what is proven.

  The rule also holds how the documents open the views (journal §270): every link of a Markdown document
  git tracks to a view of docs/diagrams/ opens the file with ?raw=true, at the width it declares, never GitHub's file
  view, and the smallest text of each view so linked reaches the floor of the README, 10.18 px. The views the README
  embeds are drawn at the width of its column, and are not held to that floor.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: what the README says beside a picture is what the code and the example of the picture say

    The picture follows a real request, and its models and its free space come from the code (journal §447). The README
    said another request, two model names and two sizes by hand. Not shown by a scenario: that each other sentence of
    the README is true, which a reviewer reads.

    Scenario: the README names the request the picture follows, the free space the installer needs, and types no model
      Given a copy of the documents of the tree and of the committed views
      Then the words of the README beside the pictures are those of the code

    Scenario: the pages the README opens for more type no model either
      Given a copy of the documents of the tree and of the committed views
      Then the pages the README opens type no model either

    Scenario Outline: a copy of <file> that types a model is refused
      Given a copy of the documents of the tree and of the committed views
      When the copy of the document "<file>" ends with "Opus 5.5 reviews."
      Then the pages the README opens are refused, because "<file> types the model Opus 5.5: name tools/plan/models.json, which decides it"

      Examples:
        | file                   |
        | docs/pictures.md       |
        | docs/loop-in-detail.md |

    Scenario: a README that follows its own example and its own free space is accepted
      The request and the sizes of this scenario are not those of the repository, whose next real run changes them.
      Given a tree whose picture follows Intent 7 and whose installer needs 5 GiB for the runs and 3 GiB at home
      Then the words of its README are accepted

    Scenario Outline: a README that says <defect> is refused
      Given a tree whose picture follows Intent 7 and whose installer needs 5 GiB for the runs and 3 GiB at home
      When its README is changed with '<said>' replaced by '<edited>'
      Then the words of its README are refused, because "<reason>"

      Examples:
        | defect                       | said          | edited                 | reason                                                                                 |
        | the request of another run   | Intent 7,     | Intent 6,              | the README does not say "The names in the picture come from Intent 7,"                 |
        | less free space for the runs | 5 GiB free    | 4 GiB free             | the README does not say "more than **5 GiB free** on the runtime volume"               |
        | less free space at home      | 3 GiB free    | 2 GiB free             | the README does not say "**3 GiB free** on your home volume"                           |
        | the name of a model          | the reviewer  | where Opus 5.5 reviews | the README types the model Opus 5.5: name tools/plan/models.json, which decides it     |

  Rule: a document says of the check aos-verdict what the ruleset in force does with it

    The committed file of the ruleset asks for the check, and GitHub does not until the owner applies the file (journal
    §447). A sentence that says what the ruleset, or a merge by hand, does with the check says which of the two it
    speaks of. Not shown by a scenario: what GitHub enforces, which the gate cannot read.

    Scenario: no document says that GitHub already asks for the check
      Given a copy of the documents of the tree and of the committed views
      Then the documents say of the ruleset in force what the catalogue says of it

    Scenario Outline: while the ruleset is still to be applied, a document may say <words>
      The words and the state of these scenarios are their own: they stay true when the owner applies the ruleset.
      Given a document that says '<line>'
      Then it is accepted while the brick "ruleset-applied" is next

      Examples:
        | words                            | line                                                                      |
        | what holds once it is applied    | Once the file is applied, a merge by hand waits for `aos-verdict`.        |
        | what the committed file asks for | The committed file of the ruleset requires `aos-verdict`.                 |
        | that it does not hold yet        | The ruleset in force does not ask for `aos-verdict` yet.                  |
        | the title of the row that owes it | \| `next` The ruleset in force asks for `aos-verdict` \| still owed \| |

    Scenario Outline: while the ruleset is still to be applied, a document that says <defect> is refused
      Given a document that says '<line>'
      Then it is refused while the brick "ruleset-applied" is next, because "a.md:1 says aos-verdict of the ruleset as if it were in force"

      Examples:
        | defect                                               | line                                                                                                     |
        | that the ruleset asks for the check                  | The ruleset requires `aos-verdict`.                                                                      |
        | that a merge by hand waits for it                    | A merge by hand waits for `aos-verdict`.                                                                 |
        | it in a cell of a table, beside a cell that does not | \| Once the file is applied, the ruleset requires `aos-verdict`. \| By hand, `aos-verdict` is needed \| |

    Scenario: once the ruleset is applied, a document says that it holds
      Given a document that says 'The ruleset requires `aos-verdict`, and a merge by hand waits for it.'
      Then it is accepted while the brick "ruleset-applied" is ready

    Scenario Outline: once the ruleset is applied, a document that still says <defect> is refused
      Given a document that says '<line>'
      Then it is refused while the brick "ruleset-applied" is ready, because "a.md:1 says aos-verdict of the ruleset as still to be applied, and the brick ruleset-applied is ready"

      Examples:
        | defect                | line                                                                   |
        | what it will hold     | It requires `aos-verdict` too, once the file is applied.               |
        | that it does not hold | The ruleset in force does not ask for `aos-verdict` yet.               |

  Rule: the README embeds three views, the hero first, and the page of the pictures embeds every other one under its question

    The README is read on a phone by somebody who does not know the product (journal §501): it embeds the hero, the
    first Plan under its question and the view the three repositories share. The overview, the other explanations and
    the view of the playbook are on docs/pictures.md, each under a question the README links. The two documents are read
    together, so that a view that leaves one is refused until the other shows it.

    Scenario: the README shows its three views, and the page of the pictures each other view under its question
      Given a copy of the documents of the tree and of the committed views
      Then the README and the page of the pictures show every view where it belongs, and each view passes its static reading

    Scenario Outline: a copy where <defect> is refused
      Given a copy of the documents of the tree and of the committed views
      When the copy of the document "<file>" is changed with '<said>' replaced by '<edited>'
      Then where the documents show the views is refused, because "<reason>"

      Examples:
        | defect                                         | file             | said                                       | edited                                 | reason |
        | the hero is not the first picture              | README.md        | ](docs/diagrams/hero.svg)                  | ](docs/diagrams/overview.svg)          | README.md embeds docs/diagrams/overview.svg, docs/diagrams/explain/first-plan.svg, docs/diagrams/three-repositories.svg, not docs/diagrams/hero.svg, docs/diagrams/explain/first-plan.svg, docs/diagrams/three-repositories.svg |
        | a picture is embedded in the README again      | README.md        | ## Full architecture                       | ![E1](docs/diagrams/explain/e2e-feature.svg) | README.md embeds docs/diagrams/hero.svg, docs/diagrams/explain/first-plan.svg, docs/diagrams/three-repositories.svg, docs/diagrams/explain/e2e-feature.svg, not docs/diagrams/hero.svg, docs/diagrams/explain/first-plan.svg, docs/diagrams/three-repositories.svg |
        | the README shows an image by HTML              | README.md        | ## Full architecture                       | <img src="docs/diagrams/overview.svg"> | README.md shows an image in a way this check does not read |
        | the page shows an image by reference           | docs/pictures.md | ## What happens when a client calls a tool? | ![a call][call]                       | docs/pictures.md shows an image in a way this check does not read |
        | the first Plan has lost its question           | README.md        | ### What do you need to see a first Plan on your machine? | ### Your first Plan     | README.md does not show docs/diagrams/explain/first-plan.svg under its question, "What do you need to see a first Plan on your machine?" |
        | an explanation stands under another question   | docs/pictures.md | ## How does a feature reach GitHub?        | ## How does it work?                   | docs/pictures.md does not show docs/diagrams/explain/e2e-feature.svg under its question, "How does a feature reach GitHub?" |
        | the overview has no question                   | docs/pictures.md | ## Where does each station of the loop stand? |                                     | docs/pictures.md shows docs/diagrams/overview.svg under no question of its own |
        | the README links no question of a picture      | README.md        | [What happens when a client calls a tool?] | [A call]                               | the README does not link the question "What happens when a client calls a tool?" of docs/pictures.md |
        | the README does not open the loop in detail    | README.md        | (docs/loop-in-detail.md                    | (docs/plan.md                          | the README does not link docs/loop-in-detail.md |
        | the README does not open the catalogue         | README.md        | (docs/catalogue.md)                        | (docs/plan.md)                         | the README does not link docs/catalogue.md |
        | the README does not open the profiles          | README.md        | (docs/diagrams/isolation-profiles.svg?raw=true) | (docs/plan.md)                    | the README does not link docs/diagrams/isolation-profiles.svg?raw=true |

    Scenario: an explanation drawn and named by no list is refused
      Given a copy of the documents of the tree and of the committed views
      When the copy holds the view "docs/diagrams/explain/orphan.svg" too
      Then where the documents show the views is refused, because "docs/diagrams/explain/orphan.svg is an explanation neither document is asked to show"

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
