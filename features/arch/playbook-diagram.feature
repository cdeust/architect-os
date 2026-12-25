Feature: the view of the playbook says, card by card, what the standard links and what our bricks cover of it
  docs/diagrams/playbook.svg is architect-os in the structure of the standard it aligns to (journal §226), drawn for a
  phone (journal §413): one card per practice of Anthropic's AI-native SDLC playbook, 720 units wide. Entry points, the
  practices nothing is required before, come first; the others follow by the depth their required predecessors give
  them; the practices the playbook names and no dependency graph draws (Auto mode, Claude on call) come last. A card
  says in words the edges of figure 3 (p. 9) that end at its practice: what the playbook requires before it (Needs) and
  what only helps it (Helped by), each with the number of its card. Each edge is on one card, that of its target. It is
  generated from docs/diagrams/architecture/playbook.json and the brick files by features/support/playbook-image.ts, by
  the same command as the other views.

  Status has one source. playbook.json holds the practices, their pages and flags and the edges, and no status: a status
  or a coverage typed in it is an unknown key. The coverage of each practice is computed from the bricks that cite it:
  covered when no brick is a gap (some may be next), partial when one is, not applicable when every brick is n/a; an
  n/a brick is left out of the ready count. A covered practice whose bricks are not all built says how many are, in the
  words over its name. Each gap is said by its id and the title of its brick. A practice no brick
  cites is refused rather than drawn in a colour. A brick of no practice (none) has no card: the footnote counts them.

  Each practice is one block of the image, written from its own top; the line before it alone says where it stands. A
  card with no gap keeps the room of one, so most changes of a brick change the block of its practice alone; one that
  makes a card taller also moves what is under it. Two pull requests that change two bricks of one practice can draw it
  alike; its label names each brick by its title and id with its status, so they conflict on it (journals §266, §267).
  Two that each make another card taller move the cards under them by amounts git could merge into cards that overlap;
  one line holds the height of every card, so they conflict on it (journals §410, §413).

  The equality of the committed view with its files, the edges of the figure, the honesty of the committed view and
  its typography read the committed files of architect-os, whatever they hold. The scenarios that change a brick or
  break a copy start from the synthetic model of features/fixtures/diagram-model/ (journal §227), which holds the
  figure as playbook.json does and a few bricks of each status: none names a brick, a gap or a count of architect-os.

  Not shown by a scenario: that the figure was read right (journal §226 records the reading, at 300 dpi, of the PDF
  whose SHA-256 tools/watch/watch.json records), and that the pages of each practice are those of the PDF. It is under
  features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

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

  Rule: the cards and their links are those of the playbook, read in its figure 3 on p. 9

    Scenario: the cards say the edges figure 3 draws, each once, on the card of its target
      Given the files of the playbook view, as committed
      Then the links the committed playbook view says are those figure 3 of the playbook draws on p. 9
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

    Scenario: the cards go from the entry points to the practices no graph draws
      Given the files of the playbook view, as committed
      Then the committed playbook view reads, from top to bottom
        | Entry points: nothing comes first      |
        | Capture intent                         |
        | CLAUDE.md                              |
        | Plan mode                              |
        | Feedback loop                          |
        | Hooks                                  |
        | 1 required step after an entry point   |
        | Skills                                 |
        | Subagents                              |
        | Evals                                  |
        | PR review                              |
        | 2 required steps after an entry point  |
        | Requirements & design                  |
        | CI/CD                                  |
        | 3 required steps after an entry point  |
        | Closing the loop                       |
        | In no dependency graph of the playbook |
        | Auto mode                              |
        | Claude on call                         |
        | Beyond the playbook                    |

    Scenario Outline: a card whose links were edited is refused: <case>
      Given the files of the playbook view of the synthetic model
      When the card of "<card>" in the committed playbook view <edit>
      Then the reading of the playbook view against the bricks refuses it, because 'docs/diagrams/playbook.svg: <reason>'

      Examples:
        | case                                 | card      | edit                                                        | reason |
        | a link lost                          | subagents | loses "Feedback loop, card 4"                               | Subagents says Helped by "", and the playbook gives "Feedback loop, card 4" |
        | a link too many                      | subagents | also says "Hooks, card 5" after "CLAUDE.md, card 2"         | Subagents says Needs "CLAUDE.md, card 2; Hooks, card 5", and the playbook gives "CLAUDE.md, card 2" |
        | a link said twice                    | subagents | also says "CLAUDE.md, card 2" after "CLAUDE.md, card 2"     | Subagents says Needs "CLAUDE.md, card 2; CLAUDE.md, card 2", and the playbook gives "CLAUDE.md, card 2" |
        | a link that helps said to be needed  | subagents | says "Needs" for "Helped by"                                | Subagents says Needs "CLAUDE.md, card 2; Feedback loop, card 4", and the playbook gives "CLAUDE.md, card 2" |
        | a link from another practice         | subagents | says "Hooks, card 5" for "Feedback loop, card 4"            | Subagents says Helped by "Hooks, card 5", and the playbook gives "Feedback loop, card 4" |
        | a link to the wrong card             | subagents | says "Feedback loop, card 3" for "Feedback loop, card 4"    | Subagents says Helped by "Feedback loop, card 3", and the playbook gives "Feedback loop, card 4" |
        | an entry point that needs a practice | hooks     | says "Skills, card 6" for "nothing first: an entry point"   | Hooks says Needs "Skills, card 6", and the playbook gives "nothing first: an entry point" |

    Scenario: every practice a brick cites has a card, or is none, and none has no card
      Given the files of the playbook view, as committed
      Then every practice a brick cites has a card in the playbook view, or is none
      And the footnote of the committed playbook view counts the bricks that cite no practice

  Rule: the coverage of a practice is computed from its bricks, and nothing else

    Scenario Outline: bricks marked <marks> make a practice <coverage>
      Then bricks marked "<marks>" give the coverage "<coverage>", the tag "<tag>", the count "<count>", and the gaps "<gaps>"

      Examples:
        | marks                       | coverage       | tag                    | count                 | gaps     |
        | ready, ready                | covered        | COVERED                | 2 of 2 ready          | -        |
        | ready, next                 | covered        | COVERED · 1 OF 2 READY | 1 of 2 ready · 1 next | -        |
        | ready, n/a                  | covered        | COVERED                | 1 of 1 ready · 1 n/a  | -        |
        | next, gap Z-2, gap Z-11 Z-2 | partial        | PARTIAL                | 0 of 3 ready · 1 next | Z-2 Z-11 |
        | gap Z-6, n/a                | partial        | PARTIAL                | 0 of 1 ready · 1 n/a  | Z-6      |
        | n/a, n/a                    | not applicable | N/A                    | 2 n/a                 | -        |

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
        | fx-learn-spare  | gap Z-1 | closing-the-loop | partial  | 1 of 2 ready |
        | fx-check-na     | gap Z-1 | feedback-loop    | partial  | gap Z-1      |

    Scenario: a brick that makes its card shorter moves the cards under it, and changes no other block
      Given the files of the playbook view of the synthetic model
      When the brick "fx-build-gap" is turned "ready" in the playbook copy
      Then the playbook view of the copy changes the block of "skills" and moves the cards under it by -26
      And the block of "skills" in the playbook view of the copy is drawn "partial", with "gap Z-2"

    Scenario Outline: two pull requests that turn two bricks of one practice <mark> conflict on its block, though they draw it alike
      Given the files of the playbook view of the synthetic model
      And the bricks "fx-learn-core" and "fx-learn-spare" are both titled "A twin of learn" in the playbook copy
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
      And the bricks "fx-build-gap" and "fx-build-second" are both titled "A twin of build" in the playbook copy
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

    Scenario: two pull requests that each make another card shorter conflict, though they move the cards under both alike
      Given the files of the playbook view of the synthetic model
      And the brick "fx-learn-core" is turned "gap Z-1" in the playbook copy
      And the brick "fx-learn-spare" is turned "gap Z-1" in the playbook copy
      When one branch turns the brick "fx-build-gap" "ready" and another the brick "fx-learn-core" "ready", each regenerating the playbook view
      Then git does not merge the playbook view

    Scenario: a pull request that makes a card shorter and one that changes a brick on a card under it merge
      Given the files of the playbook view of the synthetic model
      When one branch turns the brick "fx-build-gap" "ready" and another the brick "fx-check-core" "gap Z-1", each regenerating the playbook view
      Then git merges the playbook view into what the merged files give

    Scenario: a card says its links, then its squares, then its gaps
      Given the files of the playbook view of the synthetic model
      Then the card of "skills" draws "Needs", its squares and "gap Z-11" from top to bottom

    Scenario: the links of a card follow the order of the cards, not the order of the file
      Given the files of the playbook view, as committed
      When the edges of the playbook copy are written in the reverse order
      Then the playbook view of the copy is the committed one

    Scenario: eighteen bricks of one practice stand on one row
      Given the files of the playbook view of the synthetic model
      When 17 ready bricks more cite "Capture intent"
      Then the card of "capture-intent" draws its squares on 1 rows, none past its texts

    Scenario: a nineteenth brick starts a second row
      Given the files of the playbook view of the synthetic model
      When 18 ready bricks more cite "Capture intent"
      Then the card of "capture-intent" draws its squares on 2 rows, none past its texts
      And the reading of the committed playbook view against the bricks finds nothing

    Scenario: a gap whose title is wider than its line is said on two
      Given the files of the playbook view of the synthetic model
      When the brick "fx-build-gap" is titled "A gap of build whose title takes a second line" in the playbook copy
      Then the card of "skills" draws "gap Z-11", then "A gap of build whose title takes a second"
      And the card of "skills" draws "A gap of build whose title takes a second", then "line"
      And the reading of the committed playbook view against the bricks finds nothing
      When the card of "skills" in the committed playbook view loses "line"
      Then the reading of the playbook view against the bricks refuses it, because 'docs/diagrams/playbook.svg: Skills names "gap Z-11 A gap of build whose title takes a second; gap Z-2 A second gap of build", and its bricks hold "gap Z-11 A gap of build whose title takes a second line; gap Z-2 A second gap of build"'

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
      And the reading of the playbook view against the bricks refuses it, because "docs/diagrams/playbook.svg: Requirements & design says COVERED, and its bricks give PARTIAL"
      And the reading of the playbook view against the bricks refuses it, because "docs/diagrams/playbook.svg: Requirements & design is washed #dce6dc, and its bricks make it partial"

    Scenario: a covered practice with a brick still to build says so over its name, or is refused
      Given the files of the playbook view of the synthetic model
      When the card of "claude-md" in the committed playbook view says "COVERED" for "COVERED · 0 OF 1 READY"
      Then the reading of the playbook view against the bricks refuses it, because "docs/diagrams/playbook.svg: CLAUDE.md says COVERED, and its bricks give COVERED · 0 OF 1 READY"

    Scenario: a view without the block of a practice is refused
      Given the files of the playbook view of the synthetic model
      When the block of "evals" in the committed playbook view is removed
      Then the reading of the playbook view against the bricks refuses it, because "docs/diagrams/playbook.svg: Evals has no card"

    Scenario: a block whose squares were edited is refused
      Given the files of the playbook view of the synthetic model
      When the first square of "subagents" in the committed playbook view is drawn next
      Then the reading of the playbook view against the bricks refuses it, because 'docs/diagrams/playbook.svg: Subagents draws the squares "next", and its bricks are "ready"'

    Scenario: a practice whose name is wider than its card is refused when drawn
      Given the files of the playbook view of the synthetic model
      Then a practice renamed "Supercalifragilisticexpialidocious" is refused when drawn, because 'docs/diagrams/playbook.svg: an edge of a rect runs on "Supercalifragilisticexpialidocious"'

    Scenario Outline: a card whose gaps were edited is refused: <case>
      Given the files of the playbook view of the synthetic model
      When the card of "skills" in the committed playbook view <edit>
      Then the reading of the playbook view against the bricks refuses it, because 'docs/diagrams/playbook.svg: Skills names "<drawn>", and its bricks hold "gap Z-11 A gap of build; gap Z-2 A second gap of build"'

      Examples:
        | case          | edit                                                | drawn                                                         |
        | another id    | says "gap Z-1" for "gap Z-2"                        | gap Z-11 A gap of build; gap Z-1 A second gap of build        |
        | another title | says "A gap of ask" for "A second gap of build"     | gap Z-11 A gap of build; gap Z-2 A gap of ask                 |
        | a title cut   | says "A second gap" for "A second gap of build"     | gap Z-11 A gap of build; gap Z-2 A second gap                 |
        | a gap lost    | loses "gap Z-2"                                     | gap Z-11 A gap of build A second gap of build                 |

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
        | a practice of the closed list left out                       | playbook.json: the practice Auto mode of the closed list has no card                                 |
        | an edge that joins a practice drawn outside the graph        | playbook.json: edges[17] joins Auto mode, which the graph does not draw                             |
        | a figure page that is not a page                             | playbook.json: figure.page is not p. N                                                              |
        | a figure page past the room of the kicker                    | leaves the image                                                                                    |
        | a brick that cites a page outside its practice               | bricks/fx-approve-next.json cites Auto mode at p. 22, outside its pages in playbook.json, p. 21     |
        | a practice no brick cites                                    | PLAYBOOK_PRACTICE_WITHOUT_BRICK: no brick cites Auto mode, which cannot be drawn covered nor partial |
        | a title with a word past its room                            | playbook.json: a word of "What architecture                                                         |
        | a practice whose id is no identifier                         | playbook.json: practices[0].id is not an identifier                                                 |
        | a practice whose pages are not a page                        | playbook.json: practices[0].pages is not p. N or p. N-M                                             |
        | a practice whose entry is not true or false                  | playbook.json: practices[0].entry is not true or false                                              |
        | two practices of one id                                      | playbook.json: practices[1].id capture-intent is taken by another practice                          |
        | a practice drawn twice                                       | playbook.json: practices[1] draws Capture intent twice                                              |
        | an edge from a practice to itself                            | playbook.json: edges[0] goes from capture-intent to itself                                          |
        | an edge drawn twice                                          | playbook.json: edges[17] joins capture-intent to requirements-design twice                          |
        | a practice outside the graph marked entry                    | playbook.json: Auto mode is drawn outside the graph and marked entry                                |
        | a practice outside the graph by another word                 | playbook.json: practices[12].outside is not true                                                    |
        | pages past the room of a block                               | docs/diagrams/playbook.svg: "COVERED" touches                                                       |
        | gaps past the room of their block                            | playbook.json: a word of "A gap of build" does not fit its room                                     |
        | every practice outside the graph                             | playbook.json: no practice is an entry point                                                        |
        | a subtitle with a word past its room                         | playbook.json: a word of "A square is architecture                                                  |
        | a footnote with a word past its room                         | bricks cite architecture                                                                            |
        | a rank title past its room                                   | leaves the image                                                                                    |
        | a rank title that holds the shape of a GitHub token          | docs/diagrams/playbook.svg: a text holds the shape of a credential, github-token                    |
