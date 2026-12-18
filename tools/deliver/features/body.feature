Feature: The title and the body of the pull request a delivery opens (pure, from the record of the step and what the delivery required)
  The body is rendered for a stranger from the typed fields of steps/<name>/record.json of the delivered commit,
  steps/<name>/step.json when its SHA-256 matches the record, the files under steps/<name>/, and the target
  description (docs/design/exigences-spec.md, §4; D4 §2.8). Every value is in a code span and made inert: GitHub
  mentions no account, links no issue and closes none from it. The commit is
  "1111111111111111111111111111111111111111" in every scenario.

  Rule: the body says what the record says, and nothing else

    Scenario: a step that passed, with one check and one review that accepted its criterion
      Given the record of a step that passed, with one check and one review that accepted its criterion
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request is:
        """
        This pull request was opened by Architect OS (`npm run deliver`) for the step `step` at the commit `1111111111111111111111111111111111111111`. Outcome of the step: `passed`.

        No model wrote this text: the host rendered it from typed fields of [`steps/step/record.json`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/record.json) of this commit alone.

        ### What was asked

        Brief of this step: [`steps/step/brief.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/brief.md).

        ### Sessions

        No session is recorded.

        ### Declared departures

        No departure is declared.

        ### Reviews

        | Review | Verdict | Findings |
        | --- | --- | --- |
        | `correctness` | `accept` | 0 |

        #### Acceptance criteria of `correctness`

        | Criterion | Status |
        | --- | --- |
        | `AC-1` | `met` |

        ### Checks

        | Check | Command | Passed | Stopped | Seconds |
        | --- | --- | --- | --- | --- |
        | `types-deliver` | unavailable | `true` | `false` | 3 |

        Check commands omitted: `steps/step/step.json` is absent or its digest does not match the record.

        ### Inputs

        | File | SHA-256 |
        | --- | --- |
        | `brief.md` | `1111111111111111111111111111111111111111111111111111111111111111` |
        | `step.json` | `2222222222222222222222222222222222222222222222222222222222222222` |

        ### Launcher

        | File | SHA-256 |
        | --- | --- |
        | `prompts/build.md` | `3333333333333333333333333333333333333333333333333333333333333333` |

        ### Tree the step saw

        | Commit | Tree | Clean |
        | --- | --- | --- |
        | `cccccccccccccccccccccccccccccccccccccccc` | `dddddddddddddddddddddddddddddddddddddddd` | `true` |

        ### Admission

        Admission receipt SHA-256: `4444444444444444444444444444444444444444444444444444444444444444`.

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
        - The admission receipt and session transcripts stay on the operator's host and are not published here.

        ### Files added under `steps/step/`

        - `steps/step/brief.md`
        - `steps/step/record.json`
        - `steps/step/step.json`
        """

    Scenario: a step refused by one of its two reviews: each verdict, each finding count, each criterion and its status
      Given the record of a step refused by one of its two reviews, with two checks
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request is:
        """
        This pull request was opened by Architect OS (`npm run deliver`) for the step `step` at the commit `1111111111111111111111111111111111111111`. Outcome of the step: `refused`.

        No model wrote this text: the host rendered it from typed fields of [`steps/step/record.json`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/record.json) of this commit alone.

        ### What was asked

        Brief of this step: [`steps/step/brief.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/brief.md).

        ### Sessions

        No session is recorded.

        ### Declared departures

        No departure is declared.

        ### Reviews

        | Review | Verdict | Findings |
        | --- | --- | --- |
        | `correctness` | `request_changes` | 2 |
        | `security` | `accept` | 0 |

        #### Acceptance criteria of `correctness`

        | Criterion | Status |
        | --- | --- |
        | `AC-1` | `unmet` |
        | `AC-2` | `not_established` |

        ### Checks

        | Check | Command | Passed | Stopped | Seconds |
        | --- | --- | --- | --- | --- |
        | `types-deliver` | unavailable | `true` | `false` | 3 |
        | `format` | unavailable | `false` | `true` | 12 |

        Check commands omitted: `steps/step/step.json` is absent or its digest does not match the record.

        ### Inputs

        | File | SHA-256 |
        | --- | --- |
        | `brief.md` | `1111111111111111111111111111111111111111111111111111111111111111` |
        | `step.json` | `2222222222222222222222222222222222222222222222222222222222222222` |

        ### Launcher

        | File | SHA-256 |
        | --- | --- |
        | `prompts/build.md` | `3333333333333333333333333333333333333333333333333333333333333333` |

        ### Tree the step saw

        | Commit | Tree | Clean |
        | --- | --- | --- |
        | `cccccccccccccccccccccccccccccccccccccccc` | `dddddddddddddddddddddddddddddddddddddddd` | `true` |

        ### Admission

        Admission receipt SHA-256: `4444444444444444444444444444444444444444444444444444444444444444`.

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
        - The admission receipt and session transcripts stay on the operator's host and are not published here.

        ### Files added under `steps/step/`

        - `steps/step/brief.md`
        - `steps/step/record.json`
        - `steps/step/step.json`
        """

    Scenario: a step with no review, no check, no input, no file of the launcher, no admission digest and no step files says so
      Given the record of a step with no review, no check, no input and no file of the launcher
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request is:
        """
        This pull request was opened by Architect OS (`npm run deliver`) for the step `step` at the commit `1111111111111111111111111111111111111111`. Outcome of the step: `passed`.

        No model wrote this text: the host rendered it from typed fields of [`steps/step/record.json`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/record.json) of this commit alone.

        ### What was asked

        Brief of this step: [`steps/step/brief.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/brief.md).

        ### Sessions

        No session is recorded.

        ### Declared departures

        No departure is declared.

        ### Reviews

        No review is recorded.

        ### Checks

        No check is recorded.

        ### Inputs

        None.

        ### Launcher

        None.

        ### Tree the step saw

        | Commit | Tree | Clean |
        | --- | --- | --- |
        | `cccccccccccccccccccccccccccccccccccccccc` | `dddddddddddddddddddddddddddddddddddddddd` | `true` |

        ### Admission

        Admission receipt SHA-256: none recorded.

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
        - The admission receipt and session transcripts stay on the operator's host and are not published here.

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

  Rule: check commands come from step.json only when its digest matches the record

    Scenario: verified step.json supplies the check command, and omits the warning note
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the commit has a verified step.json with check commands '{"types-deliver":["npm","run","typecheck"]}'
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds:
        """
        ### Checks

        | Check | Command | Passed | Stopped | Seconds |
        | --- | --- | --- | --- | --- |
        | `types-deliver` | `npm run typecheck` | `true` | `false` | 3 |
        """
      And the body of the pull request does not hold "Check commands omitted"

    Scenario: verified step.json that lacks a check name shows unavailable for that check without the omission note
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the commit has a verified step.json with check commands '{"other":["npm","test"]}'
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds:
        """
        ### Checks

        | Check | Command | Passed | Stopped | Seconds |
        | --- | --- | --- | --- | --- |
        | `types-deliver` | unavailable | `true` | `false` | 3 |
        """
      And the body of the pull request does not hold "Check commands omitted"

    Scenario Outline: extracting check commands from step.json (<case>)
      Then extracting check commands from '<raw>' with <digest> digest gives '<expected>'

      Examples:
        | case                     | raw                                                                           | digest   | expected                             |
        | file absent              | <absent>                                                                      | matching | undefined                            |
        | digest absent            | {"checks":[{"name":"test","command":["npm","test"]}]}                         | absent   | undefined                            |
        | digest mismatch          | {"checks":[{"name":"test","command":["npm","test"]}]}                         | wrong    | undefined                            |
        | invalid UTF-8            | <invalid-utf8>                                                                | matching | undefined                            |
        | malformed JSON           | {not json                                                                     | matching | undefined                            |
        | JSON null                | null                                                                          | matching | undefined                            |
        | JSON primitive           | 42                                                                            | matching | undefined                            |
        | no checks key            | {}                                                                            | matching | {}                                   |
        | checks not an array      | {"checks":""}                                                                 | matching | undefined                            |
        | check entry null         | {"checks":[null]}                                                             | matching | undefined                            |
        | check entry primitive    | {"checks":[1]}                                                                | matching | undefined                            |
        | check name not string    | {"checks":[{"name":1,"command":["npm"]}]}                                     | matching | undefined                            |
        | check command not array  | {"checks":[{"name":"test","command":"npm test"}]}                             | matching | undefined                            |
        | check arg not string     | {"checks":[{"name":"test","command":["npm",1]}]}                              | matching | undefined                            |
        | valid checks             | {"checks":[{"name":"test","command":["npm","test"]},{"name":"lint","command":["npm","run","lint"]}]} | matching | {"test":["npm","test"],"lint":["npm","run","lint"]} |

  Rule: invented inputs are shown when the step had them

    Scenario: invented inputs with passed outcomes and no reasons
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the record has invented inputs '{"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":4}]}'
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds:
        """
        Check commands omitted: `steps/step/step.json` is absent or its digest does not match the record.

        ### Invented inputs

        | Input | Outcome | Seconds |
        | --- | --- | --- |
        | `fresh-1` | `passed` | 4 |
        """
      And the body of the pull request does not hold "Reasons:"

    Scenario: invented inputs with a failed input and multiple reasons
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the record has invented inputs '{"runnerChanged":false,"received":true,"reasons":["FRESH_INPUT_FAILED","FRESH_INPUT_INVALID"],"inputs":[{"id":"fresh-1","outcome":"failed","durationSeconds":2}]}'
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds:
        """
        ### Invented inputs

        | Input | Outcome | Seconds |
        | --- | --- | --- |
        | `fresh-1` | `failed` | 2 |

        Reasons: `FRESH_INPUT_FAILED`, `FRESH_INPUT_INVALID`.
        """

    Scenario: invented inputs where no input ran because the runner changed
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the record has invented inputs '{"runnerChanged":true,"received":false,"reasons":["FRESH_RUNNER_CHANGED"],"inputs":[]}'
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds:
        """
        ### Invented inputs

        No invented input ran.

        Reasons: `FRESH_RUNNER_CHANGED`.
        """

    Scenario: a step without invented inputs omits the section
      Given the record of a step that passed, with one check and one review that accepted its criterion
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request does not hold "### Invented inputs"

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
        - The admission receipt and session transcripts stay on the operator's host and are not published here.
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
        - The admission receipt and session transcripts stay on the operator's host and are not published here.
        """

    Scenario: a requirement that holds a mention, a reference, a keyword and a cell separator is inert like a value of the record
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the delivery of that step required '{"step":{"outcome":"passed","checks":"none"},"gate":{"command":["npm","run","@owner fixes #1 | x"]},"ci":{"workflow":"closes #2","jobs":["@team `job`"],"attempts":1,"polls":1},"identity":"operator"}'
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request mentions no one, names no issue and closes none
      And every row of the tables of the body has as many cells as its header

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

  Rule: the departures the build declared, and the status each review gave them

    Scenario: two departures given to two reviews, one refuted
      Given the record of a step whose build declared the departures "D-1, D-2", judged by "correctness" as "verified, refuted" and by "security" as "verified, not_checked"
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds:
        """
        ### Declared departures

        | Departure | SHA-256 of its line |
        | --- | --- |
        | `D-1` | `4444444444444444444444444444444444444444444444444444444444444444` |
        | `D-2` | `5555555555555555555555555555555555555555555555555555555555555555` |

        ### Reviews

        | Review | Verdict | Findings |
        | --- | --- | --- |
        | `correctness` | `accept` | 0 |
        | `security` | `accept` | 0 |

        #### Acceptance criteria of `correctness`

        | Criterion | Status |
        | --- | --- |
        | `AC-1` | `met` |

        #### Declared departures judged by `correctness`

        | Departure | Status |
        | --- | --- |
        | `D-1` | `verified` |
        | `D-2` | `refuted` |

        #### Declared departures judged by `security`

        | Departure | Status |
        | --- | --- |
        | `D-1` | `verified` |
        | `D-2` | `not_checked` |
        """

    Scenario: departures the host refused as a block
      Given the record of a step whose declared departures the host refused
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds:
        """
        ### Declared departures

        The declared departures were refused by the host: none was given to the reviews.
        """

    Scenario: a block of departures that gives none
      Given the record of a step whose build declared the departures "", judged by "correctness" as ""
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body of the pull request holds:
        """
        ### Declared departures

        No departure is declared.
        """

  Rule: the forge takes a body of at most 65 536 characters

    Scenario Outline: a body of <length> characters <fits>
      Then a body of <length> characters fits the forge: <fits>

      Examples:
        | length | fits |
        | 0      | yes  |
        | 65536  | yes  |
        | 65537  | no   |
