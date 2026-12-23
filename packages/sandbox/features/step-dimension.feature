Feature: the reviews of a Step by dimension, each with its rubric, and a correctness finding given with its scenario
  O.3d (docs/design/orchestration-fable-5-2.md, §13 and §14): `step.json` names the dimension of each review,
  correctness, security or conformity. The host reads the rubric of each dimension from the launcher before any
  session, hashes it with the launcher, and appends it to the brief of that review only. A finding of a level the rubric
  does not name is refused; a correctness finding carries the scenario that fails, which the host finds in the
  worktree and replays alone under the `checker` profile with the runner the Step names, refusing one that passes or
  cannot be run to its end. The record keeps, for each review, its dimension, its count of findings by level and of
  cited scenarios, and no text of a session.

  Rule: each review receives the rubric of its dimension, and the record keeps the counts of each dimension

    Scenario: a security review and a conformity review, each with its rubric, beside a review without dimension
      Given a step folder
      And the step folder holds a step.json with a Claude build, the reviews by dimension "secure=security conform=conformity whole=none", the checks "none" and the replay "none"
      And the build session writes the fixture "session.jsonl"
      And the worktree of the step holds the file "src/a.ts":
        """
        export const a = 1;
        """
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"accept","findings":[{"level":"proposal","file":"src/a.ts","line":1,"quote":"export","reason":"r"}],"not_checked":[],"criteria":[],"claims":[]}
        """
      And the review session 2 gives the structured verdict:
        """
        {"verdict":"accept","findings":[],"not_checked":[],"criteria":[],"claims":[]}
        """
      And the review session 3 gives the structured verdict:
        """
        {"verdict":"accept","findings":[],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the brief of the session 2 is the brief of the reviews, then the rubric "security"
      And the brief of the session 3 is the brief of the reviews, then the rubric "conformity"
      And the session 4 got exactly the brief:
        """
        Build the thing.
        """
      And the step file "review.secure.brief.md" is the brief of the session 2
      And the step file "review.conform.brief.md" is the brief of the session 3
      And the step folder has no file "review.whole.brief.md"
      And the step folder has no file "review.secure.replay.json"
      And the step folder has no file "review.conform.replay.json"
      And the step folder has no file "review.whole.replay.json"
      And the step summary lists outcome "passed" and the session "reviews.secure" includes:
        """
        {"dimension":"security","findings":1}
        """
      And the step summary gives the review "whole" no dimension
      And the published record of the step "demo" has the reviews:
        """
        [{"name":"secure","dimension":"security","verdict":"accept","findings":1,"levels":{"correctness":0,"rule":0,"contradiction":0,"proposal":1},"scenarios":0},{"name":"conform","dimension":"conformity","verdict":"accept","findings":0,"levels":{"correctness":0,"rule":0,"contradiction":0,"proposal":0},"scenarios":0},{"name":"whole","verdict":"accept","findings":0}]
        """
      And the published record of the step "demo" hashes the launcher files "rubrics/conformity.json rubrics/security.json"
      And the published record is accepted by the schema

    Scenario: a correctness review gives a defect with its scenario, which the host replays and finds red
      Given a step folder
      And the step folder holds a step.json with a subscription build, the reviews by dimension "defects=correctness", the checks "types" and the replay "cap=1"
      And the worktree of the step holds the file "features/a.feature":
        """
        Feature: a

          Scenario: a is two
            Then a is 2
        """
      And the check 2 ends with the exit code 1
      And the check 2 prints "1 scenario (1 failed)"
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"r","scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the checks started were "npm run types, npx cucumber-js --profile replay features/a.feature:3"
      And the check 2 was started with the argv "npx cucumber-js --profile replay features/a.feature:3" and the limit 60
      And the brief of the session 1 is the brief of the reviews, then the rubric "correctness"
      And the step file "review.defects.replay.json" is:
        """
        [
          {
            "finding": 1,
            "command": [
              "npx",
              "cucumber-js",
              "--profile",
              "replay",
              "features/a.feature:3"
            ],
            "exitCode": 1,
            "stopped": false,
            "cut": false,
            "output": "1 scenario (1 failed)"
          }
        ]
        """
      And the published record of the step "demo" has the reviews:
        """
        [{"name":"defects","dimension":"correctness","verdict":"request_changes","findings":1,"levels":{"correctness":1,"rule":0,"contradiction":0,"proposal":0},"scenarios":1}]
        """
      And the published record of the step "demo" hashes the launcher files "rubrics/correctness.json"
      And the published record is accepted by the schema

    Scenario: a replay runner alone binds the profile of the checks to the launcher
      Given a step folder
      And the step folder holds a step.json with a subscription build, the reviews by dimension "defects=correctness", the checks "none" and the replay "cap=1"
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"accept","findings":[],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And no check was started
      And the published record of the step "demo" hashes the launcher file "profiles/checker.json"

  Rule: the host refuses, by name, a finding without its scenario, a scenario it cannot find, name or run, one that does not fail, and a level outside the rubric

    Scenario Outline: a correctness finding <case> makes the verdict invalid
      Given a step folder
      And the step folder holds a step.json with a subscription build, the reviews by dimension "defects=correctness", the checks "none" and the replay "<replay>"
      And the worktree of the step holds the file "features/a.feature":
        """
        Feature: a

          Scenario: a is two
            Then a is 2
        """
      And the worktree of the step cannot name the file "features/hidden.feature"
      And the worktree of the step holds the file "features/hidden.feature":
        """
        Feature: hidden

          Scenario: a is two
            Then a is 2
        """
      And the check 1 <replayed>
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"r"<scenario>}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the step file "review.defects.verdict.json" is:
        """
        {
          "invalid": "<reason>"
        }
        """
      And the checks started were "<started>"
      And the published record of the step "demo" has the reviews:
        """
        [{"name":"defects","dimension":"correctness","verdict":"invalid","findings":0}]
        """
      And the published record is accepted by the schema

      Examples:
        | case                                  | replay | replayed                     | scenario                                                                                | started                                                   | reason                                                            |
        | without its scenario                  | cap=1  | ends with the exit code 1    |                                                                                         |                                                           | constat 1 : REVIEW_SCENARIO_REQUIRED                              |
        | citing a feature that is not there    | cap=1  | ends with the exit code 1    | ,"scenario":{"file":"features/b.feature","line":3,"step":"Then a is 2"}                 |                                                           | constat 1 : REVIEW_SCENARIO_NOT_FOUND (fichier absent)            |
        | citing a step the scenario lacks      | cap=1  | ends with the exit code 1    | ,"scenario":{"file":"features/a.feature","line":3,"step":"Then a is 3"}                 |                                                           | constat 1 : REVIEW_SCENARIO_NOT_FOUND (étape absente du scénario) |
        | citing a file the disk cannot name    | cap=1  | ends with the exit code 1    | ,"scenario":{"file":"features/hidden.feature","line":3,"step":"Then a is 2"}            |                                                           | constat 1 : REVIEW_SCENARIO_NOT_FOUND (chemin non localisé)       |
        | citing a path that injects an option  | cap=1  | ends with the exit code 1    | ,"scenario":{"file":"features/a.feature --tags @x","line":3,"step":"Then a is 2"}       |                                                           | constat 1 : REVIEW_SCENARIO_UNSAFE                                |
        | citing a path that injects a line     | cap=1  | ends with the exit code 1    | ,"scenario":{"file":"features/a.feature:9","line":3,"step":"Then a is 2"}               |                                                           | constat 1 : REVIEW_SCENARIO_UNSAFE                                |
        | citing a scenario that passes         | cap=1  | ends with the exit code 0    | ,"scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}                 | npx cucumber-js --profile replay features/a.feature:3     | constat 1 : REVIEW_SCENARIO_PASSED                                |
        | citing a scenario stopped by its limit | cap=1 | is stopped by its limit      | ,"scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}                 | npx cucumber-js --profile replay features/a.feature:3     | constat 1 : REVIEW_SCENARIO_NOT_RUN                               |
        | citing a scenario ended by a signal   | cap=1  | ends on a signal, with no exit code | ,"scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}          | npx cucumber-js --profile replay features/a.feature:3     | constat 1 : REVIEW_SCENARIO_NOT_RUN                               |
        | when the Step names no replay runner  | none   | ends with the exit code 1    | ,"scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}                 |                                                           | constat 1 : REVIEW_SCENARIO_NOT_RUN (aucun lanceur)               |

    Scenario: a line that is not a whole number never reaches a process: the verdict schema refuses it
      Given a step folder
      And the step folder holds a step.json with a subscription build, the reviews by dimension "defects=correctness", the checks "none" and the replay "cap=1"
      And the worktree of the step holds the file "features/a.feature":
        """
        Feature: a

          Scenario: a is two
            Then a is 2
        """
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"r","scenario":{"file":"features/a.feature","line":"3 --tags @x","step":"Then a is 2"}}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And no check was started
      And the step file "review.defects.verdict.json" contains "findings.0.scenario.line"

    Scenario: more cited scenarios than the replays of a review are all kept, and the record counts those not replayed
      Given a step folder
      And the step folder holds a step.json with a subscription build, the reviews by dimension "defects=correctness", the checks "none" and the replay "cap=1"
      And the worktree of the step holds the file "features/a.feature":
        """
        Feature: a

          Scenario: a is two
            Then a is 2
        """
      And the check 1 ends with the exit code 1
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"r","scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}},{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"s","scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the checks started were "npx cucumber-js --profile replay features/a.feature:3"
      And the published record of the step "demo" has the reviews:
        """
        [{"name":"defects","dimension":"correctness","verdict":"request_changes","findings":2,"levels":{"correctness":2,"rule":0,"contradiction":0,"proposal":0},"scenarios":1,"unplayed":1}]
        """
      And the published record is accepted by the schema
      And the published report shows the scenario "features/a.feature:3" replayed once and left once

    Scenario: the replays of two reviews run one at a time, and the first that passes invalidates its verdict
      Given a step folder
      And the step folder holds a step.json with a subscription build, the reviews by dimension "one=correctness two=security", the checks "none" and the replay "cap=2"
      And the worktree of the step holds the file "features/a.feature":
        """
        Feature: a

          Scenario: a is two
            Then a is 2
        """
      And the check 1 ends with the exit code 1
      And the check 2 ends with the exit code 1
      And the check 3 ends with the exit code 0
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"r","scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}}],"not_checked":[],"criteria":[],"claims":[]}
        """
      And the review session 2 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"r","scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}},{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"s","scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And at most 1 checks ran at the same time
      And the published record of the step "demo" lists 2 reviews, of which "invalid" is the verdict of 1

    Scenario: a conformity review that gives a correctness finding is refused: its rubric does not name that level
      Given a step folder
      And the step folder holds a step.json with a Claude build, the reviews by dimension "conform=conformity", the checks "none" and the replay "none"
      And the build session writes the fixture "session.jsonl"
      And the worktree of the step holds the file "features/a.feature":
        """
        Feature: a

          Scenario: a is two
            Then a is 2
        """
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"r","scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the step file "review.conform.verdict.json" is:
        """
        {
          "invalid": "constat 1 : REVIEW_LEVEL_OUT_OF_DIMENSION (correctness)"
        }
        """

  Rule: a rubric that its schema refuses refuses the Step before any session

    Scenario Outline: the rubric <file> of the launcher <defect>
      Given a step folder
      And the step folder holds a step.json with a Claude build, the reviews by dimension "<reviews>", the checks "none" and the replay "none"
      And the launcher file "<file>" of the step is replaced by:
        """
        <text>
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: STEP_RUBRIC_INVALID: <file>"
      And no session was started

      Examples:
        | file                   | defect                          | reviews                           | text                                                                                                 |
        | rubrics/security.json  | is not JSON                     | secure=security                   | {"dimension":                                                                                        |
        | rubrics/conformity.json | names another dimension        | secure=security conform=conformity | {"dimension":"security","title":"t","purpose":"p","questions":["q"],"levels":["rule"],"out_of_scope":[]} |
        | rubrics/security.json  | has no question                 | secure=security                   | {"dimension":"security","title":"t","purpose":"p","questions":[],"levels":["rule"],"out_of_scope":[]}    |

    Scenario: a review without dimension reads no rubric: a broken rubric of the launcher does not concern it
      Given a step folder
      And the step folder holds a step.json with a Claude build, the reviews by dimension "whole=general", the checks "none" and the replay "none"
      And the launcher file "rubrics/security.json" of the step is replaced by:
        """
        {"dimension":
        """
      And the build session writes the fixture "session.jsonl"
      And the review session writes the fixture "review-sonnet.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the published record of the step "demo" has the reviews:
        """
        [{"name":"whole","dimension":"general","verdict":"accept","findings":0,"levels":{"correctness":0,"rule":0,"contradiction":0,"proposal":0},"scenarios":0}]
        """
