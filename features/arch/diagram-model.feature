Feature: the synthetic model the scenarios of the views break and change
  The scenarios of the views of docs/diagrams/ that break a copy of their files, or change a brick and read what the
  views draw, start from a synthetic model, never from the bricks of architect-os (journal §227): before it, each gap
  that closed or brick that moved on main turned a scenario red that named it, and every open pull request had to
  integrate the change of id. features/fixtures/diagram-model/ holds, in the layout of docs/diagrams/architecture/, a
  frame of its own, a few bricks of each status, an overview, three explanations, the figure of the playbook and a
  roadmap; tree.json gives the text of each file of its tree that a literal check reads or a brick or a step names.
  One helper, features/support/diagram-model.ts, loads it with the readers of the real files, and the generators of
  the views draw it as they draw ours.

  The model is a descriptive file: it is loaded and checked here, and a broken copy is refused by its name, whether
  the manifest is broken or the model loses what a scenario asks of it (a brick of every status, a gap id two bricks
  hold, a gap id of two digits, a practice cited by one brick alone and one by two, a brick of no practice, two beyond
  entries, the evidence its ready bricks name). The shapes of a credential are read from the repository, never from the
  model.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: the committed model loads, and the generators draw it

    Scenario: the committed synthetic model loads and holds what the scenarios ask of it
      Given the files of the synthetic model, as committed
      Then the synthetic model loads, the views and the view of the playbook are drawn from it, and it lacks nothing

    Scenario: no scenario of the views names a brick or a gap row of architect-os
      Then the scenarios of the views and their steps name no brick and no gap row of the committed files

    Scenario: the reading finds a brick or a gap row in each form a scenario names one, and nothing else
      The reading is shown on names of its own, which no file of the tree holds as a brick or a gap row.
      Then a text that names the brick "q-brick" as 'the brick "q-brick" says' is found, as 'the brick q-brick, as "q-brick"'
      And a text that names the brick "q-brick" as '<g id="chip-q-brick"' is found, as 'the brick q-brick, as chip-q-brick"'
      And a text that names the brick "q-brick" as 'bricks/q-brick.json' is found, as 'the brick q-brick, as bricks/q-brick.json'
      And a text that names the brick "q-brick" as "markReady(c, 'q-brick')" is found, as "the brick q-brick, as markReady(c, 'q-brick')"
      And a text that names the gap row "Q-7" is found, and a longer id is not

  Rule: a broken copy of the model is refused, by its name

    Scenario Outline: a broken synthetic model is refused: <defect>
      Given the files of the synthetic model, as committed
      When the synthetic model is broken with <defect>
      Then the synthetic model is refused, including: <reason>

      Examples:
        | defect                                         | reason                                                                                         |
        | a manifest that is not an object               | tree.json: the manifest is not an object                                                       |
        | a manifest with an unknown key                 | tree.json: the manifest has an unknown key "directories"                                       |
        | a manifest whose files are a list              | tree.json: files is not an object of paths                                                     |
        | a path that leaves the model                   | tree.json: ../package.json leaves the model or names a part twice                              |
        | an absolute path                               | tree.json: /etc/hosts is not a relative path of a file                                         |
        | a directory given as a file                    | tree.json: ci/ is not a relative path of a file                                                |
        | the shapes of a credential copied in the model | tree.json: .github/claude-review/credential-shapes.json is read from the repository, never from the model |
        | a file that is a directory too                 | tree.json: ci is a file and a directory                                                        |
        | a file without its text                        | tree.json: ci/fx-gate.yml gives no text                                                        |
        | no brick marked n/a                            | no brick is marked n/a                                                                         |
        | no brick marked next                           | no brick is marked next                                                                        |
        | no gap id held by two bricks                   | no gap id is held by two bricks                                                                |
        | no gap id of two digits                        | no gap id has two digits                                                                       |
        | no practice cited by one brick alone           | no practice is cited by one brick alone                                                        |
        | no practice cited by two bricks                | no practice is cited by two bricks                                                             |
        | no brick of no practice                        | no brick cites no practice                                                                     |
        | one beyond entry                               | fewer than two bricks say beyond                                                               |
        | the evidence left out of the manifest          | the manifest gives no file features/fixture/shown.feature                                      |
        | a brick the views refuse                       | the views refuse the model: the views of the architecture are refused:                         |
        | a playbook the view refuses                    | the playbook view refuses the model: playbook.json: edges[0].kind is not one of requires, helps |
