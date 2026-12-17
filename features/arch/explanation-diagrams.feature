Feature: each explanation answers one question about how architect-os works, drawn from our code
  docs/diagrams/explain/<id>.svg holds four explanations (journal §205): E1, one feature end to end through our
  commands; E2, where each credential lives and what each session can reach; E3, how a pull request goes from review
  to main; E4, a refused pass and how the next one learns from it. Each is generated from one file of
  docs/diagrams/architecture/explain/ by the function of features/arch/architecture-diagram.feature: numbered steps over
  lanes, each step said in our words with the code it draws, each step one block of the image placed from its own row.
  A step may mark a brick; the mark is read from the brick file, never typed in the explanation. They are drawn in the
  paper look of the maquettes E1 to E4 (journal §263): the command the operator types above the step that runs it, the
  mark of a brick as the number of its station on the overview, its coloured square and its word, the hops as arcs over
  soft lanes, and a motion of its own for each row, opened from its row, that lights the step. A note whose word, or a
  hop whose label, runs past the lanes on either side, each side by a copy that runs past it alone, an explanation of
  more rows than its motion lights (22) and one taller than its cap (2500) are refused.

  Where the code can say it, a literal check holds the drawing to the code: the commands of E1 follow the order of the
  cases of the plugin's deliver.mjs; a job a step names is a job of its workflow file; the checks E3 draws are those the
  ruleset of main requires; the hop of a profile E2 draws (the auth proxy, the broker, the gateway or none) is the one
  its file gives, read from the loopback port of its network list, whose values the image never prints.

  The first rule reads the committed explanations of architect-os, whatever they hold. The scenarios that edit a view
  or break a copy start from the two explanations of the synthetic model of features/fixtures/diagram-model/ (journal
  §227), whose literal checks read the files its manifest gives (a file of cases, a workflow, a ruleset, a profile):
  no scenario names a step, a brick or a job of architect-os.

  Not shown by a scenario: that each sentence of a step is true, and that the order of the steps of E2 and E4 is the
  order at runtime; a reviewer reads them against the paths each step names.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: each committed explanation is exactly what its file gives

    Scenario Outline: the committed explanation <view> is what the committed files give
      Given the files of the views of the architecture, as committed
      Then the view "<view>" they give is the committed one

      Examples:
        | view                                   |
        | docs/diagrams/explain/e2e-feature.svg  |
        | docs/diagrams/explain/credentials.svg  |
        | docs/diagrams/explain/pr-to-main.svg   |
        | docs/diagrams/explain/refused-pass.svg |

    Scenario: an explanation edited by hand is refused, with the command that regenerates it
      Given the files of the synthetic model of the views
      When the committed view "docs/diagrams/explain/merge.svg" has "The review runs." replaced by "The review never runs."
      Then the committed view "docs/diagrams/explain/merge.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

  Rule: the mark of a brick on a step says its word in an ink that reads

    Scenario: a brick of a step turned n/a says its word in an ink that reads at 4.5:1 on each ground
      The square of n/a keeps the grey of its mark; its word is in the quiet ink of the kit (PAPER_LOOK.word), since
      the grey reads at 3.70:1 on the desk (journal §270).
      Given the files of the synthetic model of the views
      When the brick "fx-ask-gap" is marked n/a in the copy
      Then every text of the view "docs/diagrams/explain/walk.svg" the copy gives reads at 4.5:1 on each ground it lays

  Rule: a broken copy of an explanation is refused, by its name

    Scenario Outline: a broken explanation is refused: <defect>
      Given the files of the synthetic model of the views
      When the copy of the files is broken with <defect>
      Then the views are refused, including: <reason>

      Examples:
        | defect                                              | reason                                                                                                             |
        | an explanation file whose name is no identifier     | explain/Walk again.json: the name of an explanation file is <identifier>.json                                      |
        | an explanation of one lane                          | explain/walk.json: lanes holds two to five lanes                                                                   |
        | a lane named twice                                  | explain/merge.json: lanes names a lane twice                                                                       |
        | a step whose id is no identifier                    | explain/walk.json: steps[3].id "Build it" is not an identifier                                                     |
        | a step to a lane the explanation does not hold      | explain/walk.json: step build goes to the lane cloud, which lanes does not hold                                    |
        | a note with a lane to go to                         | explain/merge.json: step gate has a lane to go to exactly when it is no note                                       |
        | a step that marks three bricks                      | explain/merge.json: step gate marks more than two bricks                                                           |
        | a step named twice                                  | explain/walk.json: the step build is named twice                                                                   |
        | a command in an explanation that names no file of cases | explain/merge.json: a step names a command, and commandsFrom names no file whose cases order them              |
        | a step text that cites a page                       | explain/walk.json: a text cites a page of the playbook: "The builder runs (p. 27)."                                |
        | an explanation title past its room                  | explain/walk.json: the title does not fit its room (3589 units, 1472 at most)                                      |
        | a question past its two lines                       | explain/walk.json: the question does not fit its two lines                                                         |
        | a lane label past its two lines                     | explain/walk.json: the label of the lane operator does not fit its two lines                                       |
        | a mark of a step past its room                      | explain/merge.json: the mark of fx-learn-gap on the step gate does not fit its room                                |
        | an explanation that is not JSON                     | explain/walk.json: is not JSON                                                                                     |
        | a mark typed into a step                            | explain/merge.json: steps[1] has an unknown key "status"                                                           |
        | a step in a lane the explanation does not hold      | explain/walk.json: step build is in the lane cloud, which lanes does not hold                                      |
        | two steps in one row                                | explain/walk.json: the steps build and checks are in one row, 3                                                    |
        | a step that goes from its lane to itself            | explain/walk.json: step build goes from its lane to itself                                                         |
        | a step past the rows of its frame                   | explain/merge.json: step scheduled is in the row 6, past the 6 rows of the frame                                   |
        | a step whose path the tree does not hold            | explain/walk.json: step build names packages/fx-kit/src/absent.ts, which the tree does not hold                    |
        | a step that names no path                           | explain/walk.json: step build names no path of the code it draws                                                   |
        | a step marking a brick no file holds                | explain/merge.json: step gate marks the brick absent, which no brick file holds                                    |
        | a step text past its two lines                      | explain/walk.json: the text of the step build does not fit its two lines                                           |
        | a step that holds the shape of a GitHub token       | explain/walk.json: a text holds the shape of a credential, github-token                                            |
        | a command of E1 out of the order of its cases       | explain/walk.json: step deliver runs run-step, out of the order of the cases of plugins/fx/lib/commands.mjs        |
        | a command of E1 that its cases do not hold          | explain/walk.json: step admit runs seal, which is no case of plugins/fx/lib/commands.mjs                           |
        | a job that its workflow does not hold               | explain/merge.json: step gate names the job gate-windows, which is no job of ci/fx-gate.yml                        |
        | required checks that the ruleset does not require   | explain/merge.json: the required checks drawn (gate-linux) differ from ci/fx-ruleset.json (gate-linux, gate-macos) |
        | a profile drawn through another hop than its file   | explain/walk.json: step checker draws the profile fx-checker through auth proxy, and its file through none         |
        | an explanation taller than its cap                  | explain/merge.json: the explanation is 2533 units tall, 2500 at most                                               |
        | an explanation of more rows than its motion lights  | explain/merge.json: the explanation holds 23 rows, 22 at most, the rows its motion lights                         |
        | a word of a step past the left of the lanes         | explain/merge.json: the word of the step gate runs past the lanes                                                 |
        | a word of a step past the right of the lanes        | explain/merge.json: the word of the step gate runs past the lanes                                                 |
        | a hop of a step past the left of the lanes          | explain/merge.json: the hop of the step open runs past the lanes                                                  |
        | a hop of a step past the right of the lanes         | explain/merge.json: the hop of the step scheduled runs past the lanes                                             |
        | explanations numbered with a gap                    | explain/: the explanations are numbered from 1 without a gap                                                       |
