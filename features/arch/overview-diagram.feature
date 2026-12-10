Feature: the overview of architect-os fits one page, and every mark on it comes from a brick
  docs/diagrams/overview.svg is architect-os on one page (journal §205): six stations of our loop in one band, from a
  sentence to a merged commit; above them what the operator types at each; under them the return of a refused pass,
  what every station runs inside, and the MCP platform. Its layout is our own: a band and a return under it, not a
  circle around a model. It is generated from docs/diagrams/architecture/overview.json, frame.json (the name, commands
  and practices of each station) and the brick files, by the function of features/arch/architecture-diagram.feature.

  Status has one source. overview.json names, for each station, one core brick, and holds no mark: a status typed in
  it is an unknown key. The mark of a station is the mark of its core brick; each brick of a station's card draws one
  chip, at the place its slot gives in a grid of twelve: green ready, amber a gap with its id, blue dashed next; a
  brick marked n/a draws none, since it says nothing of what is built (journal §225). The picture says what is built
  as well as what is missing, and a copy that hides either is refused. Each mark and each chip is one block of the
  image, and no block carries a count, which is why two pull requests that change two bricks merge
  (architecture-diagram.feature plays it).
  The dashed spokes from the admission go to the code that reads a sealed receipt: each file drawn calls the reader,
  and each file of packages/ and tools/ that calls it is drawn. The overview is one page: past OVERVIEW_CAP, 900
  units, at the 920 pixels of the README about 590, it is refused by name.

  Not shown by a scenario: that each line of a station is true, and how another renderer than Arial draws the widths.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: the committed overview is exactly what its files give

    Scenario: the committed overview is what the committed files give
      Given the files of the views of the architecture, as committed
      Then the view "docs/diagrams/overview.svg" they give is the committed one

    Scenario: the overview edited by hand is refused, with the command that regenerates it
      Given the files of the views of the architecture, as committed
      When the committed view "docs/diagrams/overview.svg" has "trial branch, gate, CI," replaced by "a release, then"
      Then the committed view "docs/diagrams/overview.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

  Rule: every mark of the overview is computed from a brick

    Scenario: the mark of a station follows its core brick, with no edit to overview.json
      Given the files of the views of the architecture, as committed
      When the brick "deliver" is marked gap "C-11" in the copy
      Then the overview the copy gives marks the brick "deliver" "gap C-11"
      And the copy of overview.json is as committed

    Scenario: every brick of a card but an n/a one draws its chip, in the look of its status
      Given the files of the views of the architecture, as committed
      Then the overview the copy gives draws one chip for every brick but an n/a one, in the look of its status

    Scenario: a gap turned ready draws a ready chip at its slot, and the gap id goes
      Given the files of the views of the architecture, as committed
      When the brick "intent-committed" is marked ready in the copy
      Then the overview the copy gives draws the chip of "intent-committed" saying "ready" in the look of "ready"
      And the overview the copy gives draws the chip of "intent-committed" at 38, 460

    Scenario: a ready brick turned into a gap draws its id in the look of a gap
      Given the files of the views of the architecture, as committed
      When the brick "deliver" is marked gap "C-11" in the copy
      Then the overview the copy gives draws the chip of "deliver" saying "C-11" in the look of "gap"

    Scenario: a next brick draws the word next in the look of next
      Given the files of the views of the architecture, as committed
      Then the overview the copy gives draws the chip of "gate-signed" saying "next" in the look of "next"

    Scenario: a brick turned n/a draws no chip
      Given the files of the views of the architecture, as committed
      When the brick "intent-committed" is marked n/a in the copy
      Then the overview the copy gives draws no chip for the brick "intent-committed"
      And the overview the copy gives draws one chip for every brick but an n/a one, in the look of its status

    Scenario Outline: an overview edited to say another readiness is refused: <defect>
      Given the files of the views of the architecture, as committed
      When the committed view "docs/diagrams/overview.svg" has '<drawn>' replaced by '<edited>'
      Then the committed view "docs/diagrams/overview.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

      Examples:
        | defect                       | drawn                                                                          | edited                                                                         |
        | a gap drawn as ready         | >C-3</text>                                                                    | >ready</text>                                                                  |
        | a gap chip hidden            | <g id="chip-intent-committed"                                                  | <g display="none" id="chip-intent-committed"                                   |
        | a ready chip hidden          | <g id="chip-gate"                                                              | <g display="none" id="chip-gate"                                               |
        | a ready brick drawn as a gap | x="950" y="404" width="56" height="24" rx="12" fill="#dafbe1" stroke="#1a7f37" | x="950" y="404" width="56" height="24" rx="12" fill="#fff8c5" stroke="#9a6700" |

    Scenario Outline: the chip of <brick> sits at the place of slot <slot> of its card
      Given the files of the views of the architecture, as committed
      When the brick "<brick>" takes the slot <slot> in the copy
      Then the overview the copy gives draws the chip of "<brick>" at <x>, <y>

      Examples:
        | brick            | slot | x    | y   |
        | intent-committed | 5    | 166  | 432 |
        | gate-signed      | 4    | 1014 | 432 |
        | run-to-intent    | 6    | 936  | 586 |
        | run-to-intent    | 11   | 1256 | 586 |
        | subprocess-token | 7    | 1000 | 716 |

  Rule: a broken copy of overview.json is refused, by its name

    Scenario Outline: a broken overview is refused: <defect>
      Given the files of the views of the architecture, as committed
      When the copy of the files is broken with <defect>
      Then the views are refused, including: <reason>

      Examples:
        | defect                                              | reason                                                                                                   |
        | a status typed into a station                       | overview.json: stations[0] has an unknown key "status"                                                    |
        | a station whose core no brick file holds            | overview.json: stations[0].core names the brick absent, which no brick file holds                         |
        | a station whose core is a brick of another card     | overview.json: stations[0].core is the brick gate, which is not a brick of intent-spec                    |
        | the stations out of the order of the frame          | overview.json: stations[0].anchor is build, and station 1 of the frame is intent-spec                     |
        | a station of four lines of its own                  | overview.json: stations[2].lines holds more than 3 lines                                                  |
        | a reader that does not read a receipt               | overview.json: readers.files names packages/sandbox/src/code-tool.ts, which does not call readStepAdmission( |
        | a reader of a receipt left out                      | overview.json: tools/deliver/src/infrastructure/file-admissions.ts calls readStepAdmission(, and readers.files does not draw it |
        | a line that cites a page                            | overview.json: a text cites a page of the playbook; a page belongs to the frame: "Plan mode, p. 19"       |
        | a line that holds the shape of a GitHub token       | overview.json: a text holds the shape of a credential, github-token                                       |
        | a band label that holds the shape of a GitHub token | docs/diagrams/overview.svg: a text holds the shape of a credential, github-token                          |
        | a line past the room of a station                   | overview.json: a line of stations[0] does not fit its room (315 units, 184 at most)                       |
        | a band of every brick of its card                   | OVERVIEW_TOO_TALL: the overview is 980 units tall, 900 at most                                            |
