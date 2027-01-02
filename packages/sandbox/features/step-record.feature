Feature: the step leaves its brief and its record in the worktree
  At the end of a step that passes or is refused, the host writes steps/<name>/ in the worktree: the files it read at the
  start (brief.md, step.json, one question per scout) and record.json, written by the host alone: the fingerprint of
  the tree the step saw, the hash of each input and of each file of the launcher, the sessions, the checks, the reviews and
  the outcome. Nothing a session wrote or printed enters it. A step that is refused before any session, or whose tool
  fails, writes nothing.

  Rule: a step that passes publishes its inputs byte for byte and its record

    Scenario: the files read at the start, and a record the schema accepts, whose hashes are those of the inputs
      Given a step folder
      And the step folder holds a step.json with a build, the scouts "files=claude-haiku-5-5", the checks "types" and the reviews "quality=claude-opus-5-5"
      And the step folder holds the questions of the scouts "files"
      And the scout session writes the fixture "scout-facts-a.jsonl"
      And the build session writes the fixture "build-exact.jsonl"
      And the review session writes the fixture "review-accept-proposal.jsonl"
      And the check 1 lasts 3400 milliseconds
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the folder steps/ was prepared once, before any session
      And the step published the folder "demo" and nothing else
      And the private pass completion proof was not created
      And the published files are exactly "brief.md record.json report.md scout.files.md step.json"
      And the published input files are those of the step folder, byte for byte
      And the published record is accepted by the schema
      And every input hash of the published record is the sha256 of the published file beside it
      And the published record is JSON on two-space indentation with a final line break
      And the published record, without its launcher, is:
        """
        {
          "step": "demo",
          "startedAt": "2026-11-18T09:30:00.000Z",
          "tree": { "commit": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "tree": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "clean": true },
          "inputs": "the hashes",
          "reviewPolicy": { "commit": "dddddddddddddddddddddddddddddddddddddddd", "sha256": "none" },
          "targetSkills": "none",
          "sessions": [
            { "role": "scout", "name": "files", "model": "claude-haiku-5-5", "effort": "low", "completed": true, "exitCode": 0, "stopped": false, "durationSeconds": 4, "costUsd": 0.0625, "costByModel": { "claude-haiku-5-5": 0.0625 }, "tokensByModel": { "claude-haiku-5-5": null }, "cacheReadShare": null },
            { "role": "build", "provider": "anthropic", "model": "claude-sonnet-5-5", "effort": "medium", "completed": true, "exitCode": 0, "stopped": false, "durationSeconds": 12, "costUsd": 0.5625, "costByModel": { "claude-haiku-4-5": 0.0625, "claude-sonnet-5-5": 0.5 }, "tokensByModel": { "claude-haiku-4-5": null, "claude-sonnet-5-5": null }, "cacheReadShare": null },
            { "role": "review", "name": "quality", "model": "claude-opus-5-5", "effort": "high", "completed": true, "exitCode": 0, "stopped": false, "durationSeconds": 12, "costUsd": 0.25, "costByModel": { "claude-opus-5-5": 0.25 }, "tokensByModel": { "claude-opus-5-5": null }, "cacheReadShare": null }
          ],
          "checks": [ { "name": "types", "passed": true, "stopped": false, "durationSeconds": 3 } ],
          "reviews": [ { "name": "quality", "verdict": "accept", "findings": 1 } ],
          "outcome": "passed",
          "report_sha256": "the digest of report.md",
          "kept": {
            "run": "r0fixture",
            "files": {
              "check.types.json": "1eb50e189b60a7ef2cfb87e5fd0dce8ac3f5a4ff8c57a932dbcf9b72ac45017f",
              "review.quality.verdict.json": "e59989bc07b07d0757601c74895d856bd9c6a1d6a70c5d0f66418767521dcb60"
            }
          },
          "errors": {
            "sha256": "be856089ec7e9105c5a6d3d648a8e5b71b13272615852414e71c94511f334e3a",
            "shown": { "scout": [], "build": [], "review": [] }
          }
        }
        """
      And the step stdout is the line:
        """
        {"outcome":"passed","scouts":{"files":{"model":"claude-haiku-5-5","completed":true,"exitCode":0,"verified":0,"rejected":2,"open":1,"costUsd":0.0625,"costByModel":{"claude-haiku-5-5":0.0625}}},"build":{"completed":true,"exitCode":0,"stopped":false,"answers":1,"turns":3,"durationSeconds":12,"costUsd":0.5625,"cacheReadPerAnswer":1000,"costByModel":{"claude-haiku-4-5":0.0625,"claude-sonnet-5-5":0.5}},"checks":{"types":{"exitCode":0,"stopped":false,"durationSeconds":3,"passed":true}},"reviews":{"quality":{"model":"claude-opus-5-5","verdict":"accept","exitCode":0,"blocks":false,"findings":1,"costUsd":0.25,"costByModel":{"claude-opus-5-5":0.25}}},"costUsd":0.875,"costByModel":{"claude-haiku-4-5":0.0625,"claude-haiku-5-5":0.0625,"claude-opus-5-5":0.25,"claude-sonnet-5-5":0.5},"record":"steps/demo/record.json","commit":"0000000000000000000000000000000000000001"}
        """

    Scenario: the launcher files of a step with a build, a scout and a review: each tool file, its prompt and its profile, as read
      Given a step folder
      And the step folder holds a step.json with a build, the scouts "files=claude-haiku-5-5" and the reviews "quality=claude-opus-5-5"
      And the step folder holds the questions of the scouts "files"
      When I run the step with the arguments "<folder>"
      Then the published record launcher lists exactly "code.json prompts/build.md prompts/review.md prompts/scout.md profiles/builder.json profiles/reviewer.json review.json scout.json tools/plan/plan-form.json"
      And the published record field "launcher" has its keys in the order "code.json profiles/builder.json profiles/reviewer.json prompts/build.md prompts/review.md prompts/scout.md review.json scout.json tools/plan/plan-form.json"
      And the published record launcher holds the hash of each launcher file as the step read it

    Scenario: a step with a build alone relies on the tool of code alone
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the build session writes the fixture "session.jsonl"
      And the pass repository observes reads of the commit before branch advance
      When I run the step with the arguments "<folder>"
      Then the published record launcher lists exactly "code.json profiles/builder.json prompts/build.md tools/plan/plan-form.json"
      And the step exits with 0
      And the private pass completion proof was not created
      And the step verified blobs from the commit 0 times
      And the published record launcher holds the hash of each launcher file as the step read it

    Scenario: a step with a review and no scout relies on the tool of review and not on the tool of scouts
      Given a step folder
      And the step folder holds a step.json with a build and "a review"
      When I run the step with the arguments "<folder>"
      Then the published record launcher lists exactly "code.json profiles/builder.json profiles/reviewer.json prompts/build.md prompts/review.md review.json tools/plan/plan-form.json"

    Scenario: a step with a scout and no review relies on the tool of scouts and not on the tool of review
      Given a step folder
      And the step folder holds a step.json with a build and the scouts "files=claude-haiku-5-5"
      And the step folder holds the questions of the scouts "files"
      When I run the step with the arguments "<folder>"
      Then the published record launcher lists exactly "code.json profiles/builder.json profiles/reviewer.json prompts/build.md prompts/scout.md scout.json tools/plan/plan-form.json"

    Scenario: a step with a check relies on the profile of the checks, which no tool file names
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types" and the reviews "quality=claude-opus-5-5"
      When I run the step with the arguments "<folder>"
      Then the published record launcher lists exactly "code.json profiles/builder.json profiles/checker.json profiles/reviewer.json prompts/build.md prompts/review.md review.json tools/plan/plan-form.json"
      And the published record launcher holds the hash of each launcher file as the step read it

    Scenario: a tree that is not clean is refused before any session: its pass would not replay from the repository alone
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the fingerprint of the worktree is a tree that is not clean
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: PASS_START_DIRTY"
      And no session was started

    Scenario Outline: a worktree whose head is <head> is refused before any session with <code>
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And <situation>
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: <code>"
      And no session was started

      Examples:
        | head            | situation                                          | code                |
        | detached        | the head of the worktree of the step is detached   | PASS_DETACHED_HEAD  |
        | the branch main | the worktree of the step has the branch "main"     | PASS_BRANCH_REFUSED |
        | off the snapshot | the fingerprint of the worktree names another commit | PASS_BRANCH_MOVED  |

    Scenario: a pass whose tree changes steps/ beside its folder is published, not committed, and the step exits with 2
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the build session writes the fixture "build-exact.jsonl"
      And the pass of the step also changes "steps/old/record.json" of its worktree
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: PASS_OUTSIDE_CHANGE"
      And the step stdout is empty
      And the step published the folder "demo" and nothing else
      And the work branch of the step is still at its start commit

    Scenario Outline: a published file the tree does not keep byte for byte is refused before the branch advances, even for a pass that keeps no proof: <file>
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the step folder holds the file "plan.md" with the content "# Plan: demo"
      And the step folder holds the file "spec.md" with the content "# Specification: demo"
      And the build session writes the fixture "build-exact.jsonl"
      And the worktree keeps other bytes than the published ones in the file "<file>" of the folder
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: PASS_PUBLISHED_MISMATCH: \"steps/demo/<file>\" n'a pas les octets publiés"
      And the step stdout is empty
      And the work branch of the step is still at its start commit

      Examples:
        | file        |
        | brief.md    |
        | step.json   |
        | spec.md     |
        | plan.md     |
        | record.json |

    Scenario: control: the same pass whose tree keeps the published bytes is committed
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the step folder holds the file "plan.md" with the content "# Plan: demo"
      And the step folder holds the file "spec.md" with the content "# Specification: demo"
      And the build session writes the fixture "build-exact.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the work branch of the step is at the commit of the pass, which holds the folder "demo"

    Scenario: a pass that is refused is committed too, the next pass starting from its commit
      Given a step folder
      And the step folder holds a step.json with a build and "a review"
      And the build session writes the fixture "build-exact.jsonl"
      And the review session writes the fixture "review-request-changes.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the work branch of the step is at the commit of the pass, which holds the folder "demo"
      And the host keeps the exact completion proof of the pass "demo"

    Scenario: a refused pass does not advance the branch if the private proof cannot be written
      Given a step folder
      And the step folder holds a step.json with a build and "a review"
      And the build session writes the fixture "build-exact.jsonl"
      And the review session writes the fixture "review-request-changes.jsonl"
      And the retained folder of the step already holds the file "pass.commit.json"
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: PASS_PROOF_WRITE_REFUSED"
      And the step stdout is empty
      And the work branch of the step is still at its start commit

  Rule: a step that is refused publishes too, with the sessions and the checks that ran

    Scenario: a review that blocks
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types" and the reviews "quality=claude-opus-5-5"
      And the build session writes the fixture "build-exact.jsonl"
      And the review session writes the fixture "review-request-changes.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the step published the folder "demo" and nothing else
      And the published record is accepted by the schema
      And the published record field "outcome" is "refused"
      And the published record lists the sessions "build review.quality"
      And the published record lists the checks "types=passed"
      And the published record lists the reviews "quality=request_changes:2"

    Scenario: a review whose verdict is invalid
      Given a step folder
      And the step folder holds a step.json with a build and "a review"
      And the build session writes the fixture "build-exact.jsonl"
      And the review session writes the fixture "review-invalid-verdict.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the published record field "outcome" is "refused"
      And the published record lists the reviews "quality=invalid:0"

    Scenario: a check that fails: its review does not run
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types lint" and the reviews "quality=claude-opus-5-5"
      And the build session writes the fixture "build-exact.jsonl"
      And the check 1 ends with the exit code 1
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the step published the folder "demo" and nothing else
      And the published record field "outcome" is "refused"
      And the published record lists the sessions "build"
      And the published record lists the checks "types=failed"
      And the published record lists the reviews ""

    Scenario: a check stopped by its limit is recorded as stopped
      Given a step folder
      And the step folder holds a step.json with a build and the checks "types"
      And the build session writes the fixture "build-exact.jsonl"
      And the check 1 is stopped by its limit
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the published record field "checks" is [{"name":"types","passed":false,"stopped":true,"durationSeconds":0}]

    Scenario: a build that did not complete: no check, no review
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types" and the reviews "quality=claude-opus-5-5"
      And the build session is stopped by its limit
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the step published the folder "demo" and nothing else
      And the published record field "outcome" is "refused"
      And the published record lists the sessions "build"
      And the published record field "sessions.0.completed" is false
      And the published record field "sessions.0.stopped" is true
      And the published record lists the checks ""
      And the published record lists the reviews ""

    Scenario: a scout that did not complete is recorded with what it measured
      Given a step folder
      And the step folder holds a step.json with a build and the scouts "files=claude-haiku-5-5"
      And the step folder holds the questions of the scouts "files"
      And the scout session 1 is stopped by its limit
      And the build session writes the fixture "build-exact.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the published record lists the sessions "scout.files build"
      And the published record field "sessions.0.stopped" is true

  Rule: the host writes the bytes it read at the start

    Scenario: a brief changed on disk during the build session is published as it was read
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the build session writes the fixture "build-exact.jsonl"
      And the build session rewrites the file "brief.md" of the step folder with "Changed by the session.\n"
      And the build session rewrites the file "step.json" of the step folder with "{}"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the published file "brief.md" is exactly "Build the thing.\n"
      And the published record input "brief.md" is the sha256 of "Build the thing.\n"
      And the published file "step.json" contains "claude-sonnet-5-5"
      And every input hash of the published record is the sha256 of the published file beside it

  Rule: a step that cannot start publishes nothing, and no session is started

    Scenario: a name that already has a folder in steps/
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the steps folder already holds the step "demo"
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: l'étape demo a déjà un dossier dans steps/"
      And the step stdout is empty
      And no session was started
      And the step published nothing
      And the fingerprint was taken 0 times
      And the folder steps/ was not prepared

    Scenario Outline: a folder name that the expression refuses: <name>
      Given a step folder named "<name>"
      And the step folder holds a step.json with a build and "no review"
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: le nom de l'étape doit suivre ^[a-z][a-z0-9-]{0,31}$ : <name>"
      And the step stdout is empty
      And no session was started
      And the step published nothing
      And the fingerprint was taken 0 times

      Examples:
        | name                              |
        | Demo                              |
        | 1demo                             |
        | -demo                             |
        | de_mo                             |
        | de.mo                             |
        | aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa |

    Scenario Outline: a folder name at the edge of the expression is accepted: <name>
      Given a step folder named "<name>"
      And the step folder holds a step.json with a build and "no review"
      And the build session writes the fixture "build-exact.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the step published the folder "<name>" and nothing else

      Examples:
        | name                             |
        | a                                |
        | a-9                              |
        | aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa |

    Scenario: a launch directory that is not the root of its worktree is refused before the name of the step, any session or any write
      Given a step folder named "Demo"
      And the step folder holds a step.json with a build and "no review"
      And the step is not launched from the root of its worktree: "pas la racine"
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: Error: pas la racine"
      And the step stdout is empty
      And no session was started
      And the step published nothing
      And the folder steps/ was not prepared
      And the fingerprint was taken 0 times

    Scenario: a fingerprint that throws is a failure of the tool, before any session
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the fingerprint of the worktree fails with "empreinte impossible"
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: Error: empreinte impossible"
      And the step stdout is empty
      And no session was started
      And the step published nothing

    Scenario: a launcher file that is missing is a failure of the tool, before any session
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the launcher file "prompts/build.md" is missing
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: Error: missing launcher file prompts/build.md"
      And no session was started
      And the step published nothing

    Scenario: a refusal about the folder comes before the name: step.json missing
      Given a step folder named "Demo"
      And the step folder holds the file "brief.md" with the content "Build."
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: step.json introuvable dans <folder>"
      And the fingerprint was taken 0 times

    Scenario: a session that fails is a failure of the tool: nothing is published
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the build session fails with the plain error "boom"
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stdout is empty
      And the step published nothing

    Scenario: a publication that fails is a failure of the tool: no summary line
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the build session writes the fixture "build-exact.jsonl"
      And the publication fails with "steps existe déjà"
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr is "architect-os step: Error: steps existe déjà"
      And the step stdout is empty

    Scenario: a record its own schema refuses is not published: a session whose stream gives a negative cost
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the build session writes the fixture "build-negative-cost.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step published nothing

  Rule: no text that a session wrote or printed enters the record

    Scenario: a model name that the expression refuses is counted under other
      Given a step folder
      And the step folder holds a step.json with a build and "no review"
      And the build session writes the fixture "build-odd-model.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the published record is accepted by the schema
      And the published record field "sessions.0.costByModel" is {"claude-opus-5-5":0,"claude-sonnet-5-5":0.5,"other":0.46875}
      And the published record field "sessions.0.costByModel" has its keys in the order "claude-opus-5-5 claude-sonnet-5-5 other"
      And no published file contains "Evil"
      And no published file contains "evil"
      And no published file contains "../x"

    Scenario: a finding reaches only the report of the step, quoted; the session report and the output of a check leave no trace
      Given a step folder
      And the step folder holds a step.json with a build, the checks "types" and the reviews "quality=claude-opus-5-5"
      And the build session writes the fixture "build-odd-model.jsonl"
      And the check 1 prints "MARKER-7f3a on the output"
      And the review session writes the fixture "review-marker.jsonl"
      And the worktree of the step holds the file "src/MARKER-7f3a.ts":
        """
        // The file the review fixture cites.
        export const marker = 1;
        // MARKER-7f3a quote
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the step published the folder "demo" and nothing else
      And the published record lists the reviews "quality=request_changes:1"
      And no published file but the report contains "MARKER-7f3a"
      And the published report quotes "MARKER-7f3a reason", only in its indented blocks
      And the published report quotes "src/MARKER-7f3a.ts:3", only in its indented blocks
      And no published file contains "MARKER-7f3a on the output"
      And the step stdout does not contain "MARKER-7f3a"

  Rule: the real dependencies publish into the worktree

    Scenario: the real dependencies read the launcher, the clock, the fingerprint and the folder steps/ of the worktree
      Given a throwaway git worktree
      When I build the step dependencies of a process whose INIT_CWD is that worktree
      Then the step dependencies read the launcher file "code.json" as the committed file
      And the step dependencies read the launcher file "profiles/builder.json" as the committed file
      And the step dependencies give a date that is now
      And the step dependencies fingerprint the worktree
      And the step dependencies give the branch "step/w" of the worktree at its head
      And the step dependencies publish "demo" with the files "a.md" and "b.md" under steps/ of the worktree

    Scenario: launched from a directory below the root, the step is refused and nothing is created
      Given a throwaway git worktree
      When I build the step dependencies of a process whose INIT_CWD is the directory "packages/deep" of that worktree
      Then the step dependencies refuse the directory "packages/deep" of that worktree, naming both paths, and create nothing

    Scenario: outside a linked worktree the step has no root, no tree to fingerprint and no folder to write: the refusal of the worktree, each time
      Given a throwaway git repository that is not a linked worktree
      When I build the step dependencies of a process whose INIT_CWD is that repository
      Then the step dependencies refuse the root, the fingerprint and the folder steps/ with "SandboxError: NOT_A_WORKTREE: dépôt principal : lancer depuis un worktree lié"

    Scenario: an input is read as UTF-8 text, its byte order mark kept
      Given a throwaway git worktree
      And the file "brief.md" beside the worktree holds the bytes "ef bb bf c3 a9 74 c3 a9 0a"
      When I build the step dependencies of a process whose INIT_CWD is that worktree
      Then the step dependencies read that file as the text "\ufeffété\n"
      And the step dependencies read no file at a path that does not exist

    Scenario Outline: an input that is not valid UTF-8 is refused before any session, since what is published and hashed is its text: <bytes>
      Given a throwaway git worktree
      And the file "brief.md" beside the worktree holds the bytes "<bytes>"
      When I build the step dependencies of a process whose INIT_CWD is that worktree
      Then the step dependencies refuse to read that file with "Refusal: brief.md n'est pas de l'UTF-8 valide"

      Examples:
        | bytes       |
        | 42 ff 0a    |
        | c3 28       |
        | ed a0 80    |

    Scenario: preparing creates steps/ when it is absent; the files are then written in mode 0644
      Given a temporary worktree
      Then the real steps folder says that "demo" does not exist
      When the real steps folder is prepared
      Then the directory "steps" of the worktree holds exactly ""
      When the real steps folder publishes "demo" with the files "brief.md=Brief\n" and "record.json={}\n"
      Then the worktree holds the file "steps/demo/brief.md" with the text "Brief\n"
      And the worktree holds the file "steps/demo/record.json" with the text "{}\n"
      And the file "steps/demo/brief.md" of the worktree has the mode 0644
      And the directory "steps" of the worktree holds exactly "demo"
      And the real steps folder says that "demo" exists
      And the real steps folder says that "other" does not exist

    Scenario: a second step is published next to the first: preparing leaves a steps/ that exists as it is
      Given a temporary worktree
      And the real steps folder is prepared
      And the real steps folder publishes "demo" with the files "a.md=A"
      When the real steps folder is prepared
      And the real steps folder publishes "next" with the files "a.md=B"
      Then the directory "steps" of the worktree holds exactly "demo next"
      And the worktree holds the file "steps/next/a.md" with the text "B"

    Scenario: steps is a link to another directory: refused, nothing written there
      Given a temporary worktree
      And the worktree has "steps" as a link to a directory outside
      Then the real steps folder refuses "demo" with "steps n'est pas un dossier ordinaire du worktree" when asked if it exists
      When I try to prepare the real steps folder
      Then the publication is refused with "steps n'est pas un dossier ordinaire du worktree"
      When I try to publish "demo" with the real steps folder
      Then the publication is refused with "steps n'est pas un dossier ordinaire du worktree"
      And the directory outside the worktree is empty

    Scenario: steps is a file: refused, and the file is left as it was
      Given a temporary worktree
      And the worktree has "steps" as a file
      Then the real steps folder refuses "demo" with "steps n'est pas un dossier ordinaire du worktree" when asked if it exists
      When I try to publish "demo" with the real steps folder
      Then the publication is refused with "steps n'est pas un dossier ordinaire du worktree"
      And the worktree holds the file "steps" with the text "occupied\n"

    Scenario Outline: steps/demo is already there as <kind>: it exists, and publishing is refused without touching it
      Given a temporary worktree
      And a directory outside the worktree
      And the worktree has "steps/demo" as <kind>
      Then the real steps folder says that "demo" exists
      When I try to publish "demo" with the real steps folder
      Then the publication is refused with "steps/demo existe déjà"
      And the directory "steps" of the worktree holds exactly "demo"
      And the entry "steps/demo" of the worktree is still <kind>
      And the directory outside the worktree is empty

      Examples:
        | kind                                 |
        | a file                               |
        | a directory                          |
        | a dangling link                      |
        | a link to a directory outside        |

    Scenario: steps/demo that appears between the check and the writing is refused again at the writing
      Given a temporary worktree
      And the worktree has "steps" as a directory
      Then the real steps folder says that "demo" does not exist
      When the worktree has "steps/demo" as a directory
      And I try to publish "demo" with the real steps folder
      Then the publication is refused with "steps/demo existe déjà"

    Scenario: steps/ that is gone when the step ends is not made again: the publication is refused
      Given a temporary worktree
      When I try to publish "demo" with the real steps folder
      Then the publication is refused with "steps a disparu pendant l’étape"
      And the directory "." of the worktree holds exactly ""

  Rule: the schema of the record refuses whatever is not a hash, a name of the step file, a number or a value of a closed list

    Scenario: a historical session without a native exit code remains readable
      Given a record of a step that the schema accepts
      Then the decoded historical session still has no exit code

    Scenario: an invalid review of a refused Step has no finding counts
      Given a record of a step that the schema accepts
      When its field "outcome" becomes "refused"
      And its field "reviews.0" becomes {"name":"r","verdict":"invalid","findings":0,"dimension":"security"}
      Then the schema of the record accepts it
      When its field "reviews.0" becomes {"name":"r","verdict":"invalid","findings":0,"dimension":"security","levels":{"correctness":0,"rule":0,"contradiction":0,"proposal":0},"scenarios":0}
      Then the schema of the record refuses it

    Scenario Outline: refused: <field> becomes <value>
      Given a record of a step that the schema accepts
      When its field "<field>" becomes <value>
      Then the schema of the record refuses it

      Examples:
        | field                        | value                                                                 |
        | step                         | "Demo"                                                                |
        | step                         | "a/b"                                                                 |
        | startedAt                    | "yesterday"                                                           |
        | extra                        | true                                                                  |
        | tree.commit                  | "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"                             |
        | tree.commit                  | "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"                           |
        | tree.commit                  | "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"                            |
        | tree.tree                    | "main"                                                                |
        | tree.clean                   | "yes"                                                                 |
        | tree.extra                   | true                                                                  |
        | inputs.[notes.md]            | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"    |
        | inputs.[xbrief.md]           | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"    |
        | inputs.[brief.mdx]           | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"    |
        | inputs.[scout.Files.md]      | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"    |
        | inputs.[scout..md]           | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"    |
        | inputs.[brief.md]            | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"     |
        | inputs.[brief.md]            | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"   |
        | inputs.[brief.md]            | "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"    |
        | launcher.[../x]              | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"    |
        | launcher.[a/../b]            | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"    |
        | launcher.[/etc/passwd]       | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"    |
        | launcher.[Code.json]         | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"    |
        | launcher.[a b]               | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"    |
        | launcher.[code.json]         | "short"                                                               |
        | report_sha256                | "short"                                                               |
        | report_sha256                | "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"    |
        | report_sha256                | null                                                                  |
        | sessions.0.role              | "judge"                                                               |
        | sessions.1.name              | "Correctness"                                                         |
        | sessions.0.model             | ""                                                                    |
        | sessions.0.effort            | "huge"                                                                |
        | sessions.0.completed         | "yes"                                                                 |
        | sessions.0.stopped           | 0                                                                     |
        | sessions.0.durationSeconds   | -1                                                                    |
        | sessions.0.durationSeconds   | 1.5                                                                   |
        | sessions.0.costUsd           | -0.01                                                                 |
        | sessions.0.costUsd           | null                                                                  |
        | sessions.0.exitCode          | -1                                                                    |
        | sessions.0.exitCode          | 0.5                                                                   |
        | sessions.0.exitCode          | null                                                                  |
        | sessions.0.exitCode          | "0"                                                                   |
        | sessions.0.costByModel       | {"Evil Model":1}                                                      |
        | sessions.0.costByModel       | {"-dash":1}                                                           |
        | sessions.0.costByModel       | {"claude sonnet":1}                                                   |
        | sessions.0.costByModel       | {"claude-sonnet-5-5":-1}                                              |
        | sessions.0.extra             | true                                                                  |
        | checks.0.name                | "Types"                                                               |
        | checks.0.passed              | "yes"                                                                 |
        | checks.0.stopped             | 1                                                                     |
        | checks.0.durationSeconds     | -1                                                                    |
        | checks.0.durationSeconds     | 0.5                                                                   |
        | checks.0.extra               | true                                                                  |
        | reviews.0.name               | "a b"                                                                 |
        | reviews.0.verdict            | "approve"                                                             |
        | reviews.0.findings           | -1                                                                    |
        | reviews.0.findings           | 0.5                                                                   |
        | reviews.0.extra              | true                                                                  |
        | reviews.0.criteria           | []                                                                    |
        | reviews.0.criteria           | [{"id":"xAC-1","status":"met"}]                                       |
        | reviews.0.criteria           | [{"id":"AC-1x","status":"met"}]                                       |
        | reviews.0.criteria           | [{"id":"AC-1","status":"partial"}]                                    |
        | reviews.0.criteria           | [{"id":"AC-1","status":"met","evidence":[]}]                          |
        | outcome                      | "stopped"                                                             |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":2,"dimension":"security","levels":{"correctness":1,"rule":0,"contradiction":0,"proposal":0},"scenarios":0} |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":1,"dimension":"security","levels":{"correctness":1,"rule":0,"contradiction":0,"proposal":0},"scenarios":2} |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":1,"levels":{"correctness":1,"rule":0,"contradiction":0,"proposal":0},"scenarios":0} |
        | reviews.0                    | {"name":"r","verdict":"invalid","findings":0,"dimension":"security","levels":{"correctness":0,"rule":0,"contradiction":0,"proposal":0},"scenarios":0} |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":0,"dimension":"security"} |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":0,"dimension":"security","levels":{"correctness":0,"rule":0,"contradiction":0,"proposal":0}} |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":0,"dimension":"security","scenarios":0} |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":0,"scenarios":0} |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":0,"dimension":"security","levels":{"correctness":0,"rule":0,"contradiction":0,"proposal":0,"nit":0},"scenarios":0} |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":0,"dimension":"style","levels":{"correctness":0,"rule":0,"contradiction":0,"proposal":0},"scenarios":0} |
        | sessions.0.role              | "invent"                                                              |
        | kept                         | {"run":"bad/run","files":{"check.types.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","review.correctness.verdict.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}} |
        | kept                         | {"run":"r0","files":{"check.types.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}} |
        | kept                         | {"run":"r0","files":{"check.types.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","review.correctness.verdict.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","check.extra.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}} |
        | kept                         | {"run":"r0","files":{"check.types.json":"short","review.correctness.verdict.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}} |
        | kept                         | {"run":"r0","files":{"bad.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}} |
        | kept                         | {"run":"r0","files":{"xcheck.types.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","review.correctness.verdict.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}} |
        | kept                         | {"run":"r0","files":{"check.types.jsonx":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","review.correctness.verdict.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}} |
        | errors                       | {"sha256":"short","shown":{"scout":[],"build":[],"review":[]}}        |
        | errors                       | {"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","shown":{"scout":["E-001"],"build":[],"review":[]}} |
        | errors                       | {"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","shown":{"scout":["xE-0001"],"build":[],"review":[]}} |
        | errors                       | {"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","shown":{"scout":["E-0001x"],"build":[],"review":[]}} |
        | errors                       | {"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","shown":{"scout":["E-0001","E-0002","E-0003","E-0004","E-0005","E-0006","E-0007"],"build":[],"review":[]}} |

    Scenario Outline: the models of the tokens are those of the costs, whatever the order of either: <case>
      Given a record of a step that the schema accepts
      When its field "sessions.0.costByModel" becomes <costs>
      And the tokens of its build session become <tokens> with the share null
      Then the schema of the record accepts it

      Examples:
        | case                    | costs                                                 | tokens                                                  |
        | costs in reverse order  | {"claude-sonnet-5-5":0.25,"claude-opus-5-5":0.25}     | {"claude-opus-5-5":null,"claude-sonnet-5-5":null}       |
        | tokens in reverse order | {"claude-opus-5-5":0.25,"claude-sonnet-5-5":0.25}     | {"claude-sonnet-5-5":null,"claude-opus-5-5":null}       |

    Scenario Outline: the tokens of a session and the share of its prompt read from the cache: <case>
      Given a record of a step that the schema accepts
      When the tokens of its build session become <tokens> with the share <share>
      Then the schema of the record <result> it

      Examples:
        | case                                       | tokens                                                                                   | share     | result  |
        | known, read from the cache                 | {"claude-sonnet-5-5":{"input":10,"cacheCreation":30,"cacheRead":60,"output":5}}          | 0.6       | accepts |
        | unknown                                    | {"claude-sonnet-5-5":null}                                                               | null      | accepts |
        | an empty prompt                            | {"claude-sonnet-5-5":{"input":0,"cacheCreation":0,"cacheRead":0,"output":5}}             | null      | accepts |
        | a share that the tokens do not give        | {"claude-sonnet-5-5":{"input":10,"cacheCreation":30,"cacheRead":60,"output":5}}          | 0.5       | refuses |
        | a share given for unknown tokens           | {"claude-sonnet-5-5":null}                                                               | 0         | refuses |
        | a share of zero for an empty prompt        | {"claude-sonnet-5-5":{"input":0,"cacheCreation":0,"cacheRead":0,"output":5}}             | 0         | refuses |
        | tokens without their share                 | {"claude-sonnet-5-5":null}                                                               | absent    | refuses |
        | a share without tokens                     | absent                                                                                   | null      | refuses |
        | a model that has no cost                   | {"claude-opus-5-5":null}                                                                 | null      | refuses |
        | a model more than the costs                | {"claude-sonnet-5-5":null,"claude-opus-5-5":null}                                        | null      | refuses |
        | a model fewer than the costs               | {}                                                                                       | null      | refuses |
        | a negative count                           | {"claude-sonnet-5-5":{"input":-1,"cacheCreation":0,"cacheRead":1,"output":0}}            | null      | refuses |
        | a fractional count                         | {"claude-sonnet-5-5":{"input":0.5,"cacheCreation":0,"cacheRead":1,"output":0}}           | null      | refuses |
        | a count more                               | {"claude-sonnet-5-5":{"input":0,"cacheCreation":0,"cacheRead":1,"output":0,"thinking":0}} | 1        | refuses |
        | a count fewer                              | {"claude-sonnet-5-5":{"input":0,"cacheCreation":0,"cacheRead":1}}                        | 1         | refuses |
        | a model name the record refuses            | {"Evil Model":null}                                                                      | null      | refuses |

    Scenario Outline: accepted: <field> becomes <value>
      Given a record of a step that the schema accepts
      When its field "<field>" becomes <value>
      Then the schema of the record accepts it

      Examples:
        | field                      | value                                |
        | report_sha256              | "abababababababababababababababababababababababababababababababab" |
        | sessions.0.effort          | "low"                                |
        | sessions.0.effort          | "high"                               |
        | sessions.0.effort          | "xhigh"                              |
        | sessions.0.effort          | "max"                                |
        | sessions.0.role            | "scout"                              |
        | sessions.0.costUsd         | 0                                    |
        | sessions.0                 | {"role":"build","model":"claude-sonnet-5-5","effort":"medium","completed":false,"stopped":true,"durationSeconds":12,"costUsd":null,"costByModel":{}} |
        | sessions.0.exitCode        | 0                                    |
        | sessions.0.exitCode        | 17                                   |
        | sessions.0.durationSeconds | 0                                    |
        | sessions.0.costByModel     | {"other":0,"claude-fable-5.2":1}     |
        | reviews.0.findings         | 3                                    |
        | outcome                    | "refused"                            |
        | tree.clean                 | false                                |
        | launcher.[profiles/checker.json] | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" |
        | launcher.[tools/plan/plan-form.json] | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" |
        | inputs.[scout.a-1.md]      | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":3,"dimension":"security","levels":{"correctness":1,"rule":1,"contradiction":0,"proposal":1},"scenarios":1} |
        | reviews.0                    | {"name":"r","verdict":"accept","findings":1,"dimension":"general","levels":{"correctness":0,"rule":0,"contradiction":1,"proposal":0},"scenarios":0} |
        | sessions.0.role            | "fresh"                              |
        | kept                       | {"run":"r0_a-1","files":{"check.types.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","review.correctness.verdict.json":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}} |
        | kept                       | {"run":"r0_a-1","files":{"review.correctness.verdict.json":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","check.types.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}} |
        | errors                     | {"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","shown":{"scout":["E-0001"],"build":["E-0002"],"review":[]}} |

    Scenario: a record whose kept files differ from its reviews and checks reports the exact issue at path kept
      Given a record of a step that the schema accepts
      When its field "kept" becomes {"run":"r0","files":{"check.types.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}
      Then the schema of the record refuses it at path "kept" with "kept files differ from the reviews, checks and claims"

    Scenario: a record that keeps the departures of the build binds their kept file, which the report shows (journal, §287)
      Given a record of a step with two claims that the schema accepts
      When its field "kept" becomes {"run":"r0","files":{"check.types.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","review.correctness.verdict.json":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}}
      Then the schema of the record refuses it at path "kept" with "kept files differ from the reviews, checks and claims"
      When its field "kept" becomes {"run":"r0","files":{"build.claims.json":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","check.types.json":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","review.correctness.verdict.json":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}}
      Then the schema of the record accepts it

    Scenario: kept file digests in record.json are sorted by filename regardless of check execution order
      Given a step folder
      And the step folder holds a step.json with a build, the checks "z-check a-check" and the reviews "quality=claude-opus-5-5"
      And the build session writes the fixture "build-exact.jsonl"
      And the review session writes the fixture "review-accept-proposal.jsonl"
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the published record field "kept.files" has its keys in the order "check.a-check.json check.z-check.json review.quality.verdict.json"

    Scenario Outline: accepted on a refused step: reviews.0 becomes <value>
      Given a record of a step that the schema accepts
      When its field "reviews.0" becomes <value>
      And its field "outcome" becomes "refused"
      Then the schema of the record accepts it

      Examples:
        | value |
        | {"name":"r","verdict":"request_changes","findings":2,"dimension":"correctness","levels":{"correctness":2,"rule":0,"contradiction":0,"proposal":0},"scenarios":2} |
        | {"name":"r","verdict":"invalid","findings":0,"dimension":"conformity"} |

    Scenario Outline: the shape of the fresh inputs of a record is refused: <value>
      Given a record of a step that the schema accepts
      When its field "freshInputs" becomes <value>
      And its field "outcome" becomes "refused"
      Then the schema of the record refuses it

      Examples:
        | value |
        | true |
        | {"runnerChanged":false,"received":true,"reasons":[]} |
        | {"runnerChanged":false,"reasons":[],"inputs":[]} |
        | {"received":false,"reasons":["FRESH_OUTPUT_REFUSED"],"inputs":[]} |
        | {"runnerChanged":false,"received":"yes","reasons":[],"inputs":[]} |
        | {"runnerChanged":"no","received":false,"reasons":["FRESH_OUTPUT_REFUSED"],"inputs":[]} |
        | {"runnerChanged":false,"received":false,"reasons":["FRESH_OUTPUT_REFUSED"],"inputs":[],"extra":true} |
        | {"runnerChanged":false,"received":true,"reasons":["FRESH_INPUT_LOST"],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":0}]} |
        | {"runnerChanged":false,"received":true,"reasons":"FRESH_INPUT_FAILED","inputs":[{"id":"fresh-1","outcome":"failed","durationSeconds":0}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-0","outcome":"passed","durationSeconds":0}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-2","outcome":"passed","durationSeconds":0}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-01","outcome":"passed","durationSeconds":0}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"Fresh-1","outcome":"passed","durationSeconds":0}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":0},{"id":"fresh-1","outcome":"passed","durationSeconds":0}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","outcome":"skipped","durationSeconds":0}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":-1}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":0.5}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","outcome":"passed"}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","durationSeconds":0}]} |
        | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":0,"title":"an input"}]} |

    Scenario Outline: fresh inputs that do not hold together are refused: <case>
      Given a record of a step that the schema accepts
      When its field "freshInputs" becomes <value>
      And its field "outcome" becomes "refused"
      Then the schema of the record refuses it

      Examples:
        | case | value |
        | a changed runner that received an output | {"runnerChanged":true,"received":true,"reasons":["FRESH_RUNNER_CHANGED"],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":0}]} |
        | a changed runner with the reason of a refused output | {"runnerChanged":true,"received":false,"reasons":["FRESH_OUTPUT_REFUSED"],"inputs":[]} |
        | inputs without a received output | {"runnerChanged":false,"received":false,"reasons":["FRESH_OUTPUT_REFUSED"],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":0}]} |
        | a received output without input | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[]} |
        | a failed input without its reason | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","outcome":"failed","durationSeconds":0}]} |
        | a reason no input gives | {"runnerChanged":false,"received":true,"reasons":["FRESH_INPUT_FAILED"],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":0}]} |
        | reasons out of order | {"runnerChanged":false,"received":true,"reasons":["FRESH_INPUT_INVALID","FRESH_INPUT_FAILED"],"inputs":[{"id":"fresh-1","outcome":"invalid","durationSeconds":0},{"id":"fresh-2","outcome":"failed","durationSeconds":0}]} |
        | a reason twice | {"runnerChanged":false,"received":true,"reasons":["FRESH_INPUT_FAILED","FRESH_INPUT_FAILED"],"inputs":[{"id":"fresh-1","outcome":"failed","durationSeconds":0}]} |
        | a stopped validator counted as invalid | {"runnerChanged":false,"received":true,"reasons":["FRESH_INPUT_INVALID"],"inputs":[{"id":"fresh-1","outcome":"unvalidated","durationSeconds":0}]} |

    Scenario Outline: fresh inputs that hold together are accepted, with the outcome <outcome>: <value>
      Given a record of a step that the schema accepts
      When its field "freshInputs" becomes <value>
      And its field "outcome" becomes "<outcome>"
      Then the schema of the record accepts it

      Examples:
        | outcome | value |
        | passed | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":0}]} |
        | refused | {"runnerChanged":false,"received":true,"reasons":[],"inputs":[{"id":"fresh-1","outcome":"passed","durationSeconds":0}]} |
        | refused | {"runnerChanged":false,"received":false,"reasons":["FRESH_OUTPUT_REFUSED"],"inputs":[]} |
        | refused | {"runnerChanged":true,"received":false,"reasons":["FRESH_RUNNER_CHANGED"],"inputs":[]} |
        | refused | {"runnerChanged":false,"received":true,"reasons":["FRESH_INPUT_FAILED","FRESH_INPUT_INVALID","FRESH_VALIDATOR_STOPPED"],"inputs":[{"id":"fresh-1","outcome":"invalid","durationSeconds":0},{"id":"fresh-2","outcome":"stopped","durationSeconds":7},{"id":"fresh-3","outcome":"failed","durationSeconds":1},{"id":"fresh-4","outcome":"passed","durationSeconds":2},{"id":"fresh-5","outcome":"unvalidated","durationSeconds":3}]} |

    Scenario Outline: a step that passed holds no reason of its fresh inputs: <value>
      Given a record of a step that the schema accepts
      When its field "freshInputs" becomes <value>
      Then the schema of the record refuses it

      Examples:
        | value |
        | {"runnerChanged":false,"received":true,"reasons":["FRESH_INPUT_FAILED"],"inputs":[{"id":"fresh-1","outcome":"failed","durationSeconds":0}]} |
        | {"runnerChanged":false,"received":false,"reasons":["FRESH_OUTPUT_REFUSED"],"inputs":[]} |
        | {"runnerChanged":true,"received":false,"reasons":["FRESH_RUNNER_CHANGED"],"inputs":[]} |

    Scenario Outline: the fresh inputs of a record hold <count> inputs, from fresh-1 in order: <result>
      Given a record of a step that the schema accepts
      When its fresh inputs become <count> inputs that passed, from fresh-1 in order
      Then the schema of the record <result> it

      Examples:
        | count | result  |
        | 16    | accepts |
        | 17    | refuses |

    Scenario Outline: a record of a refused step, accepted: <field> becomes <value>
      Given a record of a step that was refused, which the schema accepts
      When its field "<field>" becomes <value>
      Then the schema of the record accepts it

      Examples:
        | field              | value                                                                                                  |
        | reviews.0.criteria | [{"id":"AC-1","status":"met"},{"id":"AC-2","status":"unmet"},{"id":"AC-3","status":"not_established"}] |
        | reviews.0.verdict  | "request_changes"                                                                                      |
        | reviews.0.verdict  | "invalid"                                                                                              |
        | checks.0.passed    | false                                                                                                  |

    Scenario: a record of a step whose check established nothing, accepted: neither accepted nor refused, no review
      Given a record of a step that was refused, which the schema accepts
      When its field "outcome" becomes "not_established"
      And its field "checks" becomes [{"name":"types","passed":true,"stopped":false,"durationSeconds":3},{"name":"compile","passed":false,"established":false,"stopped":false,"durationSeconds":3}]
      And its field "reviews" becomes []
      Then the schema of the record accepts it

    Scenario Outline: a record that says of a check what its outcome denies is refused: <case>
      Given a record of a step that was refused, which the schema accepts
      When its field "outcome" becomes "<outcome>"
      And its field "checks" becomes [<check>]
      And its field "reviews" becomes <reviews>
      Then the schema of the record refuses it

      Examples:
        | case                                             | outcome         | check                                                                                            | reviews |
        | not established, but every check answered        | not_established | {"name":"compile","passed":false,"stopped":false,"durationSeconds":3}                            | []      |
        | not established, but every check passed          | not_established | {"name":"compile","passed":true,"stopped":false,"durationSeconds":3}                             | []      |
        | not established, but the check passed            | not_established | {"name":"compile","passed":true,"established":false,"stopped":false,"durationSeconds":3}         | []      |
        | not established, but a review judged the change  | not_established | {"name":"compile","passed":false,"established":false,"stopped":false,"durationSeconds":3}        | [{"name":"correctness","verdict":"invalid","findings":0}] |
        | refused, but a check established nothing         | refused         | {"name":"compile","passed":false,"established":false,"stopped":false,"durationSeconds":3}        | []      |
        | passed, but a check established nothing          | passed          | {"name":"compile","passed":false,"established":false,"stopped":false,"durationSeconds":3}        | []      |
        | a check said to have established something       | refused         | {"name":"compile","passed":false,"established":true,"stopped":false,"durationSeconds":3}         | []      |

    Scenario Outline: a record of a step that passed, refused when it says something blocked: <field> becomes <value>
      Given a record of a step that passed with two verified claims, which the schema accepts
      When its field "<field>" becomes <value>
      Then the schema of the record refuses it

      Examples:
        | field                       | value                                     |
        | reviews.1.verdict           | "request_changes"                         |
        | checks.0.passed             | false                                     |
        | reviews.1.criteria.0.status | "unmet"                                   |
        | reviews.1.criteria.0.status | "not_established"                         |
        | reviews.1.claims.1.status   | "refuted"                                 |
        | reviews.1.claims.1.status   | "not_checked"                             |
        | reviews                     | []                                        |

    Scenario Outline: a record whose statuses were edited by hand is refused: <field> becomes <value>
      Given a record of a step that passed with two verified claims, which the schema accepts
      When its field "outcome" becomes "refused"
      And its field "<field>" becomes <value>
      Then the schema of the record <outcome> it

      Examples:
        | field              | value                                                                 | outcome |
        | reviews.1.claims   | [{"id":"CL-1","status":"verified"}]                                   | refuses |
        | reviews.1.criteria | [{"id":"AC-2","status":"met"}]                                        | refuses |
        | reviews.1.criteria | [{"id":"AC-1","status":"met"},{"id":"AC-2","status":"met"}]          | refuses |
        | reviews.1.verdict  | "invalid"                                                             | refuses |
        | reviews.1          | {"name":"security","verdict":"invalid","findings":0}                  | accepts |
        | reviews.1          | {"name":"security","verdict":"accept","findings":0,"claims":[{"id":"CL-1","status":"verified"},{"id":"CL-2","status":"verified"}]} | refuses |
        | reviews.0          | {"name":"correctness","verdict":"invalid","findings":0,"criteria":[{"id":"AC-1","status":"met"}]} | refuses |
        | reviews.1          | {"name":"security","verdict":"invalid","findings":0,"claims":[{"id":"CL-1","status":"verified"},{"id":"CL-2","status":"verified"}]} | refuses |

    Scenario: a record of a step that passed without a review is refused when the build gave claims
      Given a record of a step that passed with two verified claims, which the schema accepts
      When its field "reviews" becomes []
      Then the schema of the record refuses it
      When its field "claims" becomes {"valid":true,"given":[]}
      Then the schema of the record accepts it

    Scenario Outline: a record with claims, refused: <field> becomes <value>
      Given a record of a step with two claims that the schema accepts
      When its field "<field>" becomes <value>
      Then the schema of the record refuses it

      Examples:
        | field                  | value                                                                                     |
        | claims                 | {"valid":false,"given":[{"id":"CL-1","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},{"id":"CL-2","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]} |
        | claims.valid           | "yes"                                                                                     |
        | claims.extra           | true                                                                                      |
        | claims.given           | {}                                                                                        |
        | claims.given.0.sha256  | "aaaa"                                                                                    |
        | claims.given.0.extra   | true                                                                                      |
        | reviews.0.claims       | []                                                                                        |
        | reviews.0.claims       | [{"id":"CL-1","status":"verified"}]                                                       |
        | reviews.0.claims       | [{"id":"CL-2","status":"verified"},{"id":"CL-1","status":"verified"}]                     |
        | reviews.0.claims.1.status | "trusted"                                                                              |
        | reviews.0.claims.1.extra | true                                                                                    |

    Scenario: a record whose claims block was refused keeps no claim, and its reviews none
      Given a record of a step with two claims that the schema accepts
      When its field "claims" becomes {"valid":false,"given":[]}
      And its field "reviews.0.claims" becomes [{"id":"CL-1","status":"verified"}]
      Then the schema of the record refuses it
      When its field "reviews.0" becomes {"name":"correctness","verdict":"accept","findings":0}
      Then the schema of the record accepts it

    Scenario: a review that gives claim statuses in a record without claims is refused
      Given a record of a step that the schema accepts
      When its field "reviews.0.claims" becomes [{"id":"CL-1","status":"verified"}]
      Then the schema of the record refuses it

    Scenario Outline: claims given and reviewed as <ids>: <outcome>
      Given a record of a step with two claims that the schema accepts
      When the record gives the claims "<ids>", each with its status
      Then the schema of the record <outcome> it

      Examples:
        | ids            | outcome |
        | CL-1 CL-2 CL-3 | accepts |
        | CL-1           | accepts |
        | CL-2           | refuses |
        | CL-1 CL-3      | refuses |
        | CL-2 CL-1      | refuses |
        | AC-1           | refuses |
        | xCL-1          | refuses |
        | CL-1x          | refuses |

    Scenario: twenty claims are accepted, twenty-one refused
      Given a record of a step with two claims that the schema accepts
      When the record gives 20 claims, each with its status
      Then the schema of the record accepts it
      When the record gives 21 claims, each with its status
      Then the schema of the record refuses it

    Scenario Outline: a record with claims, accepted: <field> becomes <value>
      Given a record of a step with two claims that the schema accepts
      When its field "<field>" becomes <value>
      Then the schema of the record accepts it

      Examples:
        | field                     | value                                            |
        | reviews.0.claims.1.status | "not_checked"                                    |
        | reviews.0.claims          | [{"id":"CL-1","status":"refuted"},{"id":"CL-2","status":"verified"}] |
        | claims.valid              | true                                             |

  Scenario Outline: A subscription receipt binds the client and observed usage to its builder
    Then the recorded subscription fixture "<case>" is "<result>"

    Examples:
      | case | result |
      | completed | accepted |
      | interrupted without usage | accepted |
      | review role | refused |
      | native review | accepted |
      | native scout | refused |
      | docker builder | accepted |
      | implicit backend | refused |
      | unknown backend | refused |
      | invalid review id | refused |
      | build with review id | refused |
      | duplicate review id | refused |
      | mixed provider | refused |
      | missing client | refused |
      | missing usage | refused |
      | missing responses | refused |
      | known price | refused |
      | foreign model | refused |
      | substituted response model | refused |
      | skipped request | refused |
      | input total | refused |
      | output total | refused |
      | empty completion | refused |
      | failed completion | refused |
      | incomplete observed | accepted |
      | failed observed | accepted |
      | legacy unknown cost | refused |
      | legacy client | refused |
      | legacy responses | refused |
      | legacy usage | refused |
      | mixed terminals | refused |
      | mixed models | refused |
      | with tokens | refused |

  Scenario Outline: the tokens kept for the record: a name the record refuses adds to other, an unknown makes its key unknown: <case>
    Then the public tokens of <tokens> are <public>

    Examples:
      | case                         | tokens                                                                                                                          | public                                                                    |
      | two refused names            | {"Evil Model":{"input":1,"cacheCreation":2,"cacheRead":3,"output":4},"claude x":{"input":10,"cacheCreation":20,"cacheRead":30,"output":40}} | {"other":{"input":11,"cacheCreation":22,"cacheRead":33,"output":44}} |
      | an unknown first             | {"Evil Model":null,"claude x":{"input":1,"cacheCreation":1,"cacheRead":1,"output":1}}                                          | {"other":null}                                                            |
      | an unknown after             | {"claude x":{"input":1,"cacheCreation":1,"cacheRead":1,"output":1},"Evil Model":null}                                          | {"other":null}                                                            |
      | __proto__                    | {"__proto__":{"input":1,"cacheCreation":0,"cacheRead":0,"output":0}}                                                            | {"other":{"input":1,"cacheCreation":0,"cacheRead":0,"output":0}}          |
      | kept names, sorted           | {"claude-z":{"input":1,"cacheCreation":0,"cacheRead":0,"output":0},"claude-a":null}                                            | {"claude-a":null,"claude-z":{"input":1,"cacheCreation":0,"cacheRead":0,"output":0}} |

  Scenario: a session measured without tokens records neither tokens nor a share
    Then building the Step record of a Claude session without tokens records neither tokens nor a share

  Scenario: The published response list is independent of the builder collector
    Then building the Step record snapshots the response list and preserves missing evidence
