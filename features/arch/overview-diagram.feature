Feature: the overview of architect-os fits one page, and every mark on it comes from a brick
  docs/diagrams/overview.svg is architect-os on one page (journal §205, redrawn in the paper look in §258): six
  stations of our loop along one path that meanders through the zones where they run, from a sentence to a merged
  commit; on each station's sheet what the operator types there; the return of a refused pass looping inside the
  isolated basin; what every station runs inside and the MCP platform as the ground under the path. Its geometry is
  data, the layout of overview.json, and a sheet that overlaps another or leaves the room above the ground, or a node
  of the path laid over a sheet, is refused.
  It is generated from docs/diagrams/architecture/overview.json, frame.json (the name, commands and practices of each
  station) and the brick files, by the function of features/arch/architecture-diagram.feature.

  Status has one source. overview.json names, for each station, one core brick, and holds no mark: a status typed in
  it is an unknown key. The mark of a station is the mark of its core brick; each brick of a station's card draws one
  chip, at the place its slot gives in a grid of twelve: green ready, amber a gap with its id, dashed next; a
  brick marked n/a draws none, since it says nothing of what is built (journal §225). The picture says what is built
  as well as what is missing, and a copy that hides either is refused. Each mark and each chip is one block of the
  image, and no block carries a count, which is why two pull requests that change two bricks merge
  (architecture-diagram.feature plays it).
  The dashed rings around the nodes of the stations whose code reads a sealed receipt: each file drawn calls the
  reader, and each file of packages/ and tools/ that calls it is drawn. The overview is one page: past OVERVIEW_CAP,
  1700 units, it is refused by name.

  The first rule, and the chips of the committed overview, read the committed files of architect-os, whatever they
  hold. Every scenario that changes a brick or breaks a copy starts from the synthetic model of
  features/fixtures/diagram-model/ (journal §227), drawn by the same function: no scenario names a brick, a gap or a
  position of architect-os.

  Not shown by a scenario: that each line of a station is true, that the path between two nodes crosses no sheet (read
  on a render), and how a font outside the stacks of features/support/paper-kit.ts draws the widths.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: the committed overview is exactly what its files give

    Scenario: the committed overview is what the committed files give
      Given the files of the views of the architecture, as committed
      Then the view "docs/diagrams/overview.svg" they give is the committed one

    Scenario: the overview edited by hand is refused, with the command that regenerates it
      Given the files of the synthetic model of the views
      When the committed view "docs/diagrams/overview.svg" has "the second line" replaced by "a release, then"
      Then the committed view "docs/diagrams/overview.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

  Rule: the overview a layout gives passes the static reading of a generated view

    Scenario: the overview of the synthetic model passes the static reading
      Given the files of the synthetic model of the views
      Then the overview the copy gives passes the static reading of a generated view

    Scenario: the light of the path covers the path as written, where rounding its points lengthens it
      The dash that lights the path is measured on the points as the image writes them, to a tenth, and rounded up:
      here the path as written is 2046.348 units long, and the path its points were rounded from, 2046.341, rounds to
      2046.3, a stroke that would leave its end in dashes.
      Given the files of the synthetic model of the views
      When the node of the station 0 is laid at 151, 391 in the copy
      Then the overview the copy gives passes the static reading of a generated view

  Rule: every mark of the overview is computed from a brick

    Scenario: the mark of a station follows its core brick, with no edit to overview.json
      Given the files of the synthetic model of the views
      When the brick "fx-ship-core" is marked gap "Z-1" in the copy
      Then the overview the copy gives marks the brick "fx-ship-core" "gap Z-1"
      And the copy of overview.json is as committed

    Scenario: every brick of a card of the committed files but an n/a one draws its chip, in the look of its status
      Given the files of the views of the architecture, as committed
      Then the overview the copy gives draws one chip for every brick but an n/a one, in the look of its status

    Scenario: every brick of a card of the synthetic model but an n/a one draws its chip, a gap with its id
      Given the files of the synthetic model of the views
      Then the overview the copy gives draws one chip for every brick but an n/a one, in the look of its status

    Scenario: a gap turned ready draws a ready chip at its slot, and the gap id goes
      Given the files of the synthetic model of the views
      When the brick "fx-ask-gap" is marked ready in the copy
      Then the overview the copy gives draws the chip of "fx-ask-gap" saying "ready" in the look of "ready"
      And the overview the copy gives draws the chip of "fx-ask-gap" at 124, 658

    Scenario: a ready brick turned into a gap draws its id in the look of a gap
      Given the files of the synthetic model of the views
      When the brick "fx-ship-core" is marked gap "Z-1" in the copy
      Then the overview the copy gives draws the chip of "fx-ship-core" saying "Z-1" in the look of "gap"

    Scenario: a next brick draws the word next in the look of next
      Given the files of the synthetic model of the views
      Then the overview the copy gives draws the chip of "fx-approve-next" saying "next" in the look of "next"

    Scenario: a brick turned n/a draws no chip
      Given the files of the synthetic model of the views
      When the brick "fx-ask-gap" is marked n/a in the copy
      Then the overview the copy gives draws no chip for the brick "fx-ask-gap"
      And the overview the copy gives draws one chip for every brick but an n/a one, in the look of its status

    Scenario Outline: an overview edited to say another readiness is refused: <defect>
      Given the files of the synthetic model of the views
      When the committed view "docs/diagrams/overview.svg" has '<drawn>' replaced by '<edited>'
      Then the committed view "docs/diagrams/overview.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

      Examples:
        | defect                       | drawn                                                                          | edited                                                                         |
        | a gap drawn as ready         | >Z-1</text>                                                                    | >ready</text>                                                                  |
        | a gap chip hidden            | <g id="chip-fx-ask-gap"                                                        | <g display="none" id="chip-fx-ask-gap"                                         |
        | a ready chip hidden          | <g id="chip-fx-ship-core"                                                      | <g display="none" id="chip-fx-ship-core"                                       |
        | a ready brick drawn as a gap | x="854" y="438" width="56" height="22" rx="11" fill="#dce6dc" stroke="#0a693c" | x="854" y="438" width="56" height="22" rx="11" fill="#eae4d5" stroke="#845b00" |

    Scenario Outline: the chip of <brick> sits at the place of slot <slot> of its card
      Given the files of the synthetic model of the views
      When the brick "<brick>" takes the slot <slot> in the copy
      Then the overview the copy gives draws the chip of "<brick>" at <x>, <y>

      Examples:
        | brick             | slot | x    | y   |
        | fx-ask-gap        | 5    | 124  | 686 |
        | fx-ship-neighbour | 4    | 854  | 466 |
        | fx-learn-spare    | 6    | 614  | 1097 |
        | fx-learn-spare    | 11   | 914  | 1097 |
        | fx-ground-two     | 7    | 1236 | 1322 |

  Rule: a broken copy of overview.json is refused, by its name

    Scenario Outline: a broken overview is refused: <defect>
      Given the files of the synthetic model of the views
      When the copy of the files is broken with <defect>
      Then the views are refused, including: <reason>

      Examples:
        | defect                                              | reason                                                                                                   |
        | a status typed into a station                       | overview.json: stations[0] has an unknown key "status"                                                    |
        | a station whose core no brick file holds            | overview.json: stations[0].core names the brick absent, which no brick file holds                         |
        | a station whose core is a brick of another card     | overview.json: stations[0].core is the brick fx-ship-core, which is not a brick of ask                    |
        | the stations out of the order of the frame          | overview.json: stations[0].anchor is build, and station 1 of the frame is ask                             |
        | a station of four lines of its own                  | overview.json: stations[2].lines holds more than 3 lines                                                  |
        | a reader that does not read a receipt               | overview.json: readers.files names packages/fx-kit/src/kit.ts, which does not call readFixtureReceipt(    |
        | a reader of a receipt left out                      | overview.json: tools/fx-ship/src/ship.ts calls readFixtureReceipt(, and readers.files does not draw it     |
        | a line that cites a page                            | overview.json: a text cites a page of the playbook; a page belongs to the frame: "Plan mode, p. 19"       |
        | a line that holds the shape of a GitHub token       | overview.json: a text holds the shape of a credential, github-token                                       |
        | a band label that holds the shape of a GitHub token | docs/diagrams/overview.svg: a text holds the shape of a credential, github-token                          |
        | a seventh station in the band                       | overview.json: stations holds the six stations of the band, no more, no fewer                             |
        | a return drawn on another station than the seventh  | overview.json: reflect.anchor is merge, and station 7 of the frame is learn                               |
        | a return of four lines                              | overview.json: reflect.lines holds more than 3 lines                                                      |
        | a band drawn on a station                           | overview.json: foundation.anchor is ask, which is no band of the frame                                    |
        | a band item that is a brick of another card         | overview.json: foundation.items[0] is the brick fx-serve-one, which is not a brick of ground              |
        | a band item named twice                             | overview.json: foundation.items names a brick twice                                                       |
        | a chip past its room                                | bricks/fx-learn-gap.json: its chip "Z-1 Z-11" does not fit the 56 units of a chip                         |
        | a command past the room of its station              | frame.json: the commands of approve hold a word past the room of its sheet (252 units at most) |
        | a reader label past the room of its station         | overview.json: the readers of approve hold a word past the room of its sheet (252 units at most) |
        | a reader label with a character its font does not measure | overview.json: the readers of approve hold a character the measure of its font does not hold |
        | a station of five lines of text                     | overview.json: stations[1] draws 5 lines of text, 4 at most                                               |
        | the practices of a station past their three lines   | frame.json: the practices of ask do not fit their 3 lines in the overview                                 |
        | a line past the room of a station                   | overview.json: a line of stations[0] does not fit its room (361 units, 282 at most)                       |
        | the ground of the layout laid past the cap          | OVERVIEW_TOO_TALL: the overview is 2032 units tall, 1700 at most                                          |
        | a sheet laid over another                           | overview.json: layout puts the sheet of approve over the sheet of ship                                    |
        | a sheet laid under the ground                       | overview.json: layout puts the sheet of build outside the room above the ground                           |
        | a node laid over its sheet                          | overview.json: layout puts the node of ask over the sheet of ask                                          |
        | a main laid over a sheet                            | overview.json: layout puts main over the sheet of ask                                                     |
        | a layout of five nodes                              | overview.json: layout.nodes holds 5 points, one per station: 6                                            |
        | a station in a zone outside the list                | overview.json: stations[2].zone is not one of host, sandbox, github                                       |
        | a lead of three lines                               | overview.json: lead holds one or two lines                                                                |
        | a point of the terrain that is a word               | overview.json: layout.terrain[0].points[0] is not a point of two numbers                                  |
        | a band whose items run into its chips               | overview.json: the items of ground run into its chips (1820 units, 1160 at most)                         |
