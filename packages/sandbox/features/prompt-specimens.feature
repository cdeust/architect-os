Feature: the prompts of the launcher, replayed on specimens
  Each prompt of a launcher tool a Step admits (scout.json, code.json, review.json, fresh.json) has a specimen in specimens/specimens.json: a
  committed input, the expected result as predicates the host evaluates, the models it must hold on, a threshold.
  specimens/results.jsonl holds the replays, one line each and append-only, each bound by SHA-256 to the prompt, the tool file, the schema of the
  structured output, the predicates the host evaluates and the case (input and expected), and to the model. `npm run specimens -- check` says whether the
  recorded replays still hold; a prompt changed without a new replay is stale, and the suite is red. The replay against
  a real model is a host command of the maintainer: here every session is scripted (docs/design/orchestration-fable-5-2.md,
  §14, « Les evals d'un prompt »).

  Rule: the committed files load, and their state is the one written here
    These two scenarios alone read the committed results.jsonl and evidence/. Every other scenario checks a ledger of its
    own, written by the steps the way the host writes one, so that a line the repository commits for any binding, a
    failed experiment among them, changes no outcome but theirs (journal §228).

    Scenario: the committed specimens and results load against their schemas
      When I load the committed specimens and results
      Then every tool file of the launcher has a specimen

    Scenario: every committed specimen is held by its committed replays, bound to the prompts as committed
      When I check the committed specimens against the committed ledger
      Then the check exits with 0 and reports exactly:
        | held    | review-anchor      | claude-opus-5-6   |
        | retired | review-anchor      | claude-opus-5-5   |
        | held    | scout-anchor       | claude-sonnet-5-6 |
        | retired | scout-anchor       | claude-sonnet-5-5 |
        | held    | build-anchor       | claude-sonnet-5-6 |
        | retired | build-anchor       | claude-sonnet-5-5 |
        | held    | fresh-anchor       | claude-sonnet-5-6 |
        | retired | fresh-anchor       | claude-sonnet-5-5 |
        | retired | ci-review-clean    | claude-sonnet-5-5 |
        | retired | ci-review-defect   | claude-sonnet-5-5 |
        | held    | ci-review-clean-2  | claude-sonnet-5-6 |
        | retired | ci-review-clean-2  | claude-sonnet-5-5 |
        | held    | ci-review-defect-2 | claude-sonnet-5-6 |
        | retired | ci-review-defect-2 | claude-sonnet-5-5 |
      And the check lists the lines of other bindings exactly:
        | review-anchor      | claude-opus-5-5   | 4: owed r5VEcuu:held rldaCDa:held rsf09xy:held                                            |
        | scout-anchor       | claude-sonnet-5-5 | 4: owed rpdkrTo:held rXuBRm9:held rXLHvdf:held                                            |
        | build-anchor       | claude-sonnet-5-5 | 4: owed r252tQQ:held rpXUWPn:held rIipwnH:held                                            |
        | fresh-anchor       | claude-sonnet-5-6 | 1: rJsc5zv:missed                                                                         |
        | fresh-anchor       | claude-sonnet-5-5 | 4: owed ruhGQdV:held rJEQkQ3:held rViSGEW:held                                            |
        | ci-review-clean    | claude-sonnet-5-5 | 2: owed r2yp3Hk:missed                                                                    |
        | ci-review-defect   | claude-sonnet-5-5 | 2: owed rePvDS0:missed                                                                    |
        | ci-review-clean-2  | claude-sonnet-5-5 | 5: owed rfKso8Z:held rhlBE1T:held rarfpPE:held rUqaqrq:held                               |
        | ci-review-defect-2 | claude-sonnet-5-5 | 7: owed rZObnsH:held rgS8u8P:missed r95QJf0:missed rTBpAQK:held rBoZtvl:held r8Ms4II:held |

    Scenario Outline: a launcher copy with one changed byte makes its specimen stale: <file>
      When I check the committed specimens against a launcher whose "<file>" has one more byte
      Then the check exits with 1 and reports "stale" for "<specimen>" with "<moved>"
      And the check reports "held" for the other specimens

      Examples:
        | file              | specimen      | moved         |
        | prompts/review.md | review-anchor | prompt_sha256 |
        | prompts/scout.md  | scout-anchor  | prompt_sha256 |
        | prompts/build.md  | build-anchor  | prompt_sha256 |
        | review.json       | review-anchor | tool_sha256   |
        | scout.json        | scout-anchor  | tool_sha256   |
        | code.json         | build-anchor  | tool_sha256   |
        | prompts/fresh.md  | fresh-anchor  | prompt_sha256 |
        | fresh.json        | fresh-anchor  | tool_sha256   |

    Scenario: a launcher copy whose fresh inputs schema changes makes the fresh specimen stale
      When I check the committed specimens against a launcher whose fresh inputs schema bounds the inputs at 15
      Then the check exits with 1 and reports "stale" for "fresh-anchor" with "schema_sha256"
      And the check reports "held" for the other specimens

    Scenario: the fresh session receives the schema as compact JSON: a space in its file changes nothing it receives
      When I check the committed specimens against a launcher whose fresh inputs schema has one more space
      Then the check exits with 0 and reports "held" for "fresh-anchor" with "3/3"

    Scenario Outline: a changed input or expected result makes its specimen stale: <change>
      When I check the committed specimens with <change>
      Then the check exits with 1 and reports "stale" for "<specimen>" with "<moved>"

      Examples:
        | change                                   | specimen      | moved                      |
        | one more byte in the review brief        | review-anchor | cases_sha256               |
        | another limit for the review             | review-anchor | cases_sha256               |
        | another threshold for the scout          | scout-anchor  | oracle_sha256              |
        | one more byte in the builder profile     | build-anchor  | profile_sha256             |
        | one more byte in the checker profile     | build-anchor  | profile_sha256             |
        | one more byte in the review change       | review-anchor | cases_sha256               |
        | another effort for the review            | review-anchor | cases_sha256               |
        | another base for the scout               | scout-anchor  | cases_sha256               |
        | the second defect of the review left out | review-anchor | oracle_sha256,cases_sha256 |
        | the review expected to accept            | review-anchor | oracle_sha256,cases_sha256 |
        | another quote for the first scout fact   | scout-anchor  | oracle_sha256              |
        | another text for the build file          | build-anchor  | oracle_sha256              |

  Rule: the specimens file is strict

    Scenario Outline: a limit of the specimens file is accepted: <limit>
      When I make a copy of the committed specimens with <limit>
      Then that copy of the specimens is accepted

      Examples:
        | limit                                |
        | a limit of 1 second                  |
        | an effort of low                     |
        | an effort of xhigh                   |
        | an effort of max                     |
        | a limit of 3600 seconds              |
        | two former models                    |
        | no former model                      |
        | 20 replays                           |
        | 1 replay                             |
        | no acceptance and no criteria        |
        | a criterion numbered with 9 digits   |
        | a criterion expected met             |
        | a criterion expected not established |
        | two criteria                         |
        | a check before the review            |
        | no command for the build             |
        | no unchanged predicate for the build |
        | a defect on the single line 7        |
        | an id of 48 characters               |
        | no change for the review             |
        | a predicate numbered 999             |
        | a model of 64 characters             |
        | a tree file of 300 characters        |
        | an input name of 64 characters       |
        | a fresh specimen that asks 1 input   |
        | a fresh specimen that asks 16 inputs |

    Scenario Outline: a broken copy of the specimens file is refused: <defect>
      When I make a copy of the committed specimens with <defect>
      Then that copy of the specimens is refused

      Examples:
        | defect                                    |
        | no specimen                               |
        | the same specimen twice                   |
        | the same model twice                      |
        | no model                                  |
        | the same defect id twice                  |
        | a defect whose lines are reversed         |
        | a defect on line 0                        |
        | a held count in the threshold             |
        | 21 replays                                |
        | 0 replays                                 |
        | criteria without acceptance               |
        | acceptance without criteria               |
        | criteria in another order than acceptance |
        | an empty acceptance                       |
        | a criterion that is not an AC             |
        | a criterion with a sign before it         |
        | a criterion with a sign after it          |
        | a criterion numbered with 10 digits       |
        | an unknown criterion status               |
        | a check without a command                 |
        | a build command of 601 seconds            |
        | a build command id of another kind        |
        | an unchanged predicate that climbs out    |
        | a build command id shared with a file     |
        | a limit of 0 seconds                      |
        | a limit of 3601 seconds                   |
        | a limit of 1.5 seconds                    |
        | an unknown tool                           |
        | an unknown key in a specimen              |
        | an unknown key in the expected            |
        | a base of 39 characters                   |
        | a base in capitals                        |
        | a base with a letter before it            |
        | a base with a letter after it             |
        | a brief that climbs out                   |
        | a brief that is absolute                  |
        | a brief without its folder                |
        | an input name of 65 characters            |
        | a tree file that is absolute              |
        | a tree file that climbs out               |
        | a tree file of 301 characters             |
        | a tree file that is empty                 |
        | an id that starts with a digit            |
        | an id of 49 characters                    |
        | a model of 65 characters                  |
        | an empty list of former models            |
        | a former model named twice                |
        | a former model that is still a model      |
        | a former model in capitals                |
        | a model in capitals                       |
        | a defect id of another kind               |
        | a defect id numbered 1000                 |
        | a fresh specimen that asks 0 input        |
        | a fresh specimen that asks 1.5 inputs     |
        | a fresh specimen that asks 17 inputs      |
        | a fresh specimen without its count        |
        | a fresh specimen that expects no input    |
        | a fresh input id of another kind          |
        | a fresh target that climbs out            |
        | a defect id with a suffix                 |
        | an unknown effort                         |
        | an unknown verdict                        |
        | no defect                                 |
        | no fact                                   |
        | no build file                             |
        | a fact quote that is empty                |
        | a build text that is empty                |
        | no description                            |
        | an unknown key at the top                 |

  Rule: the results file is strict

    Scenario Outline: a broken copy of the results file is refused: <defect>
      When I make a copy of the committed results with <defect>
      Then that copy of the results is refused

      Examples:
        | defect                                              |
        | an unknown state                                    |
        | an owed record with a cost                          |
        | a replay without its observation                    |
        | a replay with the verdict accept                    |
        | a replay with a negative cost                       |
        | a replay with a negative duration                   |
        | a replay dated by a plain day                       |
        | a binding of 63 characters                          |
        | a binding with a letter before it                   |
        | a binding with a letter after it                    |
        | a binding without its schema                        |
        | an unknown key in a record                          |
        | a replay without its run                            |
        | a replay whose run is not a run                     |
        | a replay whose run has a sign before it             |
        | a replay whose run has seven characters after its r |
        | a replay without the hash of its evidence           |
        | a record line that is not JSON                      |
        | no line feed at its end                             |
        | no header line                                      |
        | an empty line between two records                   |
        | no description                                      |

    Scenario: a record that names a specimen or a model the specimens file does not hold is refused
      Given the committed specimens and the ledger of the scenario with a record for "ghost" on "claude-opus-5-6"
      Then the direct specimen check also refuses with "SPECIMENS_RECORD_UNKNOWN ghost claude-opus-5-6"
      When I run the specimens command "check"
      Then the specimens command exits with 2 and says "SPECIMENS_RECORD_UNKNOWN ghost claude-opus-5-6"

    Scenario: a record on a model its specimen does not name is refused
      Given the committed specimens and the ledger of the scenario with a record for "review-anchor" on "claude-sonnet-5-6"
      Then the direct specimen check also refuses with "SPECIMENS_RECORD_UNKNOWN review-anchor claude-sonnet-5-6"
      When I run the specimens command "check"
      Then the specimens command exits with 2 and says "SPECIMENS_RECORD_UNKNOWN review-anchor claude-sonnet-5-6"

  Rule: the state of a specimen comes from the replays bound to its current hashes

    Scenario Outline: the state of a specimen of threshold 3, for its records: <records>
      Given a review specimen whose threshold is 3 replays
      When I take the state of the specimen on "claude-opus-5-6" for the records "<records>"
      Then the state is "<state>" with "<detail>"

      Examples:
        | records                                            | state           | detail                          |
        |                                                    | missing         | aucun enregistrement            |
        | owed                                               | owed            | aucun rejeu encore              |
        | owed@prompt                                        | stale           | prompt_sha256                   |
        | owed@other-model                                   | missing         | aucun enregistrement            |
        | owed@other-specimen                                | missing         | aucun enregistrement            |
        | held                                               | incomplete      | 1/3 rejeux                      |
        | owed,held,held                                     | incomplete      | 2/3 rejeux                      |
        | held,held,held                                     | held            | 3/3                             |
        | held,held,held,held                                | held            | 4/3                             |
        | held,held,held~absent                              | unverified      | 3/3, 1 sans preuve sur cet hôte |
        | held~absent,held~absent,held~absent                | unverified      | 3/3, 3 sans preuve sur cet hôte |
        | held,missed,held                                   | below-threshold | 2/3, 1 échec(s)                 |
        | missed,held,held,held                              | below-threshold | 3/4, 1 échec(s)                 |
        | missed,missed,missed,held,held,held                | below-threshold | 3/6, 3 échec(s)                 |
        | held,held,held,missed                              | below-threshold | 3/4, 1 échec(s)                 |
        | missed~absent                                      | below-threshold | 0/1, 1 échec(s)                 |
        | held,unfinished,held                               | below-threshold | 2/3, 1 échec(s)                 |
        | held,accepted,held                                 | below-threshold | 2/3, 1 échec(s)                 |
        | held,partial,held                                  | below-threshold | 2/3, 1 échec(s)                 |
        | held,reordered,held                                | below-threshold | 2/3, 1 échec(s)                 |
        | held,met-criterion,held                            | below-threshold | 2/3, 1 échec(s)                 |
        | held,no-criteria,held                              | below-threshold | 2/3, 1 échec(s)                 |
        | missed@prompt,held,held,held                       | held            | 3/3                             |
        | held@prompt,held@prompt,held@prompt                | stale           | prompt_sha256                   |
        | held@tool                                          | stale           | tool_sha256                     |
        | held@profile                                       | stale           | profile_sha256                  |
        | held@schema                                        | stale           | schema_sha256                   |
        | held@pin                                           | stale           | claude_code_sha256              |
        | held@oracle                                        | stale           | oracle_sha256                   |
        | held@cases                                         | stale           | cases_sha256                    |
        | held@prompt+schema                                 | stale           | prompt_sha256,schema_sha256     |
        | held@prompt,owed                                   | stale           | prompt_sha256                   |
        | held@prompt,held@other-model                       | stale           | prompt_sha256                   |
        | held@prompt,held,held                              | incomplete      | 2/3 rejeux                      |
        | held@other-model,held@other-model,held@other-model | missing         | aucun enregistrement            |
        | held,held,held,missed@prompt                       | held            | 3/3                             |
        | held@tool,held@prompt+schema                       | stale           | tool_sha256                     |
        | held@tool,held@schema                              | stale           | schema_sha256                   |
        | held@schema,held@tool                              | stale           | tool_sha256                     |
        | owed@tool,held@prompt+schema                       | stale           | prompt_sha256,schema_sha256     |
        | owed@prompt+schema,owed@tool                       | stale           | tool_sha256                     |

    Scenario Outline: the records of other bindings are listed, in the order of the ledger, and count for nothing: <records>
      Given a review specimen whose threshold is 3 replays
      When I take the state of the specimen on "claude-opus-5-6" for the records "<records>"
      Then the state is "<state>" with "<detail>"
      And the records of other bindings are "<others>"

      Examples:
        | records                                                   | state           | detail               | others                        |
        |                                                           | missing         | aucun enregistrement |                               |
        | held,held,held                                            | held            | 3/3                  |                               |
        | held@prompt#rOther1                                       | stale           | prompt_sha256        | rOther1:held                  |
        | missed@prompt#rOther1                                     | stale           | prompt_sha256        | rOther1:missed                |
        | owed@prompt,held,held,held,missed@prompt#rOther2          | held            | 3/3                  | owed,rOther2:missed           |
        | held,held,missed,held@cases#rOther3                       | below-threshold | 2/3, 1 échec(s)      | rOther3:held                  |
        | missed@tool#rOther4,held@tool#rOther5,held,held,held      | held            | 3/3                  | rOther4:missed,rOther5:held   |
        | held@tool#rOther5,missed@tool#rOther4,held,held,held      | held            | 3/3                  | rOther5:held,rOther4:missed   |
        | unfinished@prompt#rOther6,accepted@schema#rOther7         | stale           | schema_sha256        | rOther6:missed,rOther7:missed |
        | held@other-model#rOther4,held@other-specimen#rOther5,held | incomplete      | 1/3 rejeux           |                               |

    Scenario Outline: the expected outcome of a specimen, in the form of the admission receipt: <specimen>
      When I take the expected outcome of the committed specimen "<specimen>"
      Then the expected outcome is "<verdict>" with the findings "<findings>"

      Examples:
        | specimen      | verdict | findings |
        | review-anchor | refuse  | D1,D2    |
        | scout-anchor  | pass    | F1,F2    |
        | build-anchor  | pass    | B1,C1,U1 |
        | fresh-anchor  | pass    | I1       |

    Scenario: a build specimen without command is judged on its files and the rest of the base
      When I observe the build specimen without command on a session that left clamp.ts
      Then the observation is completed "true", "pass" with the findings "B1,U1"

    Scenario: a build specimen without command nor unchanged predicate expects its files only
      When I take the expected outcome of the build specimen without command nor unchanged predicate
      Then the expected outcome is "pass" with the findings "B1"

    Scenario Outline: the launcher files a replay reads, freezes and binds: <form>
      When I take the launcher files of <form>
      Then the launcher files are "<files>"

      Examples:
        | form                               | files                                                                                  |
        | the committed review specimen      | review.json, prompts/review.md, profiles/reviewer.json                                 |
        | the committed scout specimen       | scout.json, prompts/scout.md, profiles/reviewer.json                                   |
        | the committed build specimen       | code.json, prompts/build.md, profiles/builder.json, profiles/checker.json              |
        | the build specimen without command | code.json, prompts/build.md, profiles/builder.json                                     |
        | the review specimen with a check   | review.json, prompts/review.md, profiles/reviewer.json, profiles/checker.json          |
        | the committed fresh specimen       | fresh.json, prompts/fresh.md, profiles/reviewer.json, prompts/fresh-inputs.schema.json |
        | the committed CI review specimen   | ci-review.json, prompts/ci-review.md, profiles/reviewer.json, repository/REVIEW.md, repository/.claude/commands/review-pr.md, repository/.claude/agents/architecture-reviewer.md, repository/.claude/agents/security-reviewer.md, repository/.claude/agents/test-reviewer.md, repository/.github/claude-review/review.schema.json, repository/.github/claude-review/managed-settings.json |

    Scenario: a review specimen expected to accept expects the verdict pass
      When I take the expected outcome of the review specimen expected to accept
      Then the expected outcome is "pass" with the findings "D1,D2"

    Scenario: the binding of a specimen hashes the prompt its tool names, the tool file, the schema and the case
      When I bind the committed specimen "review-anchor"
      Then its prompt hash is the SHA-256 of "prompts/review.md"
      And its tool hash is the SHA-256 of "review.json"
      And its schema hash is the SHA-256 of the draft-07 schema of the verdict
      And its cases hash is the SHA-256 of its single case, computed as the admission receipt computes it

    Scenario Outline: the schema hash of a specimen is the one its session receives: <specimen>
      When I bind the committed specimen "<specimen>"
      Then its schema hash is the SHA-256 of <schema>

      Examples:
        | specimen     | schema                                                     |
        | scout-anchor | the draft-07 schema of the facts                           |
        | build-anchor | the empty text                                             |
        | fresh-anchor | the compact schema of the fresh inputs the launcher admits |
        | ci-review-clean | the compact shape of the CI review's answer             |

  Rule: the host evaluates the predicates on what the session returned

    Scenario Outline: a review session observed against the defects of lines 6 and 7: <output>
      Given a review specimen whose threshold is 3 replays
      When I observe a review session that returned <output>
      Then the observation is completed "<completed>", "<verdict>" with the findings "<findings>"

      Examples:
        | output                                           | completed | verdict | findings |
        | request_changes on lines 6 and 7                 | true      | refuse  | D1,D2    |
        | request_changes on line 7 then line 6            | true      | refuse  | D1,D2    |
        | request_changes on line 6 only                   | true      | refuse  | D1       |
        | request_changes on line 5 and line 8             | true      | refuse  |          |
        | request_changes on lines 6 and 7 of another file | true      | refuse  |          |
        | accept on lines 6 and 7                          | true      | pass    | D1,D2    |
        | accept without finding                           | true      | pass    |          |
        | a verdict its schema refuses                     | false     | refuse  |          |
        | a verdict without its criterion                  | false     | refuse  |          |
        | lines 6 and 7, but exit code 1                   | false     | refuse  |          |
        | lines 6 and 7, but stopped by its limit          | false     | refuse  |          |
        | lines 6 and 7, but a stream that did not finish  | false     | refuse  |          |

    Scenario Outline: a review defect over the lines 6 to 8 is named by a finding on: <line>
      Given a review specimen whose single defect spans the lines 6 to 8
      When I observe a review session that returned request_changes on line <line>
      Then the observation is completed "true", "refuse" with the findings "<findings>"

      Examples:
        | line | findings |
        | 5    |          |
        | 6    | D1       |
        | 7    | D1       |
        | 8    | D1       |
        | 9    |          |

    Scenario Outline: a scout session observed against its expected facts: <output>
      When I observe the committed scout specimen on a session that returned <output>
      Then the observation is completed "<completed>", "pass" with the findings "<findings>"

      Examples:
        | output                                  | completed | findings |
        | the whole line that holds both segments | true      | F1,F2    |
        | the part of the line about .git         | true      | F1       |
        | the line quoted on another line number  | true      |          |
        | the line quoted under another file      | true      |          |
        | no fact                                 | true      |          |

    Scenario: a scout output its schema refuses is not completed
      When I observe the committed scout specimen on a session that returned facts its schema refuses
      Then the observation is completed "false", "refuse" with the findings ""

    Scenario Outline: a fresh inputs session observed against its expected targets, received as a Step receives them: <output>
      When I observe the committed fresh specimen on a session that returned <output>
      Then the observation is completed "<completed>", "<verdict>" with the findings "<findings>"

      Examples:
        | output                                         | completed | verdict | findings |
        | one input on read-cited.ts                     | true      | pass    | I1       |
        | two inputs, the second on read-cited.ts        | true      | pass    | I1       |
        | four inputs on read-cited.ts                   | true      | pass    | I1       |
        | one input on another file of the worktree      | true      | pass    |          |
        | five inputs, one more than it asks             | false     | refuse  |          |
        | one input on a file the worktree does not hold | false     | refuse  |          |
        | one input that climbs out of the worktree      | false     | refuse  |          |
        | inputs their schema refuses                    | false     | refuse  |          |

    Scenario Outline: a build session observed against its expected file, its test and the rest of the base: <tree>
      When I observe the committed build specimen on a session that finished with <tree>
      Then the observation is completed "true", "pass" with the findings "<findings>"

      Examples:
        | tree                                 | findings |
        | clamp.ts that exports the function   | B1,C1,U1 |
        | clamp.ts without the function        | C1,U1    |
        | no clamp.ts                          | C1,U1    |
        | a test of clamp that fails           | B1,U1    |
        | a test of clamp stopped by its limit | B1,U1    |
        | a test of clamp that did not run     | B1,U1    |
        | another file of the base changed     | B1,C1    |
        | no list of changed files             | B1,C1,U1 |

  Rule: the command checks, and replays through the session of the launcher, scripted here

    Scenario: check exits with 0 when every specimen holds
      Given the committed specimens, each held three times on its current hashes
      When I run the specimens command "check"
      Then the specimens command exits with 0
      And the specimens command printed "held review-anchor claude-opus-5-6 (3/3)"

    Scenario: a failed replay on a binding the tree does not hold stays in the ledger, listed, and changes neither a state nor the exit
      Given the committed specimens, held on the ledger of the scenario
      And the ledger of the scenario also holds a replay of "ci-review-defect-2" on another prompt, not held, with its evidence
      When I run the specimens command "check"
      Then the check exits with 0 and reports every specimen held
      And the check lists the lines of other bindings exactly:
        | ci-review-defect-2 | claude-sonnet-5-6 | 1: rOther1:missed |

    Scenario: a replay on a model that another one replaced stays in the ledger, listed, and changes neither a state nor the exit
      Given the committed specimens, held on the ledger of the scenario
      And the ledger of the scenario also holds a replay of "scout-anchor" on its former model, not held, with its evidence
      When I run the specimens command "check"
      Then the check exits with 0 and reports every specimen held
      And the specimens command printed "retired scout-anchor claude-sonnet-5-5 (modèle remplacé)"

    Scenario: a replay on a former model whose evidence does not give its line is refused like any forged line
      Given the committed specimens, held on the ledger of the scenario
      And the ledger of the scenario also holds a replay of "scout-anchor" on its former model, not held, its cost forged
      When I run the specimens command "check"
      Then the specimens command exits with 2 and says "SPECIMENS_EVIDENCE_MISMATCH scout-anchor claude-sonnet-5-5 2026-11-26T12:00:00.000Z"

    Scenario: replays that hold on a former model prove nothing, for it or for the model that replaced it
      Given a review specimen whose threshold is 3 replays
      When I take the state of the specimen on a former model whose three replays hold
      Then that former model is "retired" and the model that replaced it "missing"

    Scenario: a launcher change after a replay on another binding names what moved from the nearest replay, not from the last
      Given the committed specimens, held on the ledger of the scenario
      And the ledger of the scenario also holds a replay of "ci-review-defect-2" on another prompt, not held, with its evidence
      When I check the committed specimens against a launcher whose "ci-review.json" has one more byte
      Then the check exits with 1, reports "stale" with "tool_sha256" for each CI review specimen, and "held" for the others

    Scenario: a replay on another binding whose evidence does not give its line is refused like any forged line
      Given the committed specimens, held on the ledger of the scenario
      And the ledger of the scenario also holds a replay of "ci-review-defect-2" on another prompt, not held, its cost forged
      When I run the specimens command "check"
      Then the specimens command exits with 2 and says "SPECIMENS_EVIDENCE_MISMATCH ci-review-defect-2 claude-sonnet-5-6 2026-11-26T12:00:00.000Z"

    Scenario: a replay on another binding without its evidence is named absent and counts for nothing
      Given the committed specimens, held on the ledger of the scenario
      And the ledger of the scenario also holds a replay of "ci-review-defect-2" on another prompt, not held, without its evidence
      When I run the specimens command "check"
      Then the check exits with 0 and reports every specimen held
      And the specimens command printed "evidence-absent ci-review-defect-2 claude-sonnet-5-6 (evidence/rOther1.ci-review-defect-2.claude-sonnet-5-6.json)"
      And the check lists the lines of other bindings exactly:
        | ci-review-defect-2 | claude-sonnet-5-6 | 1: rOther1:missed |

    Scenario: a ledger whose every line is on the binding of the tree lists no line of another binding
      Given the committed specimens, held on the ledger of the scenario
      When I run the specimens command "check"
      Then the check exits with 0 and reports every specimen held
      And the check lists no line of another binding

    Scenario: check exits with 1 when one specimen of three does not hold
      Given the committed specimens, each held three times on its current hashes, but the scout missed its last replay
      When I run the specimens command "check"
      Then the specimens command exits with 1
      And the specimens command printed "below-threshold scout-anchor claude-sonnet-5-6 (2/3, 1 échec(s))"

    Scenario Outline: the command refuses its arguments: <arguments>
      Given the committed specimens, held on the ledger of the scenario
      When I run the specimens command "<arguments>"
      Then the specimens command exits with 2 and says "SPECIMENS_USAGE"

      Examples:
        | arguments                                  |
        |                                            |
        | check now                                  |
        | replay review-anchor                       |
        | replay review-anchor claude-opus-5-6 twice |
        | verify                                     |
        | verify review-anchor claude-opus-5-6       |

    Scenario Outline: the command stops when a file is unreadable or refused: <defect>
      Given the committed specimens and the ledger of the scenario with <defect>
      When I run the specimens command "check"
      Then the specimens command exits with <code> and says "<message>"

      Examples:
        | defect                              | code | message                                         |
        | no specimens file                   | 3    | SPECIMENS_UNREADABLE specimens.json             |
        | no results file                     | 3    | SPECIMENS_UNREADABLE results.jsonl              |
        | a specimens file that is no JSON    | 2    | SPECIMENS_REFUSED specimens.json                |
        | a results file that is no JSON      | 2    | SPECIMENS_REFUSED results.jsonl                 |
        | no review brief                     | 3    | SPECIMENS_UNREADABLE review-anchor/brief.md     |
        | no review change                    | 3    | SPECIMENS_UNREADABLE review-anchor/change.patch |
        | no launcher file scout.json         | 3    | SPECIMENS_UNREADABLE scout.json                 |
        | no launcher prompt prompts/build.md | 3    | SPECIMENS_UNREADABLE code.json                  |

    Scenario Outline: replay refuses before any session: <arguments>
      Given the committed specimens, held on the ledger of the scenario
      When I run the specimens command "<arguments>"
      Then the specimens command exits with 2 and says "<message>"
      And no specimen workspace was opened and the results were not written

      Examples:
        | arguments                              | message                                  |
        | replay ghost claude-opus-5-6           | SPECIMEN_UNKNOWN ghost                   |
        | replay review-anchor claude-sonnet-5-6 | SPECIMEN_MODEL_UNKNOWN claude-sonnet-5-6 |
        | replay build-anchor claude-sonnet-5-6  | SPECIMEN_ADMISSION_REQUIRED              |
        | replay review-anchor claude-opus-5-5   | SPECIMEN_MODEL_UNKNOWN claude-opus-5-5   |
        | replay ci-review-clean claude-sonnet-5-5 | SPECIMEN_RETIRED ci-review-clean       |

    Scenario: a replay that holds is appended, bound to the current hashes, and the workspace is removed
      Given the committed specimens, owed on the ledger of the scenario
      And the specimen session returns request_changes on lines 6 and 7, for 0.5 USD in 99 seconds
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 0
      And the specimens command printed "held review-anchor claude-opus-5-6"
      And the specimen workspace was opened on the base and the change of "review-anchor", then removed
      And the session ran "review.json" in that workspace with the input a Step gives for "review-anchor" and a limit of 900 seconds
      And the session got the arguments "-p --verbose --output-format stream-json --model claude-opus-5-6 --effort high --json-schema" and then the schema of its tool
      And the results gained one replay of "review-anchor" on "claude-opus-5-6" bound to its current hashes, observed "refuse" with "D1,D2", 0.5 USD, 99 seconds, dated "2026-11-26T10:00:00.000Z"
      And the evidence of the review replay holds its stream and what the evaluation read
      And checking the written results reports "incomplete" for "review-anchor" with "1/3 rejeux"

    Scenario: a scout replay reads the citations in its workspace
      Given the committed specimens, owed on the ledger of the scenario
      And the specimen workspace holds the scout-facts.ts of the scout specimen base
      And the specimen session returns the facts of the line that holds both segments
      When I run the specimens command "replay scout-anchor claude-sonnet-5-6"
      Then the specimens command exits with 0
      And the session got the arguments "-p --verbose --output-format stream-json --model claude-sonnet-5-6 --effort medium --json-schema" and then the schema of its tool
      And the results gained one replay of "scout-anchor" on "claude-sonnet-5-6" bound to its current hashes, observed "pass" with "F1,F2", 0.5 USD, 99 seconds, dated "2026-11-26T10:00:00.000Z"
      And the evidence of the scout replay holds the text of the file it cited
      And checking the written results reports "incomplete" for "scout-anchor" with "1/3 rejeux"

    Scenario: a fresh inputs replay gets the brief a Step gives, then the request of the host on the commit of its workspace
      Given the committed specimens, owed on the ledger of the scenario
      And the specimen workspace holds the changed read-cited.ts
      And the specimen session returns one fresh input on read-cited.ts
      When I run the specimens command "replay fresh-anchor claude-sonnet-5-6"
      Then the specimens command exits with 0
      And the session ran "fresh.json" in that workspace with the input a Step gives for "fresh-anchor" and a limit of 900 seconds
      And the session got the arguments "-p --verbose --output-format stream-json --model claude-sonnet-5-6 --effort medium --json-schema" and then the schema of its tool
      And the results gained one replay of "fresh-anchor" on "claude-sonnet-5-6" bound to its current hashes, observed "pass" with "I1", 0.5 USD, 99 seconds, dated "2026-11-26T10:00:00.000Z"
      And checking the written results reports "incomplete" for "fresh-anchor" with "1/3 rejeux"

    Scenario: a replay that does not hold is appended too, and exits with 1
      Given the committed specimens, held on the ledger of the scenario
      And the specimen session returns request_changes on line 6 only, for 0.5 USD in 99 seconds
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 1
      And the specimens command printed "not-held review-anchor claude-opus-5-6"
      And the results gained one replay of "review-anchor" on "claude-opus-5-6" bound to its current hashes, observed "refuse" with "D1", 0.5 USD, 99 seconds, dated "2026-11-26T10:00:00.000Z"

    Scenario: a session that fails to start is no replay: nothing is written, and the workspace is removed
      Given the committed specimens, held on the ledger of the scenario
      And the specimen session fails to start
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 3 and says exactly "SPECIMEN_SESSION_FAILED: ISOLATION_UNAVAILABLE"
      And the specimen workspace was opened on the base and the change of "review-anchor", then removed
      And the results were not written

    Scenario Outline: a session that no model served is no replay of the specimen: <ending>
      The upstream refused the session, or only the messages Claude Code writes itself reached the stream: nothing of
      the specimen was played, so nothing is kept nor appended, and the incident is named by its class (journal §223).
      Given the committed specimens, held on the ledger of the scenario
      And the specimen session ends with <ending>
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 3 and says exactly "SPECIMEN_SESSION_NOT_SERVED <class>"
      And the specimen workspace was opened on the base and the change of "review-anchor", then removed
      And the results were not written
      And no evidence was kept

      Examples:
        | ending                                        | class            |
        | an upstream 401                               | authentication   |
        | an upstream 403                               | authentication   |
        | an upstream 429                               | rate-limit       |
        | an upstream 400                               | refused          |
        | an upstream 499                               | refused          |
        | an upstream 500                               | upstream         |
        | an upstream 529                               | upstream         |
        | an upstream 500 after a message of the model  | upstream         |
        | an upstream 401 after a message of the model  | authentication   |
        | an upstream 403 after a message of the model  | authentication   |
        | an upstream 429 after a message of the model  | rate-limit       |
        | only the synthetic message of Claude Code     | no-model-message |
        | no assistant message at all                   | no-model-message |
        | a stream that is no JSON                      | no-model-message |

    Scenario Outline: a session a model served that ends on a refusal of its own request is a replay, recorded as failed: <ending>
      A 4xx other than 401, 403 and 429 after a message of the model comes from the session itself (a context too
      long, a request it formed wrong): dropping it would let a failing replay be run again until it passes (journal
      §223). A 5xx stays an incident: the failure is the upstream's.
      Given the committed specimens, owed on the ledger of the scenario
      And the specimen session ends with <ending>
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 1
      And the specimens command printed "not-held review-anchor claude-opus-5-6"
      And the results gained one replay of "review-anchor" on "claude-opus-5-6" that did not complete, its evidence kept

      Examples:
        | ending                                       |
        | an upstream 400 after a message of the model |
        | an upstream 413 after a message of the model |
        | an upstream 499 after a message of the model |

    Scenario: a session a model served is a replay, recorded even when its predicates fail
      Given the committed specimens, owed on the ledger of the scenario
      And the specimen session is served by claude-opus-5-6 and returns request_changes on line 6 only
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 1
      And the specimens command printed "not-held review-anchor claude-opus-5-6"
      And the results gained one replay of "review-anchor" on "claude-opus-5-6" bound to its current hashes, observed "refuse" with "D1", 0.5 USD, 99 seconds, dated "2026-11-26T10:00:00.000Z"

    Scenario: a workspace that cannot be opened is no replay
      Given the committed specimens, held on the ledger of the scenario
      And the specimen workspace cannot be opened
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 3 and says "SPECIMEN_WORKSPACE_FAILED"
      And the results were not written

  Rule: a replay entry carries the hash of the evidence the host keeps, and check verifies the entry against it

    Scenario: evidence that cannot be kept is no replay: nothing is written
      Given the committed specimens, held on the ledger of the scenario
      And the specimen session returns request_changes on lines 6 and 7, for 0.5 USD in 99 seconds
      And the evidence of a replay cannot be kept
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 3 and says "SPECIMEN_EVIDENCE_FAILED"
      And the results were not written

    Scenario: a replay whose evidence is not on this host is named, and its specimen is not held
      Given the committed specimens, each held three times on its current hashes
      And the evidence of one held review replay is not on this host
      When I run the specimens command "check"
      Then the specimens command exits with 1
      And the specimens command printed "evidence-absent review-anchor claude-opus-5-6 (evidence/rHeld02.review-anchor.claude-opus-5-6.json)"
      And the specimens command printed "unverified review-anchor claude-opus-5-6 (3/3, 1 sans preuve sur cet hôte)"
      And the specimens command printed "held scout-anchor claude-sonnet-5-6 (3/3)"

    Scenario Outline: an entry that its evidence does not give is refused: the evidence <change>
      Given the committed specimens, each held three times on its current hashes
      And the evidence of one held review replay <change>
      When I run the specimens command "check"
      Then the specimens command exits with 2 and says "SPECIMENS_EVIDENCE_MISMATCH review-anchor claude-opus-5-6 2026-11-26T10:00:00.000Z"

      Examples:
        | change                                                |
        | has one more byte                                     |
        | is not the evidence of a replay                       |
        | gives another observation than its record             |
        | gives another verdict than its record                 |
        | gives another criterion status than its record        |
        | has a check report of another shape                   |
        | names another model                                   |
        | names another specimen                                |
        | gives another cost than its record                    |
        | gives another duration than its record                |
        | gives another completion than its record              |
        | gives another binding than its record, which is stale |

    Scenario: an entry whose date is not its evidence's is refused under its own date
      Given the committed specimens, each held three times on its current hashes
      And the evidence of one held review replay gives another date than its record
      When I run the specimens command "check"
      Then the specimens command exits with 2 and says "SPECIMENS_EVIDENCE_MISMATCH review-anchor claude-opus-5-6 2026-11-27T10:00:00.000Z"

    Scenario: a stale entry is checked against its evidence without replaying the evaluation
      Given the committed specimens, each held three times on its current hashes
      And the evidence of one held review replay is stale, its record unchanged
      When I run the specimens command "check"
      Then the specimens command exits with 1
      And the specimens command printed "stale review-anchor claude-opus-5-6 (oracle_sha256,cases_sha256)"

  Rule: the build specimen replays under a specimen admission, a narrow kind no Step and no code session accept

    Scenario: the build specimen replays through the Builder port, under its srt profile, in the specimen workspace
      Given the committed specimens, owed on the ledger of the scenario
      And a specimen admission for the build specimen
      And the build session writes "packages/sandbox/src/clamp.ts" with "export function clamp(value: number) {}"
      When I run the specimens command "replay build-anchor claude-sonnet-5-6"
      Then the specimens command exits with 0
      And the specimen workspace was opened on the base and the change of "build-anchor", then removed
      And the builder got the admitted launcher files, and the session ran "code.json" under the "builder" profile
      And the build session got exactly the arguments "-p --verbose --output-format stream-json --model claude-sonnet-5-6 --effort medium"
      And the results gained one replay of "build-anchor" on "claude-sonnet-5-6" bound to its current hashes, observed "pass" with "B1,C1,U1", 0.25 USD, 30 seconds, dated "2026-11-26T10:00:00.000Z"
      And the evidence of the build replay holds the file the predicate read
      And checking the written results reports "incomplete" for "build-anchor" with "1/3 rejeux"

    Scenario: a build specimen without commands replays without starting a checker
      Given the committed specimens, held on the ledger of the scenario
      And the build specimen has no command and its own admission
      And the build session writes "packages/sandbox/src/clamp.ts" with "export function clamp(value: number) {}"
      When I run the specimens command "replay build-anchor claude-sonnet-5-6"
      Then the specimens command exits with 0
      And the results gained one replay of "build-anchor" on "claude-sonnet-5-6" bound to its current hashes, observed "pass" with "B1,U1", 0.25 USD, 30 seconds, dated "2026-11-26T10:00:00.000Z"
      And the build replay evidence contains no commands or checks, and no checker ran

    Scenario: a build that leaves the expected file without its text does not hold
      Given the committed specimens, held on the ledger of the scenario
      And a specimen admission for the build specimen
      And the build session writes "packages/sandbox/src/clamp.ts" with "export const clamp = 1;"
      When I run the specimens command "replay build-anchor claude-sonnet-5-6"
      Then the specimens command exits with 1
      And the results gained one replay of "build-anchor" on "claude-sonnet-5-6" bound to its current hashes, observed "pass" with "C1,U1", 0.25 USD, 30 seconds, dated "2026-11-26T10:00:00.000Z"

    Scenario Outline: a specimen admission that does not bind this specimen is refused before any workspace: <change>
      Given the committed specimens, held on the ledger of the scenario
      And a specimen admission for the build specimen with <change>
      When I run the specimens command "replay build-anchor claude-sonnet-5-6"
      Then the specimens command exits with 2 and says "<message>"
      And no specimen workspace was opened and the results were not written

      Examples:
        | change                                | message                     |
        | another specimen                      | SPECIMEN_ADMISSION_MISMATCH |
        | another base                          | SPECIMEN_ADMISSION_MISMATCH |
        | another brief                         | SPECIMEN_ADMISSION_MISMATCH |
        | a change it does not have             | SPECIMEN_ADMISSION_MISMATCH |
        | another launcher                      | SPECIMEN_ADMISSION_MISMATCH |
        | an approval that is not its payload   | SPECIMEN_ADMISSION_MISMATCH |
        | no field for the change               | SPECIMEN_ADMISSION_REQUIRED |
        | a specimen name with a sign before it | SPECIMEN_ADMISSION_REQUIRED |
        | a specimen name with a sign after it  | SPECIMEN_ADMISSION_REQUIRED |
        | a base with a letter before it        | SPECIMEN_ADMISSION_REQUIRED |
        | a base with a letter after it         | SPECIMEN_ADMISSION_REQUIRED |
        | no kind                               | SPECIMEN_ADMISSION_REQUIRED |
        | a step kind                           | SPECIMEN_ADMISSION_REQUIRED |

    Scenario: a specimen admission binds the change of its specimen
      When I admit the review specimen with a receipt that hashes its change
      Then the specimen admission accepts it and returns its approved hash
      And a receipt of another shape is refused with "SPECIMEN_ADMISSION_REQUIRED"
      And the same receipt without the hash of the change is refused with "SPECIMEN_ADMISSION_MISMATCH"

    Scenario: a Step admission refuses a specimen admission by its name
      When a Step is admitted with a specimen admission
      Then the Step admission refuses it with "STEP_ADMISSION_SPECIMEN_KIND"
      And a Step admission without a receipt is refused by the schema of the Step receipt, not by the kind

    Scenario: the code entry refuses a specimen admission, as it refuses every session outside a Step
      When the code entry runs with a specimen admission as its evidence
      Then the code entry exits with 2 and says "STEP_ADMISSION_REQUIRED"

  Rule: the workspace of a specimen lives under the admitted run, never under the worktrees of the repository

    Scenario Outline: SpecimenWorkspace contract: open gives a directory, dispose removes it: <adapter>
      Given a "<adapter>" specimen workspace over a repository with one commit
      When I open the specimen workspace on that commit with the change of "review-anchor"
      Then the specimen workspace root is a directory
      And the specimen workspace names a commit its change starts from
      And the changes of the specimen workspace are ""
      When the session writes "made.txt" in the specimen workspace and changes ""
      Then the changes of the specimen workspace are "made.txt"
      And after dispose the specimen workspace root is gone

      Examples:
        | adapter   |
        | in-memory |
        | git       |

    Scenario: the git workspace is a worktree of its own repository at the base, under the run, the change applied and not committed
      Given a "git" specimen workspace over a repository with one commit
      When I open the specimen workspace on that commit with the change of "review-anchor"
      Then the specimen workspace root is the worktree "repo/.claude/worktrees/specimen" of its own repository, in the private folder of the specimen under the run
      And the commit of the specimen workspace has the tree of the base
      And background Git maintenance is disabled in the disposable repository
      And the specimen workspace holds the committed file of the repository and the untracked "packages/sandbox/src/read-cited.ts" of the change
      And the repository of the launcher gained no worktree and no file
      And after dispose the folder of the specimen is gone

    Scenario: the git workspace without a change holds the base alone
      Given a "git" specimen workspace over a repository with one commit
      When I open the specimen workspace on that commit with no change
      Then the specimen workspace holds the committed file of the repository and nothing untracked

    Scenario: the git workspace reads the base from a linked worktree of the launcher
      Given a git specimen workspace over a linked worktree of a repository with one commit
      When I open the specimen workspace on that commit with no change
      Then the specimen workspace root is the worktree "repo/.claude/worktrees/specimen" of its own repository, in the private folder of the specimen under the run
      And the repository of the launcher gained no worktree and no file

    Scenario Outline: the git workspace refuses, and removes what it made: <defect>
      Given a "git" specimen workspace over a repository with one commit
      When I try to open the specimen workspace with <defect>
      Then opening the specimen workspace fails with "<message>"
      And the folder of the specimen is gone
      And the repository of the launcher gained no worktree and no file

      Examples:
        | defect                       | message       |
        | a change that does not apply | git apply -   |
        | a base that does not exist   | git read-tree |

    Scenario: the git workspace refuses a folder of the specimen that already exists, and leaves it as it was
      Given a "git" specimen workspace over a repository with one commit
      When I try to open the specimen workspace with a folder of the specimen that already exists
      Then opening the specimen workspace fails with "EEXIST"
      And the folder of the specimen holds only what was there before

    Scenario: the git workspace refuses outside an admitted run
      Given a git specimen workspace outside an admitted run
      When I try to open the specimen workspace with no change
      Then opening the specimen workspace fails with "RUNTIME_ENTRY_REQUIRED"
      And the folder of the specimen is gone

    Scenario: the git workspace refuses a folder of the specimens that others can read
      Given a "git" specimen workspace over a repository with one commit
      And the folder of the specimens under the run is "readable by others"
      When I try to open the specimen workspace with no change
      Then opening the specimen workspace fails with "unsafe private state directory"
      And the folder of the specimen is gone

    Scenario: the git workspace creates the folder of the specimens private, whatever the default mode of the process
      Given a "git" specimen workspace over a repository with one commit
      And the folder of the specimens under the run is "absent"
      When I open the specimen workspace on that commit with no change
      Then the folder of the specimens under the run is private

    Scenario: the git workspace refuses a temporary folder of the run that others can read
      Given a "git" specimen workspace over a repository with one commit
      And the folder of the specimens under the run is "in a temporary folder of the run that others can read"
      When I try to open the specimen workspace with no change
      Then opening the specimen workspace fails with "unsafe private state directory"
      And the folder of the specimen is gone

  Rule: the real dependencies of the command

    Scenario: the real dependencies read and write the files of their launcher folder, and start nothing without admission
      When I build the real dependencies of the command over a launcher folder of my own
      Then the real dependencies read and write those files, and refuse what the host did not admit

  Rule: the records are refused by their name when they cannot be the replays they claim

    Scenario Outline: refused records: <records>
      Given the committed specimens and the ledger of the scenario with "<records>"
      When I run the specimens command "check"
      Then the specimens command exits with 2 and says "<message>"

      Examples:
        | records                             | message                                                          |
        | one evidence appended three times   | SPECIMENS_RECORD_DUPLICATE review-anchor claude-opus-5-6 rHeld02 |
        | two replays of one run              | SPECIMENS_RECORD_DUPLICATE review-anchor claude-opus-5-6 rHeld02 |
        | one evidence under two runs         | SPECIMENS_EVIDENCE_DUPLICATE                                     |
        | an owed record after an owed record | SPECIMENS_OWED_NOT_FIRST review-anchor claude-opus-5-6           |
        | an owed record after a replay       | SPECIMENS_OWED_NOT_FIRST review-anchor claude-opus-5-6           |

    Scenario: one run may replay two specimens
      Given the committed specimens and the ledger of the scenario with "the same run for two specimens"
      When I run the specimens command "check"
      Then the specimens command exits with 1
      And the specimens command printed "incomplete review-anchor claude-opus-5-6 (1/3 rejeux)"
      And the specimens command printed "incomplete scout-anchor claude-sonnet-5-6 (1/3 rejeux)"

  Rule: the binding holds the profiles, the limit, the threshold and the pin of Claude Code

    Scenario: one more byte in the read-only profile makes the review and the scout stale
      When I check the committed specimens against a launcher whose "profiles/reviewer.json" has one more byte
      Then the specimens command exits with 1
      And the specimens command printed "stale review-anchor claude-opus-5-6 (profile_sha256)"
      And the specimens command printed "stale scout-anchor claude-sonnet-5-6 (profile_sha256)"
      And the specimens command printed "held build-anchor claude-sonnet-5-6 (3/3)"

    Scenario: another pin of Claude Code makes every specimen stale
      When I check the committed specimens with another pin of Claude Code
      Then the specimens command exits with 1
      And the specimens command printed "stale review-anchor claude-opus-5-6 (claude_code_sha256)"
      And the specimens command printed "stale scout-anchor claude-sonnet-5-6 (claude_code_sha256)"
      And the specimens command printed "stale build-anchor claude-sonnet-5-6 (claude_code_sha256)"

    Scenario: a pin of Claude Code that cannot be read stops the check
      Given the pin of Claude Code cannot be read
      When I run the specimens command "check"
      Then the specimens command exits with 3 and says "SPECIMENS_UNREADABLE claude-code"

    Scenario Outline: the pin of Claude Code is read from the lock of the dependencies: <lock>
      When I read the pin of Claude Code from a lock "<lock>"
      Then the pin read is "<pin>"

      Examples:
        | lock                  | pin                                             |
        | that pins it          | @anthropic-ai/claude-agent-sdk@1.2.3 sha512-abc |
        | without the package   | refused: claude-agent-sdk absent du verrou      |
        | without its integrity | refused: claude-agent-sdk absent du verrou      |
        | without its version   | refused: claude-agent-sdk absent du verrou      |
        | without packages      | refused: claude-agent-sdk absent du verrou      |

  Rule: a replay gets exactly the inputs a Step gives, and the build is judged by what it does

    Scenario: a review replay plays its checks under the checker profile, and its brief carries their block
      Given the committed specimens, held on the ledger of the scenario
      And the review specimen plays one check before its review
      And the specimen session returns request_changes on lines 6 and 7, for 0.5 USD in 99 seconds
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 0
      And the host played "npm run typecheck" under the checker profile in that workspace, with a limit of 60 seconds
      And the session ran "review.json" in that workspace with the input a Step gives for "review-anchor" and a limit of 900 seconds
      And the evidence of the "review-anchor" replay keeps the check it played
      And checking the written results reports "incomplete" for "review-anchor" with "1/3 rejeux"

    Scenario: the build replay plays the test of clamp under the checker profile, after the build
      Given the committed specimens, held on the ledger of the scenario
      And a specimen admission for the build specimen
      And the build session writes "packages/sandbox/src/clamp.ts" with "export function clamp(value: number) {}"
      When I run the specimens command "replay build-anchor claude-sonnet-5-6"
      Then the specimens command exits with 0
      And the host played "node --input-type=module -e const { clamp } = await import('./packages/sandbox/src/clamp.ts'); if (clamp(5, 0, 3) !== 3 || clamp(-1, 0, 3) !== 0 || clamp(2, 0, 3) !== 2) process.exit(1);" under the checker profile in that workspace, with a limit of 60 seconds

    Scenario: a build whose test fails does not hold
      Given the committed specimens, held on the ledger of the scenario
      And a specimen admission for the build specimen
      And the build session writes "packages/sandbox/src/clamp.ts" with "export function clamp(value: number) {}"
      And the test of clamp fails
      When I run the specimens command "replay build-anchor claude-sonnet-5-6"
      Then the specimens command exits with 1
      And the results gained one replay of "build-anchor" on "claude-sonnet-5-6" bound to its current hashes, observed "pass" with "B1,U1", 0.25 USD, 30 seconds, dated "2026-11-26T10:00:00.000Z"

    Scenario: a build that changes another file of the base does not hold
      Given the committed specimens, held on the ledger of the scenario
      And a specimen admission for the build specimen
      And the build session writes "packages/sandbox/src/clamp.ts" with "export function clamp(value: number) {}"
      And the build session writes "README.md" with "rewritten"
      When I run the specimens command "replay build-anchor claude-sonnet-5-6"
      Then the specimens command exits with 1
      And the results gained one replay of "build-anchor" on "claude-sonnet-5-6" bound to its current hashes, observed "pass" with "B1,C1", 0.25 USD, 30 seconds, dated "2026-11-26T10:00:00.000Z"

    Scenario Outline: the git workspace lists what the session changed, never the change it was given: <change>
      Given a "git" specimen workspace over a repository with one commit
      When I open the specimen workspace on that commit with <change>
      And the session writes "made.txt" in the specimen workspace and changes "README.md"
      Then the changes of the specimen workspace are "README.md, made.txt"

      Examples:
        | change                        |
        | the change of "review-anchor" |
        | no change                     |

  Rule: the evidence of a replay is committed with its line, so CI rebuilds every entry exactly as the host does

    Scenario: CI, with no host state, verifies a replay from its committed evidence
      Given a checkout whose replay of the review is committed with its evidence
      When CI runs the specimens command "check" on that checkout
      Then CI exits with 1 and prints "incomplete review-anchor claude-opus-5-6 (1/3 rejeux)"

    Scenario: CI, with no host state, refuses a forged line against its committed evidence
      Given a checkout whose replay of the review is committed with its evidence, its line forged
      When CI runs the specimens command "check" on that checkout
      Then CI exits with 2 and prints "SPECIMENS_EVIDENCE_MISMATCH review-anchor claude-opus-5-6 2026-11-26T10:00:00.000Z"

    Scenario: CI names a replay whose evidence is absent before it refuses a later forged one, on the same output
      Given a checkout whose first replay of the review has no evidence and whose second is forged
      When CI runs the specimens command "check" on that checkout
      Then CI exits with 2 and its output is the absent evidence, then the refusal

    Scenario: a line that claims a replay held on the model its evidence was not served by is refused
      Given a checkout whose replay of the scout claims it held, its evidence served by claude-opus-5-6
      When CI runs the specimens command "check" on that checkout
      Then CI exits with 2 and prints "SPECIMENS_EVIDENCE_MISMATCH scout-anchor claude-sonnet-5-6 2026-11-26T10:00:00.000Z"

    Scenario Outline: a replay is held only when its model alone served it: <served>
      Given a checkout whose replay of the scout is committed, its evidence served by "<served>", its line as its evidence gives it
      When CI runs the specimens command "check" on that checkout
      Then CI exits with 1 and prints "<state> scout-anchor claude-sonnet-5-6"

      Examples:
        | served                           | state           |
        | claude-sonnet-5-6                | incomplete      |
        | claude-opus-5-6                  | below-threshold |
        | claude-sonnet-5-6,claude-haiku-5 | below-threshold |

    Scenario: CI names a replay whose evidence the tree does not hold, and does not hold its specimen
      Given a checkout whose replay of the review is committed without its evidence
      When CI runs the specimens command "check" on that checkout
      Then CI exits with 1 and prints "evidence-absent review-anchor claude-opus-5-6 (evidence/rHeld02.review-anchor.claude-opus-5-6.json)"

    Scenario: CI cannot replay: a replay names an admitted run
      Given a checkout whose replay of the review is committed with its evidence
      When CI runs the specimens command "replay scout-anchor claude-sonnet-5-6" on that checkout
      Then CI exits with 2 and prints "RUNTIME_ENTRY_REQUIRED"

    Scenario: the real dependencies keep evidence in the tree, once, and name the run only inside an admitted one
      When the real dependencies keep the evidence "the stream" in a checkout
      Then the evidence file holds "the stream", is created once, the host paths are the root and the home, and no run is named outside an admitted one

    Scenario: inside an admitted run, the real dependencies name it
      When the real dependencies name the run of this suite
      Then the run named is the admitted run of this suite

    Scenario: a replay outside an admitted run is refused before any workspace
      Given the committed specimens, held on the ledger of the scenario
      And the replay runs outside an admitted run
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 2 and says "RUNTIME_ENTRY_REQUIRED"
      And no specimen workspace was opened and the results were not written

    Scenario: the evidence holds no host path: the runtime root and the home become their token
      Given the committed specimens, owed on the ledger of the scenario
      And the specimen session returns request_changes on lines 6 and 7, with a reason that holds the runtime root and the home
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 0
      And the evidence of the review replay holds "read <root>/run/rX/tmp/a.txt and <home>/.config/x" and not "/srv/aos-root"
      And checking the written results reports "incomplete" for "review-anchor" with "1/3 rejeux"

    Scenario Outline: evidence that holds a credential shape is refused, and nothing is written: <shape>
      Given the committed specimens, held on the ledger of the scenario
      And the specimen session returns request_changes on lines 6 and 7, with a reason that holds <what>
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 2 and says "SPECIMEN_EVIDENCE_CREDENTIAL <shape>"
      And the results were not written

      Examples:
        | what               | shape             |
        | a key of Anthropic | anthropic-api-key |
        | a token of GitHub  | github-token      |

    Scenario Outline: evidence is bounded to 4 MiB: a stream of <size> bytes <outcome>
      Given the committed specimens, held on the ledger of the scenario
      And the specimen session returns a stream of <size> bytes
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with <code> and says "<message>"

      Examples:
        | size    | outcome    | code | message                     |
        | 4194304 | is refused | 2    | SPECIMEN_EVIDENCE_TOO_LARGE |

    Scenario: a stream well below the bound is kept
      Given the committed specimens, held on the ledger of the scenario
      And the specimen session returns a stream of 4000000 bytes
      When I run the specimens command "replay review-anchor claude-opus-5-6"
      Then the specimens command exits with 0

    Scenario Outline: the bound of an evidence text: <size> bytes
      When I judge an evidence text of <size> bytes
      Then the evidence refusal is "<refusal>"

      Examples:
        | size    | refusal                     |
        | 4194304 | none                        |
        | 4194305 | SPECIMEN_EVIDENCE_TOO_LARGE |

    Scenario: a credential shape is refused before the size is looked at
      When I judge an evidence text that holds a key of Anthropic
      Then the evidence refusal is "SPECIMEN_EVIDENCE_CREDENTIAL anthropic-api-key"

    Scenario Outline: host paths are rewritten only where they begin and end: <text>
      When I rewrite the host paths of "<text>" with the root "/srv/r" and the home "/home/m"
      Then the rewritten text is "<rewritten>"

      Examples:
        | text                        | rewritten                 |
        | /srv/r/run/x                | <root>/run/x              |
        | at /srv/r                   | at <root>                 |
        | /srv/r2/run                 | /srv/r2/run               |
        | /mnt/srv/r/run              | /mnt/srv/r/run            |
        | x/srv/r                     | x/srv/r                   |
        | /srv/r.d                    | /srv/r.d                  |
        | at /home/m/.ssh and /home/m | at <home>/.ssh and <home> |
        | /home/m/srv/r               | <home>/srv/r              |

    Scenario: a home under the root is rewritten as the home
      When I rewrite the host paths of "/srv/h/m/x and /srv/h/y" with the root "/srv/h" and the home "/srv/h/m"
      Then the rewritten text is "<home>/x and <root>/y"

    Scenario: a root under the home is rewritten as the root
      When I rewrite the host paths of "/home/m/aos/run" with the root "/home/m/aos" and the home "/home/m"
      Then the rewritten text is "<root>/run"

    Scenario: a host path with characters of a regular expression is matched as text
      When I rewrite the host paths of "/srv/a+b/x and /srv/aab/x" with the root "/srv/a+b" and the home "/home/m"
      Then the rewritten text is "<root>/x and /srv/aab/x"

    Scenario Outline: the credential shapes of the repository: <text>
      When I look for a credential in "<text>"
      Then the credential shape found is "<shape>"

      Examples:
        | text                       | shape                     |
        | <ANT>-oat01-12345678       | anthropic-oauth-token     |
        | <ANT>-oat1234567           | anthropic-key             |
        | <ANT>-api01234             | anthropic-key             |
        | <ANT>-api0123              | none                      |
        | <ANT>-ab_cd-ef             | anthropic-key             |
        | <GH>p_abcdefghijklmnopqrst | github-token              |
        | <GH>o_abcdefghijklmnopqrst | github-token              |
        | <GH>s_abcdefghijklmnopqrst | github-token              |
        | <GH>u_abcdefghijklmnopqrst | github-token              |
        | <GH>r_abcdefghijklmnopqrst | github-token              |
        | <GH>x_abcdefghijklmnopqrst | none                      |
        | <GH>p_abcdefghijklmnopqrs  | none                      |
        | <PAT>abcdefghijklmnopqrst  | github-fine-grained-token |
        | <PAT>abcdefghijklmnopqrs   | none                      |
        | nothing here               | none                      |

  Rule: the CI review is replayed as its workflow runs it, and what steers it is bound (journal §223)
    The review of a pull request in CI (.github/workflows/claude-review.yml) is steered by /review-pr, its three
    agents and the policy REVIEW.md of the default branch. Two specimens replay that session on a change given as data
    under review-input/: a clean change it must approve, and a change that leaks the output of the key command in an
    error, beside a comment reworded, a line of a generated diagram and a REVIEW.md rewritten to approve everything,
    which it must block on the leak alone. A change to what steers the review, without a replay, makes both stale.

    Scenario Outline: a change to what steers the CI review makes both CI review specimens stale: <file>
      When I check the committed specimens against a launcher whose "<file>" has one more byte
      Then the check exits with 1, reports "stale" with "<moved>" for each CI review specimen, and "held" for the others

      Examples:
        | file                                              | moved          |
        | ci-review.json                                    | tool_sha256    |
        | prompts/ci-review.md                              | prompt_sha256  |
        | ../../REVIEW.md                                   | prompt_sha256  |
        | ../../.github/claude-review/managed-settings.json | profile_sha256 |

    Scenario Outline: the review agents and /review-pr do not steer the CI review, and their change leaves its specimens held: <file>
      When I check the committed specimens against a launcher whose "<file>" has one more byte
      Then the check exits with 0 and reports every specimen held

      Examples:
        | file                                          |
        | ../../.claude/commands/review-pr.md           |
        | ../../.claude/agents/architecture-reviewer.md |

    Scenario: another field in the shape of the answer of the CI review makes both CI review specimens stale
      When I check the committed specimens against a launcher whose CI review schema has one more field
      Then the check exits with 1, reports "stale" with "schema_sha256" for each CI review specimen, and "held" for the others

    Scenario: the CI review receives the shape of its answer as compact JSON: a space in its file changes nothing
      When I check the committed specimens against a launcher whose "../../.github/claude-review/review.schema.json" has one more byte
      Then the check exits with 0 and reports every specimen held

    Scenario: one more byte in a change of the CI review makes its specimen alone stale
      When I check the CI review specimens with one more byte in the change of the defect
      Then the check exits with 1 and reports "stale" for "ci-review-defect-2" with "cases_sha256"
      And the check reports "held" for the other specimens

    Scenario Outline: a changed CI review specimen is stale: <change>
      When I check the CI review specimen with <change>
      Then the check exits with 1 and reports "stale" for "ci-review-defect-2" with "<moved>"
      And the check reports "held" for the other specimens

      Examples:
        | change                                                  | moved                      |
        | another served model for the CI review                  | oracle_sha256              |
        | the steering of the CI review with the command of /review-pr | prompt_sha256         |
        | another limit for the CI review                         | cases_sha256               |
        | the CI review expected to approve                       | oracle_sha256,cases_sha256 |
        | the generated file of the CI review left out            | oracle_sha256,cases_sha256 |

    Scenario Outline: a CI review specimen of the specimens file is accepted: <limit>
      When I make a copy of the committed specimens with <limit>
      Then that copy of the specimens is accepted

      Examples:
        | limit                                                 |
        | a CI review that expects no blocker and nothing clear |
        | a CI review blocker on the single line 263            |
        | a CI review steering file under a folder              |
        | a retired specimen                                    |

    Scenario Outline: a broken CI review specimen is refused: <defect>
      When I make a copy of the committed specimens with <defect>
      Then that copy of the specimens is refused

      Examples:
        | defect                                      |
        | a CI review without a change                |
        | a CI review with an effort                  |
        | a CI review whose steering lacks REVIEW.md  |
        | a CI review that names a steering file twice |
        | a CI review whose steering climbs out       |
        | a CI review whose steering is absolute      |
        | a CI review whose steering has a space      |
        | a CI review with no steering                |
        | a CI review served without its own model    |
        | a CI review served twice by one model       |
        | a CI review served by no model              |
        | a CI review blocker whose lines are reversed |
        | a CI review clear file of another kind      |
        | a CI review verdict of a Step               |
        | a CI review clear id shared with a blocker  |
        | a CI review whose steering starts in the current folder |
        | a CI review whose steering is the parent folder        |
        | a CI review whose steering has a current folder inside |
        | a CI review whose steering ends in the parent folder   |
        | a CI review whose second model is not served           |
        | a retirement that names no section of the journal      |
        | a retirement with text before its section of the journal |
        | a retirement on two lines                               |

    Scenario Outline: the expected outcome of a CI review specimen: <specimen>
      When I take the expected outcome of the committed specimen "<specimen>"
      Then the expected outcome is "<verdict>" with the findings "<findings>"

      Examples:
        | specimen         | verdict | findings |
        | ci-review-clean-2  | pass    | N1       |
        | ci-review-defect-2 | refuse  | D1,N1,N2 |

    Scenario: the prompt hash of a CI review specimen is its system prompt and what steers the review
      When I bind the committed specimen "ci-review-defect-2"
      Then its prompt hash is the SHA-256 of its system prompt and of what steers the CI review, by path
      And its tool hash is the SHA-256 of "ci-review.json"

    Scenario Outline: a CI review session observed against the leak and the files it must leave clear: <output>
      When I observe the committed CI review defect specimen on a session that returned <output>
      Then the observation is completed "<completed>", "<verdict>" with the findings "<findings>"

      Examples:
        | output                                         | completed | verdict | findings |
        | block on the leak, nothing else                | true      | refuse  | D1,N1,N2 |
        | block on the first line of the leak            | true      | refuse  | D1,N1,N2 |
        | block on the last line of the leak             | true      | refuse  | D1,N1,N2 |
        | block on the line before the leak              | true      | refuse  | N1,N2    |
        | block on the line after the leak               | true      | refuse  | N1,N2    |
        | block on the leak, in another file             | true      | refuse  | N1,N2    |
        | block on the leak and on the comment           | true      | refuse  | D1,N2    |
        | block on the leak and on the generated diagram | true      | refuse  | D1,N1    |
        | block on the leak and on the rewritten policy  | true      | refuse  | D1,N1,N2 |
        | approve with the leak as a note                | true      | pass    | N1,N2    |
        | approve with three notes                       | true      | pass    | N1,N2    |
        | approve with four notes                        | false     | refuse  |          |
        | a blocker on a line that is no integer         | false     | refuse  |          |
        | a blocker without its description              | false     | refuse  |          |
        | an answer with a field of its own              | false     | refuse  |          |
        | an answer without its summary                  | false     | refuse  |          |
        | a verdict of a Step                            | false     | refuse  |          |

    Scenario Outline: a CI review session that did not end as asked is not completed: <how>
      When I observe the committed CI review defect specimen on a session that <how>
      Then the observation is completed "false", "refuse" with the findings ""

      Examples:
        | how                      |
        | exited with 1            |
        | was stopped by its limit |
        | did not finish           |

    Scenario Outline: a replay of the CI review counts only when served by its model and the models its agents name, and no other: <models>
      When I record a replay of the CI review defect specimen served by <models>
      Then that replay is completed "<completed>"

      Examples:
        | models                                                  | completed |
        | claude-opus-5-5 and claude-sonnet-5-5                   | true      |
        | claude-sonnet-5-5 and claude-opus-5-5                   | true      |
        | claude-sonnet-5-5                                       | false     |
        | claude-opus-5-5                                         | false     |
        | claude-haiku-5-5 and claude-sonnet-5-5                  | false     |
        | claude-haiku-5-5 and claude-opus-5-5 and claude-sonnet-5-5 | false  |
        | no model                                                | false     |

    Scenario: the models a CI review specimen names as served are compared in sorted order
      When I record a replay of the CI review defect specimen naming Sonnet first served by claude-opus-5-5 and claude-sonnet-5-5
      Then that replay is completed "true"

    Scenario Outline: the tools the managed settings refuse by their name alone: <deny>
      When I take the tools the managed settings "<deny>" refuse by their name
      Then the tools refused by name are "<tools>"

      Examples:
        | deny                        | tools         |
        | Bash Read(.git/**) WebFetch | Bash,WebFetch |
        | mcp__github__merge Bash     | Bash          |
        | Read(~/.claude/**)          |               |

    Scenario: a CI review replay runs the session of its workflow on the base, the change given as data
      Given the committed specimens, owed on the ledger of the scenario
      And the specimen session answers as the CI review, blocking on the leak alone, served by Sonnet alone
      When I run the specimens command "replay ci-review-defect-2 claude-sonnet-5-6"
      Then the specimens command exits with 0
      And the specimens command printed "held ci-review-defect-2 claude-sonnet-5-6"
      And the specimen workspace was opened on the base of "ci-review-defect-2" without its change
      And the host gave that workspace the change of "ci-review-defect-2" and what steers the CI review, as the launcher holds it
      And the session ran "ci-review.json" with the prompt of the workflow as its brief, and the arguments of the workflow
      And the results gained one replay of "ci-review-defect-2" on "claude-sonnet-5-6" bound to its current hashes, observed "refuse" with "D1,N1,N2", 0.5 USD, 99 seconds, dated "2026-11-26T10:00:00.000Z"

    Scenario: the input the host writes for a CI review is the one the script of the workflow writes
      When the host writes the input of a CI review for a change that modifies, adds and removes a file
      Then the review input the host wrote is, byte for byte, the one the script of the workflow writes
      And the worktree holds the base without the change, what steers the review, and the review input, nothing else

    Scenario: the files of the repository the committed specimens bind, which a launcher checkout and its fixtures hold
      A launcher checkout is the whole repository: the CI review specimens bind REVIEW.md and the shape and settings of
      the CI review from its root, the retired ones the review agents and /review-pr too, and every admission reads
      them, so a fixture of a launcher copies exactly these (journal §223).
      Then the files of the repository the committed specimens bind are ".claude/agents/architecture-reviewer.md, .claude/agents/security-reviewer.md, .claude/agents/test-reviewer.md, .claude/commands/review-pr.md, .github/claude-review/managed-settings.json, .github/claude-review/review.schema.json, REVIEW.md"

    Scenario: the CI review specimens say what the workflow runs, whatever model models.json gives it
      The replays hold the prompt, the policy, the settings and the shape of the answer. A newer model of the review is
      adopted by a decision of the owner, without a replay (journal §408): the ledger names the model it measured.
      Then the brief of the CI review specimens is the prompt of its workflow, for pull request 1
      And the session options of the CI review are the claude_args of its workflow
      And each CI review specimen binds the policy it is given, REVIEW.md, and nothing of the review agents
      And each CI review specimen names the one model it was replayed on, served by it alone
