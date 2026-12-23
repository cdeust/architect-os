Feature: The title and the body of the pull request a delivery opens (pure, from the report and the record of the step and what the delivery required)
  The body opens with steps/<name>/report.md of the delivered commit, at the SHA-256 its record binds, each word by
  which GitHub ends an issue made inert and nothing else changed (journal, §287); then the host renders, for a stranger, what the delivery alone knows from the typed fields of
  steps/<name>/record.json, the files under steps/<name>/ and the target description (docs/design/exigences-spec.md,
  §4; D4 §2.8). Every value of that part is in a code span and made inert: GitHub mentions no account, links no issue
  and closes none from it. The report is "# Report: `step`" and one line, and the commit is
  "1111111111111111111111111111111111111111", in every scenario.

  Rule: the body opens with the report of the step, then says what the delivery alone knows

    Scenario: a step that passed, with one check, the launcher and four files under its folder
      Given the record of a step that passed, with one check and one review that accepted its criterion
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request is:
        """
        # Report: `step`

        The report of the step, as the host laid it out.

        ## Delivery

        This pull request was opened by Architect OS (`npm run deliver`) for the step `step` at the commit `1111111111111111111111111111111111111111`. Outcome of the step: `passed`.

        The report above is [`steps/step/report.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/report.md) of this commit, at the SHA-256 that [`steps/step/record.json`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/record.json) binds, with one difference: everywhere in this description, a zero-width space follows the first letter of each word by which GitHub ends an issue at merge, so that none ends one. No model wrote this part: the host rendered it from typed fields of that record alone.

        ### What was asked

        Brief of this step: [`steps/step/brief.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/brief.md).

        ### Sessions

        No session is recorded.

        ### Launcher

        | File | SHA-256 |
        | --- | --- |
        | `prompts/build.md` | `3333333333333333333333333333333333333333333333333333333333333333` |

        ### Tree the step saw

        | Commit | Tree | Clean |
        | --- | --- | --- |
        | `cccccccccccccccccccccccccccccccccccccccc` | `dddddddddddddddddddddddddddddddddddddddd` | `true` |

        ### What the delivery required

        | Requirement | Declared |
        | --- | --- |
        | Outcome of the step | `passed` |
        | Checks of the step, passed | none declared |
        | Gate of the host, green for this commit | `npm run gate` |
        | Continuous integration, green for this commit before the work branch was pushed | workflow `gate`, jobs `gate-linux`, `gate-macos` |
        | Append-only paths | none declared |
        | Identity of the delivery | `operator` |

        ### What this does not establish

        - The delivery acted with the credential of the operator: the forge attributes the work branch and this pull request to the operator, not to an identity of the agent.
        - Branch protection and repository rulesets were not read from the forge.
        - Step checks ran on the operator's machine, not on hosted CI.
        - The admission receipt stays on the operator's host and is not published here; the transcripts of the sessions are not kept.

        ### Files added under `steps/step/`

        - `steps/step/brief.md`
        - `steps/step/record.json`
        - `steps/step/report.md`
        - `steps/step/step.json`
        """

    Scenario: a refused step with no session, no file of the launcher and no step file says so
      Given the record of a refused step with no session, no file of the launcher and no step file
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request is:
        """
        # Report: `step`

        The report of the step, as the host laid it out.

        ## Delivery

        This pull request was opened by Architect OS (`npm run deliver`) for the step `step` at the commit `1111111111111111111111111111111111111111`. Outcome of the step: `refused`.

        The report above is [`steps/step/report.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/report.md) of this commit, at the SHA-256 that [`steps/step/record.json`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/record.json) binds, with one difference: everywhere in this description, a zero-width space follows the first letter of each word by which GitHub ends an issue at merge, so that none ends one. No model wrote this part: the host rendered it from typed fields of that record alone.

        ### What was asked

        Brief of this step: [`steps/step/brief.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/brief.md).

        ### Sessions

        No session is recorded.

        ### Launcher

        None.

        ### Tree the step saw

        | Commit | Tree | Clean |
        | --- | --- | --- |
        | `cccccccccccccccccccccccccccccccccccccccc` | `dddddddddddddddddddddddddddddddddddddddd` | `true` |

        ### What the delivery required

        | Requirement | Declared |
        | --- | --- |
        | Outcome of the step | `passed` |
        | Checks of the step, passed | none declared |
        | Gate of the host, green for this commit | `npm run gate` |
        | Continuous integration, green for this commit before the work branch was pushed | workflow `gate`, jobs `gate-linux`, `gate-macos` |
        | Append-only paths | none declared |
        | Identity of the delivery | `operator` |

        ### What this does not establish

        - The delivery acted with the credential of the operator: the forge attributes the work branch and this pull request to the operator, not to an identity of the agent.
        - Branch protection and repository rulesets were not read from the forge.
        - Step checks ran on the operator's machine, not on hosted CI.
        - The admission receipt stays on the operator's host and is not published here; the transcripts of the sessions are not kept.

        ### Files added under `steps/step/`

        None.
        """

  Rule: sessions show role, model, effort, duration, cost and total

    Scenario: build and named review sessions with known costs
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the record has sessions:
        | role   | name        | model             | effort | seconds | cost |
        | build  |             | claude-opus-4-6   | high   | 42      | 0.5  |
        | review | correctness | claude-sonnet-4-6 | medium | 18      | 0.125 |
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds:
        """
        ### Sessions

        | Role | Model | Effort | Seconds | Cost (USD) |
        | --- | --- | --- | --- | --- |
        | `build` | `claude-opus-4-6` | `high` | 42 | 0.5000 |
        | `review (correctness)` | `claude-sonnet-4-6` | `medium` | 18 | 0.1250 |
        | Total |  |  | 60 | 0.6250 |
        """
      And every row of the tables of the body has as many cells as its header

    Scenario: a session with an unknown cost marks the total as partial
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the record has sessions:
        | role   | name        | model             | effort | seconds | cost  |
        | build  |             | gpt-6.2-astra     | high   | 30      | null  |
        | review | correctness | claude-sonnet-4-6 | medium | 15      | 0.125 |
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds:
        """
        ### Sessions

        | Role | Model | Effort | Seconds | Cost (USD) |
        | --- | --- | --- | --- | --- |
        | `build` | `gpt-6.2-astra` | `high` | 30 | unknown |
        | `review (correctness)` | `claude-sonnet-4-6` | `medium` | 15 | 0.1250 |
        | Total |  |  | 45 | partial (0.1250 known) |
        """

  Rule: nothing of the record mentions an account, names an issue, closes one, or leaves its cell

    Scenario Outline: a record whose every value is "<value>"
      Given the record of a step whose every value is "<value>"
      When the body of its pull request is rendered for the step "<value>" of "cdeust/architect-os"
      Then the body of the pull request mentions no one, names no issue and closes none
      And every row of the tables of the body has as many cells as its header

      Examples:
        | value                                              |
        | @cdeust                                            |
        | closes #12                                         |
        | Fixes https://github.com/cdeust/architect-os/issues/1 |
        | resolved cdeust/architect-os#4                     |
        | a`b`c                                              |
        | a\|b                                               |
        | a{lf}closes #1                                     |
        | CLOSED: @team #1                                   |
        | c{zw}loses #1                                      |
        | {rlo}@x #1                                         |

    Scenario Outline: "<value>" made inert
      Then "<value>" made inert is "<inert>"

      Examples:
        | value                    | inert                            |
        | @cdeust                  | @{zw}cdeust                      |
        | closes #12               | c{zw}loses #{zw}12               |
        | Fixes https://x/issues/1 | F{zw}ixes https:{zw}//x/issues/1 |
        | a`b                      | a'b                              |
        | a\|b                     | a¦b                              |
        | a{lf}b                   | a b                              |
        | RESOLVED o/r#4           | R{zw}ESOLVED o/r#{zw}4           |
        | fixed: closed            | f{zw}ixed:{zw} c{zw}losed        |
        | Close                    | C{zw}lose                        |
        | fix-it                   | f{zw}ix-it                       |
        | prefixes                 | prefixes                         |
        | unfixed                  | unfixed                          |
        | step                     | step                             |
        | a{rlo}b                  | a{fffd}b                         |
        | clo{zw}ses #1            | clo{fffd}ses #{zw}1              |
        | x{wj}y{bom}z             | x{fffd}y{fffd}z                  |
        | a{vs}b{vs17}c            | a{fffd}b{fffd}c                  |
        | a{filler}b{braille}c     | a{fffd}b{fffd}c                  |

    Scenario Outline: the addresses of the record and brief keep each value in its segment: <case>
      Given the record of a step that passed, with one check and one review that accepted its criterion
      When the body of its pull request is rendered for the step "<name>" of "<repository>"
      Then the address of the record in the body is "<record>"
      And the address of the brief in the body is "<brief>"

      Examples:
        | case                      | name   | repository     | record                                                                                             | brief                                                                                             |
        | a plain name              | step   | owner/name     | https://github.com/owner/name/blob/1111111111111111111111111111111111111111/steps/step/record.json | https://github.com/owner/name/blob/1111111111111111111111111111111111111111/steps/step/brief.md   |
        | a parenthesis and a quote | a)b'c  | owner/name     | https://github.com/owner/name/blob/1111111111111111111111111111111111111111/steps/a%29b%27c/record.json | https://github.com/owner/name/blob/1111111111111111111111111111111111111111/steps/a%29b%27c/brief.md |
        | a star and a bang         | a*b!c( | owner/name     | https://github.com/owner/name/blob/1111111111111111111111111111111111111111/steps/a%2Ab%21c%28/record.json | https://github.com/owner/name/blob/1111111111111111111111111111111111111111/steps/a%2Ab%21c%28/brief.md |
        | a slash, an @ and a #     | a/@b#c | owner/name     | https://github.com/owner/name/blob/1111111111111111111111111111111111111111/steps/a%2F%40b%23c/record.json | https://github.com/owner/name/blob/1111111111111111111111111111111111111111/steps/a%2F%40b%23c/brief.md |

    Scenario: no word of the body ends an issue, whatever wrote it, and every address of it stays whole
      GitHub reads the words that end an issue in the whole description of a pull request. The body makes each inert
      as it leaves the host, in the report, the words of the host, the values of the record, what the delivery required
      and the paths the pass changed, and encodes the first letter of each in an address, which a browser reads back.

      Given the record of a step whose every value is "fixes ｆｉｘｅｓ {acute}ｆｉｘｅｓ"
      And the report of the step holds the host line "Closes nothing: the host fixed `resolves` and ⓕixes." and quotes "fixes #1" in a block
      And the delivery of that step required '{"step":{"outcome":"passed","checks":["fixes"]},"gate":{"command":["npm","run","closes"]},"ci":{"workflow":"resolves","jobs":["fixed"]},"identity":"operator"}'
      And the pass changed the files "fixes/closes.ts, ｆｉｘｅｓ.md" outside its folder
      When the body of its pull request is rendered for the step "fixes" of "fixes-owner/closes"
      Then no word of the body ends an issue
      And the address of the record in the body is "https://github.com/%66ixes-owner/%63loses/blob/1111111111111111111111111111111111111111/steps/%66ixes/record.json"
      And the body of the pull request holds:
        """
        - `%66ixes/%63loses.ts`
        """

  Rule: the body says what the delivery required, what changed after admission, and what this does not establish

    Scenario: a target that requires a check of the step, and neither gate nor CI
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the delivery of that step required '{"step":{"outcome":"passed","checks":["test"]},"gate":"none","ci":"none","identity":"operator"}'
      When the body of its pull request is rendered for the step "step" of "example-owner/example-repository"
      Then the body of the pull request holds:
        """
        ### What the delivery required

        | Requirement | Declared |
        | --- | --- |
        | Outcome of the step | `passed` |
        | Checks of the step, passed | `test` |
        | Gate of the host, green for this commit | none declared |
        | Continuous integration, green for this commit before the work branch was pushed | none declared |
        | Append-only paths | none declared |
        | Identity of the delivery | `operator` |

        ### What this does not establish

        - No continuous integration run was required or waited for by this delivery.
        - No host gate was required or run by this delivery.
        - The delivery acted with the credential of the operator: the forge attributes the work branch and this pull request to the operator, not to an identity of the agent.
        - Branch protection and repository rulesets were not read from the forge.
        - Step checks ran on the operator's machine, not on hosted CI.
        - The admission receipt stays on the operator's host and is not published here; the transcripts of the sessions are not kept.
        """
      And the body of the pull request does not hold "Requirements changed after admission"
      And every row of the tables of the body has as many cells as its header

    Scenario: two checks of the step, append-only paths, a workflow with one job, and requirements changed after admission
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the delivery of that step required '{"step":{"outcome":"any","checks":["test","build"]},"gate":"none","ci":{"workflow":"CI","jobs":["Node.js v18"],"attempts":3,"polls":40},"identity":"operator"}'
      And the delivery of that step had append-only paths "docs/design/journal, packages/sandbox/specimens/results.jsonl"
      And the target description changed after admission from "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" to "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
      When the body of its pull request is rendered for the step "step" of "example-owner/example-repository"
      Then the body of the pull request holds:
        """
        ### What the delivery required

        | Requirement | Declared |
        | --- | --- |
        | Outcome of the step | `any` |
        | Checks of the step, passed | `test`, `build` |
        | Gate of the host, green for this commit | none declared |
        | Continuous integration, green for this commit before the work branch was pushed | workflow `CI`, jobs `Node.js v18` |
        | Append-only paths | `docs/design/journal`, `packages/sandbox/specimens/results.jsonl` |
        | Identity of the delivery | `operator` |

        Requirements changed after admission: admitted target SHA-256 `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`, applied target SHA-256 `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`.

        ### What this does not establish

        - No host gate was required or run by this delivery.
        - The delivery acted with the credential of the operator: the forge attributes the work branch and this pull request to the operator, not to an identity of the agent.
        - Branch protection and repository rulesets were not read from the forge.
        - Step checks ran on the operator's machine, not on hosted CI.
        - The admission receipt stays on the operator's host and is not published here; the transcripts of the sessions are not kept.
        """

    Scenario: a requirement that holds a mention, a reference, a keyword and a cell separator is inert like a value of the record
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the delivery of that step required '{"step":{"outcome":"passed","checks":"none"},"gate":{"command":["npm","run","@owner fixes #1 | x"]},"ci":{"workflow":"closes #2","jobs":["@team `job`"],"attempts":1,"polls":1},"identity":"operator"}'
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request mentions no one, names no issue and closes none
      And every row of the tables of the body has as many cells as its header

  Rule: a hosted Build delivers the passes it refused with the one it accepted, and says so

    Scenario Outline: <count> refused before the accepted one
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And a hosted Build that refused the passes "<passes>" delivers that step
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds "https://github.com/cdeust/architect-os/actions/runs/45/attempts/2"
      And the body of the pull request holds "<source>"
      And the body of the pull request holds "### Files changed by <who> outside `steps/step/`"
      And the body of the pull request holds the paragraph "<said>"

      Examples:
        | count      | passes           | who         | source | said |
        | one pass   | first            | these passes | and the change from `2222222222222222222222222222222222222222`. | The checks or the reviews refused 1 pass before this one. The commit holds what each gave and why it was refused, with its sessions in its record: [`steps/first/report.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/first/report.md). |
        | two passes | first, second-p2 | these passes | and the change from `2222222222222222222222222222222222222222`. | The checks or the reviews refused 2 passes before this one. The commit holds what each gave and why it was refused, with its sessions in its record: [`steps/first/report.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/first/report.md), [`steps/second-p2/report.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/second-p2/report.md). |

    Scenario: a hosted Build accepted at its first pass names no other
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And a hosted Build that refused the passes "" delivers that step
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds "and the change from its first parent."
      And the body of the pull request holds "### Files changed by this pass outside `steps/step/`"
      And the body of the pull request does not hold "before this one"

    Scenario: passes refused on a workstation are not in this delivery
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the pass changed the files "src/a.ts, steps/first/record.json" outside its folder
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request does not hold "before this one"

    Scenario: a body written short names the folder of the refused passes
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And a hosted Build that refused the passes "first, second-p2" delivers that step
      And the report of the step has 70000 empty lines
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds "with its sessions in its record: [this folder](https://github.com/cdeust/architect-os/tree/1111111111111111111111111111111111111111/steps)."

  Rule: the title is the template of the target description with the name, made inert

    Scenario Outline: the template "<template>" for the name "<name>"
      Then the title of the template "<template>" for the name "<name>" is "<title>"

      Examples:
        | template                 | name | title                       |
        | Deliver the step ${name} | step | Deliver the step step       |
        | ${name}                  | step | step                        |
        | ${name}: closes          | step | step:{zw} c{zw}loses        |
        | Deliver ${name}          | @x#1 | Deliver @{zw}x#{zw}1        |
        | ${name} and ${name}      | step | step and ${name}            |

  Rule: no value the report holds ends an issue: a zero-width space follows the first letter of each such word, nothing else changes

    GitHub reads the words that end an issue in the description of a pull request, and its documentation says nothing
    of a code block or a code span (« Linking a pull request to an issue »). The report puts every value in one of them:
    each text a session wrote in a block, each value the host took from the step (a command, a path, a name) in a code
    span. Each such word of a value is made inert; the literal words of the host's form are copied as they are.

    Scenario Outline: a report that quotes "<quoted>"
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the report of the step quotes "<quoted>" in a block
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body opens with the report, its quoted line now "<shown>", then its delivery part
      And no word of the body ends an issue

      Examples:
        | quoted                         | shown                                  |
        | closes #1                      | c{zw}loses #1                          |
        | Fixes owner/repo#2             | F{zw}ixes owner/repo#2                 |
        | RESOLVED: #3, fixed #4         | R{zw}ESOLVED: #3, f{zw}ixed #4         |
        | close, closed, fix, resolve #5 | c{zw}lose, c{zw}losed, f{zw}ix, r{zw}esolve #5 |
        | disclosed prefixes unresolved  | disclosed prefixes unresolved          |
        | ｆｉｘｅｓ #6                    | ｆ{zw}ｉｘｅｓ #6                          |
        | ＣＬＯＳＥＤ #7                    | Ｃ{zw}ＬＯＳＥＤ #7                          |
        | cloſes #8                      | c{zw}loſes #8                          |
        | ﬁxed #9                        | ﬁ{zw}xed #9                            |
        | resólve #10                    | r{zw}esólve #10                        |
        | Kfixes éCLOSES #11              | Kf{zw}ixes éC{zw}LOSES #11                 |
        | Ⅽloses #12                     | Ⅽ{zw}loses #12                     |
        | fíxes #13                      | f{zw}íxes #13                         |
        | 𝐟𝐢𝐱𝐞𝐬 #14                     | 𝐟{zw}𝐢𝐱𝐞𝐬 #14                   |
        | 𝐅𝐈𝐗𝐄𝐒 #15                     | 𝐅{zw}𝐈𝐗𝐄𝐒 #15                   |
        | ⓕixes #16                     | ⓕ{zw}ixes #16                   |
        | 🄵IXES #17                     | 🄵{zw}IXES #17                   |
        | ⓒⓛⓞⓢⓔⓢ #18                    | ⓒ{zw}ⓛⓞⓢⓔⓢ #18                  |
        | 🄵🄸🅇🄴🅂 #19                     | 🄵{zw}🄸🅇🄴🅂 #19                  |
        | fixeⓢ #20                     | f{zw}ixeⓢ #20                   |
        | 🅕IXES #21                     | 🅕IXES #21                         |
        | ⓕ🄸ｘ𝐞ſ #22                    | ⓕ{zw}🄸ｘ𝐞ſ #22                  |
        | {acute}ｆｉｘｅｓ #23           | {acute}ｆ{zw}ｉｘｅｓ #23           |
        | {acute}{acute}ＣＬＯＳＥＤ #24   | {acute}{acute}Ｃ{zw}ＬＯＳＥＤ #24   |
        | ´ｆｉｘｅｓ #25                 | ´ｆ{zw}ｉｘｅｓ #25                 |

    Scenario: the words of the host are made inert as a value beside them is
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the report of the step holds the host line "The host fixed nothing in `fix`." and quotes "fixes #1" in a block
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body opens with the report, its host line now "The host f{zw}ixed nothing in `f{zw}ix`." and its quoted line now "f{zw}ixes #1"

    Scenario Outline: a <point> that holds "<value>" ends no issue
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the report of the step holds a line of the host with the <point> "<value>"
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then no word of the body ends an issue
      And the body holds the value as given, a zero-width space after the first letter of each word that ends an issue

      Examples:
        | point            | value                  |
        | command argument | fix #1                 |
        | command argument | fixes #12              |
        | command argument | fixed #3               |
        | command argument | close #4               |
        | command argument | closes owner/repo#3    |
        | command argument | closed #5              |
        | command argument | resolve #6             |
        | command argument | resolves #7            |
        | command argument | resolved #8            |
        | command argument | FIXES #9               |
        | command argument | Closes: #10            |
        | path             | fix #1/a.ts            |
        | path             | src/fixes #12.ts       |
        | path             | fixed #3               |
        | path             | close #4               |
        | path             | closes owner/repo#3    |
        | path             | closed #5              |
        | path             | resolve #6             |
        | path             | resolves #7            |
        | path             | docs/resolved #8.md    |
        | path             | FIXES #9               |
        | path             | Closes: #10            |

    Scenario Outline: a value that holds "<value>", a closing word once folded, ends no issue: <variant>
      GitHub does not say whether it folds Unicode: a word is taken for a closing word when its compatibility form in
      lower case is one, or that form without its marks.

      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the report of the step holds a line of the host with the command argument "<value>"
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then no word of the body ends an issue
      And the body holds the value as given, a zero-width space after the first letter of each word that ends an issue

      Examples:
        | variant                           | value         |
        | full-width letters                | ｆｉｘｅｓ #1 |
        | full-width capitals               | ＣＬＯＳＥＤ #2 |
        | a long s, U+017F                  | cloſes #3     |
        | the ligature fi, U+FB01           | ﬁxed #4       |
        | an accent the folding sets apart  | resólve #5    |
        | a Kelvin sign, U+212A, before a word | Kfixes éCLOSES #6 |
        | roman numerals, U+216D             | Ⅽloses #7 |
        | a combining accent, U+0301         | fíxes #8 |
        | words that hold one inside them    | prefixes fixes_1 2fixes unfixed #9 |
        | mathematical bold, U+1D41F         | 𝐟𝐢𝐱𝐞𝐬 #10 |
        | mathematical bold capitals, U+1D405 | 𝐅𝐈𝐗𝐄𝐒 #11 |
        | a circled letter, U+24D5           | ⓕixes #12 |
        | a squared letter, U+1F135          | 🄵IXES #13 |
        | circled letters only               | ⓒⓛⓞⓢⓔⓢ #14 |
        | squared letters only               | 🄵🄸🅇🄴🅂 #15 |
        | a circled letter last              | fixeⓢ #16 |
        | a negative circled letter, U+1F155 | 🅕IXES #17 |
        | five families in one word          | ⓕ🄸ｘ𝐞ſ #18 |
        | a combining accent first           | {acute}ｆｉｘｅｓ #19 |
        | two combining accents first        | {acute}{acute}ＣＬＯＳＥＤ #20 |
        | a spacing accent first, U+00B4     | ´ｆｉｘｅｓ #21 |

    Scenario Outline: a title whose name holds "<name>" ends no issue
      Then the title of the template "Deliver the step ${name}" for the name "<name>" ends no issue

      Examples:
        | name                |
        | fix #1              |
        | fixes #12           |
        | fixed #3            |
        | close #4            |
        | closes owner/repo#3 |
        | closed #5           |
        | resolve #6          |
        | resolves #7         |
        | resolved #8         |
        | FIXES #9            |
        | Closes: #10         |
        | ｆｉｘｅｓ #11       |
        | cloſes #12          |
        | ﬁxed #13            |
        | resólve #14         |
        | Kfixes éCLOSES #15 |
        | Ⅽloses #16           |
        | fíxes #17            |
        | 𝐅𝐈𝐗𝐄𝐒 #18           |
        | ⓕixes #19           |
        | 🄵IXES #20           |
        | ⓒⓛⓞⓢⓔⓢ #21          |
        | 🄵🄸🅇🄴🅂 #22           |
        | fixeⓢ #23           |
        | ⓕ🄸ｘ𝐞ſ #24          |
        | {acute}ｆｉｘｅｓ #25 |
        | {acute}{acute}ＣＬＯＳＥＤ #26 |
        | ´ｆｉｘｅｓ #27       |

  Rule: the report is read from the commit at the SHA-256 the record binds, strict UTF-8, or refused by name

    Scenario Outline: the committed report <raw> at the digest <digest>
      Then the committed report "<raw>" at the digest <digest> gives "<read>"

      Examples:
        | raw            | digest   | read                   |
        | # R\n          | matching | # R\n                  |
        | # R            | matching | # R                    |
        | <absent>       | matching | rapport d'étape absent |
        | # R            | absent   | rapport d'étape absent |
        | # R            | wrong    | rapport d'étape refusé |
        | <invalid-utf8> | matching | rapport d'étape refusé |
        | {bom}# R       | matching | {bom}# R               |

  Rule: the forge takes a body of at most 65 536 characters, and a longer one is written short

    Scenario: a body as long as the forge takes is whole, its lists too
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the report of the step is as long as a body of 65536 characters leaves
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request is 65536 characters long
      And the body of the pull request holds:
        """
        | `prompts/build.md` | `3333333333333333333333333333333333333333333333333333333333333333` |
        """
      And the body of the pull request does not hold "stops here"

    Scenario: one character more, and a long list is its count and the place that holds it, the report whole
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the step has 20 sessions, 20 files of the launcher, 20 files in its folder and 20 outside
      And the report of the step is as long as a body of 65537 characters leaves
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body opens with the whole report, then its delivery part
      And the body of the pull request holds:
        """
        ### Files changed by this pass outside `steps/step/`

        Files: 20. Each is in [this commit](https://github.com/cdeust/architect-os/commit/1111111111111111111111111111111111111111).

        ### Sessions

        Sessions: 20. Each is in [`steps/step/record.json`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/record.json). In all: 20 seconds, cost in USD 10.0000.

        ### Launcher

        Files: 20. Each is in [`steps/step/record.json`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/record.json).

        ### Tree the step saw
        """
      And the body of the pull request ends with:
        """
        ### Files added under `steps/step/`

        Files: 20. Each is in [this folder](https://github.com/cdeust/architect-os/tree/1111111111111111111111111111111111111111/steps/step).
        """
      And the body of the pull request holds "binds, with one difference: everywhere in this description, a zero-width space"

    Scenario Outline: a short body keeps a list no longer than its count: <files> file, <length> characters of names
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the pass changed <files> file outside its folder, with <length> characters of names
      And the report of the step has 70000 empty lines
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds "<line>"

      Examples:
        | files | length | line                                                    |
        | 1     | 119    | ### Files changed by this pass outside `steps/step/`\\n\\n- `aaa |
        | 1     | 120    | ### Files changed by this pass outside `steps/step/`\\n\\nFiles: 1. Each is in [this commit]( |
        | 2     | 114    | ### Files changed by this pass outside `steps/step/`\\n\\n- `a`\\n- `aaa |
        | 2     | 115    | ### Files changed by this pass outside `steps/step/`\\n\\nFiles: 2. Each is in [this commit]( |

    Scenario: a thousand of each keep the body of a short report within what the forge takes
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the step has 1000 sessions, 1000 files of the launcher, 1000 files in its folder and 1000 outside
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body opens with the whole report, then its delivery part
      And the forge takes the body

    Scenario: the lists of a refused step that has none say so in a short body too
      Given the record of a refused step with no session, no file of the launcher and no step file
      And the report of the step is as long as a body of 65537 characters leaves
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds "### Sessions\n\nNo session is recorded.\n\n### Launcher\n\nNone.\n"
      And the body of the pull request ends with:
        """
        ### Files added under `steps/step/`

        None.
        """

    Scenario: a longer report stops at the last line that fits, and says how many it has and where it is whole
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the report of the step has 70000 empty lines
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request is 65536 characters long
      And the body of the pull request holds:
        """


        **The report stops here**, short of its 70000 lines: GitHub takes at most 65536 characters in a description. It is whole in [`steps/step/report.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/report.md).

        ## Delivery
        """
      And the body of the pull request holds "binds, with two differences: it stops where it says so, and everywhere in this description, a zero-width space"
      And the body of the pull request holds "### Files added under `steps/step/`\n\n- `steps/step/brief.md`\n"

    Scenario: a cut keeps whole lines, and each word that ends an issue inert on both sides of it
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the report of the step has 3000 lines that say "Fixes #1 at line"
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then every line of the body before its cut is a line of the report, in order, and one more would not fit
      And no word of the body ends an issue

    Scenario Outline: a body of <length> characters <fits>
      Then a body of <length> characters fits the forge: <fits>

      Examples:
        | length | fits |
        | 0      | yes  |
        | 65536  | yes  |
        | 65537  | no   |
