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

        The report above is [`steps/step/report.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/report.md) of this commit, at the SHA-256 that [`steps/step/record.json`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/record.json) binds, with one difference: in each text the report quotes, a zero-width space follows the first letter of each word by which GitHub ends an issue at merge, so that none ends one; the words of the host are as the report holds them. No model wrote this part: the host rendered it from typed fields of that record alone.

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
        - The admission receipt and session transcripts stay on the operator's host and are not published here.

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

        The report above is [`steps/step/report.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/report.md) of this commit, at the SHA-256 that [`steps/step/record.json`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/record.json) binds, with one difference: in each text the report quotes, a zero-width space follows the first letter of each word by which GitHub ends an issue at merge, so that none ends one; the words of the host are as the report holds them. No model wrote this part: the host rendered it from typed fields of that record alone.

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

  Rule: no word a session wrote in the report ends an issue: a zero-width space follows the first letter of each, nothing else changes

    GitHub reads the words that end an issue in the description of a pull request, and its documentation says nothing
    of a code block (« Linking a pull request to an issue »): a text the report quotes is in one, so each such word of
    a quoted line is made inert. A session writes only the quoted lines; the words of the host are copied as they are.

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

    Scenario: a check the host names "fix" is copied as the report holds it, beside a quoted line made inert
      Given the record of a step that passed, with one check and one review that accepted its criterion
      And the report of the step names the check "fix" and quotes "fixes #1" in a block
      When the body of its pull request is rendered for the step "step" of "cdeust/architect-os"
      Then the body opens with the report, its host line "- `fix`: runs `npm run fix`, for at most 1 minute: passed." as written and its quoted line now "f{zw}ixes #1"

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

  Rule: the forge takes a body of at most 65 536 characters

    Scenario Outline: a body of <length> characters <fits>
      Then a body of <length> characters fits the forge: <fits>

      Examples:
        | length | fits |
        | 0      | yes  |
        | 65536  | yes  |
        | 65537  | no   |
