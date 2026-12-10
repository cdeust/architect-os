Feature: the catalogue of the architecture is generated from one file per brick, on the stations of our loop
  docs/diagrams/architecture.svg is the catalogue of architect-os: one card per station of our loop (intent and Spec,
  approve and admit, build, check and review, gate and deliver, review and merge, reflect) and three bands (what every
  station runs inside, the MCP platform, and where architect-os holds more than the playbook). Each card names its
  commands, which are scripts of package.json, the paths that hold it, and the practices of Anthropic's AI-native SDLC
  playbook it realises, by name and page. A brick is ready (main holds it, and it names the scenarios that show it),
  next (a row of « What comes next » marked next), gap (a row marked gap <id>) or n/a (with its reason), and it names
  the practice it realises, from a closed list, with its pages: the playbook enters a file only that way, never as a
  sentence. It may say where it holds more than the practice it cites (beyond).

  The three views of docs/diagrams/ (this catalogue, the overview and the explanations; journal §205) are produced
  whole by one function (features/support/architecture-image.ts) from docs/diagrams/architecture/ and from the roadmap
  of docs/technical-reference.md; `npm run diagram:architecture` writes them. The guarantee is the equality: the first
  rule requires each whole file to equal what the function produces from the files of the tree, and refuses a
  difference with the command that regenerates it. overview-diagram.feature and explanation-diagrams.feature hold the
  two other views the same way.

  The second rule shows what the function refuses, each by its name: a broken file, a mark without its proof, a
  roadmap row that no brick draws, two bricks in one slot, a slot past the capacity of its card, a component held twice
  or that is no component, a practice outside the closed list or without its pages, a page cited in a sentence, a
  command that is no script, a text past its room, and a count or a commit, which change with every pull request.
  Every component of the tree has its group, through the bricks that hold it: that stays
  features/repository/diagram-components.feature, which reads the catalogue.

  The third rule is why the views are generated: before §204 every pull request edited one hand-drawn image, and two
  open pull requests conflicted on it at each merge. Each brick is now placed from its own file alone, as one block of
  each view between lines no brick changes; a mark of a station, a chip and a mark on a step of an explanation are
  blocks of their own too. Two pull requests that change two different bricks, or two steps, merge, and the merge is
  what the function gives from the merged files. Two that change one brick conflict, as they should: they state one
  fact twice. Shown with `git merge-file` on views the function produced; not shown: the merge of GitHub's server.

  Read by the reviewer of each change, and shown by no scenario: that the sentence of a brick is true. A ready brick
  proves that the scenarios it names exist, not that they show what it says.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: the committed catalogue is exactly what its files give

    Scenario: the committed catalogue is what the committed files give
      Given the files of the views of the architecture, as committed
      Then the view "docs/diagrams/architecture.svg" they give is the committed one

    Scenario: the catalogue edited by hand is refused, with the command that regenerates it
      Given the files of the views of the architecture, as committed
      When the committed view "docs/diagrams/architecture.svg" has "One issuer of admission receipts" replaced by "Several issuers"
      Then the committed view "docs/diagrams/architecture.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

    Scenario: a brick changed without regenerating the views is refused
      Given the files of the views of the architecture, as committed
      When the brick "gate" says "Another sentence."
      Then the committed view "docs/diagrams/architecture.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

    Scenario: the function the script calls writes the views, then changes nothing
      Given a temporary copy of the files of the views of the architecture
      When the function of the architecture script is run on that copy, twice
      Then the first run wrote exactly these views, and created their folder
        | docs/diagrams/architecture.svg            |
        | docs/diagrams/overview.svg                |
        | docs/diagrams/explain/credentials.svg     |
        | docs/diagrams/explain/e2e-feature.svg     |
        | docs/diagrams/explain/pr-to-main.svg      |
        | docs/diagrams/explain/refused-pass.svg    |
      And the second run wrote nothing and changed nothing

    Scenario: the cards are the stations of our loop and three bands, in this order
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
        | 8      | What every station runs inside                 | band    |
        | 9      | The MCP platform the loop builds and serves    | band    |
        | 10     | Where architect-os holds more than the playbook | ledger  |

    Scenario Outline: the committed view <view> states no commit and no count that moves
      Given the files of the views of the architecture, as committed
      Then no text of the committed view "<view>" names a commit or a count of scenarios, mutants, tests, commits or files

      Examples:
        | view                                   |
        | docs/diagrams/architecture.svg         |
        | docs/diagrams/overview.svg             |
        | docs/diagrams/explain/e2e-feature.svg  |
        | docs/diagrams/explain/credentials.svg  |
        | docs/diagrams/explain/pr-to-main.svg   |
        | docs/diagrams/explain/refused-pass.svg |

  Rule: a broken copy of the frame or of a brick is refused, by its name

    Scenario Outline: a broken copy is refused: <defect>
      Given the files of the views of the architecture, as committed
      When the copy of the files is broken with <defect>
      Then the views are refused, including: <reason>

      Examples:
        | defect                                                 | reason                                                                                                       |
        | a brick file that is not JSON                          | bricks/gate.json: is not JSON                                                                                |
        | a brick with an unknown key                            | bricks/gate.json: the brick has an unknown key "colour"                                                      |
        | a brick with an unknown status                         | bricks/gate.json: status is not one of ready, next, gap, n/a                                                 |
        | a ready brick that names no scenario                   | bricks/gate.json: a brick marked ready gives no evidence                                                     |
        | a ready brick whose scenario the tree does not hold    | bricks/gate.json: evidence names features/arch/absent.feature, which is not a .feature file of the tree     |
        | a ready brick whose only proof is a pull request       | bricks/gate.json: evidence names https://github.com/cdeust/architect-os/pull/1, which is not a .feature file of the tree |
        | a ready brick that also names a roadmap row            | bricks/gate.json: a brick marked ready gives roadmap, which belongs to next                                  |
        | a next brick that names no roadmap row                 | bricks/disposable-worktrees.json: a brick marked next gives no roadmap                                       |
        | a next brick naming a row the roadmap does not hold    | bricks/disposable-worktrees.json: roadmap names "Worktrees thrown away", which What comes next does not hold as a next row |
        | a next row of the roadmap that no brick draws          | What comes next holds the next row "Disposable worktrees", which no brick names                              |
        | a gap row of the roadmap that no brick draws           | What comes next holds the gap row R-6, which no brick names                                                  |
        | a gap brick whose id is no gap row                     | bricks/delivery-identity.json: gap names C-99, which What comes next does not hold as a gap row              |
        | an n/a brick without its reason                        | bricks/deploy-rollback.json: a brick marked n/a gives no reason                                              |
        | a brick without its practice                           | bricks/gate.json: the brick has no key "practice"                                                            |
        | a practice outside the closed list                     | bricks/gate.json: practice.name is not one of Capture intent, Requirements & design, Plan mode, Auto mode, CLAUDE.md, Skills, Subagents, Feedback loop, Evals, PR review, Hooks, CI/CD, Closing the loop, Claude on call, none |
        | a practice whose pages are not a page                  | bricks/gate.json: practice.pages is not p. N or p. N-M                                                       |
        | a practice none without its reason                     | bricks/gateway.json: practice is none and gives no reason                                                    |
        | a practice with a sentence of the playbook             | bricks/gate.json: practice has an unknown key "quote"                                                        |
        | a text that cites a page                               | bricks/gate.json: text cites a page of the playbook; a page belongs to practice                              |
        | a beyond whose playbook is a sentence                  | bricks/gate.json: beyond.playbook is not an object                                                           |
        | a beyond on a brick that is not ready                  | bricks/disposable-worktrees.json: beyond is said of a brick that is not ready                                |
        | two bricks in one slot                                 | bricks/hosted-ci.json: slot 2 of gate-deliver is taken by bricks/deliver.json                                |
        | a slot past the capacity of its card                   | bricks/gate.json: slot 99 is past the capacity of gate-deliver (12 slots)                                    |
        | two beyond entries in one slot of the ledger           | bricks/plan-approval.json: beyond.slot 0 is taken by bricks/gate.json                                        |
        | a component held by two bricks                         | tools/test-gate is held by bricks/gate.json and bricks/hosted-ci.json                                        |
        | a component that is no component of the tree          | bricks/gate.json: components names plugins/architect-os, which is not a component of the tree               |
        | a text past its room                                   | bricks/gate.json: the text does not fit its 4 lines                                                          |
        | a title past its two lines                             | bricks/gate.json: the title does not fit its two lines                                                       |
        | a count that changes with every pull request           | bricks/gate.json: text states a count that moves: "436 scenarios"                                            |
        | a commit                                               | bricks/gate.json: text names a commit: 0297dcc7                                                              |
        | a path the tree does not hold                          | bricks/gate.json: paths names tools/absent, which the tree does not hold                                     |
        | an anchor the frame does not hold                      | bricks/gate.json: anchor is not one of intent-spec, approve-admit, build, check-review, gate-deliver, review-merge, reflect, foundation, platform |
        | a frame without its ledger                             | frame.json: the frame holds exactly one ledger anchor                                                        |
        | a card whose command is no script                      | frame.json: anchors[4].commands names ship, which is no script of package.json                               |
        | a card whose owner the tree does not hold              | frame.json: anchors[4].owners names tools/absent, which the tree does not hold                               |
        | a card numbered out of its order                       | frame.json: anchors[1] is numbered 5, not 2                                                                  |
        | a card of more than four rows of slots                 | frame.json: anchors[0] has 5 rows of slots, 4 at most                                                        |
        | the figure of the playbook typed back into the frame   | frame.json: the frame has an unknown key "plays"                                                             |

  Rule: two pull requests that change two different bricks, or two steps, merge, and the merge is what the files give

    Scenario Outline: <first> and <second> merge with no conflict, into what the merged files give
      Given the files of the views of the architecture, as committed
      When one branch makes <first> and another makes <second>, each regenerating the views
      Then git merges each view with no conflict
      And each merged view is what the merged files give

      Examples:
        | first                                        | second                                             |
        | a new sentence for the brick gate            | a new title for the brick hosted-ci, its neighbour |
        | a new brick in a free slot of a card         | a new sentence for the brick product-owner-review  |
        | the brick auto-mode removed                  | a new sentence for the brick claude-on-call        |
        | the brick intent-committed marked ready      | the brick policy-skills marked ready               |
        | the brick deliver marked gap R-6             | the brick gate-signed marked ready                 |
        | the brick delivery-identity marked ready     | the brick durable-intent marked ready              |
        | a new text for the step gate of E3           | a new text for the step review of E3               |
        | a new text for the step pull-request of E1   | a new step in a new last row of E1                 |
        | the brick review-md marked ready             | a new text for the step review of E3               |
        | a new brick in a free slot of a card         | a new brick in the next free slot of that card     |
        | the brick step-next removed                  | the brick error-base removed, its neighbour        |

    Scenario: two steps added in two neighbouring free rows of an explanation merge
      Given the files of the views of the architecture, as committed
      And the explanation "refused-pass" has two free rows at its end
      When one branch makes a new step in the first free row of E4 and another makes another new step in the free row after it in E4, each regenerating the views
      Then git merges each view with no conflict
      And each merged view is what the merged files give

    Scenario: two changes to one brick conflict, as one fact stated twice
      Given the files of the views of the architecture, as committed
      When one branch makes a new sentence for the brick gate and another makes another sentence for the brick gate, each regenerating the views
      Then git does not merge every view
