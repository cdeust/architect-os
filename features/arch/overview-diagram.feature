Feature: the overview of architect-os fits one page, and every mark on it comes from a brick
  docs/diagrams/overview.svg is architect-os on one page (journal §205), drawn as the maquette V3 the owner chose
  (journals §258 and §261): six stations of our loop along one path that meanders through the zones where they run,
  from a sentence to a merged commit; on each station's sheet what the operator does there; the return of a refused
  pass over reflect; what every station runs inside and the MCP platform as the ground under the path. Its geometry is
  data, the layout of overview.json. A thing drawn (a sheet, the words of reflect, the title, the word of a zone, the
  word the request carries at its start) that overlaps another or leaves the room above the ground, a sheet across
  the outline of a zone or in another zone than its station's, a node of the path laid over a thing drawn, and the
  path or the return run under one, are refused.
  It is generated from docs/diagrams/architecture/overview.json, frame.json (the name of each station) and the brick
  files, by the function of features/arch/architecture-diagram.feature.

  Status has one source. overview.json names, for each station, one core brick, and holds no mark: a status typed in
  it is an unknown key. Each brick of a card draws one square, at the place its slot gives in a row of twelve: filled
  green when ready, amber for a gap, a dashed outline when next; a brick marked n/a draws none, since it says nothing
  of what is built (journal §225). Under the row, the word of the station's core brick, and the ids of the other gaps
  of the card. The picture says what is built as well as what is missing, and a copy that hides either is refused.
  Each square is one block of the image and no block carries a count, which is why two pull requests that change two
  bricks merge (architecture-diagram.feature plays it); the ids of a card's gaps are one line, which two pull requests
  that both change the gaps of one card change together.
  The station that seals a receipt says to a screen reader who reads it: each file named calls the reader, and each
  file of packages/ and tools/ that calls it is named. The overview is one page: past OVERVIEW_CAP, 1700 units, it is
  refused by name.

  The first rule, and the squares of the committed overview, read the committed files of architect-os, whatever they
  hold. Every scenario that changes a brick or breaks a copy starts from the synthetic model of
  features/fixtures/diagram-model/ (journal §227), drawn by the same function: no scenario names a brick, a gap or a
  position of architect-os.

  Not shown by a scenario: that each line of a station is true, and how a font outside the stacks of
  features/support/paper-kit.ts draws the widths. Where the path runs is read on points along each of its cubics, 48
  to a cubic; a bend between two points is not read.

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

    Scenario: every brick of a card of the committed files but an n/a one draws its square, in the look of its status
      Given the files of the views of the architecture, as committed
      Then the overview the copy gives draws one square for every brick but an n/a one, in the look of its status

    Scenario: every brick of a card of the synthetic model but an n/a one draws its square, and each gap its id
      Given the files of the synthetic model of the views
      Then the overview the copy gives draws one square for every brick but an n/a one, in the look of its status
      And under the row of each card, the overview the copy gives lists the ids of the gaps of the card but its core brick

    Scenario: a gap turned ready draws a ready square at its slot, and its id leaves the line under the row
      Given the files of the synthetic model of the views
      When the brick "fx-ask-gap" is marked ready in the copy
      Then the overview the copy gives draws the square of "fx-ask-gap" in the look of "ready"
      And the overview the copy gives draws the square of "fx-ask-gap" at 92, 569
      And the overview the copy gives lists no gap under the row of "ask"

    Scenario: a ready brick turned into a gap draws an amber square, and its id under the row
      Given the files of the synthetic model of the views
      When the brick "fx-ship-neighbour" is marked gap "Z-1" in the copy
      Then the overview the copy gives draws the square of "fx-ship-neighbour" in the look of "gap"
      And the overview the copy gives lists "gap Z-1" under the row of "ship"

    Scenario: a core brick turned into a gap says its id as the mark of its station, and not again under the row
      Given the files of the synthetic model of the views
      When the brick "fx-ship-core" is marked gap "Z-1" in the copy
      Then the overview the copy gives marks the brick "fx-ship-core" "gap Z-1"
      And the overview the copy gives lists no gap under the row of "ship"

    Scenario: a next brick draws a dashed square
      Given the files of the synthetic model of the views
      Then the overview the copy gives draws the square of "fx-approve-next" in the look of "next"

    Scenario: a core brick turned n/a says its word in an ink that reads at 4.5:1 on each ground
      The square of n/a keeps the grey of its mark; its word is in the quiet ink of the kit (PAPER_LOOK.word), since
      the grey reads at 3.70:1 on the desk (journal §270).
      Given the files of the synthetic model of the views
      When the brick "fx-ship-core" is marked n/a in the copy
      Then the overview the copy gives marks the brick "fx-ship-core" "n/a"
      And every text of the view "docs/diagrams/overview.svg" the copy gives reads at 4.5:1 on each ground it lays

    Scenario: a brick turned n/a draws no square
      Given the files of the synthetic model of the views
      When the brick "fx-ask-gap" is marked n/a in the copy
      Then the overview the copy gives draws no square for the brick "fx-ask-gap"
      And the overview the copy gives draws one square for every brick but an n/a one, in the look of its status

    Scenario Outline: an overview edited to say another readiness is refused: <defect>
      Given the files of the synthetic model of the views
      When the committed view "docs/diagrams/overview.svg" has '<drawn>' replaced by '<edited>'
      Then the committed view "docs/diagrams/overview.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

      Examples:
        | defect                       | drawn                                                     | edited                                                    |
        | a gap drawn as ready         | >gap Z-2</text>                                           | >ready</text>                                             |
        | a gap square hidden          | <g id="chip-fx-ask-gap"                                   | <g display="none" id="chip-fx-ask-gap"                    |
        | a ready square hidden        | <g id="chip-fx-ship-core"                                 | <g display="none" id="chip-fx-ship-core"                  |
        | a ready brick drawn as a gap | x="860" y="355" width="12" height="14" rx="3" fill="#0a693c" stroke="#0a693c" | x="860" y="355" width="12" height="14" rx="3" fill="#845b00" stroke="#845b00" |

    Scenario Outline: the square of <brick> sits at the place of slot <slot> of its card
      Given the files of the synthetic model of the views
      When the brick "<brick>" takes the slot <slot> in the copy
      Then the overview the copy gives draws the square of "<brick>" at <x>, <y>

      Examples:
        | brick             | slot | x    | y    |
        | fx-ask-gap        | 5    | 156  | 569  |
        | fx-ship-neighbour | 4    | 924  | 355  |
        | fx-learn-spare    | 6    | 772  | 668  |
        | fx-learn-spare    | 11   | 852  | 668  |
        | fx-ground-two     | 7    | 1388 | 1157 |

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
        | a reader label with a character its font does not measure | overview.json: the readers of approve hold a character the measure of its font does not hold |
        | a line past the room of a station                   | overview.json: a line of stations[0] does not fit its room (361 units, 217 at most)                       |
        | the ground of the layout laid past the cap          | OVERVIEW_TOO_TALL: the overview is 2015 units tall, 1700 at most                                          |
        | a sheet laid over another                           | overview.json: layout puts the sheet of approve over the sheet of ship                                    |
        | a sheet laid under the ground                       | overview.json: layout puts the sheet of build outside the room above the ground                           |
        | a node laid over its sheet                          | overview.json: layout puts the node of ask over the sheet of ask                                          |
        | a main laid over a sheet                            | overview.json: layout puts main over the sheet of ask                                                     |
        | a layout of five nodes                              | overview.json: layout.nodes holds 5 points, one per station: 6                                            |
        | a station in a zone outside the list                | overview.json: stations[2].zone is not one of host, sandbox, github                                       |
        | a lead of three lines                               | overview.json: lead holds one or two lines                                                                |
        | a point of the terrain that is a word               | overview.json: layout.terrain[0].points[0] is not a point of two numbers                                  |
        | a band whose items run into its squares             | overview.json: the items of ground run into its squares (1820 units, 1260 at most) |
        | the gaps of a card past the line under its row      | overview.json: the marks of learn do not fit the line under its row (263 units, 188 at most) |
        | a sheet laid across the outline of its zone         | overview.json: layout puts the sheet of build across the outline of the zone sandbox |
        | a sheet of the host laid inside a zone              | overview.json: layout puts the sheet of ask inside the zone sandbox, not the zone of its station |
        | a sheet laid outside the zone of its station        | overview.json: layout puts the sheet of check outside the zone sandbox of its station |
        | a sheet laid over the path                          | overview.json: layout runs the path under the sheet of approve |
        | a sheet laid over the return                        | overview.json: layout runs the return under the sheet of ship |
        | the word of a zone laid over a sheet                | overview.json: layout puts the word of the zone sandbox over the sheet of build |
        | a sheet narrower than its row of squares            | overview.json: the sheet of ask is narrower than its row of squares (152 units, 188 at least) |
        | a layout without the point of reflect               | overview.json: layout has no key "reflect" |
        | a point of reflect that is a sheet                  | overview.json: layout.reflect is not a list |
        | the sheet of reflect typed back into the layout     | overview.json: layout has an unknown key "reflectCard" |
        | a footer typed back into the overview               | overview.json: the overview has an unknown key "footer" |
        | a sheet of the host laid across a bulge of a zone   | overview.json: layout puts the sheet of ship across the outline of the zone github |
        | the words of reflect laid over a sheet              | overview.json: layout puts the sheet of approve over the words of learn |
        | the word of the host laid over the title            | overview.json: layout puts the title over the word of the host |
        | the word the request carries at its start laid over a sheet| overview.json: layout puts the sheet of ask over the word the request carries at its start |
        | a sheet of the host whose corner clips a zone between two points of its outline | overview.json: layout puts the sheet of ask across the outline of the zone sandbox |
        | a sheet laid past the right edge of the image | overview.json: layout puts the sheet of merge outside the room above the ground |
