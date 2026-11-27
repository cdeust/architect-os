Feature: the reviews of a Step by dimension, each with its rubric, and a correctness finding given with its scenario
  O.3d (docs/design/orchestration-fable-5-2.md, §13 and §14): `step.json` names the dimension of each review,
  correctness, security or conformity. The host reads the rubric of each dimension from the launcher before any
  session, hashes it with the launcher, and appends it to the brief of that review only. A finding of a level the rubric
  does not name is refused; a correctness finding carries the scenario that fails, which the host finds in the
  worktree, and which no check that passed has run. The record keeps, for each review, its dimension, its count of
  findings by level and of cited scenarios, and no text of a session.

  Rule: each review receives the rubric of its dimension, and the record keeps the counts of each dimension

    Scenario: a security review and a conformity review, each with its rubric, beside a review without dimension
      Given a step folder
      And the step folder holds a step.json with a Claude build, the reviews by dimension "secure=security conform=conformity whole=none" and the checks running "none"
      And the build session writes the fixture "session.jsonl"
      And the worktree of the step holds the file "src/a.ts":
        """
        export const a = 1;
        """
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"accept","findings":[{"level":"proposal","file":"src/a.ts","line":1,"quote":"export","reason":"r"}],"not_checked":[],"criteria":[]}
        """
      And the review session 2 gives the structured verdict:
        """
        {"verdict":"accept","findings":[],"not_checked":[],"criteria":[]}
        """
      And the review session 3 gives the structured verdict:
        """
        {"verdict":"accept","findings":[],"not_checked":[],"criteria":[]}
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

    Scenario: a correctness review of a subscription build gives a defect with the scenario that fails
      Given a step folder
      And the step folder holds a step.json with a subscription build, the reviews by dimension "defects=correctness" and the checks running "types=src"
      And the worktree of the step holds the file "src/a.ts":
        """
        export const a = 1;
        """
      And the worktree of the step holds the file "features/a.feature":
        """
        Feature: a

          Scenario: a is two
            Then a is 2
        """
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"src/a.ts","line":1,"quote":"a = 1","reason":"a must be 2","scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}}],"not_checked":[],"criteria":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the brief of the session 1 is the brief of the reviews, then the rubric "correctness"
      And the published record of the step "demo" has the reviews:
        """
        [{"name":"defects","dimension":"correctness","verdict":"request_changes","findings":1,"levels":{"correctness":1,"rule":0,"contradiction":0,"proposal":0},"scenarios":1}]
        """
      And the published record of the step "demo" hashes the launcher files "rubrics/correctness.json"
      And the published record is accepted by the schema

  Rule: the host refuses, by name, a finding without its scenario, a scenario it cannot find or that a check passed, and a level outside the rubric

    Scenario Outline: a correctness finding <case> makes the verdict invalid
      Given a step folder
      And the step folder holds a step.json with a subscription build, the reviews by dimension "defects=correctness" and the checks running "<checks>"
      And the worktree of the step holds the file "features/a.feature":
        """
        Feature: a

          Scenario: a is two
            Then a is 2
        """
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"r"<scenario>}],"not_checked":[],"criteria":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the step file "review.defects.verdict.json" is:
        """
        {
          "invalid": "<reason>"
        }
        """
      And the published record of the step "demo" has the reviews:
        """
        [{"name":"defects","dimension":"correctness","verdict":"invalid","findings":0}]
        """
      And the published record is accepted by the schema

      Examples:
        | case                                  | checks                     | scenario                                                                  | reason                                                                  |
        | without its scenario                  | none                       |                                                                           | constat 1 : REVIEW_SCENARIO_REQUIRED                                    |
        | citing a feature that is not there    | none                       | ,"scenario":{"file":"features/b.feature","line":3,"step":"Then a is 2"}   | constat 1 : REVIEW_SCENARIO_NOT_FOUND (fichier absent)                  |
        | citing a step the scenario lacks      | none                       | ,"scenario":{"file":"features/a.feature","line":3,"step":"Then a is 3"}   | constat 1 : REVIEW_SCENARIO_NOT_FOUND (étape absente du scénario)       |
        | citing a scenario a check ran by file | types=features/a.feature   | ,"scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}   | constat 1 : REVIEW_SCENARIO_PASSED (types)                              |
        | citing a scenario a check ran by folder | lint types=features      | ,"scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}   | constat 1 : REVIEW_SCENARIO_PASSED (types)                              |
        | citing a scenario the whole tree ran  | types=.                    | ,"scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}   | constat 1 : REVIEW_SCENARIO_PASSED (types)                              |

    Scenario Outline: a check that ran <case> does not refuse the cited scenario
      Given a step folder
      And the step folder holds a step.json with a subscription build, the reviews by dimension "defects=correctness" and the checks running "<checks>"
      And the worktree of the step holds the file "features/a.feature":
        """
        Feature: a

          Scenario: a is two
            Then a is 2
        """
      And the worktree of the step holds the file "features/ab.feature":
        """
        Feature: ab
        """
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"r","scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}}],"not_checked":[],"criteria":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the published record of the step "demo" has the reviews:
        """
        [{"name":"defects","dimension":"correctness","verdict":"request_changes","findings":1,"levels":{"correctness":1,"rule":0,"contradiction":0,"proposal":0},"scenarios":1}]
        """

      Examples:
        | case                                   | checks                  |
        | another file                           | types=features/ab.feature |
        | a folder whose name is a prefix only   | types=feat              |
        | a path that is not in the worktree     | types=missing           |
        | without declaring what it runs         | types                   |

    Scenario: a conformity review that gives a correctness finding is refused: its rubric does not name that level
      Given a step folder
      And the step folder holds a step.json with a Claude build, the reviews by dimension "conform=conformity" and the checks running "none"
      And the build session writes the fixture "session.jsonl"
      And the worktree of the step holds the file "features/a.feature":
        """
        Feature: a

          Scenario: a is two
            Then a is 2
        """
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"request_changes","findings":[{"level":"correctness","file":"features/a.feature","line":4,"quote":"a is 2","reason":"r","scenario":{"file":"features/a.feature","line":3,"step":"Then a is 2"}}],"not_checked":[],"criteria":[]}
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
      And the step folder holds a step.json with a Claude build, the reviews by dimension "<reviews>" and the checks running "none"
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
      And the step folder holds a step.json with a Claude build, the reviews by dimension "whole=general" and the checks running "none"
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
