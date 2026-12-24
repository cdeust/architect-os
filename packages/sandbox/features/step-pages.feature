Feature: work larger than one session is split into as many sessions as it needs, and nothing is dropped
  The output of a session has a format: 40 facts, 16 inputs. That is the size of a page, never the size of an answer
  (journal, §427). When a page is full the host starts another session, gives it what the earlier ones said, and merges.
  What ends the series is a count the host holds: the inputs still missing, or the time the operator gave the scout.

  Rule: a scout answers with as many pages as its facts need, within the time of its step file

    Scenario: a thousand facts are all verified and all reach the build, in twenty-six sessions
      Given a step folder
      And the step folder holds a step.json with a build and the scouts "files=claude-haiku-5-5"
      And the step folder holds the questions of the scouts "files"
      And the worktree of the step holds the file "src/long.ts" of 1000 lines
      And the scout gives 1000 facts of "src/long.ts", a page at a time, in 1 second a session
      And the build session writes the fixture "session.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the scout played 26 sessions, each with the time that was left of 300 seconds
      And the first session of the scout got its question alone, and each later one the places of the facts before it
      And the step file "scout.files.facts.json" holds 1000 verified facts in the order of the lines
      And the build brief holds the 1000 facts, and no word of a missing one
      And the step summary says of the scout "files" 1000 verified facts, complete, and the cost of its 26 sessions
      And the published record has 26 scout sessions named "files"
      And the step file "scout.files.measure.json" holds the measures of 26 sessions
      And the raw streams of the scout "files" are the 26 of its sessions

    Scenario: a full page at the end of the time is the last one: its facts are kept, and the build is told that some may be missing
      Given a step folder
      And the step folder holds a step.json with a build and the scouts "files=claude-haiku-5-5"
      And the step folder holds the questions of the scouts "files"
      And the worktree of the step holds the file "src/long.ts" of 1000 lines
      And the scout gives 1000 facts of "src/long.ts", a page at a time, in 150 seconds a session
      And the build session writes the fixture "session.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the scout played 2 sessions, each with the time that was left of 300 seconds
      And the step file "scout.files.facts.json" holds 80 verified facts in the order of the lines
      And the facts of the scout "files" are incomplete: "la limite de l’éclaireur est atteinte"
      And the build brief says that facts may be missing from the scouts "files"

    Scenario Outline: a full page that adds no verified fact is the last one, whatever the session wrote: <case>
      Given a step folder
      And the step folder holds a step.json with a build and the scouts "files=claude-haiku-5-5"
      And the step folder holds the questions of the scouts "files"
      And the worktree of the step holds the file "src/long.ts" of 1000 lines
      And each session of the scout answers with <page>
      And the build session writes the fixture "session.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the scout played <sessions> sessions, each with the time that was left of 300 seconds
      And the step file "scout.files.facts.json" holds <verified> verified facts in the order of the lines
      And the facts of the scout "files" are incomplete: "une page pleine n’a ajouté aucun fait vérifié"

      Examples:
        | case                                    | page                                              | sessions | verified |
        | the same forty facts again              | the lines 1 to 40 of "src/long.ts"                | 2        | 40       |
        | forty quotations that are not there     | 40 random quotations of "src/long.ts"             | 1        | 0        |
        | ten other things it did not find        | no fact and 10 random sentences in open           | 1        | 0        |

    Scenario: ten things not found with one new fact are a full page too: the next session has room for the others
      Given a step folder
      And the step folder holds a step.json with a build and the scouts "files=claude-haiku-5-5"
      And the step folder holds the questions of the scouts "files"
      And the worktree of the step holds the file "src/long.ts" of 1000 lines
      And the scout session 1 answers with the lines 1 to 1 of "src/long.ts" and 10 random sentences in open
      And the scout session 2 answers with the lines 2 to 3 of "src/long.ts"
      And the build session writes the fixture "session.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the scout played 2 sessions, each with the time that was left of 300 seconds
      And the step file "scout.files.facts.json" holds 3 verified facts in the order of the lines
      And the build brief holds the 3 facts, and no word of a missing one

    Scenario: a later session that does not complete leaves the facts of the earlier ones, and the build is told
      Given a step folder
      And the step folder holds a step.json with a build and the scouts "files=claude-haiku-5-5 other=claude-haiku-5-5"
      And the step folder holds the questions of the scouts "files other"
      And the worktree of the step holds the file "src/long.ts" of 1000 lines
      And the scout session 1 answers with the lines 1 to 40 of "src/long.ts"
      And the scout session 2 answers with the lines 1 to 2 of "src/long.ts"
      And the scout session 3 exits with 1
      And the build session writes the fixture "session.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the step file "scout.files.facts.json" holds 40 verified facts in the order of the lines
      And the facts of the scout "files" are incomplete: "la session n’a pas abouti"
      And the build brief says that facts may be missing from the scouts "files"
      And the step summary says that the scout "files" did not complete and ended with the exit code 1

  Rule: the host asks for the inputs the step wants, sixteen at a time, until none is missing

    Scenario Outline: the host asks for <count> inputs in <sessions> sessions and plays them all
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types", <count> fresh inputs on and the reviews "a=claude-opus-5-5"
      And the worktree of the step holds the files "src/a.ts"
      And each fresh session invents all the inputs the host asks it for on "src/a.ts"
      And the build session writes the fixture "session.jsonl"
      And the review session writes the fixture "structured.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the fresh sessions were asked for "<asked>" inputs, each later one after the inputs of those before it
      And the host played <count> fresh inputs, named "fresh-1" to "fresh-<count>"
      And the published record has <sessions> fresh sessions
      And the step file "fresh.brief.md" is the brief of the first fresh session
      And the step summary says that the fresh sessions completed, the last with the exit code 0

      Examples:
        | count | sessions | asked                                                                                                     |
        | 16    | 1        | 16                                                                                                        |
        | 17    | 2        | 16 1                                                                                                      |
        | 1000  | 63       | 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 16 8 |

    Scenario: a session that gives fewer inputs than asked is the last one: it has no other
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types", 40 fresh inputs on and the reviews "a=claude-opus-5-5"
      And the worktree of the step holds the files "src/a.ts"
      And the fresh sessions invent "16 3" inputs on "src/a.ts"
      And the build session writes the fixture "session.jsonl"
      And the review session writes the fixture "structured.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the fresh sessions were asked for "16 16" inputs, each later one after the inputs of those before it
      And the host played 19 fresh inputs, named "fresh-1" to "fresh-19"

    Scenario: a session that gives the same inputs again is the last one, and none is played twice
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types", 40 fresh inputs on and the reviews "a=claude-opus-5-5"
      And the worktree of the step holds the files "src/a.ts"
      And each fresh session invents the same 16 inputs on "src/a.ts"
      And the build session writes the fixture "session.jsonl"
      And the review session writes the fixture "structured.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the fresh sessions were asked for "16 16" inputs, each later one after the inputs of those before it
      And the host played 16 fresh inputs, named "fresh-1" to "fresh-16"

    Scenario: a later session whose output the host refuses blocks the step, and no input is played
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types", 40 fresh inputs on and the reviews "a=claude-opus-5-5"
      And the worktree of the step holds the files "src/a.ts"
      And the fresh sessions invent "16 17" inputs on "src/a.ts"
      And the build session writes the fixture "session.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the host played no fresh input
      And the published record has 2 fresh sessions

    Scenario: a later session that does not complete blocks the step, and no input is played
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types", 40 fresh inputs on and the reviews "a=claude-opus-5-5"
      And the worktree of the step holds the files "src/a.ts"
      And the fresh sessions invent "16 16" inputs on "src/a.ts", and the session 2 is cut
      And the build session writes the fixture "session.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the inputs of the fresh sessions are refused: "la session n’a pas abouti"
      And the step summary says that the fresh sessions did not complete, the last with the exit code 1
      And the published record has 2 fresh sessions
