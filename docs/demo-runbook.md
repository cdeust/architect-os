# Demo runbook: from an intent to a pull request on a third-party repository

This page replays, in one sitting, the loop a client sees: an intent in plain words, Spec drafting a Define and a Plan
that another model reviews, the operator approving the Plan at a terminal, the host admitting the Step, a Builder
session writing the change, checks without a model and an independent review, then a pull request opened on the
target repository. It was rehearsed on 18 December 2026 against `cdeust/clsx-aos-demo`
([journal §278](design/journal/278.md)); the figures below are those of that rehearsal, which ran a Spec producer
that still asked clarifying questions and took a plain description. The producer is now pinned at Spec #489
([journal §324](design/journal/324.md)): the steps below follow it, and no run at that pin has played them yet.

**The reliable path.** Of the two tiny planning runs of the rehearsal, which shared the same launcher, intent and size, one reached a reviewed Plan and
one stopped at Spec's own review. Planning live in front of the client therefore succeeds about one time in two, as
measured on these two runs. Play steps 1 to 5 beforehand and open the meeting at step 5, with a Plan already reviewed.

The page drives the packaged command `plugins/architect-os/cli/architect-os-deliver`, the one the `deliver-feature`
skill of the plugin runs. Every subcommand ends in the same host entries as the low-level commands of
[Define](define.md) and [Plan](plan.md).

## What the operator alone does

These acts belong to the operator. No session, script or assistant may perform them (`CLAUDE.md`, hard boundaries):

- **Approving the Plan.** `plan-approve` prints the Markdown Plan and waits for `approve` typed at a terminal. Redirected
  input or output records no decision (`PLAN_APPROVAL_TERMINAL_REQUIRED`), and no command accepts the path of a decision
  file ([journal §172](design/journal/172.md)). The rehearsal stopped there. Everything after the approval below is
  expected output, taken from the offline scenarios and from the real run of 6 December 2026
  ([journal §162](design/journal/162-premiere-boucle-reelle-clsx.md)). This rehearsal did not measure it.
- **Answering Spec and accepting each gate.** Every question of Spec, the intent, the specification and the Plan are
  answered at the operator's terminal; each accepted gate is one commit of the host on `step/$NAME`, with its receipt
  in the host authority directory, and the Step refuses a branch without the three in order
  ([journal §333](design/journal/333.md)). An accepted gate cannot be replaced: to correct an accepted specification,
  plan again under a new name. At a gate, only a word typed after its prompt answers: all the terminal held before the
  prompt, lines typed ahead and a line begun alike, is dropped, and an empty line asks again.
- **Accepting the intent.** `plan-start` shows the intent as Define will read it, with the digest of the file and of
  the text, and waits for `accept` typed at a terminal. Without a terminal it refuses, and any other word stops it; the
  rules of reading and refusal are in [journal §191](design/journal/191.md). Only the requester's final correction belongs in an accepted
  intent: otherwise stop and write a new file. An intent already accepted receives no scope question (`feasibility_focus`, the
  epic question) from the pinned Spec; it still receives the clarification questions of its size, answered in step 4.

## Prerequisites (the day before)

| What                                                                        | How                                                                                                                         | Check                                                                    |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| The launcher holds the panel route of journal §279 (pull request #294)      | a clean checkout of `main` that contains §279, at one commit from step 3 to step 7                                          | `tools/plan/models.json` names `panel_reviewer`                          |
| Node of `.nvmrc`, Git 2.40 or later                                         | [Workstation](workstation.md)                                                                                               | `./aos` refuses a Node that is not admitted (`RUNTIME_NODE_UNSUPPORTED`) |
| A runtime root of 43 bytes or fewer, on a volume with more than 32 GiB free | `D=$(mktemp -d /short/path/on/a/large/volume/dmo-XXXX)`, then `mkdir "$D/r"` and its marker ([Workstation](workstation.md)) | `./aos -- npm ci --ignore-scripts` exits 0                               |
| The launcher type-checks (a prerequisite)                                   | `./aos -- npm ci --ignore-scripts`, then `./aos -- npm run typecheck`                                                       | the typecheck exits 0                                                    |
| The API key command, for `ARCHITECT_OS_CLAUDE_AUTH=api-key`                 | `~/.config/architect-os/api-key-command.json`, mode 0600, written by the owner ([journal §197](design/journal/197.md))      | the smoke test below answers `OK`                                        |
| The Spec producer pinned at `aca8e7d9`                                      | [Pin the Spec producer](define.md#pin-the-spec-producer), run from `$D`                                                     | `mcp-server/index.js: OK` twice, in about 5 s                            |
| GitHub CLI signed in as an account that can push to the target              | `gh auth status`                                                                                                            | `gh pr list -R cdeust/clsx-aos-demo` answers                             |
| The target repository cloned once, as `TARGET_CLONE`                        | `git clone https://github.com/cdeust/clsx-aos-demo.git`, remote `origin`                                                    | `git -C "$TARGET_CLONE" fetch origin` exits 0                            |

The smoke test costs a few cents. It proves that the host proxy reads the key without anyone seeing it:

```sh
export ARCHITECT_OS_RUNTIME_ROOT="$D/r" ARCHITECT_OS_CLAUDE_AUTH=api-key
./aos -- npm run review -- -p "Reply with the single word OK." </dev/null
```

Expected: `OK` after about 8 s.

**Play the planning before the meeting.** Planning a tiny change takes about 5 minutes of drafting and review, with
nothing to show until it ends, and one of the two rehearsal runs stopped on Spec's side (failures below). Running it
live remains possible; the choice is the founder's.

**Keep one launcher commit.** The approval binds the Markdown that the launcher renders. Run steps 5 to 7 from the
same launcher commit. A launcher whose rendering of the Plan changed since the approval refuses it
(`PLAN_APPROVAL_MISMATCH` or `ADMIT_APPROVAL_MISMATCH`), and a new approval is then needed.

## The run, command by command

Set once per shell. `L` is the trusted launcher checkout, `P` a private directory of mode 0700 outside every checkout,
`S` the staged Spec producer and `W` the Step worktree of the target:

```sh
export ARCHITECT_OS_RUNTIME_ROOT="$D/r" ARCHITECT_OS_CLAUDE_AUTH=api-key
L=/absolute/path/of/the/launcher/checkout
AOS="$L/plugins/architect-os/cli/architect-os-deliver"
P="$D/p"; mkdir -m 700 "$P"
S="$D/spec-aca8e7d9eabbad1c4c246874d142571bc08e1213"
NAME=map-entries-demo   # a new name for every run: a delivered branch aos/<name> is never reused
TARGET_CLONE=/absolute/path/of/the/clsx-aos-demo/clone
```

### 1. Prepare the target worktree (host, about 1 s, no model)

```sh
cd "$L" && ./aos -- node scripts/prepare-project.mjs "$TARGET_CLONE" "$NAME"
W="$TARGET_CLONE/.claude/worktrees/$NAME"
```

Expected: `{"status":"prepared",…,"branch":"step/<name>",…,"initialized_reflection":true}`.

What the client sees: a new branch of their repository with an empty reflection ledger committed on it. Nothing is
pushed.

### 2. The target description and the acceptance check (operator)

`$P/target.json` names the repository, its destination and what a delivery requires. For clsx, set
`"repository": "cdeust/clsx-aos-demo"` and
`"requires": {"step": {"outcome": "passed", "checks": [<the test check>]}, "gate": "none", "ci": "none", "identity": "operator"}`,
with `"skills": "none"`. Take the other fields from `tools/deliver/examples/third-party-target.json`. The check is
declared there by its command and limit, the form of a check of the Step:
`{"name":"test","command":["node","--input-type=module","-e","<the text below>"],"limitSeconds":60}`. The target is
its one source: the request copies it into the policy, and admission refuses a Step that plays another command under
that name ([journal §280](design/journal/280.md)).

The check `test` is the requester's acceptance test, written before any model runs. Its program is one argument of at
most 300 characters:

```text
import {clsx as c} from './src/index.js';import l from './src/lite.js';const r=JSON.stringify([c(new Map([['a',1],['b',0],['c',1]])),c('x',[new Map([['y',1],['n',0]])],{z:1}),l('a',new Map([['b',1]]),'c')]);if(r!=='["a c","x y z","a c"]'){console.error(r);process.exit(1)}
```

What the client sees: run in `$W` with `node --input-type=module -e '<that text>'`, it prints `["","x z","a c"]` and
exits 1. The test is red before any model writes a line.

### 3. The intent and the planning request (host, about 1 s, no model)

The intent is a file in the form of `plugins/architect-os/templates/intent.md`, written in `$P` (private, mode 0700,
outside every checkout), with `Status: ready`. The `capture-intent` skill of the plugin writes it with the requester.
For the demo:

```sh
cat > "$P/intent.md" <<'EOF'
# Intent: Map support in clsx

Author: Demo operator, Architect OS

Status: ready

## Problem

clsx accepts strings, numbers, arrays and objects, but not a Map: a caller who holds a Map of class names must convert it by hand first.

## Proposed outcome

clsx accepts a Map anywhere it accepts an object, including inside arrays: each entry whose value is truthy adds its key as a class name, in insertion order, and falsy entries add nothing.

## Affected users and systems

Callers of clsx, and src/index.js. The lite build (src/lite.js) is not touched.

## Constraints

The lite build (src/lite.js) must not change. Keep the code as small as the existing toVal function. Size of the change: low.
EOF
```

Then the request, with the pinned revision and the intent in place of a description:

```sh
"$AOS" request --launcher "$L" --step "$NAME" --intent "$P/intent.md" \
  --spec-revision aca8e7d9eabbad1c4c246874d142571bc08e1213 \
  --request-out "$P/request.json" --policy-out "$P/policy.gen.json" \
  --target "$P/target.json" --worktree "$W" --quota 60 --request-size tiny
```

`--intent` and `--feature` exclude each other (`FEATURE_OR_INTENT`). The rehearsal passed its intent as a plain
`--feature` description, which carries no acceptance (and so could receive the scope question); an intent file is what the host
can have accepted at the terminal.

Expected:
`{"status":"prepared",…,"billing":"api-key","models":{"drafter":"claude-fable-5-2","plan_reviewer":"claude-opus-5-5","plan_panel_reviewer":"claude-sonnet-5-5","build":"claude-sonnet-5-5","review":"claude-opus-5-5"}}`.

The request writes the policy with the `test` check of the target: use `policy.gen.json` as `$P/policy.json`, unedited
(`cp "$P/policy.gen.json" "$P/policy.json"`). A target that names a check without its command is refused here, before any
model (`FEATURE_TARGET_CHECK_UNDECLARED: test`).

`--request-size tiny` is the size of this change: four sections and four to five clarifications (`clarificationRange` [4, 5] in Spec's `request-size.ts`). The request requires a size
(`FEATURE_REQUEST_SIZE_REQUIRED`); a standard PRD of eleven sections failed its own review in the rehearsal (failures
below).

`billing` is how the host pays the planning turns, read from `ARCHITECT_OS_CLAUDE_AUTH` (`api-key` here, `subscription`
under `oauth` or unset); the request writes it for every account ([journal §283](design/journal/283.md)). Run
`plan-start` under the same mode: a request prepared under another mode is refused before Spec starts
(`SPEC_BILLING_MISMATCH`).

What the client sees: the five models of the run and who pays them, named before any session starts.

### 4. Spec: acceptance of the intent, clarifications, Define, Plan, independent review (real models)

```sh
cd "$W" && "$AOS" plan-start --launcher "$L" --worktree "$W" --session "$NAME" \
  --spec-root "$S" --request "$P/request.json"
```

Run it in the operator's own terminal. The host prints the intent as Define will read it and its two digests, then
asks `Type accept to start Define with this revision, or stop to correct it:`. Type `accept` and press Enter: the host commits the
intent as `steps/$NAME/intent.md` on `step/$NAME` ([journal §333](design/journal/333.md)). Spec then receives the
accepted intent and skips its scope question, then asks its clarifications **in the same terminal**: each question is
shown with its numbered options; type a label, the numbers of the options, or your own words where the question admits
them. No file answers Spec: `--answer` is refused by name (`SPEC_ANSWER_ARGUMENT_REFUSED`). After an interruption,
`plan-resume` takes up the same session, at a terminal too:

```sh
cd "$W" && "$AOS" plan-resume --launcher "$L" --worktree "$W" --session "$NAME" \
  --spec-root "$S" --request "$P/request.json"
```

After the clarification rounds Spec asks `Asked 4 questions. Proceed?`. Answer `proceed`, then wait for the drafting by
`claude-fable-5-2`, the review by `claude-opus-5-5` and the self-check. Once its review passed the Define, Spec stops
on `define_acceptance`: the host shows the specification, `spec.md` as a person reads it, and asks you to type
`accept`. On `accept` it commits `steps/$NAME/spec.md` on the branch and lets Spec draft the Plan from that Define; any
other word stops the run (`failed`). Expected at the end (exit 0):

```text
{"status":"reviewed","run_id":"run_…","step":"<name>","define":"$D/r/state/spec-planning/<name>/define.json","reviewed_plan":"…/reviewed-plan.json"}
```

A `question` is the normal behaviour of the clarification, not a sign of a wrong producer: a producer other than the
pinned one is refused before it starts, by `SPEC_BUNDLE_MISMATCH` ([Pin the Spec producer](define.md#pin-the-spec-producer)).
The pinned source gives a tiny run four to five clarification rounds and no scope question. The owner's replay at the
pin (`npm run plan:pinned`, every model turn canned, journal §333) played four rounds, `proceed` and the gate of the
specification; its request carried no accepted intent file, so Spec also asked the kind of document first. The rounds, the answers below and the drafting time (about 3 min 40 s) are those of the rehearsal's producer.

The rehearsal answered these questions; their wording changed from run to run. They fit the intent of step 3:

| Question (theme)                                                               | Answer given                                                 |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| A truthy entry whose key is not a string                                       | coerce the key by concatenation, as object keys              |
| How to recognise a Map                                                         | `instanceof Map` in the current realm                        |
| Change the TypeScript declarations?                                            | no, runtime only                                             |
| Size criterion, or engines without a global `Map` (the fourth question varied) | one branch inside `toVal`, no byte limit; or guard the check |

Every `plan-start` and `plan-resume` the host accepts ends its standard error, whatever its outcome, with the cost of
that command and of the planning so far (the start and every resume of the session). Replayed as one command over the 79
lines of the rehearsal's usage journal, the four runs below, it reads:

```text
architect-os plan:spec: estimated cost at the public API price (https://platform.claude.com/docs/en/about-claude/pricing, read on 2026-12-18), not an invoice, billed as subscription: this command 12.9373 to 16.3076 USD over 79 answers; the planning so far 12.9373 to 16.3076 USD over 79 answers; unpriced so far: none; unreadable lines so far: 0
```

The figure is a range because the proxy's record does not say whether a cache write was for five minutes or for an
hour. Another session using the same runtime root at the same time would add its answers to the figure. A journal the
host cannot read gives `estimated cost unavailable (PLAN_COST_UNAVAILABLE)`, and the outcome stands.

Copy both files to `$P` (`cp … "$P/define.json"`, `cp … "$P/reviewed-plan.json"`). Every later command reads the
copies.

What the client sees: their own decisions asked back to them, then a Define and a Plan that a model other than the
author reviewed.

### 5. The Plan the client reads (host, about 2 s, no model)

```sh
"$AOS" plan-summary --launcher "$L" --define "$P/define.json" --plan "$P/reviewed-plan.json" --policy "$P/policy.json" > "$P/plan.md"
```

Expected: `# Plan: <name>`, a sentence saying the page was laid out from the plan data without a model, the plan
fingerprint (the SHA-256 of the execution manifest the approval binds) and the planning run, then the parts of the Plan
form in plain words: `## What will be done`, `## How it will be checked`, `## What is required`, `## Work items`,
`## Acceptance criteria (n)`, `## Files that will change`, `## Risks`, `## How the work is carried out` (who builds,
which checks run, who reviews, then the exact settings), `## Questions answered before building`,
`## Independent review of this plan`, and `## Words used on this page`, which defines every term the page uses. Each
part opens with one sentence that says what it holds. The sentence after the opening one names the texts the review
receipt binds and, from that receipt, the models that drafted them and those that reviewed them, or says that their
author is not recorded; the next says that the scout questions and the settings come from the operator's policy file, or
from the host's defaults, each marked `(host default)`, where the file sets nothing; no receipt binds them, the skills
of the target apart; the provider the host gives a session that names none is marked so too. Text a model wrote is
quoted as written in an indented code block, each line four spaces in, after an empty line: no heading, paragraph or
item of the host is that far in, on the terminal or on GitHub, the nested items of the exact settings apart, and it has no heading, image, tag, link, mention, issue reference, emoji or
formula of its own (journal §282). A text that
hides characters a person cannot see is refused before the page is shown, by its code point and the path of its field.

**Where Codebase plugs in.** `plan prepare-graph` ([Plan](plan.md)) reads the tree of the target with the pinned
Codebase under srt and prints, beside the preview, which files of `## Files that will change` the graph knows and which it
does not. It is data, outside the Markdown the client approves: a file the Plan creates is unknown by right. The risk
"The repository was not inspected for this proposal" still stands in the Markdown, because the preview does not feed the
graph back into the Plan yet. Point to that line.

What the client sees: the Plan in Markdown, the only thing they are asked to approve. Open `$P/plan.md` and read it
with them, in order: what will be done, what is required, the acceptance criteria, the files, the risks. Their
agreement, or the corrections they ask for, decides step 6. A correction means a new planning session, never an edit of
the files. The same document, byte for byte, is written beside the bundle at materialize and committed by the host
with the Step, as `steps/<name>/plan.md`, next to `steps/<name>/spec.md`, the specification alone: both are readable on
GitHub in the pull request.

### 6. Approval (operator, at a terminal)

Before the approval, both following commands refuse by name and write nothing:

```text
"$AOS" plan-materialize … --step-folder "$P/intake/$NAME"   ->  architect-os plan: PLAN_NOT_APPROVED   (exit 2)
"$AOS" plan-approve … </dev/null                           ->  architect-os-deliver: PLAN_APPROVAL_TERMINAL_REQUIRED (exit 2)
```

That is the boundary to show. The operator then types, in their own terminal:

```sh
"$AOS" plan-approve --launcher "$L" --define "$P/define.json" --plan "$P/reviewed-plan.json" --policy "$P/policy.json" \
  --worktree "$W"
```

It first checks that `step/$NAME` holds the accepted intent and specification, each with its receipt, and that the
Plan's `spec.md` is the accepted one. It prints the same Markdown and asks for confirmation on standard error. Type
`approve` and press Enter. The host commits `steps/$NAME/plan.md` on the branch with its receipt, then the issuer
records `approval.<approval_sha256>.json` in `~/.config/architect-os/step-admission`, a directory that every sandbox
profile denies to the sessions.

### 7. Materialize, admit, Step, deliver (after the approval)

```sh
mkdir -m 700 "$P/intake"
"$AOS" plan-materialize --launcher "$L" --define "$P/define.json" --plan "$P/reviewed-plan.json" --policy "$P/policy.json" --step-folder "$P/intake/$NAME"
"$AOS" admit --launcher "$L" --define "$P/define.json" --plan "$P/reviewed-plan.json" --policy "$P/policy.json" \
  --step-folder "$P/intake/$NAME" --worktree "$W" --target "$P/target.json"
```

Expected from `admit`: `{"status":"issued","step":"<name>",…,"path":"<receipt>","approved_sha256":"…"}`. The host
re-derives the approval and the specimen proof twice, in memory, before it seals the receipt.

```sh
cd "$W" && "$AOS" run-step --launcher "$L" --worktree "$W" --step-folder "$P/intake/$NAME" --receipt "<receipt>"
```

Expected: `{"status":"passed","step":"<name>","passes_run":1,"record":"steps/<name>/record.json","commit":"…","costUsd":…,"durationSeconds":…}`.
On 6 December 2026 this took 59 s and $0.2359: build `claude-sonnet-5-5` in 17 s, three checks without a model in
1 s each, review `claude-opus-5-5` in 42 s, 16 criteria out of 16 met. A refused pass is relaunched by the host with
its refusal brief, at most three passes; the output then says `passes_run`.

```sh
cd "$W" && "$AOS" deliver --launcher "$L" --worktree "$W" --step "$NAME"
```

Expected: `outcome: "delivered"`, the branch `aos/<name>` pushed and a pull request opened on `cdeust/clsx-aos-demo`.
Its body is rendered by the host from `steps/<name>/record.json`: sessions and costs, checks, verdicts per criterion,
inputs and launcher digests. No model wrote it. Nothing is merged.

What the client sees: a pull request whose description says who wrote what, what was checked without a model, what the
independent review found, and what it cost.

## Duration and cost observed

Costs below are list-price estimates. They multiply the tokens that the host proxy records per call in
`$D/r/state/usage.jsonl` by the public per-million-token rates: Fable 5.2 at $8 input, $40 output, $10 cache write and
$0.20 cache read; Opus 5.5 at $4, $20, $5 and $0.20; Sonnet 5.5 at $2, $10, $2.50 and $0.10. They are not an invoice.
They price every cache write at the 5-minute rate (the replay above gives $12.94 for the four runs, the table's
rounded rows $12.92); at the 1-hour rate they would cost $16.31. Since §283 `plan:spec` prints this estimate itself, from `tools/define/pricing.json`.

The four runs ran the producer pinned before §324, with a plain description and Spec's clarifications (the column below). Their figures are the only ones measured; none is a run of the producer pinned at `aca8e7d9`.

| Run | Launcher           | Size     | Clarifications | Outcome                                               | Wall time   | Model calls                | Estimated cost |
| --- | ------------------ | -------- | -------------- | ----------------------------------------------------- | ----------- | -------------------------- | -------------- |
| r1  | `main` before §279 | standard | 8              | failed: `architecture_panel_route_required`           | 14 min 30 s | 22 Fable                   | $4.86          |
| r2  | §279               | standard | 8              | `needs_attention`: Spec's review bound                | 11 min 30 s | 22 Fable, 4 Opus, 1 Sonnet | $5.14          |
| r3  | §279               | tiny     | 4              | `reviewed`                                            | 4 min 40 s  | 11 Fable, 4 Opus           | $1.37          |
| r4  | §279               | tiny     | 4              | `needs_attention`: Spec's review, `missing_edge_case` | 5 min 07 s  | 10 Fable, 4 Opus           | $1.54          |

Total for the four runs: about $12.92. Measured repeatability of the tiny path: one reviewed Plan in two runs with the same inputs.
Their Defines differ: Spec's fourth question changed (a size criterion in r3, engines without a global `Map` in r4),
and so did the answer. r4's review refused a gap that does not depend on that question: a `Symbol` key, which r3's Plan
lists as an uncovered risk and r3's review let pass.

Planned for the meeting, from a reviewed tiny run: about 5 min and $1.40 of planning, then the Step (59 s and $0.24 on
6 December 2026) and the delivery (a few seconds, no model).

## Known failures and their answer

| Symptom                                                                                     | Cause                                                                                                                                            | Answer                                                                                                                                             |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `failed`, `architecture_panel_route_required` after about 10 min of drafting                | The launcher predates §279: the request names no second judge for an architecture claim                                                          | A launcher holding §279 (#294), then a new request and session                                                                                     |
| `needs_attention`, `semantic_review: prompt_too_large`                                      | A standard PRD exceeds the 50 000 characters of one Spec review; the size is the operator's choice (`--request-size`)                            | `--request-size tiny` for a change of this size                                                                                                    |
| `needs_attention`, `Define identifiers must be unique` or an acceptance without requirement | The drafted Define is invalid and Spec stops it; seen once, on a standard run                                                                    | None on the host: a new run can fail the same way. Not yet reported to the Spec repository                                                         |
| `needs_attention`, `semantic_review: missing_edge_case`                                     | Spec's semantic review found a behaviour the Define leaves open (here a `Symbol` key); `needs_attention` is terminal, with no question to answer | None on the host: a new run can fail the same way. Use the Plan reviewed beforehand. State the edge in the intent only if the requester decides it |
| `PLAN_APPROVAL_TERMINAL_REQUIRED`                                                           | `plan-approve` run without a terminal (a script, an assistant, a pipe)                                                                           | The operator runs it in their own terminal                                                                                                         |
| `SPEC_DEFINE_UNREAD`                                                                        | The terminal closed or dropped at the gate of the specification, before a line was typed                                                         | `plan-resume` at a terminal: Spec was not answered and asks again                                                                                  |
| `PLAN_NOT_APPROVED`                                                                         | `plan-materialize` or `admit` before the approval, or a source changed after it                                                                  | Approve the Plan as shown; a changed source needs a new approval                                                                                   |
| `PLAN_APPROVAL_EXISTS` or `PLAN_APPROVAL_MISMATCH`                                          | An approval of the same Plan exists, or the renderer changed since                                                                               | Remove that one file from `~/.config/architect-os/step-admission` by hand, then approve again                                                      |
| `SPEC_BILLING_MISMATCH`                                                                     | `plan-start` or `plan-resume` runs under another `ARCHITECT_OS_CLAUDE_AUTH` than `request` did                                                   | Export the same mode as for `request`, or prepare the request again under this mode                                                                |
| `FEATURE_CLAUDE_AUTH_INVALID` or `SPEC_CLAUDE_AUTH_INVALID`                                 | `ARCHITECT_OS_CLAUDE_AUTH` is neither `oauth` nor `api-key`                                                                                      | Set it to `oauth` or `api-key`, or unset it for the subscription                                                                                   |
| `FEATURE_TARGET_CHECKS_REQUIRED`                                                            | `target.json` requires no check (`"checks": "none"`): nothing would judge the change before delivery                                             | Declare the acceptance check in the target by its command and limit, then request again                                                            |
| `FEATURE_TARGET_CHECK_UNDECLARED: <names>`                                                  | `target.json` requires a check by its name alone, without its command                                                                            | Declare the check in the target by its command and limit, then request again                                                                       |
| `ADMIT_TARGET_CHECKS_MISSING` or `ADMIT_TARGET_CHECK_CHANGED`                               | `policy.json` lacks a check `target.json` requires, or plays another command or limit under its name                                             | Use the policy the request wrote, unedited: the policy is part of the approval                                                                     |
| `API_KEY_COMMAND_NOT_NATIVE`                                                                | A macOS update changed the program pinned by the key command file                                                                                | Only the owner rewrites the file; stop the preparation                                                                                             |
| `RUNTIME_ROOT_TOO_LONG`                                                                     | Runtime root over 43 bytes                                                                                                                       | `mktemp -d /short/path/on/a/large/volume/dmo-XXXX`                                                                                                 |
| `SPEC_BUNDLE_MISMATCH`                                                                      | The staged Spec is not the pinned bytes                                                                                                          | Stage it again from the pinned revision                                                                                                            |
| Delivery refuses an existing `aos/<name>` branch                                            | A name delivered before                                                                                                                          | A new `NAME` for every run                                                                                                                         |

## After the demo

Stop only the processes this session started, never by name pattern. Keep `$P` until the pull request is closed: the
admission receipt binds the path of `target.json`. Copy `state/usage.jsonl` before removing the runtime root `$D/r`.
Close the rehearsal pull requests and keep the demo one.
