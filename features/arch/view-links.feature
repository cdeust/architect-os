Feature: the README and its pages show the views, and every document opens a view at a size where its smallest text reads
  The README embeds the hero alone and opens the pages that show the others; the technical reference puts what is
  proven.

  The rule also holds how the documents open the views (journal §270): every link of a Markdown document
  git tracks to a view of docs/diagrams/ opens the file with ?raw=true, at the width it declares, never GitHub's file
  view, and the smallest text of each view so linked reaches the floor of the README, 10.18 px. The views a
  document embeds are drawn at the width of its column, and are not held to that floor.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: what a page says beside a picture is what the code and the example of the picture say

    The pictures follow a real request, and their models and their free space come from the code (journal §447). The
    README said another request, two model names and two sizes by hand. Each is now on the page that needs it (journal
    §501). Not shown by a scenario: that each other sentence of these pages is true, which a reviewer reads.

    Scenario: the pages name the request the pictures follow and the free space the installer needs, and type no model
      Given a copy of the documents of the tree and of the committed views
      Then the words of the pages beside the pictures are those of the code

    Scenario Outline: a copy of <file> that types the model <model> is refused
      Given a copy of the documents of the tree and of the committed views
      When the copy of the document "<file>" ends with "<model> reviews."
      Then the words of the pages are refused, because "<file> types the model <model>: name tools/plan/models.json, which decides it"

      Examples:
        | file                   | model    |
        | README.md              | Opus 5.5 |
        | docs/first-plan.md     | Opus 5.5 |
        | docs/pictures.md       | Opus 5.5 |
        | docs/loop-in-detail.md | Opus 5.5 |
        | README.md              | Sonnet   |
        | docs/loop-in-detail.md | Fable    |

    Scenario: pages that follow their own example and their own free space are accepted
      The requests and the sizes of this scenario are not those of the repository, whose next real run changes them.
      Given a tree whose pictures follow Intent 7, merged as 9, and whose installer needs 5 GiB for the runs and 3 GiB at home
      Then the words of its pages are accepted

    Scenario Outline: a page that says <defect> is refused
      Given a tree whose pictures follow Intent 7, merged as 9, and whose installer needs 5 GiB for the runs and 3 GiB at home
      When its page "<page>" is changed with '<said>' replaced by '<edited>'
      Then the words of its pages are refused, because "<reason>"

      Examples:
        | defect                         | page                   | said          | edited       | reason |
        | the request of another run     | docs/loop-in-detail.md | Intent 7,     | Intent 6,    | docs/loop-in-detail.md does not say "The names in the picture come from Intent 7," |
        | the Intent of another run      | README.md              | Intent #7     | Intent #6    | README.md does not say "[Intent #7](https://github.com/cdeust/architect-os/pull/7)" |
        | the delivery of another run    | README.md              | pull/9        | pull/8       | README.md does not say "[merged #9](https://github.com/cdeust/architect-os/pull/9)" |
        | less free space than it takes  | README.md              | 5 GiB free    | 4 GiB free   | README.md does not say "more than **5 GiB free**" |
        | less free space for the runs   | docs/first-plan.md     | 5 GiB free    | 4 GiB free   | docs/first-plan.md does not say "more than **5 GiB free** on the runtime volume" |
        | less free space at home        | docs/first-plan.md     | 3 GiB free    | 2 GiB free   | docs/first-plan.md does not say "**3 GiB free** on your home volume" |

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

  Rule: the README embeds the hero alone, and each other view has its place on one page the README opens

    The README is read by somebody who does not know the product and gives it thirty seconds (journal §501): it embeds
    the hero, a banner drawn for a computer (journal §503), and nothing else. The first Plan is on docs/first-plan.md under its question, the view the three
    repositories share on docs/loop-in-detail.md, and the overview, the other explanations and the view of the playbook
    on docs/pictures.md, each under a question that docs/loop-in-detail.md links. The four documents are read together,
    so that a view that leaves one is refused until another shows it.

    Scenario: the README shows the hero, and its pages each other view where a reader looks for it
      Given a copy of the documents of the tree and of the committed views
      Then the README and its pages show every view where it belongs, and each view passes its static reading

    Scenario Outline: a copy where <defect> is refused
      Given a copy of the documents of the tree and of the committed views
      When the copy of the document "<file>" is changed with '<said>' replaced by '<edited>'
      Then where the documents show the views is refused, because "<reason>"

      Examples:
        | defect                                       | file                   | said                      | edited                                       | reason |
        | the README shows another picture             | README.md              | ](docs/diagrams/hero.svg) | ](docs/diagrams/overview.svg)                | README.md embeds docs/diagrams/overview.svg, not docs/diagrams/hero.svg |
        | a picture is embedded in the README again    | README.md              | ## Choose your path       | ![E1](docs/diagrams/explain/e2e-feature.svg) | README.md embeds docs/diagrams/hero.svg, docs/diagrams/explain/e2e-feature.svg, not docs/diagrams/hero.svg |
        | the README shows an image by HTML            | README.md              | ## Choose your path       | <img src="docs/diagrams/overview.svg">       | README.md shows an image in a way this check does not read |
        | the page shows an image by reference         | docs/pictures.md       | ## What happens when a client calls a tool? | ![a call][call]            | docs/pictures.md shows an image in a way this check does not read |
        | the first Plan has lost its question         | docs/first-plan.md     | ## What do you need to see a first Plan on your machine? | ## Your first Plan | docs/first-plan.md does not show docs/diagrams/explain/first-plan.svg under its question, "What do you need to see a first Plan on your machine?" |
        | the shared view has left its page            | docs/loop-in-detail.md | ](diagrams/three-repositories.svg) | ](diagrams/hero.svg)                | docs/loop-in-detail.md embeds docs/diagrams/hero.svg, not docs/diagrams/three-repositories.svg |
        | an explanation stands under another question | docs/pictures.md       | ## How does a feature reach GitHub? | ## How does it work?               | docs/pictures.md does not show docs/diagrams/explain/e2e-feature.svg under its question, "How does a feature reach GitHub?" |
        | the overview has no question                 | docs/pictures.md       | ## Where does each station of the loop stand? |                          | docs/pictures.md shows docs/diagrams/overview.svg under no question of its own |
        | no page links the question of a picture      | docs/loop-in-detail.md | [What happens when a client calls a tool?] | [A call]                    | docs/loop-in-detail.md does not link the question "What happens when a client calls a tool?" of docs/pictures.md |
        | the README does not open the first Plan      | README.md              | (docs/first-plan.md       | (docs/plan.md                                | README.md does not link docs/first-plan.md |
        | the README does not open how the loop works  | README.md              | (docs/loop-in-detail.md   | (docs/plan.md                                | README.md does not link docs/loop-in-detail.md |
        | the README does not open the catalogue       | README.md              | (docs/catalogue.md)       | (docs/plan.md)                               | README.md does not link docs/catalogue.md |
        | the README does not say what is not proven   | README.md              | #what-is-not-proven       | #layout                                      | README.md does not link docs/technical-reference.md#what-is-not-proven |
        | no page opens the profiles                   | docs/loop-in-detail.md | (diagrams/isolation-profiles.svg?raw=true) | (plan.md)                   | docs/loop-in-detail.md does not link docs/diagrams/isolation-profiles.svg?raw=true |

    Scenario: an explanation drawn and named by no list is refused
      Given a copy of the documents of the tree and of the committed views
      When the copy holds the view "docs/diagrams/explain/orphan.svg" too
      Then where the documents show the views is refused, because "docs/diagrams/explain/orphan.svg is an explanation no document is asked to show"

    Scenario: every view a document links opens at its size, where its smallest text reads at the floor of the README
      GitHub's file view draws an SVG at 600 px wide at most (measured in Chrome on 17 December 2026, at viewports of
      1280, 1440 and 1920 px: 602 px). A view is 720 units wide, so its texts of 19 units would read at 15.8 px
      there. A link with ?raw=true opens the file as image/svg+xml at the width it declares, one unit to a pixel: its
      texts of 19 units read at 19 px. The floor is that of the README: its smallest text, 17 units in an image of
      1400 (journal §204), drawn in its column, measured at 838 px in Chrome on 17 December 2026 (journal §270), so
      10.18 px. Every Markdown document git tracks is read but the journal, sealed once on main, and the records of
      steps/, which the host writes. A view a document embeds is drawn at the column, which this rule does not hold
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
        | a link to GitHub's file view                       | document | docs/loop-in-detail.md | (diagrams/architecture.svg?raw=true) | (diagrams/architecture.svg) | docs/loop-in-detail.md links diagrams/architecture.svg, which opens GitHub's file view, not the view at its size with ?raw=true |
        | a link of another document to GitHub's file view  | document | docs/technical-reference.md    | (diagrams/overview.svg?raw=true)                                       | (diagrams/overview.svg)                                                    | docs/technical-reference.md links diagrams/overview.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                    |
        | a link by reference to GitHub's file view         | document | docs/bricks.md                 | ](diagrams/architecture.svg?raw=true))                                 | ][catalogue])\n\n[catalogue]: diagrams/architecture.svg\n                  | docs/bricks.md links diagrams/architecture.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                             |
        | a link in an anchor of HTML to GitHub's file view | document | docs/bricks.md                 | [`docs/diagrams/architecture.svg`](diagrams/architecture.svg?raw=true) | <a href="diagrams/architecture.svg">the catalogue</a>                      | docs/bricks.md links diagrams/architecture.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                             |
        | a link by its address to GitHub's file view       | document | docs/technical-reference.md    | (diagrams/playbook.svg?raw=true)                                       | (https://github.com/owner/repository/blob/main/docs/diagrams/playbook.svg) | docs/technical-reference.md links https://github.com/owner/repository/blob/main/docs/diagrams/playbook.svg, which opens GitHub's file view, not the view at its size with ?raw=true |
        | a link to a view the tree does not hold           | document | docs/technical-reference.md    | (diagrams/overview.svg?raw=true)                                       | (diagrams/absent.svg?raw=true)                                             | docs/diagrams/absent.svg is linked and is no view of the tree                                                                                                                       |
        | a view that declares half its width               | view     | docs/diagrams/architecture.svg | width="720" height                                                     | width="360" height                                                         | the smallest text of docs/diagrams/architecture.svg is 9.50 px wide open, 10.18 px at least                                                                                         |
        | a text of 10 units                                | view     | docs/diagrams/architecture.svg | font-size="19" fill                                                    | font-size="10" fill                                                        | the smallest text of docs/diagrams/architecture.svg is 10.00 px wide open, 10.18 px at least                                                                                        |
        | no link of how the loop works to the catalogue | document | docs/loop-in-detail.md | (diagrams/architecture.svg?raw=true) | (diagrams/overview.svg?raw=true) | docs/loop-in-detail.md does not link the catalogue |

    Scenario Outline: a link no hand edits is not held: <document>
      Given a copy of the documents of the tree and of the committed views
      When the copy of the document "<file>" ends with "[the catalogue](<link>)"
      Then the legibility of the views finds nothing to refuse in the copy

      Examples:
        | document                   | file                       | link                                 |
        | a record of a step         | steps/briefs-b/brief.md    | ../../docs/diagrams/architecture.svg |
        | a section of the journal   | docs/design/journal/270.md | ../../diagrams/architecture.svg      |

  Scenario: The linked reference puts the native OpenAI builder with its proof, and no row of the roadmap names it
    Whether a next row of the builder's trial is still on the roadmap is no business of this scenario: a next brick and
    its next row are held to each other by the reading of the bricks (architecture-diagram.feature, journal §227).
    Given the text of the committed file "docs/loop-in-detail.md"
    Then the linked technical reference puts the native OpenAI builder with its proof, and no row of the roadmap names it
