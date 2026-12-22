Feature: each explanation answers one question about how architect-os works, drawn from our code
  docs/diagrams/explain/<id>.svg holds five explanations (journal §205): E1, one feature end to end through our
  commands; E2, where each credential lives and what each session can reach; E3, how a pull request goes from review
  to main; E4, a refused pass and how the next one learns from it; E5, from the install to a first Plan. Each is generated from one file of
  docs/diagrams/architecture/explain/ by the function of features/arch/architecture-diagram.feature, on the portrait
  model of the view the three repositories share (journal §410): 720 units wide for a phone, two to eight cards read
  from top to bottom, one claim per card and its mechanism under it, in parts of a closed list (a flow from one holder
  to the next, rows, a track, sheets, a text, the checks a ruleset requires), and what stops it at its foot. An
  explanation says how the loop works; how far it is built is the catalogue's and the roadmap's to say, so it holds no
  mark of a brick. The motion is a dot that goes down the cards, and one along each flow and each track.

  Where the code can say it, the drawing is read from the code or held to it. Read, never typed: what a session
  reaches and the token it holds, from its profile (its network list and its environment); the checks of E3, from the
  ruleset of main. The image names no port and no host of a network list: it counts the hosts, and the view of the
  profiles lists them. Held by name: the commands of E1 are cases of the plugin's deliver.mjs, in their order; a job is
  a job of its workflow file; a script is one of package.json; a path is a path of the tree. A profile that says
  something the reader does not know is refused, so a new port is never drawn as nothing.

  Each view passes the reading of a figure of three-repositories-diagram.feature: two texts that touch, an edge on a
  text, a text out of the image or too small on a phone refuse the view that holds them.

  The first rule reads the committed explanations of architect-os, whatever they hold. The scenarios that edit a view
  or break a copy start from the two explanations of the synthetic model of features/fixtures/diagram-model/ (journal
  §227), whose literal checks read the files its manifest gives (a file of cases, a workflow, a ruleset, a profile):
  no scenario names a card or a job of architect-os.

  Not shown by a scenario: that each sentence of a card is true, and that the order of the cards of E2 and E4 is the
  order at runtime; a reviewer reads them against the paths each card names.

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

  Rule: what a file of the tree says is drawn from that file

    Scenario Outline: a session that reaches <domains> with <key> is drawn as <row>
      Given the files of the synthetic model of the views
      When the profile "fx-checker" of the copy reaches <domains> and holds <key>
      Then the card "rooms" of the view "docs/diagrams/explain/walk.svg" the copy gives draws one row: <row>

      Examples:
        | domains                                     | key               | row                                                     |
        | ""                                          | ""                | fx-checker, nothing, no token                           |
        | "127.0.0.1:${authProxyPort}"                | "${sessionToken}" | fx-checker, host proxy, session token                   |
        | "127.0.0.1:${brokerPort}"                   | "${taskToken}"    | fx-checker, broker, task token                          |
        | "127.0.0.1:${callbackPort}"                 | ""                | fx-checker, gateway, no token                           |
        | "127.0.0.1:${authProxyPort} fx.example.org" | "${sessionToken}" | fx-checker, host proxy, 1 internet host, session token  |
        | "fx.example.org fx.example.net"             | ""                | fx-checker, no host process, 2 internet hosts, no token |

    Scenario: a check the ruleset starts to require is drawn
      Given the files of the synthetic model of the views
      When the ruleset of the copy requires "gate-linux" and "review"
      Then the card "answer" of the view "docs/diagrams/explain/merge.svg" the copy gives ends with the texts:
        | gate-linux     |
        | review         |
        | Stops if       |
        | a check is red |

  Rule: a broken copy of an explanation is refused, by its name

    Scenario Outline: a broken explanation is refused: <defect>
      Given the files of the synthetic model of the views
      When the copy of the files is broken with <defect>
      Then the views are refused, including: <reason>

      Examples:
        | defect                                                   | reason                                                                                                                                    |
        | an explanation file whose name is no identifier          | explain/Walk again.json: the name of an explanation file is <identifier>.json                                                             |
        | an explanation that is not JSON                          | explain/walk.json: is not JSON                                                                                                            |
        | an explanation of one card                               | explain/walk.json: cards holds 2 to 8 cards                                                                                               |
        | an explanation of nine cards                             | explain/merge.json: cards holds 2 to 8 cards                                                                                              |
        | a card named twice                                       | explain/walk.json: the card build is named twice                                                                                          |
        | a card whose id is no identifier                         | explain/walk.json: cards[1].id "Build it" is not an identifier                                                                            |
        | a card in a zone outside the list                        | explain/walk.json: cards[1].zone is not one of operator, host, sandbox, github, provider, repository                                      |
        | a mark typed into a card                                 | explain/merge.json: cards[1] has an unknown key "status"                                                                                  |
        | a card whose path the tree does not hold                 | explain/walk.json: card build names packages/fx-kit/src/absent.ts, which the tree does not hold                                           |
        | a card that names no path                                | explain/walk.json: card build names no path of the code it draws                                                                          |
        | a card of six parts                                      | explain/merge.json: cards[2].parts holds 1 to 5 items                                                                                     |
        | a part of a kind outside the list                        | explain/merge.json: cards[2].parts[0].kind is not one of flow, rows, track, sheets, text, required                                        |
        | a text with the rows of another part                     | explain/merge.json: cards[2].parts[0] has an unknown key "rows"                                                                           |
        | a text strong by another word                            | explain/merge.json: cards[2].parts[0].strong is not true                                                                                  |
        | a card that holds the shape of a GitHub token            | explain/merge.json: a text holds the shape of a credential, github-token                                                                  |
        | a card text that cites a page                            | explain/merge.json: a text cites a page of the playbook: "The review runs (p. 27)."                                                       |
        | a card text that counts scenarios                        | explain/merge.json: a text states a count that moves: "436 scenarios"                                                                     |
        | a card text with a character its font has no measure for | explain/merge.json: a word of "A café." does not fit its room                                                                             |
        | a word of a card wider than its room                     | explain/merge.json: a word of "architecturearchitecturearchitecturearchitecturearchitecturearchitecture" does not fit its room            |
        | a command of E1 out of the order of its cases            | explain/walk.json: card deliver runs run-step, out of the order of the cases of plugins/fx/lib/commands.mjs                               |
        | a command of E1 that its cases do not hold               | explain/walk.json: card ask runs seal, which is no case of plugins/fx/lib/commands.mjs                                                    |
        | a command in an explanation that names no file of cases  | explain/merge.json: a card names a command, and commandsFrom names no file whose cases order them                                         |
        | a job that its workflow does not hold                    | explain/merge.json: card answer names the job gate-windows, which is no job of ci/fx-gate.yml                                             |
        | a script that package.json does not hold                 | explain/merge.json: card land names the script fx-fly, which is no script of package.json                                                 |
        | a row that names two things                              | explain/merge.json: cards[3].parts[1].rows[0] names one of from, command, job, script, profile, and only one                              |
        | a row that names nothing                                 | explain/merge.json: cards[3].parts[1].rows[0] names one of from, command, job, script, profile, and only one                              |
        | a hop typed on the row of a profile                      | explain/walk.json: cards[2].parts[0].rows[0] types to, which the file of its profile says                                                 |
        | a token typed on the row of a profile                    | explain/walk.json: cards[2].parts[0].rows[0] types holds, which the file of its profile says                                              |
        | a token typed on a holder that names a profile           | explain/walk.json: cards[1].parts[0].nodes[1] types holds, which the file of its profile says                                             |
        | a profile no file holds                                  | explain/walk.json: card build names the profile fx-absent, whose file this reader cannot read                                             |
        | a profile that reaches a port the reader does not know   | explain/walk.json: card rooms names the profile fx-checker, whose file this reader cannot read                                            |
        | a profile that reaches two ports of the host             | explain/walk.json: card rooms names the profile fx-checker, whose file this reader cannot read                                            |
        | a profile that holds a token the reader does not know    | explain/walk.json: card rooms names the profile fx-checker, whose file this reader cannot read                                            |
        | a ruleset that requires no check                         | explain/merge.json: card answer reads no required check from ci/fx-ruleset.json                                                           |
        | a ruleset that requires a check longer than the card     | explain/merge.json: an edge of a rect runs on "gate-macos-macos-macos-macos-macos-macos-macos-macos-macos-x"                              |
        | a flow of four holders                                   | explain/merge.json: cards[0].parts[0].nodes holds 2 to 3 items                                                                            |
        | a flow of three holders with a word on its way           | explain/merge.json: cards[0].parts[0] labels a flow of three holders                                                                      |
        | a holder of three lines                                  | explain/walk.json: cards[1].parts[0].nodes[0].lines holds more than 2 lines                                                               |
        | a holder whose name is wider than its frame              | explain/walk.json: an edge of a rect runs on "The whole host"                                                                             |
        | a track of one point                                     | explain/merge.json: cards[3].parts[0].points holds 2 to 6 items                                                                           |
        | a point of a track where a person is not true            | explain/merge.json: cards[3].parts[0].points[1].person is not true                                                                        |
        | two points of a track whose words touch                  | explain/merge.json: "passed" touches "approves the whole change and then merges"                                                          |
        | a sheet of seven lines                                   | explain/walk.json: cards[3].parts[1].sheets[0].lines holds more than 6 lines                                                              |
        | a stop past its line                                     | explain/merge.json: an edge of a rect runs on "A sentence long enough to pass the room of four lines of a slot, written again and again." |
        | explanations numbered with a gap                         | explain/: the explanations are numbered from 1 without a gap                                                                              |
        | an explanation title past its room                       | explain/walk.json: "A sentence long enough to pass the room of four lines of a slot, written again and again." leaves the image           |
        | an explanation title of three lines                      | explain/walk.json: title holds one or two lines                                                                                           |
