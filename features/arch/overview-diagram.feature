Feature: the overview says where each station of the loop stands, and every mark on it comes from a brick
  docs/diagrams/overview.svg is where architect-os stands (journals §205 and §414), one card under the other, 720 units
  wide: the seven stations of our loop, then what the host and its sessions run inside, then the MCP platform. The ledger of the
  catalogue has no card. A card says where its station runs and what happens there, draws one square per brick, and names
  each gap with the title of its brick. What the three repositories do together is three-repositories.svg; what one
  station does step by step is an explanation.
  It is generated from docs/diagrams/architecture/overview.json, frame.json (the number and the name of each card) and
  the brick files, whose slots give each card its places, by the function of features/arch/architecture-diagram.feature.

  Status has one source. overview.json holds no mark, no name and no brick: a status typed in it is an unknown key.
  Each brick of a card draws one square, at the place its slot gives: filled green when ready, amber for a gap, a
  dashed outline when next, grey when n/a. A free place draws nothing: a mark there would be read as a brick (journal
  §414). The picture says what is built as well as what is missing. Each square is one block of the image and no block
  carries a count, and a card with no gap keeps the room of one, which is why two pull requests that change two bricks
  merge (architecture-diagram.feature plays it); the gaps of a card are named on one line of its group, which two pull
  requests that change two gaps of one card change together. The card of the station that seals a receipt says who
  reads it: each file named calls the reader, and each file of packages/ and tools/ that calls it is named.

  The first rule, and the cards and the squares of the committed overview, read the committed files of architect-os,
  whatever they hold. Every scenario that changes a brick or breaks a copy starts from the synthetic model of
  features/fixtures/diagram-model/ (journal §227), drawn by the same function: no scenario names a brick, a gap or a
  position of architect-os. What a reader would see go wrong in the figure (two texts that touch, a text that leaves the
  image, a text too small on a phone) is read by features/support/figure-check.ts, which refuses the view by name.

  Not shown by a scenario: that the sentence of each card is true, and how a font outside the stacks of
  features/support/paper-kit.ts draws the widths.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: the committed overview is exactly what its files give

    Scenario: the committed overview is what the committed files give
      Given the files of the views of the architecture, as committed
      Then the view "docs/diagrams/overview.svg" they give is the committed one

    Scenario: the overview edited by hand is refused, with the command that regenerates it
      Given the files of the synthetic model of the views
      When the committed view "docs/diagrams/overview.svg" has "What build does" replaced by "A release"
      Then the committed view "docs/diagrams/overview.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

    Scenario: the overview of the synthetic model passes the static reading of a generated view
      Given the files of the synthetic model of the views
      Then the overview the copy gives passes the static reading of a generated view

    Scenario: the overview of a model with no gap left passes it too, by the marks of its legend
      Given the files of the synthetic model of the views
      When the brick "fx-ask-gap" is marked ready in the copy
      And the brick "fx-build-gap" is marked ready in the copy
      And the brick "fx-build-second" is marked ready in the copy
      And the brick "fx-learn-gap" is marked ready in the copy
      Then the overview the copy gives passes the static reading of a generated view

    Scenario Outline: an overview edited to say another readiness is refused: <defect>
      Given the files of the synthetic model of the views
      When the committed view "docs/diagrams/overview.svg" has '<drawn>' replaced by '<edited>'
      Then the committed view "docs/diagrams/overview.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

      Examples:
        | defect                       | drawn                     | edited                                   |
        | a gap said as no gap         | >gap Z-2</text>           | >No gap</text>                           |
        | a gap square hidden          | <g id="chip-fx-ask-gap"   | <g display="none" id="chip-fx-ask-gap"   |
        | a ready square hidden        | <g id="chip-fx-ship-core" | <g display="none" id="chip-fx-ship-core" |
        | a gap square drawn as ready  | fill="#845b00" stroke="#845b00" | fill="#0a693c" stroke="#0a693c"    |

  Rule: a card says what the files say of its station, and draws each of its bricks

    Scenario: each card of the committed files says its number, its zone, its name, what happens there and its gaps
      Given the files of the views of the architecture, as committed
      Then the overview the copy gives draws a card for each anchor of the frame but its ledger, which says all its files say of it and each of its gaps by its title

    Scenario: each card of the synthetic model does, among them one with two gaps and one with none
      Given the files of the synthetic model of the views
      Then the overview the copy gives draws a card for each anchor of the frame but its ledger, which says all its files say of it and each of its gaps by its title
      And the card of "build" in the overview the copy gives lists "gap Z-11 | A gap of build | gap Z-2 | A second gap of build"
      And the card of "ship" in the overview the copy gives lists "No gap"

    Scenario: every brick of a card of the committed files draws its square, at its slot
      Given the files of the views of the architecture, as committed
      Then each card of the overview draws one square per brick of its own and nothing on a free place, 149 from the left edge at slot 0 and 29 further for each slot, 18 to a line and each line 32 under the one above, in the look of its status:
        | status | fill    | stroke  | dash  |
        | ready  | #0a693c | #0a693c |       |
        | gap    | #845b00 | #845b00 |       |
        | next   | #ffffff | #61554e | 3 2.5 |
        | n/a    | #84786f | #84786f |       |

    Scenario: a place of the synthetic model that no brick takes draws nothing, and so says the reading above
      Given the files of the synthetic model of the views
      Then a card of the overview the copy gives has a free place

    Scenario Outline: <change>, and its square and the gaps of its card follow, with no edit to overview.json
      Given the files of the synthetic model of the views
      When the brick "<brick>" <becomes> in the copy
      Then each card of the overview draws one square per brick of its own and nothing on a free place, 149 from the left edge at slot 0 and 29 further for each slot, 18 to a line and each line 32 under the one above, in the look of its status:
        | status | fill    | stroke  | dash  |
        | ready  | #0a693c | #0a693c |       |
        | gap    | #845b00 | #845b00 |       |
        | next   | #ffffff | #61554e | 3 2.5 |
        | n/a    | #84786f | #84786f |       |
      And the card of "<card>" in the overview the copy gives lists "<gaps>"
      And the copy of overview.json is as committed

      Examples:
        | change                                    | brick             | becomes               | card  | gaps                              |
        | a brick keeps the slot it has             | fx-ship-core      | takes the slot 0      | ship  | No gap                            |
        | a gap turns ready                         | fx-ask-gap        | is marked ready       | ask   | No gap                            |
        | one of the two gaps of a card turns ready | fx-build-gap      | is marked ready       | build | gap Z-2 \| A second gap of build  |
        | a ready brick turns into a gap            | fx-ship-core      | is marked gap "Z-1"   | ship  | gap Z-1 \| The core of ship       |
        | a gap turns n/a                           | fx-ask-gap        | is marked n/a         | ask   | No gap                            |
        | a brick goes to the last slot of its card | fx-learn-spare    | takes the slot 11     | learn | gap Z-1 \| A gap of learn         |
        | a brick goes past the first line of squares | fx-learn-spare  | takes the slot 18     | learn | gap Z-1 \| A gap of learn         |
        | a brick goes to the third line of squares | fx-learn-gap      | takes the slot 40     | learn | gap Z-1 \| A gap of learn         |
        | a gap goes before another                 | fx-build-second   | takes the slot 0      | build | gap Z-2 \| A second gap of build \| gap Z-11 \| A gap of build |

  Rule: a broken copy of overview.json is refused, by its name

    Scenario Outline: a broken overview is refused: <defect>
      Given the files of the synthetic model of the views
      When the copy of the files is broken with <defect>
      Then the views are refused, including: <reason>

      Examples:
        | defect                                                          | reason |
        | a status typed into a card of the overview                      | overview.json: cards[0] has an unknown key "status" |
        | a name typed into a card of the overview                        | overview.json: cards[0] has an unknown key "name" |
        | the figure of the overview typed back into its file             | overview.json: the overview has an unknown key "layout" |
        | the cards of the overview out of the order of the frame         | overview.json: cards is not ask, approve, build, check, ship, merge, learn, ground, serve, once each, in this order |
        | the overview without the card of an anchor                      | overview.json: cards is not ask, approve, build, check, ship, merge, learn, ground, serve, once each, in this order |
        | a card of the overview for the ledger                           | overview.json: cards is not ask, approve, build, check, ship, merge, learn, ground, serve, once each, in this order |
        | a card of the overview in a zone outside the list               | overview.json: cards[2].zone is not one of host, sandbox, github, every, platform |
        | a zone past its line                                            | overview.json: zones.host does not fit its line |
        | a reader that does not read a receipt                           | overview.json: readers.files names packages/fx-kit/src/kit.ts, which does not call readFixtureReceipt( |
        | a reader of a receipt left out                                  | overview.json: tools/fx-ship/src/ship.ts calls readFixtureReceipt(, and readers.files does not name it |
        | the readers on the card of no station                           | overview.json: readers.station is not one of ask, approve, build, check, ship, merge, learn, ground, serve |
        | a card of the overview that cites a page                        | overview.json: a text cites a page of the playbook; a page belongs to the frame: "Plan mode, p. 19" |
        | a card of the overview that counts scenarios                    | overview.json: a text states a count that moves: "436 scenarios" |
        | a card of the overview that holds the shape of a GitHub token   | overview.json: a text holds the shape of a credential, github-token |
        | a card of the overview with a character its font does not measure | overview.json: a word of "A café." does not fit its room |
        | a reader label with a character its font does not measure       | overview.json: a word of "What approve does in the model. It is read by run🔒 and deliver." does not fit its room |
        | a gap whose title is past its two lines                         | bricks/fx-ask-gap.json: the title does not fit the card of its gap |
