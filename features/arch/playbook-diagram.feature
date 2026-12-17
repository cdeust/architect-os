Feature: the view of the playbook draws the standard's practices and dependencies, and our coverage of each from the bricks
  docs/diagrams/playbook.svg is architect-os in the structure of the standard it aligns to (journal §226): the
  practices of Anthropic's AI-native SDLC playbook as nodes, the dependencies its figure 3 draws between them (p. 9)
  as arrows, solid when a practice is required before another, dashed when it only helps. Entry points, the practices
  nothing is required before, are in the first rank, at the top; each other practice stands in the rank of the depth its
  required predecessors give it, at the slot its file gives. The practices the playbook names and no dependency graph
  draws (Auto mode, Claude on call) stand on the ground, with no arrow. It is generated from
  docs/diagrams/architecture/playbook.json and the brick files by features/support/playbook-image.ts, by the same
  command as the other views, in the paper look of its maquette (journal §264): a sheet per practice in the wash of its
  coverage, its name in serif, a square per brick of it, the count of its ready bricks and its gap ids.

  Status has one source. playbook.json holds the practices, their pages, slots and entry flags and the edges, and no
  status: a status or a coverage typed in it is an unknown key. The coverage of each practice is computed from the
  bricks that cite it: covered when no brick is a gap (some may be next), partial when one is (its gap ids on the
  block), not applicable when every brick is n/a; an n/a brick is left out of the ready count. A practice no brick
  cites is refused rather than drawn in a colour. Each practice is one block of the image, and nothing outside the
  blocks reads a status, so a brick that changes changes the block of its practice alone. Its count, coverage, wash,
  squares and gap ids are computed from all its bricks at once, so two pull requests that change two bricks of one
  practice can draw it alike; its label names each brick by its title and id with its status, so they conflict on it
  rather than merge into a block the merged files do not give (journal §266), even when the bricks share a title
  (journal §267). A brick of no practice (none) is no node: the footnote counts them as beyond the playbook.

  The equality of the committed view with its files, the edges of the figure, the honesty of the committed view and
  its typography read the committed files of architect-os, whatever they hold. The scenarios that change a brick or
  break a copy start from the synthetic model of features/fixtures/diagram-model/ (journal §227), which holds the
  figure as playbook.json does and a few bricks of each status: none names a brick, a gap or a count of architect-os.

  Not shown by a scenario: that the figure was read right (journal §226 records the reading, at 300 dpi, of the PDF
  whose SHA-256 tools/watch/watch.json records), that the pages of each practice are those of the PDF, and that the
  corners rounded on the arrows, read by the checks as their straight segments, cross nothing: a rounded corner stays
  inside the corner its two segments make. It is under features/arch, which the mutation profile leaves out; why is
  written in cucumber.mjs.

  Rule: the committed view is exactly what its files give

    Scenario: the committed playbook view is what the committed files give
      Given the files of the playbook view, as committed
      Then the playbook view they give is the committed one
      And the playbook view, made twice from the same files, is the same text

    Scenario: the playbook view edited by hand is refused, with the command that regenerates it
      Given the files of the playbook view, as committed
      When the committed playbook view has "Hooks" replaced by "Gates"
      Then the committed playbook view is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

    Scenario: the function the script calls writes the playbook view, then changes nothing
      Given a temporary copy of the files of the views of the architecture
      When the function of the playbook script is run on that copy, twice
      Then the first run wrote the playbook view alone, as committed, and the second nothing

    Scenario: the committed playbook view holds the declared typography, and states no commit and no count that moves
      Then the committed playbook view holds the declared typography
      And the typography check refuses the playbook view with a status word outside a badge
      And no text of the committed playbook view names a commit or a count that moves

  Rule: the nodes and edges are those of the playbook, read in its figure 3 on p. 9

    Scenario: the edges are exactly those figure 3 draws
      Given the files of the playbook view, as committed
      Then the edges of the playbook view are those figure 3 of the playbook draws on p. 9
        | from                  | to                    | kind     |
        | Capture intent        | Requirements & design | requires |
        | Capture intent        | Closing the loop      | requires |
        | Skills                | Requirements & design | requires |
        | CLAUDE.md             | Skills                | requires |
        | CLAUDE.md             | Subagents             | requires |
        | CLAUDE.md             | Evals                 | requires |
        | CLAUDE.md             | PR review             | requires |
        | Feedback loop         | Evals                 | requires |
        | PR review             | CI/CD                 | requires |
        | PR review             | Closing the loop      | requires |
        | Hooks                 | CI/CD                 | requires |
        | Hooks                 | Closing the loop      | requires |
        | CI/CD                 | Closing the loop      | requires |
        | Skills                | PR review             | helps    |
        | Feedback loop         | Subagents             | helps    |
        | Requirements & design | Plan mode             | helps    |
        | CLAUDE.md             | Plan mode             | helps    |
      And the entry points of the playbook view are "Capture intent, CLAUDE.md, Plan mode, Feedback loop, Hooks"
      And the playbook view draws outside its graph "Auto mode, Claude on call"

    Scenario: every practice a brick cites is a node, or none, and none is no node
      Given the files of the playbook view, as committed
      Then every practice a brick cites is a node of the playbook view, or none
      And the footnote of the committed playbook view counts the bricks that cite no practice

  Rule: the coverage of a practice is computed from its bricks, and nothing else

    Scenario Outline: bricks marked <marks> make a practice <coverage>
      Then bricks marked "<marks>" give the coverage "<coverage>", the count "<count>", and the gaps "<gaps>"

      Examples:
        | marks                       | coverage       | count                | gaps     |
        | ready, ready                | covered        | 2 of 2 ready         | -        |
        | ready, next                 | covered        | 1 of 2 ready         | -        |
        | ready, n/a                  | covered        | 1 of 1 ready · 1 n/a | -        |
        | next, gap Z-2, gap Z-11 Z-2 | partial        | 0 of 3 ready         | Z-2 Z-11 |
        | gap Z-6, n/a                | partial        | 0 of 1 ready · 1 n/a | Z-6      |
        | n/a, n/a                    | not applicable | 2 n/a                | -        |

    Scenario: a practice no brick cites has no coverage at all
      Then no bricks give no coverage at all

    Scenario Outline: the brick <brick> turned <mark> changes the block of <practice> alone
      Given the files of the playbook view of the synthetic model
      When the brick "<brick>" is turned "<mark>" in the playbook copy
      Then the playbook view of the copy differs from the committed one in the block of "<practice>" alone
      And the block of "<practice>" in the playbook view of the copy is drawn "<coverage>", with "<words>"

      Examples:
        | brick           | mark    | practice         | coverage | words        |
        | fx-merge-next   | ready   | claude-md        | covered  | 1 of 1 ready |
        | fx-build-gap    | ready   | skills           | partial  | gap Z-2      |
        | fx-learn-spare  | gap Z-1 | closing-the-loop | partial  | 1 of 2 ready |
        | fx-check-na     | gap Z-1 | feedback-loop    | partial  | gap Z-1      |

    Scenario Outline: two pull requests that turn two bricks of one practice <mark> conflict on its block, though they draw it alike
      Given the files of the playbook view of the synthetic model
      When one branch turns the brick "fx-learn-core" "<mark>" and another the brick "fx-learn-spare" "<mark>", each regenerating the playbook view
      Then the two branches draw the block of "closing-the-loop" alike, with "<words>"
      And git does not merge the playbook view

      Examples:
        | mark    | words                |
        | gap Z-1 | 1 of 2 ready         |
        | n/a     | 1 of 1 ready · 1 n/a |

    Scenario: two pull requests that each close one of two gaps of one practice with one id conflict, though they draw it alike
      Given the files of the playbook view of the synthetic model
      And the brick "fx-build-gap" is turned "gap Z-2" in the playbook copy
      When one branch turns the brick "fx-build-gap" "ready" and another the brick "fx-build-second" "ready", each regenerating the playbook view
      Then the two branches draw the block of "skills" alike, with "1 of 2 ready"
      And git does not merge the playbook view

    Scenario: two pull requests that each add a ready brick of one title to one practice conflict, though they draw it alike
      Given the files of the playbook view of the synthetic model
      When one branch adds the ready brick "fx-check-twin" and another the ready brick "fx-check-other", both titled "A twin of check" and citing "Feedback loop", each regenerating the playbook view
      Then the two branches draw the block of "feedback-loop" alike, with "1 of 1 ready · 1 n/a"
      And git does not merge the playbook view

    Scenario: two pull requests that change bricks of two practices merge, into what the merged files give
      Given the files of the playbook view of the synthetic model
      When one branch turns the brick "fx-merge-next" "ready" and another the brick "fx-build-core" "gap Z-1", each regenerating the playbook view
      Then git merges the playbook view into what the merged files give

    Scenario: the committed view says of each practice what its bricks give
      Given the files of the playbook view, as committed
      Then the reading of the committed playbook view against the bricks finds nothing
      And every block of the committed playbook view is washed in the colour of its coverage

    Scenario: the view of the synthetic model says of each practice what its bricks give, a partial one with its gaps
      Given the files of the playbook view of the synthetic model
      Then the reading of the committed playbook view against the bricks finds nothing
      And every block of the committed playbook view is washed in the colour of its coverage

    Scenario: a practice with a gap drawn covered is refused
      Given the files of the playbook view of the synthetic model
      When the block of "requirements-design" in the committed playbook view is drawn covered
      Then the reading of the playbook view against the bricks refuses it, because "docs/diagrams/playbook.svg: Requirements & design is drawn covered, and its bricks make it partial"
      And the reading of the playbook view against the bricks refuses it, because "docs/diagrams/playbook.svg: Requirements & design says COVERED, and its bricks make it partial"
      And the reading of the playbook view against the bricks refuses it, because "docs/diagrams/playbook.svg: Requirements & design is washed #dce6dc, and its bricks make it partial"

    Scenario: a view without the block of a practice is refused
      Given the files of the playbook view of the synthetic model
      When the block of "evals" in the committed playbook view is removed
      Then the reading of the playbook view against the bricks refuses it, because "docs/diagrams/playbook.svg: Evals has no block"

    Scenario: a block whose squares were edited is refused
      Given the files of the playbook view of the synthetic model
      When the first square of "subagents" in the committed playbook view is drawn next
      Then the reading of the playbook view against the bricks refuses it, because 'docs/diagrams/playbook.svg: Subagents draws the squares "next", and its bricks are "ready"'

    Scenario: a practice whose name has a word wider than its block is refused when drawn
      Given the files of the playbook view of the synthetic model
      Then a practice renamed "Supercalifragilisticexpialidocious" is refused when drawn, because "playbook.json: the name of Supercalifragilisticexpialidocious does not fit its block"

    Scenario: a block whose gaps were edited is refused
      Given the files of the playbook view of the synthetic model
      When the gaps of "skills" in the committed playbook view say "gap Z-11"
      Then the reading of the playbook view against the bricks refuses it, because 'docs/diagrams/playbook.svg: Skills names "gap Z-11", and its bricks hold "gap Z-2 Z-11"'

    Scenario Outline: a block whose label names a brick with another <part> is refused
      Given the files of the playbook view of the synthetic model
      When the label of "skills" in the committed playbook view says "<said>" for "A gap of build (fx-build-gap) · gap Z-11"
      Then the reading of the playbook view against the bricks refuses it, because 'docs/diagrams/playbook.svg: Skills does not name "A gap of build (fx-build-gap) · gap Z-11" in its label'

      Examples:
        | part   | said                                       |
        | status | A gap of build (fx-build-gap) · ready      |
        | id     | A gap of build (fx-build-twin) · gap Z-11  |

  Rule: a broken copy is refused, by its name

    Scenario Outline: a broken playbook view is refused: <defect>
      Given the files of the playbook view of the synthetic model
      When the playbook copy is broken with <defect>
      Then the playbook view is refused, including: <reason>

      Examples:
        | defect                                                       | reason                                                                                              |
        | a file that is not JSON                                      | playbook.json: the playbook is not an object                                                        |
        | an unknown practice                                          | playbook.json: practices[0].name is not one of Capture intent                                       |
        | an edge to a missing node                                    | playbook.json: edges[0].to names absent, which is no practice                                       |
        | an edge of a third kind                                      | playbook.json: edges[0].kind is not one of requires, helps                                          |
        | a cycle                                                      | playbook.json: the edges make a cycle: capture-intent -> closing-the-loop -> capture-intent         |
        | a status typed into a practice                               | playbook.json: practices[0] has an unknown key "status"                                             |
        | a coverage typed into a practice                             | playbook.json: practices[0] has an unknown key "coverage"                                           |
        | an entry point with a required predecessor                   | playbook.json: Plan mode is marked entry, and claude-md is required before it                       |
        | a practice not marked entry that nothing is required before  | playbook.json: Hooks is not marked entry, and nothing is required before it                         |
        | a practice of the closed list left out                       | playbook.json: the practice Auto mode of the closed list is no node                                 |
        | two practices in one place                                   | playbook.json: Subagents takes slot 2 at depth 1, which Skills holds                                |
        | an edge that joins a practice drawn outside the graph        | playbook.json: edges[17] joins Auto mode, which the graph does not draw                             |
        | a figure page that is not a page                             | playbook.json: figure.page is not p. N                                                              |
        | a figure page past the room of the kicker                    | playbook.json: the kicker does not fit its room (1477 units, 1472 at most)                          |
        | a brick that cites a page outside its practice               | bricks/fx-approve-next.json cites Auto mode at p. 22, outside its pages in playbook.json, p. 21     |
        | a practice no brick cites                                    | PLAYBOOK_PRACTICE_WITHOUT_BRICK: no brick cites Auto mode, which cannot be drawn covered nor partial |
        | a title past its room                                        | playbook.json: the title does not fit its room                                                      |
        | a practice whose id is no identifier                         | playbook.json: practices[0].id is not an identifier                                                 |
        | a practice whose pages are not a page                        | playbook.json: practices[0].pages is not p. N or p. N-M                                             |
        | a practice whose entry is not true or false                  | playbook.json: practices[0].entry is not true or false                                              |
        | two practices of one id                                      | playbook.json: practices[1].id capture-intent is taken by another practice                          |
        | a practice drawn twice                                       | playbook.json: practices[1] draws Capture intent twice                                              |
        | an edge from a practice to itself                            | playbook.json: edges[0] goes from capture-intent to itself                                          |
        | an edge drawn twice                                          | playbook.json: edges[17] joins capture-intent to requirements-design twice                          |
        | a practice outside the graph marked entry                    | playbook.json: Auto mode is drawn outside the graph and marked entry                                |
        | pages past the room of a block                               | playbook.json: the line of the coverage and the pages of Capture intent does not fit its block (239 units, 206 at most) |
        | gaps past the room of their block                            | playbook.json: the line of the gaps of Skills does not fit its block (449 units, 206 at most)                        |
        | more bricks of a practice than its block has squares for     | playbook.json: the squares of Capture intent do not fit its block (14 bricks, 13 at most)           |
        | a practice past the last slot                                | playbook.json: Hooks takes slot 6, and 6 slots fit, 0 to 5                                          |
        | more practices outside the graph than its band holds         | playbook.json: 14 practices outside the graph, 3 fit its band                                       |
        | an arrow drawn across a block, its slot taken                  | PLAYBOOK_EDGE_CROSSES_NODE: the edge capture-intent -> closing-the-loop crosses the block of CLAUDE.md |
        | an edge with no slot free across its ranks                   | playbook.json: the edge capture-intent -> closing-the-loop finds no slot free across its ranks |
        | more edges down one slot than its lanes hold                 | playbook.json: the edge plan-mode -> pr-review finds no free lane in slot 3 |
        | more turns in one band than its lanes hold                   | playbook.json: the edge claude-md -> subagents finds no free lane in its band |
        | a subtitle past its two lines                                | playbook.json: the subtitle does not fit its two lines                                              |
        | a footnote past its three lines                              | playbook.json: the footnote does not fit its three lines                                            |
        | a band title past its room                                   | playbook.json: outside does not fit its room (2280 units, 1472 at most)                                                |
        | a band title that holds the shape of a GitHub token          | docs/diagrams/playbook.svg: a text holds the shape of a credential, github-token                    |

    Scenario: an arrow across a block, or on another arrow, is refused by name
      Then an arrow drawn across a block is refused as "PLAYBOOK_EDGE_CROSSES_NODE: the edge a -> b crosses the block of Skills", and two arrows on one line as "PLAYBOOK_EDGES_OVERLAP: the edges a -> b and c -> d run on each other"
