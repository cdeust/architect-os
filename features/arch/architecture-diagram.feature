Feature: the catalogue of the architecture is generated from one file per brick, on the stations of our loop
  The catalogue of architect-os holds every brick (journal §414), in one image per part, docs/diagrams/catalogue/: the
  stations of our loop (intent and Spec, approve and admit, build, check and review, gate and deliver, review and
  merge, reflect), two bands (what the host and its sessions run inside, and the MCP platform) and the ledger (where architect-os
  holds more than the playbook). docs/diagrams/architecture.svg is its contents: one card per part, with its commands,
  which are scripts of package.json, the paths that hold it, and the practices of Anthropic's AI-native SDLC playbook
  it realises, by name and page. docs/catalogue.md is its index, which opens each image. A brick is ready (main holds
  it, and it names the scenarios that show it), next (a row of « What comes next » marked next), gap (a row marked gap
  <id>) or n/a (with its reason), and it names the practice it realises, from a closed list, with its pages: the
  playbook enters a file only that way, never as a sentence. It may say where it holds more than the practice it cites
  (beyond).

  The views of docs/diagrams/ (this catalogue, the overview and the explanations; journal §205) are produced whole by
  one function (features/support/architecture-image.ts) from docs/diagrams/architecture/ and from the roadmap of
  docs/technical-reference.md; `npm run diagram:architecture` writes them. The first rule requires each whole file to
  equal what the function produces from the files of the tree, and refuses a difference with the command that
  regenerates it. Equality holds a file to its generator, not the generator to the bricks: every pull request that
  changes a brick regenerates the views, so a generator that drops a brick or draws it in another look would be
  committed with its image. The scenario of the cards and the second rule read the image the files give, never the
  generator: the cards of the contents, the links of the index and the title of each part; one sheet per brick file in
  the look of its status, written here in literal colours, and the desk; and the whole of each brick against its file:
  the part and the slot its sheet stands at, read on a grid written here in literal numbers, every text drawn on it in
  the order a reader reads them (the word of its mark, ▲ beyond when it holds one, its components, its title, its text
  and the reason of an n/a brick, its practice), its title and description, and its entry in the ledger, with its own
  text and practice, at its slot there. overview-diagram.feature and explanation-diagrams.feature hold the two other
  views the same way. The third rule holds every text of every paper view to the contrast WCAG asks, and the fourth
  the lockup that opens each paper view to its left edge.

  The fifth rule shows what the function refuses, each by its name: a broken file, a mark without its proof, a roadmap
  row that no brick draws, two bricks in one slot, a slot past the capacity of its card, a component held twice or
  that is no component, a practice outside the closed list or without its pages, a page cited in a sentence, a command
  that is no script, a text past its room or with a character the measure of its font does not hold (each family is
  measured at the widest font of its stack, journal §270), and a count or a commit, which change with every pull
  request. Every component of the tree has its group, through the bricks that hold it: that stays
  features/repository/diagram-components.feature, which reads the images of the parts.

  The sixth rule is why the views are generated: before §204 every pull request edited one hand-drawn image, and two
  open pull requests conflicted on it at each merge. Each brick is now placed from its own file alone, as one block of
  each view between lines no brick changes, at a place whose height no text changes; a mark of a station, a square of
  the overview and a card of an explanation are blocks of their own too. Two pull requests that change two different
  bricks, or two cards of an explanation, merge, and the merge is what the function gives from the merged files. Two
  that change one brick conflict, as they should: they state one fact twice. Two that each make an explanation taller
  conflict too, on the line that holds its measures: what follows moves by both, which git cannot add (journal §410).
  So do two that each make another card of the overview or of the contents taller (journal §414).
  Shown with `git merge-file` on views the function produced; not shown: the merge of GitHub's server.

  The first rule reads the committed files of architect-os, whatever they hold. Every scenario that breaks a copy, or
  changes a brick or a card and reads what the views give, starts from the synthetic model of
  features/fixtures/diagram-model/ (journal §227): a few bricks of each status on a frame of its own, loaded by
  features/support/diagram-model.ts and drawn by the same generators. No scenario names a brick, a gap or a count of
  architect-os, so a gap that closes or a brick that moves on main turns none of them red.

  Read by the reviewer of each change, and shown by no scenario: that the sentence of a brick is true. A ready brick
  proves that the scenarios it names exist, not that they show what it says.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: the committed catalogue is exactly what its files give

    Scenario: the committed catalogue is what the committed files give
      Its contents, its index and the image of each part, and no image of a part the frame does not hold.
      Given the files of the views of the architecture, as committed
      Then the committed contents, index and images of the parts are exactly those they give

    Scenario: the catalogue edited by hand is refused, with the command that regenerates it
      Given the files of the synthetic model of the views
      When the committed view "docs/diagrams/catalogue/ship.svg" has "The core of ship" replaced by "Several issuers"
      Then the committed view "docs/diagrams/catalogue/ship.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

    Scenario: a brick changed without regenerating the views is refused
      Given the files of the synthetic model of the views
      When the brick "fx-ship-core" says "Another sentence."
      Then the committed view "docs/diagrams/catalogue/ship.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

    Scenario: the function the script calls writes the views, then changes nothing
      Given a temporary copy of the files of the views of the architecture
      When the function of the architecture script is run on that copy, twice
      Then the first run wrote exactly these files, and created their folders
        | docs/diagrams/architecture.svg            |
        | docs/catalogue.md                         |
        | docs/diagrams/catalogue/intent-spec.svg   |
        | docs/diagrams/catalogue/approve-admit.svg |
        | docs/diagrams/catalogue/build.svg         |
        | docs/diagrams/catalogue/check-review.svg  |
        | docs/diagrams/catalogue/gate-deliver.svg  |
        | docs/diagrams/catalogue/review-merge.svg  |
        | docs/diagrams/catalogue/reflect.svg       |
        | docs/diagrams/catalogue/foundation.svg    |
        | docs/diagrams/catalogue/platform.svg      |
        | docs/diagrams/catalogue/beyond.svg        |
        | docs/diagrams/overview.svg                |
        | docs/diagrams/explain/credentials.svg     |
        | docs/diagrams/explain/e2e-feature.svg     |
        | docs/diagrams/explain/first-plan.svg      |
        | docs/diagrams/explain/pr-to-main.svg      |
        | docs/diagrams/explain/proofs.svg          |
        | docs/diagrams/explain/refused-pass.svg    |
        | docs/diagrams/explain/scheduled.svg       |
        | docs/diagrams/explain/gateway-call.svg    |
      And the second run wrote nothing and changed nothing

    Scenario: the cards are the stations of our loop and three bands, in this order, as the catalogue draws them
      The number and the name of each card are read from the catalogue the files give; its kind, which the image
      does not draw, from frame.json.
      Given the files of the views of the architecture, as committed
      Then the cards of the catalogue are, in order
        | number | name                                           | kind    |
        | 1      | Intent and Spec                                | station |
        | 2      | Approve, admit                                 | station |
        | 3      | Build                                          | station |
        | 4      | Check, review                                  | station |
        | 5      | Gate and deliver                               | station |
        | 6      | Review, merge                                  | station |
        | 7      | Reflect                                        | station |
        | 8      | What the host and its sessions run inside      | band    |
        | 9      | The MCP platform the loop builds and serves    | band    |
        | 10     | Where architect-os holds more than the playbook | ledger  |
      And the contents the copy gives say of each card its commands, its owners and its practices, from frame.json
      And the index the copy gives opens the image of each part by its name, and each image says its part and its name

    Scenario: the contents and the index of the synthetic model say what its frame says
      Given the files of the synthetic model of the views
      Then the contents the copy gives say of each card its commands, its owners and its practices, from frame.json
      And the index the copy gives opens the image of each part by its name, and each image says its part and its name

    Scenario Outline: the committed view <view> states no commit and no count that moves
      Given the files of the views of the architecture, as committed
      Then no text of the committed view "<view>" names a commit or a count of scenarios, mutants, tests, commits or files

      Examples:
        | view                                   |
        | docs/diagrams/architecture.svg         |
        | docs/diagrams/catalogue/intent-spec.svg   |
        | docs/diagrams/catalogue/approve-admit.svg |
        | docs/diagrams/catalogue/build.svg         |
        | docs/diagrams/catalogue/check-review.svg  |
        | docs/diagrams/catalogue/gate-deliver.svg  |
        | docs/diagrams/catalogue/review-merge.svg  |
        | docs/diagrams/catalogue/reflect.svg       |
        | docs/diagrams/catalogue/foundation.svg    |
        | docs/diagrams/catalogue/platform.svg      |
        | docs/diagrams/catalogue/beyond.svg        |
        | docs/diagrams/overview.svg             |
        | docs/diagrams/explain/e2e-feature.svg  |
        | docs/diagrams/explain/first-plan.svg   |
        | docs/diagrams/explain/credentials.svg  |
        | docs/diagrams/explain/pr-to-main.svg   |
        | docs/diagrams/explain/proofs.svg       |
        | docs/diagrams/explain/refused-pass.svg |
        | docs/diagrams/explain/scheduled.svg    |
        | docs/diagrams/explain/gateway-call.svg |

  Rule: every brick file draws one sheet of the catalogue, whole, in the look of its status and at its slot, read from the image the files give

    Scenario: every brick of the committed files draws its sheet, its word and its title, in the look of its status
      Given the files of the views of the architecture, as committed
      Then the catalogue the copy gives draws one sheet for every brick file, in the look of its status
        | status | mark  | sheet   | dash | ink     |
        | ready  | ready | #f8f7f2 |      | #0a693c |
        | next   | next  | #f1eee7 | 6 6  | #61554e |
        | gap    | gap   | #eae4d5 |      | #845b00 |
        | n/a    | na    | #e6e1d7 |      | #61554e |
      And the catalogue the copy gives lays its sheets on the desk "#f1eee7"

    Scenario: every brick of the committed files draws all it says, at its slot in the image of its part
      Given the files of the views of the architecture, as committed
      Then the catalogue the copy gives draws each brick file whole, at its slot in the image of its part
        | places for one row of frame.json            | 3       |
        | left edge of a sheet                        | 32      |
        | width of a sheet                            | 656     |
        | height of a sheet                           | 280     |
        | gap between two sheets                      | 20      |
        | from the last place to the foot of the image | 40      |
        | fill under a sheet                          | #f1eee7 |
        | outline under a sheet                       | #dad5ce |
        | wash of a sheet of the ledger               | #eddccf |

    Scenario: every brick of the synthetic model, one of each status at least, draws its sheet in the look of its status
      Given the files of the synthetic model of the views
      Then the catalogue the copy gives draws one sheet for every brick file, in the look of its status
        | status | mark  | sheet   | dash | ink     |
        | ready  | ready | #f8f7f2 |      | #0a693c |
        | next   | next  | #f1eee7 | 6 6  | #61554e |
        | gap    | gap   | #eae4d5 |      | #845b00 |
        | n/a    | na    | #e6e1d7 |      | #61554e |
      And the copy holds a brick of each status of the table above

    Scenario: every brick of the synthetic model draws all it says, at its slot in the image of its part
      Given the files of the synthetic model of the views
      Then the catalogue the copy gives draws each brick file whole, at its slot in the image of its part
        | places for one row of frame.json            | 3       |
        | left edge of a sheet                        | 32      |
        | width of a sheet                            | 656     |
        | height of a sheet                           | 280     |
        | gap between two sheets                      | 20      |
        | from the last place to the foot of the image | 40      |
        | fill under a sheet                          | #f1eee7 |
        | outline under a sheet                       | #dad5ce |
        | wash of a sheet of the ledger               | #eddccf |
      And the copy holds a brick with components, one beyond the playbook, one n/a and a text drawn on two lines

    Scenario: a gap turned ready draws a ready sheet, and a ready brick turned into a gap the sheet and the word of its gap
      Given the files of the synthetic model of the views
      When the brick "fx-ask-gap" is marked ready in the copy
      And the brick "fx-ship-neighbour" is marked gap "Z-1" in the copy
      Then the catalogue the copy gives draws one sheet for every brick file, in the look of its status
        | status | mark  | sheet   | dash | ink     |
        | ready  | ready | #f8f7f2 |      | #0a693c |
        | next   | next  | #f1eee7 | 6 6  | #61554e |
        | gap    | gap   | #eae4d5 |      | #845b00 |
        | n/a    | na    | #e6e1d7 |      | #61554e |

    Scenario: a brick moved to another slot of its card, and to the next row, draws its sheet there
      Given the files of the synthetic model of the views
      When the brick "fx-ship-neighbour" takes the slot 4 in the copy
      Then the catalogue the copy gives draws each brick file whole, at its slot in the image of its part
        | places for one row of frame.json            | 3       |
        | left edge of a sheet                        | 32      |
        | width of a sheet                            | 656     |
        | height of a sheet                           | 280     |
        | gap between two sheets                      | 20      |
        | from the last place to the foot of the image | 40      |
        | fill under a sheet                          | #f1eee7 |
        | outline under a sheet                       | #dad5ce |
        | wash of a sheet of the ledger               | #eddccf |

  Rule: every text of a paper view reads at 4.5:1 on each ground it lays
    WCAG 2.2 asks 4.5:1 of text at level AA (criterion 1.4.3). Each ink a text of a view is drawn in must be a colour of
    features/support/paper-kit.ts, and must read at 4.5:1 on each ground of the kit the view lays (the desk, the
    sheets and the washes), wherever the text sits. The ratio is computed from the colours of the kit by the formula of
    WCAG. Not shown: a text laid on a mark (a square, a dot), which no view draws, nor a ground the view does not lay.

    Scenario Outline: every text of the committed view <view> reads at 4.5:1 on each ground it lays
      Then every text of the committed file "<view>" reads at 4.5:1 on each ground it lays

      Examples:
        | view                                   |
        | docs/diagrams/architecture.svg         |
        | docs/diagrams/catalogue/intent-spec.svg   |
        | docs/diagrams/catalogue/approve-admit.svg |
        | docs/diagrams/catalogue/build.svg         |
        | docs/diagrams/catalogue/check-review.svg  |
        | docs/diagrams/catalogue/gate-deliver.svg  |
        | docs/diagrams/catalogue/review-merge.svg  |
        | docs/diagrams/catalogue/reflect.svg       |
        | docs/diagrams/catalogue/foundation.svg    |
        | docs/diagrams/catalogue/platform.svg      |
        | docs/diagrams/catalogue/beyond.svg        |
        | docs/diagrams/overview.svg             |
        | docs/diagrams/explain/e2e-feature.svg  |
        | docs/diagrams/explain/credentials.svg  |
        | docs/diagrams/explain/pr-to-main.svg   |
        | docs/diagrams/explain/refused-pass.svg |
        | docs/diagrams/playbook.svg             |
        | docs/diagrams/isolation-profiles.svg   |
        | docs/diagrams/explain/first-plan.svg   |

    Scenario Outline: a view whose text does not read is refused: <defect>
      Given the files of the synthetic model of the views
      When the committed view "docs/diagrams/overview.svg" has '<drawn>' replaced by '<edited>'
      Then the contrast of the committed view "docs/diagrams/overview.svg" of the copy is refused, including "<reason>"

      Examples:
        | defect                                   | drawn                                | edited                               | reason                                               |
        | a text in the grey of the mark n/a       | fill="#61554e">A SYNTHETIC MODEL     | fill="#84786f">A SYNTHETIC MODEL     | a text in na reads at 3.70:1 on desk, 4.5:1 at least |
        | a text in a colour the kit does not hold | fill="#61554e">A SYNTHETIC MODEL     | fill="#999999">A SYNTHETIC MODEL     | a text in #999999, a colour the kit does not hold    |
        | a text without its fill                  | " fill="#61554e">A SYNTHETIC MODEL   | ">A SYNTHETIC MODEL                  | a text has no fill of its own                        |

  Rule: every paper view opens with the lockup of its maquette, at its left edge
    The kicker, the title and the accent rule under it start at the left edge of the view. The rule runs 138 units and
    its dot stands 8 units past its end, on its line. Read from each committed file, so a generator that moves the rule
    is seen once the views are regenerated.

    Scenario Outline: the committed view <view> opens with its lockup at its left edge
      Then the lockup of the committed file "<view>" starts at <left>, its accent rule <rule> long and its dot <dot> past its end

      Examples:
        | view                                   | left | rule | dot |
        | docs/diagrams/architecture.svg         | 32   | 138  | 8   |
        | docs/diagrams/catalogue/intent-spec.svg   | 32   | 138  | 8   |
        | docs/diagrams/catalogue/approve-admit.svg | 32   | 138  | 8   |
        | docs/diagrams/catalogue/build.svg         | 32   | 138  | 8   |
        | docs/diagrams/catalogue/check-review.svg  | 32   | 138  | 8   |
        | docs/diagrams/catalogue/gate-deliver.svg  | 32   | 138  | 8   |
        | docs/diagrams/catalogue/review-merge.svg  | 32   | 138  | 8   |
        | docs/diagrams/catalogue/reflect.svg       | 32   | 138  | 8   |
        | docs/diagrams/catalogue/foundation.svg    | 32   | 138  | 8   |
        | docs/diagrams/catalogue/platform.svg      | 32   | 138  | 8   |
        | docs/diagrams/catalogue/beyond.svg        | 32   | 138  | 8   |
        | docs/diagrams/overview.svg             | 32   | 138  | 8   |
        | docs/diagrams/explain/e2e-feature.svg  | 32   | 138  | 8   |
        | docs/diagrams/explain/credentials.svg  | 32   | 138  | 8   |
        | docs/diagrams/explain/pr-to-main.svg   | 32   | 138  | 8   |
        | docs/diagrams/explain/refused-pass.svg | 32   | 138  | 8   |
        | docs/diagrams/playbook.svg             | 32   | 138  | 8   |
        | docs/diagrams/isolation-profiles.svg   | 32   | 138  | 8   |
        | docs/diagrams/explain/first-plan.svg   | 32   | 138  | 8   |

  Rule: a broken copy of the frame or of a brick is refused, by its name

    Scenario Outline: a broken copy is refused: <defect>
      Given the files of the synthetic model of the views
      When the copy of the files is broken with <defect>
      Then the views are refused, including: <reason>

      Examples:
        | defect                                                 | reason                                                                                                       |
        | a brick file that is not JSON                          | bricks/fx-ship-core.json: is not JSON                                                                        |
        | a brick with an unknown key                            | bricks/fx-ship-core.json: the brick has an unknown key "colour"                                              |
        | a brick with an unknown status                         | bricks/fx-ship-core.json: status is not one of ready, next, gap, n/a                                         |
        | a ready brick that names no scenario                   | bricks/fx-ship-core.json: a brick marked ready gives no evidence                                             |
        | a ready brick whose scenario the tree does not hold    | bricks/fx-ship-core.json: evidence names features/arch/absent.feature, which is not a .feature file of the tree |
        | a ready brick whose scenario file holds no scenario    | bricks/fx-ship-core.json: evidence names features/fixture/shown.feature, which holds no scenario |
        | a ready brick whose only proof is a pull request       | bricks/fx-ship-core.json: evidence names https://github.com/cdeust/architect-os/pull/1, which is not a .feature file of the tree |
        | a ready brick that also names a roadmap row            | bricks/fx-ship-core.json: a brick marked ready gives roadmap, which belongs to next                          |
        | a next brick that names no roadmap row                 | bricks/fx-approve-next.json: a brick marked next gives no roadmap                                            |
        | a next brick naming a row the roadmap does not hold    | bricks/fx-approve-next.json: roadmap names "A row the roadmap lacks", which What comes next does not hold as a next row |
        | a next row of the roadmap that no brick draws          | What comes next holds the next row "A sample next row", which no brick names                                 |
        | a gap row of the roadmap that no brick draws           | What comes next holds the gap row Z-1, which no brick names                                                  |
        | a gap row of the roadmap named otherwise than its brick | What comes next names the gap Z-1 "A sample gap", and its bricks "A gap of learn"                           |
        | a gap brick whose id is no gap row                     | bricks/fx-learn-gap.json: gap names Z-99, which What comes next does not hold as a gap row                   |
        | an n/a brick without its reason                        | bricks/fx-check-na.json: a brick marked n/a gives no reason                                                  |
        | a brick without its practice                           | bricks/fx-ship-core.json: the brick has no key "practice"                                                    |
        | a practice outside the closed list                     | bricks/fx-ship-core.json: practice.name is not one of Capture intent, Requirements & design, Plan mode, Auto mode, CLAUDE.md, Skills, Subagents, Feedback loop, Evals, PR review, Hooks, CI/CD, Closing the loop, Claude on call, none |
        | a practice whose pages are not a page                  | bricks/fx-ship-core.json: practice.pages is not p. N or p. N-M                                               |
        | a practice none without its reason                     | bricks/fx-serve-one.json: practice is none and gives no reason                                               |
        | a practice with a sentence of the playbook             | bricks/fx-ship-core.json: practice has an unknown key "quote"                                                |
        | a text that cites a page                               | bricks/fx-ship-core.json: text cites a page of the playbook; a page belongs to practice                      |
        | a beyond whose playbook is a sentence                  | bricks/fx-ship-core.json: beyond.playbook is not an object                                                   |
        | a beyond on a brick that is not ready                  | bricks/fx-approve-next.json: beyond is said of a brick that is not ready                                     |
        | two bricks in one slot                                 | bricks/fx-ship-neighbour.json: slot 0 of ship is taken by bricks/fx-ship-core.json                           |
        | a slot past the capacity of its card                   | bricks/fx-ship-core.json: slot 99 is past the capacity of ship (12 slots)                                    |
        | two beyond entries in one slot of the ledger           | bricks/fx-ship-core.json: beyond.slot 0 is taken by bricks/fx-ask-core.json                                  |
        | a component held by two bricks                         | tools/fx-ship is held by bricks/fx-ship-core.json and bricks/fx-ship-neighbour.json                         |
        | a component that is no component of the tree          | bricks/fx-ship-core.json: components names plugins/fx, which is not a component of the tree                 |
        | a text past its room                                   | bricks/fx-ship-core.json: the text does not fit its 5 lines                                                  |
        | a text past its room under a title of two lines        | bricks/fx-ship-core.json: the text does not fit its 4 lines |
        | a title past its two lines                             | bricks/fx-ship-core.json: the title does not fit its two lines                                               |
        | a count that changes with every pull request           | bricks/fx-ship-core.json: text states a count that moves: "436 scenarios"                                    |
        | a commit                                               | bricks/fx-ship-core.json: text names a commit: 0297dcc7                                                      |
        | a path the tree does not hold                          | bricks/fx-ship-core.json: paths names tools/absent, which the tree does not hold                             |
        | an anchor the frame does not hold                      | bricks/fx-ship-core.json: anchor is not one of ask, approve, build, check, ship, merge, learn, ground, serve |
        | a frame without its ledger                             | frame.json: the frame holds exactly one ledger anchor                                                        |
        | a card whose command is no script                      | frame.json: anchors[4].commands names ship, which is no script of package.json                               |
        | a card whose owner the tree does not hold              | frame.json: anchors[4].owners names tools/absent, which the tree does not hold                               |
        | a card numbered out of its order                       | frame.json: anchors[1] is numbered 5, not 2                                                                  |
        | a card of more than four rows of slots                 | frame.json: anchors[0] has 5 rows of slots, 4 at most                                                        |
        | an anchor whose id is no identifier                    | frame.json: anchors[0].id "Ask card" is not an identifier                                                    |
        | an anchor named twice                                  | frame.json: the anchor ask is named twice                                                                    |
        | a brick file whose name is no identifier               | bricks/Bad name.json: the name of a brick file is <identifier>.json                                          |
        | a beyond slot past the capacity of the ledger          | bricks/fx-ship-core.json: beyond.slot 99 is past the capacity of more (6 slots)                              |
        | the shapes of a credential unreadable                  | .github/claude-review/credential-shapes.json cannot be read                                                  |
        | a package.json unreadable                              | package.json cannot be read                                                                                  |
        | components that do not fit beside the badges           | catalogue/ship.svg: "ready" touches "tools/fx-ship tools/fx-a-component-with-a-long-name tools/fx-another-long-component tools/fx-a-third-one" |
        | a beyond past its room in the ledger                   | bricks/fx-ship-core.json: in the ledger, the text does not fit its 5 lines                                   |
        | a kicker past its line | architecture.svg: "KKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK" leaves the image |
        | a word of the frame wider than the view | frame.json: a word of "architecturearchitecturearchitecture" does not fit its room |
        | a command wider than its card | frame.json: a word of "npm run xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" does not fit its room |
        | a practice past its line | bricks/fx-serve-one.json: the practice does not fit its line |
        | the figure of the playbook typed back into the frame   | frame.json: the frame has an unknown key "plays"                                                             |
        | a brick title with a character its font has no measure for | bricks/fx-ship-core.json: the title holds a character the measure of its font does not hold |
        | a brick text with a character its font has no measure for | bricks/fx-ship-core.json: the text holds a character the measure of its font does not hold |
        | a practice with a character its font has no measure for | bricks/fx-serve-one.json: the practice holds a character the measure of its font does not hold |
        | a beyond with a character its font has no measure for  | bricks/fx-ship-core.json: in the ledger, the text holds a character the measure of its font does not hold |
        | a subtitle with a character its font has no measure for | frame.json: a word of "A café of the scenarios." does not fit its room |
        | a legend with a character its font has no measure for  | architecture.svg: "a café" cannot be measured |
        | a card name with a character its font has no measure for | frame.json: a word of "Àsk" does not fit its room |
        | a frame without its kicker                             | frame.json: the frame has no key "kicker" |
        | a kicker with a character its font has no measure for  | architecture.svg: "A CAFÉ" cannot be measured |
        | a card name that holds the shape of a GitHub token     | docs/diagrams/catalogue/ask.svg: a text holds the shape of a credential, github-token |
        | a kicker that holds the shape of a GitHub token        | frame.json: a text holds the shape of a credential, github-token |

  Rule: two pull requests that change two different bricks, or two cards of an explanation, merge, and the merge is what the files give

    Scenario Outline: <first> and <second> merge with no conflict, into what the merged files give
      Given the files of the synthetic model of the views
      When one branch makes <first> and another makes <second>, each regenerating the views
      Then git merges each view with no conflict
      And each merged view is what the merged files give

      Examples:
        | first                                         | second                                                     |
        | a new sentence for the brick fx-ship-core     | a new title for the brick fx-ship-neighbour, its neighbour |
        | a new brick in a free slot of a card          | a new sentence for the brick fx-merge-core                 |
        | the brick fx-check-na removed                 | a new sentence for the brick fx-learn-gap                  |
        | the brick fx-ask-gap marked ready             | the brick fx-build-second marked ready                     |
        | the brick fx-ship-core marked gap Z-1         | the brick fx-merge-next marked ready                       |
        | the brick fx-learn-gap marked ready           | the brick fx-approve-next marked ready                     |
        | a new text for the card answer of E2          | a new text for the card review of E2                       |
        | a new row in the card answer of E2            | a new text for the card review of E2                       |
        | a new text for the card ask of E1             | a new card at the end of E1                                |
        | the brick fx-merge-next marked ready          | a new text for the card review of E2                       |
        | a new brick in a free slot of a card          | a new brick in the next free slot of that card             |
        | the brick fx-learn-spare removed              | the brick fx-learn-core removed, its neighbour             |
        | a ready brick in slot 5 of the card of ship   | a ready brick in slot 9 of that card, two rows below       |
        | a ready brick in slot 3 of the card of learn  | a ready brick in slot 7 of that card, a row below          |
        | a ready brick in slot 2 of the card of ground | a ready brick in slot 8 of that card, a row below          |

    Scenario Outline: a brick removed from the last row of the card of <anchor> and another added to that row merge
      Given the files of the synthetic model of the views
      And the base holds a ready brick in slot <base> of the card of <anchor>
      When one branch makes the ready brick of the base removed and another makes <added>, each regenerating the views
      Then git merges each view with no conflict
      And each merged view is what the merged files give

      Examples:
        | anchor | base | added                                         |
        | ship   | 9    | a ready brick in slot 10 of the card of ship  |
        | learn  | 6    | a ready brick in slot 7 of the card of learn  |
        | ground | 6    | a ready brick in slot 7 of the card of ground |

    Scenario Outline: <first> and <second> conflict on that view, never merge into a wrong one
      Given the files of the synthetic model of the views
      When one branch makes <first> and another makes <second>, each regenerating the views
      Then git does not merge the view "docs/diagrams/explain/merge.svg", and merges every other into what the merged files give

      Examples:
        | first                                       | second                                                 |
        | a new row in the card answer of E2          | a new line of text at the foot of the card land of E2  |
        | a longer question for E2, of one more line  | a new line of text at the foot of the card land of E2  |
        | a longer footer for E2, of one more line    | a new line of text at the foot of the card land of E2  |

    Scenario Outline: <first> and <second> conflict on <view>, though they move the cards under both alike
      Given the files of the synthetic model of the views
      When one branch makes <first> and another makes <second>, each regenerating the views
      Then git does not merge the view "<view>", and merges every other into what the merged files give

      Examples:
        | view                           | first                                                  | second                                               |
        | docs/diagrams/architecture.svg | a second owner for the card ask of the contents        | a second owner for the card learn of the contents    |
        | docs/diagrams/overview.svg     | the brick fx-build-core marked gap Z-1                 | the brick fx-learn-core marked gap Z-1               |

    Scenario: two changes to one brick conflict, as one fact stated twice
      Given the files of the synthetic model of the views
      When one branch makes a new sentence for the brick fx-ship-core and another makes another sentence for the brick fx-ship-core, each regenerating the views
      Then git does not merge every view

    Scenario: two pull requests that change two gaps of one card conflict on the line of its gaps, never merge into a wrong one
      Given the files of the synthetic model of the views
      When one branch makes the brick fx-build-gap marked ready and another makes the brick fx-build-second marked ready, each regenerating the views
      Then git does not merge the view "docs/diagrams/overview.svg", and merges every other into what the merged files give

    Scenario: two pull requests that each close one of two gaps of one card with one id conflict, though their line of gaps is the same
      Given the files of the synthetic model of the views
      And the base makes the brick fx-build-gap marked gap Z-2, the id of fx-build-second
      When one branch makes the brick fx-build-gap marked ready and another makes the brick fx-build-second marked ready, each regenerating the views
      Then git does not merge the view "docs/diagrams/overview.svg", and merges every other into what the merged files give
