Feature: each explanation answers one question about how architect-os works, drawn from our code
  docs/diagrams/explain/<id>.svg holds four explanations (journal §205): E1, one feature end to end through our
  commands; E2, where each credential lives and what each session can reach; E3, how a pull request goes from review
  to main; E4, a refused pass and how the next one learns from it. Each is generated from one file of
  docs/diagrams/architecture/explain/ by the function of features/arch/architecture-diagram.feature: numbered steps over
  lanes, each step said in our words with the code it draws, each step one block of the image placed from its own row.
  A step may mark a brick; the mark is read from the brick file, never typed in the explanation.

  Where the code can say it, a literal check holds the drawing to the code: the commands of E1 follow the order of the
  cases of the plugin's deliver.mjs; a job a step names is a job of its workflow file; the checks E3 draws are those the
  ruleset of main requires; the hop of a profile E2 draws (the auth proxy, the broker, the gateway or none) is the one
  its file gives, read from the loopback port of its network list, whose values the image never prints.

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
      Given the files of the views of the architecture, as committed
      When the committed view "docs/diagrams/explain/pr-to-main.svg" has "it reads no Codex verdict" replaced by "it reads the Codex verdict"
      Then the committed view "docs/diagrams/explain/pr-to-main.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"

  Rule: a broken copy of an explanation is refused, by its name

    Scenario Outline: a broken explanation is refused: <defect>
      Given the files of the views of the architecture, as committed
      When the copy of the files is broken with <defect>
      Then the views are refused, including: <reason>

      Examples:
        | defect                                              | reason                                                                                                             |
        | an explanation that is not JSON                     | explain/e2e-feature.json: is not JSON                                                                              |
        | a mark typed into a step                            | explain/pr-to-main.json: steps[1] has an unknown key "status"                                                      |
        | a step in a lane the explanation does not hold      | explain/e2e-feature.json: step build is in the lane cloud, which lanes does not hold                               |
        | two steps in one row                                | explain/e2e-feature.json: the steps build and checks are in one row, 9                                            |
        | a step that goes from its lane to itself            | explain/e2e-feature.json: step build goes from its lane to itself                                                  |
        | a step past the rows of its frame                   | explain/refused-pass.json: step scheduled is in the row 12, past the 12 rows of the frame                          |
        | a step whose path the tree does not hold            | explain/e2e-feature.json: step build names packages/sandbox/src/absent.ts, which the tree does not hold            |
        | a step that names no path                           | explain/e2e-feature.json: step build names no path of the code it draws                                            |
        | a step marking a brick no file holds                | explain/pr-to-main.json: step gate marks the brick absent, which no brick file holds                               |
        | a step text past its two lines                      | explain/e2e-feature.json: the text of the step build does not fit its two lines                                    |
        | a step that holds the shape of a GitHub token       | explain/e2e-feature.json: a text holds the shape of a credential, github-token                                     |
        | a command of E1 out of the order of deliver.mjs     | explain/e2e-feature.json: step deliver runs run-step, out of the order of the cases of plugins/architect-os/lib/deliver.mjs |
        | a command of E1 that deliver.mjs does not hold      | explain/e2e-feature.json: step admit runs seal, which is no case of plugins/architect-os/lib/deliver.mjs           |
        | a job that its workflow does not hold               | explain/pr-to-main.json: step gate names the job gate-windows, which is no job of .github/workflows/gate.yml       |
        | required checks that the ruleset does not require   | explain/pr-to-main.json: the required checks drawn (gate-linux) differ from docs/design/ruleset-main.json (gate-linux, gate-macos) |
        | a profile drawn through another hop than its file   | explain/credentials.json: step checker draws the profile checker through auth proxy, and its file through none     |
        | an explanation taller than its cap                  | explain/refused-pass.json: the explanation is 2372 units tall, 1600 at most                                         |
        | explanations numbered with a gap                    | explain/: the explanations are numbered from 1 without a gap                                                        |
