Feature: the image of the architecture is generated from one file per brick, against the playbook
  docs/diagrams/architecture.svg says how architect-os realises Anthropic's AI-native SDLC playbook (December 2026):
  its figure 3 (p. 9) as the playbook draws it, the artifact each stage commits for the next, then one card per play
  and three bands, each holding bricks. A brick is ready (main holds it, and it names the scenarios that show it), next
  (a row of « What comes next » marked next), gap (a row marked gap <id>: a practice of the playbook we lack) or n/a
  (with its reason); it may say where it holds more than the playbook (beyond, with the page it compares against).

  The image is produced whole by one function (features/support/architecture-image.ts) from docs/diagrams/architecture/
  (frame.json, and one file per brick under bricks/) and from the roadmap of docs/technical-reference.md; `npm run
  diagram:architecture` writes it. The guarantee is the equality: the first rule requires the whole file to equal what
  the function produces from the files of the tree, and refuses a difference with the command that regenerates it.

  The second rule shows what the function refuses, each by its name: a broken file, a mark without its proof (a ready
  brick without an existing scenario, a next brick without its roadmap row, a gap brick whose id is no gap row, an n/a
  brick without its reason), a roadmap row that no brick draws, so that a point built and left marked, or decided and
  left out of the image, turns the suite red; two bricks in one slot, a slot past the capacity of its card, a component
  held twice or that is no component, a text past its room, and a count or a commit, which change with every pull
  request. Every component of the tree has its group, through the bricks that hold it: that stays
  features/repository/diagram-components.feature, which reads the image.

  The third rule is why the image is generated: before §204 every pull request edited the one long description and the
  boxes of a hand-drawn image, and two open pull requests conflicted on it at each merge. Each brick is now placed from
  its own file alone, as one block of the image between lines no brick changes; two pull requests that change two
  different bricks merge, and the merge is what the function gives from the merged files. Two that change one brick
  conflict, as they should: they state one fact twice. Shown with `git merge-file` on images the function produced; not
  shown: the merge of GitHub's server, which the next pull requests will try.

  Read by the reviewer of each change, and shown by no scenario: that the sentence of a brick is true. A ready brick
  proves that the scenarios it names exist, not that they show what it says.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: the committed image is exactly what its files give

    Scenario: the committed image is what the committed files give
      Given the files of the image of the architecture, as committed
      Then the image they give is the committed image of the architecture

    Scenario: the image edited by hand is refused, with the command that regenerates it
      Given the files of the image of the architecture, as committed
      When the committed image of the architecture has "One issuer of admission receipts" replaced by "Several issuers"
      Then the committed image of the architecture is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

    Scenario: a brick changed without regenerating the image is refused
      Given the files of the image of the architecture, as committed
      When the brick "gate" says "Another sentence."
      Then the committed image of the architecture is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

    Scenario: the function the script calls writes the one file, then changes nothing
      Given a temporary copy of the files of the image of the architecture
      When the function of the architecture script is run on that copy, twice
      Then the two runs wrote "true, false"
      And the first run wrote "docs/diagrams/architecture.svg" alone, and the second changed nothing

    Scenario: the frame draws figure 3 of the playbook as page 9 draws it
      Given the files of the image of the architecture, as committed
      Then the plays of figure 3 are, by stage and row, with their entry points
        | play                  | stage    | row | entry |
        | Capture intent        | Plan     | 0   | yes   |
        | Requirements & design | Design   | 0   | no    |
        | Skills                | Build    | 0   | no    |
        | CLAUDE.md             | Build    | 1   | yes   |
        | Subagents             | Build    | 2   | no    |
        | Plan mode             | Build    | 3   | yes   |
        | Evals                 | Test     | 1   | no    |
        | Feedback loop         | Test     | 2   | yes   |
        | PR review             | Deploy   | 0   | no    |
        | CI/CD                 | Deploy   | 1   | no    |
        | Hooks                 | Deploy   | 2   | yes   |
        | Closing the loop      | Maintain | 1   | no    |
      And the arrows of figure 3 are exactly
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
        | Hooks                 | CI/CD                 | requires |
        | PR review             | Closing the loop      | requires |
        | CI/CD                 | Closing the loop      | requires |
        | Hooks                 | Closing the loop      | requires |
        | Requirements & design | Plan mode             | helps    |
        | CLAUDE.md             | Plan mode             | helps    |
        | Skills                | PR review             | helps    |
        | Feedback loop         | Subagents             | helps    |

    Scenario: the committed image states no commit and no count that moves
      Given the files of the image of the architecture, as committed
      Then no text of the committed image of the architecture names a commit or a count of scenarios, mutants, tests, commits or files

  Rule: a broken copy of the files is refused, by its name

    Scenario Outline: a broken copy is refused: <defect>
      Given the files of the image of the architecture, as committed
      When the copy of the files is broken with <defect>
      Then the image is refused, including: <reason>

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
        | a gap row of the roadmap that no brick draws           | What comes next holds the gap row C-12, which no brick names                                                 |
        | a gap brick whose id is no gap row                     | bricks/gate-signed.json: gap names C-99, which What comes next does not hold as a gap row                    |
        | an n/a brick without its reason                        | bricks/auto-mode.json: a brick marked n/a gives no reason                                                    |
        | a beyond that cites no page of the playbook            | bricks/gate.json: beyond.playbook cites no page of the playbook (p. N)                                       |
        | a beyond on a brick that is not ready                  | bricks/disposable-worktrees.json: beyond is said of a brick that is not ready                                |
        | two bricks in one slot                                 | bricks/hosted-ci.json: slot 0 of ci-cd is taken by bricks/gate.json                                          |
        | a slot past the capacity of its card                   | bricks/gate.json: slot 99 is past the capacity of ci-cd (12 slots)                                           |
        | two beyond entries in one slot of the ledger           | bricks/plan-approval.json: beyond.slot 0 is taken by bricks/gate.json                                        |
        | a component held by two bricks                         | tools/test-gate is held by bricks/gate.json and bricks/hosted-ci.json                                        |
        | a component that is no component of the tree          | bricks/gate.json: components names plugins/architect-os, which is not a component of the tree               |
        | a text past its room                                   | bricks/gate.json: the text does not fit its 4 lines                                                          |
        | a title past its two lines                             | bricks/gate.json: the title does not fit its two lines                                                       |
        | a count that changes with every pull request           | bricks/gate.json: text states a count that moves: "436 scenarios"                                            |
        | a commit                                               | bricks/gate.json: text names a commit: 0297dcc7                                                              |
        | a path the tree does not hold                          | bricks/gate.json: paths names tools/absent, which the tree does not hold                                     |
        | an anchor the frame does not hold                      | bricks/gate.json: anchor is not one of capture-intent, requirements-design, plan-mode, claude-md, skills, subagents, feedback-loop, evals, pr-review, hooks, ci-cd, closing-loop, outside, foundation, platform |
        | a frame without its ledger                             | frame.json: the frame holds exactly one ledger anchor                                                        |
        | a rail that names a gap the roadmap does not hold      | frame.json: rail[0].gap names C-99, which What comes next does not hold as a gap row                         |
        | two plays in one cell of figure 3                      | frame.json: two plays share the cell Build/0 of figure 3                                                     |

  Rule: two pull requests that change two different bricks merge, and the merge is what the files give

    Scenario Outline: <first> and <second> merge with no conflict, into what the merged files give
      Given the files of the image of the architecture, as committed
      When one branch makes <first> and another makes <second>, each regenerating the image
      Then git merges the two images with no conflict
      And the merged image is what the merged files give

      Examples:
        | first                                    | second                                             |
        | a new sentence for the brick gate        | a new title for the brick hosted-ci, its neighbour |
        | a new brick in a free slot of a card     | a new sentence for the brick product-owner-review  |
        | the brick auto-mode removed, slot 0      | a new sentence for the brick claude-on-call        |

    Scenario: two changes to one brick conflict, as one fact stated twice
      Given the files of the image of the architecture, as committed
      When one branch makes a new sentence for the brick gate and another makes another sentence for the brick gate, each regenerating the image
      Then git does not merge the two images
