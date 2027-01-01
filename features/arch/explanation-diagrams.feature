Feature: each explanation answers one question about how architect-os works, drawn from our code
  docs/diagrams/explain/<id>.svg holds one explanation a question (journal §205): E1, one feature end to end through
  our commands; E2, where each credential lives and what each session can reach; E3, how a pull request goes from
  review to main; E4, a refused pass and how the next one learns from it; E5, from the install to a first Plan; E6, what
  GitHub starts by the clock; E7, which decisions are proved; E8, what a call of a client goes through (journal §447).
  Each is generated from one file of
  docs/diagrams/architecture/explain/ by the function of features/arch/architecture-diagram.feature, on the portrait
  model of the view the three repositories share (journal §410): 720 units wide for a phone, two to eight cards read
  from top to bottom, one claim per card and its mechanism under it, in parts of a closed list (a flow from one holder
  to the next, rows, a track, sheets, a text, the checks a ruleset requires), and what stops it at its foot. An
  explanation says how the loop works; how far it is built is the catalogue's and the roadmap's to say, so it holds no
  mark of a brick. The motion is a dot that goes down between the numbers and the cards, one along
  each arrow of a flow in turn, and one along each track; none passes over a text.

  Where the code can say it, the drawing is read from the code or held to it. Read, never typed: what a session
  reaches and the token it holds, from its profile (its network list and its environment); the checks of E3, from the
  ruleset of main; what a job holds and how often a workflow starts, from the workflow. A number or a model name in a
  text is a fact of docs/diagrams/architecture/facts.json, which says where the code holds it: the generator writes it,
  and refuses a count typed in a text (journal §447). The image names no port and no host of a network list: it counts the hosts, and the view of the
  profiles lists them. Held by name: the commands of E1 are cases of the plugin's deliver.mjs, in their order; a job is
  a job of its workflow file; a script is one of package.json; a path is a path of the tree, and each card names at least one
  symbol there, path#symbol. A card that says it shows every job that holds a credential, every schedule or every proved
  program leaves none out. Rows of jobs that say whose files they run are held to what each job checks out,
  and leave out no job of a workflow they name, nor of one it calls. What a job holds is explained under the cards, in
  words the code gives. A fact that holds in one place alone is refused in a sentence that does not name it. A sentence
  that is true only while a brick is owed names the brick, and is refused once the catalogue owes nothing there. A profile that says
  something the reader does not know is refused, so a new port is never drawn as nothing.

  Each view passes the reading of a figure of three-repositories-diagram.feature: two texts that touch, an edge on a
  text, a text out of the image or too small on a phone, a moving mark that passes over a text refuse the view that holds
  them.

  The first rule reads the committed explanations of architect-os, whatever they hold. The scenarios that edit a view
  or break a copy start from the explanations of the synthetic model of features/fixtures/diagram-model/ (journal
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
        | docs/diagrams/explain/first-plan.svg   |
        | docs/diagrams/explain/scheduled.svg    |
        | docs/diagrams/explain/proofs.svg       |
        | docs/diagrams/explain/gateway-call.svg |

    Scenario: every fact of facts.json is written by a view
      Given the files of the views of the architecture, as committed
      Then each fact of the copy is named by a text of a view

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

    Scenario: a card of the checks of one workflow leaves out a check another one gives
      Given the files of the synthetic model of the views
      When the ruleset of the copy requires "gate-linux" and "review"
      Then the card "judges" of the view "docs/diagrams/explain/nightly.svg" the copy gives ends with the texts:
        | judges it                 |
        | gate-linux                |
        | Nobody learns from it yet. |

    Scenario Outline: a sentence true only while a brick is owed stays while <brick> is <owed>
      Given the files of the synthetic model of the views
      When the last text of the card "judges" of the copy is true while "<brick>" is owed
      Then the card "judges" of the view "docs/diagrams/explain/nightly.svg" the copy gives ends with the texts:
        | Nobody learns from it yet. |

      Examples:
        | brick           | owed                                       |
        | fx-approve-core | ready, and its text says what is owed      |
        | fx-approve-next | next                                       |
        | fx-learn-gap    | a gap                                      |

    Scenario: a fact is written as the code holds it
      Given the files of the synthetic model of the views
      Then the text of the card "facts" of the view "docs/diagrams/explain/nightly.svg" the copy gives is "A build is tried again twice at most, over three stages and 4 commands. Opus writes, and a refused page is repaired twice at most. It takes 2 GiB."

    Scenario: a bound that moves in the code makes the committed view refused, then drawn with its new value
      Given the files of the synthetic model of the views
      When the file "packages/fx-kit/src/kit.ts" of the copy has "LAST_TRY = 4" for "LAST_TRY = 3"
      Then the committed view "docs/diagrams/explain/nightly.svg" is refused, because "the file is not what docs/diagrams/architecture/ gives; regenerate with: npm run diagram:architecture"
      And the text of the card "facts" of the view "docs/diagrams/explain/nightly.svg" the copy gives is "A build is tried again three times at most, over three stages and 4 commands. Opus writes, and a refused page is repaired twice at most. It takes 2 GiB."

    Scenario: what a job holds is drawn from its workflow, once for a card that shows every job that holds it
      A job that only hands a secret to the workflow it calls holds none. Two jobs of one name are written by the name of
      their workflow.
      Given the files of the synthetic model of the views
      Then the card "holds" of the view "docs/diagrams/explain/nightly.svg" the copy gives draws one row: read, reads the code, fx-nightly, reads the code, subscription, sign, signs, identity, fx-other, reports

    Scenario: a job of main that only gives the change to scripts of main still runs the files of main
      Given the files of the synthetic model of the views
      When the job of main in the copy takes the change too, and only gives it to scripts of main
      Then the view "docs/diagrams/explain/nightly.svg" they give is the committed one

    Scenario: a card that shows every proved program has a row for each, however many there are
      Given the files of the synthetic model of the views
      When the copy proves "fx_a fx_b fx_c fx_d fx_e fx_f fx_g fx_h" too, each on a row of its own
      Then the card "clock" of the view "docs/diagrams/explain/nightly.svg" the copy gives draws one row: fx-nightly, reads the code, every day, fx wait, how long to wait, fx a, proved too, fx b, proved too, fx c, proved too, fx d, proved too, fx e, proved too, fx f, proved too, fx g, proved too, fx h, proved too

    Scenario Outline: the signs <view> uses are explained under its cards, and no other
      Given the files of the synthetic model of the views
      Then the view "docs/diagrams/explain/<view>.svg" the copy gives explains under its cards "<signs>"

      Examples:
        | view    | signs                                                                                                                                       |
        | nightly | subscription: the owner's Claude plan pays for its session. identity: GitHub proves to others which job is running                         |
        | walk    | sealed room: a program or a session under a sandbox profile                                                                                 |
        | merge   |                                                                                                                                             |

    Scenario Outline: a workflow that starts at <cron> is drawn as <cadence>
      Given the files of the synthetic model of the views
      When the file ".github/workflows/fx-nightly.yml" of the copy has "<cron>" for "17 3 * * *"
      Then the card "clock" of the view "docs/diagrams/explain/nightly.svg" the copy gives draws one row: fx-nightly, reads the code, <cadence>, fx wait, how long to wait

      Examples:
        | cron         | cadence       |
        | 5 4 * * *    | every day     |
        | 0 4 * * 1    | every week    |
        | 17 */2 * * * | every 2 hours |

    Scenario Outline: a time written <form> is read as well
      Given the files of the synthetic model of the views
      When the file ".github/workflows/fx-nightly.yml" of the copy has "<written>" for "'17 3 * * *'"
      Then the card "clock" of the view "docs/diagrams/explain/nightly.svg" the copy gives draws one row: fx-nightly, reads the code, every day, fx wait, how long to wait

      Examples:
        | form             | written                    |
        | without quotes   | 5 4 * * *                  |
        | before a comment | 5 4 * * * # each morning   |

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
        | a row that names two things                              | explain/merge.json: cards[3].parts[1].rows[0] names one of from, command, script, profile, job, schedule, program, and only one                              |
        | a row that names nothing                                 | explain/merge.json: cards[3].parts[1].rows[0] names one of from, command, script, profile, job, schedule, program, and only one                              |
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
        | a stop past its line                                     | explain/merge.json: an edge of a rect runs on "A sentence long enough to pass the room of the lines of a slot, written again and again." |
        | explanations numbered with a gap                         | explain/: the explanations are numbered from 1 without a gap                                                                              |
        | an explanation title past its room                       | explain/walk.json: "A sentence long enough to pass the room of the lines of a slot, written again and again." leaves the image           |
        | an explanation title of three lines                      | explain/walk.json: title holds one or two lines                                                                                           |
        | a count typed into a card text | explain/merge.json: cards[2].parts[0].text types "twice": name a fact of facts.json, which reads it from the code |
        | a count typed into a brick | bricks/fx-ship-core.json: text types "2": name a fact of facts.json, which reads it from the code |
        | a count in words past twenty | explain/merge.json: cards[2].parts[0].text types "thirty": name a fact of facts.json, which reads it from the code |
        | a count that is the whole text of a card | explain/merge.json: cards[2].parts[0].text types "16": name a fact of facts.json, which reads it from the code |
        | a count written against its unit | explain/merge.json: cards[2].parts[0].text types "2-hour": name a fact of facts.json, which reads it from the code |
        | a size written against its unit | explain/merge.json: cards[2].parts[0].text types "16GiB": name a fact of facts.json, which reads it from the code |
        | a version typed into a card text | explain/merge.json: cards[2].parts[0].text types "0.16.0": name a fact of facts.json, which reads it from the code |
        | the family of a model typed into a card text | explain/merge.json: cards[2].parts[0].text types "Sonnet": name a fact of facts.json, which reads it from the code |
        | the identifier of a model typed into a brick | bricks/fx-ship-core.json: text types "opus": name a fact of facts.json, which reads it from the code |
        | a card text that names a fact the file does not hold | explain/merge.json: cards[2].parts[0].text names the fact absent, which facts.json does not hold |
        | a fact whose constant the code no longer holds | facts.json: tries is no longer where it was read |
        | a fact read in a way the reader does not know | facts.json: tries reads none of constant, json, files, cases, jobs, pinned |
        | a fact that does not say its file | facts.json: tries does not hold the keys read, as, file, symbol |
        | a fact with a value typed beside its place | facts.json: tries does not hold the keys read, as, file, symbol |
        | a fact written in a form the list does not hold | facts.json: tries cannot be written as roman |
        | a model the view cannot name | facts.json: writer cannot be written as model |
        | a fact of another repository whose pin moved | facts.json: repairs was read at 0123456789abcdef0123456789abcdef01234567, which ci/fx-pin.json no longer pins: read it there again |
        | the facts that are no object | facts.json: is not an object of facts |
        | a card that names no symbol | explain/walk.json: card build names no symbol of the code it draws, as path#symbol |
        | a card whose symbol the code no longer declares | explain/walk.json: card build names buildKit, which packages/fx-kit/src/kit.ts does not hold |
        | what a job holds typed on its row | explain/nightly.json: cards[1].parts[1].rows[0] types holds, which the file of its job says |
        | a job that reads a secret the reader has no word for | explain/nightly.json: card holds names the job sign, which reads a secret this reader has no word for |
        | a job that gains the credential of a card that shows every job | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, without .github/workflows/fx-other.yml#read |
        | a job that gains the credential by an alias of the steps of another job | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, without .github/workflows/fx-nightly.yml#sign |
        | a job that is another one by an alias | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, without .github/workflows/fx-nightly.yml#twin |
        | a job that gains the credential by an alias, past a comment at the margin | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, without .github/workflows/fx-nightly.yml#sign |
        | a job that is another one by an alias, as the guide of GitHub writes it | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, without .github/workflows/fx-nightly.yml#twin |
        | a job that takes the credential from the environment of its workflow | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, without .github/workflows/fx-other.yml#read |
        | a job with every right to write, on a card that shows every identity | explain/nightly.json: card holds says every identity, without .github/workflows/fx-other.yml#read |
        | a job that names the credential in small letters | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, without .github/workflows/fx-other.yml#read |
        | a job that names the credential first on a line of an expression | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, without .github/workflows/fx-other.yml#read |
        | a job that names the credential after quoted braces | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, without .github/workflows/fx-other.yml#read |
        | a job that names a secret in brackets | explain/nightly.json: card holds names the job read, which reads a secret this reader has no word for |
        | a job that names a secret in brackets | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, without .github/workflows/fx-other.yml#read |
        | a job that takes every secret at once | explain/nightly.json: card holds names the job read, which reads a secret this reader has no word for |
        | a job without the credential on a card that shows every job | explain/nightly.json: card holds says every CLAUDE_CODE_OAUTH_TOKEN, and shows .github/workflows/fx-nightly.yml#sign |
        | a schedule the reader cannot say | explain/nightly.json: card clock reads no schedule it can say from .github/workflows/fx-nightly.yml |
        | a schedule of a second time | explain/nightly.json: card clock reads no schedule it can say from .github/workflows/fx-nightly.yml |
        | a workflow that starts to run on a schedule | explain/nightly.json: card clock says every schedule, without .github/workflows/fx-other.yml |
        | a workflow that starts to run on a schedule written without quotes | explain/nightly.json: card clock says every schedule, without .github/workflows/fx-other.yml |
        | a workflow that starts to run on a schedule written on one line | explain/nightly.json: card clock says every schedule, without .github/workflows/fx-other.yml |
        | a size that is no whole number of GiB | facts.json: room cannot be written as GiB |
        | a fact that holds in one place, in a sentence that does not name it | explain/nightly.json: cards[0].parts[0].text names the fact repairs in a sentence without "a refused page", where alone it holds |
        | a job of a workflow that a card of its files leaves out | explain/nightly.json: card judges says whose files the jobs of a workflow run, without ci/fx-gate.yml#gate-extra |
        | a job of a workflow it calls that a card of its files leaves out | explain/nightly.json: card judges says whose files the jobs of a workflow run, without .github/workflows/fx-other.yml#read |
        | a job that starts to run the files of main | explain/nightly.json: card judges says that gate-linux runs the files of the change, and its checkouts do not |
        | a job that starts to run the files of the change | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and starts a script of it | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and starts a script of it by a path through main | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and starts a command after its script | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and starts a command inside its script | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and writes a text of the change in its command | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and writes a quoted text of the change in its command | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and goes into its folder | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and starts a script of it on a second line | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and works in its folder | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and names a script of it in the environment | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and names a script of it as the shell | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and starts a script of it by a name cut in two | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and starts it from an action that runs a text | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and has the folder of its commands changed | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and has the folder of every command changed by its workflow | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and names a script of it in its own environment | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and names a script of it in the environment of its workflow | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and starts a service | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and takes the files of main at another commit | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and runs in a container | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and takes it a second time in the folder of main | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and takes it by a name in capitals, and starts it | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job of main that also takes the change, and takes another repository in the folder of main | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | a job that takes a commit the reader cannot say | explain/nightly.json: card judges says that gate-macos runs the files of main, and its checkouts do not |
        | rows of jobs that hold a word | explain/nightly.json: cards[3].parts[0].rows[0] is no job, and its rows say whose files they run |
        | the checks of a workflow that gives none of them | explain/nightly.json: card judges reads no check ci/fx-gate.yml gives from ci/fx-ruleset.json |
        | a text true while a brick is owed, once it owes nothing | explain/nightly.json: card judges says what the brick fx-approve-core still owes, and the catalogue owes nothing there |
        | a text true while a brick is owed, of no brick | explain/nightly.json: card judges says what the brick fx-absent still owes, and the catalogue owes nothing there |
        | a proved program that prints no table | explain/nightly.json: card clock names the program fx_absent, which prints no table of rattle/tables |
        | a proved program that no row shows | explain/nightly.json: card clock says every program, without rattle/tables/fx_new.tsv |
        | a proved program that two rows show | explain/nightly.json: card clock says every program, and shows rattle/tables/fx_wait.tsv more than once |
        | a workflow of the other ending GitHub reads, that starts to run on a schedule | explain/nightly.json: card clock says every schedule, without .github/workflows/fx-other-too.yaml |
