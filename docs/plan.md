# Prepare and approve one Step input bundle

After installing the pinned dependencies and running `./aos -- npm run typecheck`, select a trusted installed producer bundle and a saved run whose specification has passed the readiness check at the producer's pending implementation gate. For a compatible producer, save the accepted JSON output of [Define](define.md) and the verified proposal for the same run and Step. Keep the exact file bytes, including the trailing newline.

```sh
./aos -- npm run --silent define -- "$RUN_ID" "$PLUGIN_ROOT" "$BUNDLE_SHA256" > define.json
./aos -- npm run --silent plan:proposal -- "$RUN_ID" "$PLUGIN_ROOT" "$BUNDLE_SHA256" delivery define.json > proposal.json
```

The reader requests `get_pipeline_state(format: "verified_plan_v1", plan_step: "delivery")`. It checks the run, Step name, and the producer's SHA-256 values for the saved Define, proposal and binding. A refused projection exits with empty stdout. These digests check consistency with the operator-selected producer. The operator can also supply a proposal using the schema below. Prepare the preview with:

```sh
./aos -- npm run --silent plan -- prepare define.json proposal.json policy.json > preview.json
```

For model-assisted drafting, [choose Claude, GPT or Gemini](plan-models.md).

The proposal has one Step name, an objective, an observable verification and the acceptance IDs for the work. The first slice plans one coherent Step that covers every criterion in the handoff once. A criterion can refer to several requirements.

```json
{
  "step": "delivery",
  "objective": "Deliver the commit accepted by the gate.",
  "verification": "Observe a CI-only stop and check the commit against the evidence.",
  "acceptance_ids": ["AC-001", "AC-002", "AC-003"]
}
```

A proposal may also name, after `acceptance_ids`, the `files` its Step expects to touch and its `risks` (Anthropic's AI-native SDLC playbook, p. 19-20); both are optional and read as written, with the rules of their producer, Spec (journal, §230). `files`: at most 64 repository paths of at most 256 characters, each in printable ASCII, relative, with no backslash, no colon, no leading `~`, no empty, `.` or `..` segment (so no leading or trailing `/` and no `//`), no `.git` segment in any case, with trailing dots or spaces, or as the short name `.git~1` (`.gitignore`, `.github/x.yml` and `a.git/x` are allowed), no segment that starts with `-`, no leading or trailing blank, and no two paths equal once case is ignored; `*`, `?`, `[` and `]` are allowed (`pages/[id].tsx`). `risks`: at most 16 lines of at most 300 characters, each holding a letter or a digit, with no control, format, line or paragraph separator, surrogate, private-use, unassigned, default-ignorable (fillers and variation selectors, the emoji presentation selector U+FE0F included: `⚠️` is refused, `⚠` is not) or blank Braille character. One refused file or risk refuses the whole proposal, at the producer (its review stops) and here. A path is data: nothing in Plan or Step gives it to git or to a shell. A refusal names its rule: `PLAN_INPUT_INVALID: PLAN_FILE_COLON`, `PLAN_FILE_OPTION_SEGMENT`, `PLAN_FILE_PARENT_SEGMENT`, `PLAN_FILE_DUPLICATE`, `PLAN_RISK_FORBIDDEN_CHARACTER`, `PLAN_RISK_WITHOUT_LETTER_OR_DIGIT`, and the others of `packages/contracts/src/plan.ts`; a key no schema declares is `PLAN_INPUT_INVALID: PLAN_PROPOSAL_UNKNOWN_KEY`. Both lists enter the brief, hence the approval fingerprint.

The host policy is a JSON object with `step` (build, scouts, checks, reviews and parallelism) and `scout_questions`, mapping each configured scout name to the contents of its question file. Use an empty object for questions when the policy has no scouts. The operator chooses the policy file that supplies models, effort, commands, limits and reviews. Both proposal and policy reject a `tickets` field: the proposal with `PLAN_INPUT_INVALID: PLAN_PROPOSAL_UNKNOWN_KEY`, the policy with `PLAN_INPUT_INVALID`. When the Define handoff contains tickets, Plan copies its validated array in order to the brief and `step.json`. Each ticket retains its own estimate and prerequisites. Plan still prepares one Step for all criteria.

The preview contains the exact UTF-8 output texts and their manifest. The manifest binds the Define run and Step name to SHA-256 fingerprints of the three source files and every output file. The approval fingerprint is SHA-256 of the manifest encoded by `JSON.stringify`. Keep the preview and the decision file with the planning evidence outside the repository's `steps/` archive.

Read the human Plan in Markdown, then approve it in a terminal. The approval is a separate action; answering a clarification does not approve the Plan.

```sh
PRIVATE=/absolute/physical/path/of/a/private/directory   # [see below](#where-the-host-writes)
./aos -- npm run --silent plan -- summary define.json proposal.json policy.json > "$PRIVATE/plan.md"
./aos -- npm run --silent plan -- approve define.json proposal.json policy.json "$PRIVATE/decision.json"
```

`plan summary` prints the objective, verification, requirements, tickets, acceptance and their requirement links, the files and the risks the proposal names (each a quoted JSON string on its own line, `None` when it names none), all execution policy fields and scout questions, independent planning review routes, and the full execution fingerprint. The titles and order of these parts come from the Plan form, `tools/plan/plan-form.json` (journal, §191). Its list of parts is closed: a form can rename and reorder them, never drop one. A part the form marks `required` and the Plan leaves empty is refused by its title (`PLAN_SECTION_REQUIRED: <title>`, and `ADMIT_PLAN_SECTION_REQUIRED` at admission); another empty part shows `None`. An unreadable form is `PLAN_FORM_INVALID` (`ADMIT_PLAN_FORM_INVALID`). `plan approve` presents the same bytes on standard output and asks on standard error. Type `approve` and press Enter to confirm (case-insensitive, outer whitespace ignored). Redirected input or output, refusal, EOF, overlong input or an input error leave no decision. The command creates a new file with mode `0600`, and only where no session writes: its path is absolute (`PLAN_DECISION_ABSOLUTE_REQUIRED`) and written as it resolves (`PLAN_DECISION_CANONICAL_REQUIRED`), and its directory sits in no Git checkout, linked worktrees included (`PLAN_DECISION_INSIDE_CHECKOUT`). Any other refusal of the directory (the conditions [below](#where-the-host-writes)), or an existing final path, a link included, is `PLAN_DECISION_WRITE_REFUSED`. These are the conditions `plan feature-request` puts on the request and the policy and `admit -- proof` on the specimen proof, checked by the same function (`tools/plan/src/infrastructure/private-output.ts`). The example names one destination, `$PRIVATE`, and uses it for the Markdown, the decision, and later the specimen proof and the admission: a bare name is refused, and so is a destination under the checkout you work in.

### Where the host writes

Every file the host creates at a path the operator names (the feature request and its policy, the approval decision, the specimen proof) goes through one function, `requirePrivateOutputs`, and is created exclusively with mode `0600`. The conditions, checked at the write (`admit -- proof` checks them first too, before any derivation):

- the path is absolute and written as it resolves, and its files share one parent that exists;
- the parent belongs to the account running the host (its real user, `process.getuid`, as in every check of the host), has mode `0700`, is reached through no link, sits in no Git checkout, and has no access list that lets another account in. On macOS an allowing entry of `ls -e` refuses, and the deny-only entry of a home directory does not. Where `ls` prints no entry but marks a `+` after the mode, `getfacl` reads the entries: a named entry of another account that writes (after the mask) refuses on any directory, any named entry or default entry refuses on the directory the file is created in, and a tool that is absent or fails refuses too. A platform that is neither macOS nor Linux, and a Linux file system whose mode carries `.` for a security context only, are not read by this check;
- every directory above it belongs to that account or to the superuser and no other account can write to it, so that nobody can put another directory in place of the private one between the check and the write. The sticky bit, as on `/tmp`, is enough to keep a shared directory in the chain.

The check reads the path, not a descriptor the host holds open: the second condition is what makes that sound. Any other refusal of the directory is `<prefix>_REFUSED`; `admit -- proof` names its refusals `ADMIT_SPECIMENS_OUTPUT_ABSOLUTE_REQUIRED`, `_CANONICAL_REQUIRED`, `_INSIDE_CHECKOUT` and `_REFUSED`, before any derivation, and writes nothing. On macOS, use the physical path rather than an alias such as `/tmp`.

The v2 decision binds the SHA-256 of the displayed Markdown and the SHA-256 of the execution manifest. Keep `plan.md`, the decision and the input files together as local evidence. Both `materialize` and `admit` re-derive and check the two digests before taking any action. Admission retains the validated versioned decision under the existing receipt approval field; Step checks the receipt and does not render the operator document. A v2 decision whose manifest matches but whose document no longer equals the one rendered now is refused by that cause, `PLAN_DOCUMENT_CHANGED` (`ADMIT_PLAN_DOCUMENT_CHANGED` at admission), not as an unapproved Plan: the sources are those approved, so the Plan form of the launcher (a part renamed or moved), its renderer or the decision file changed. Approve the displayed Plan again. The Files and Risks parts (journal, §230) changed the document of every Plan approved before them, not its manifest: such a decision is refused this way once, and the Plan is approved again as displayed. Existing v1 manual decisions retain manifest-only verification; they are not evidence of displayed Markdown. This local file is neither a cryptographic identity attestation nor the producer's implementation decision.

The schema-validated Anthropic preset in `tools/plan/models.json` declares `claude-fable-5-2` for planning, `claude-sonnet-5-5` and `claude-haiku-5-5` for normal and fast builds, and `claude-opus-5-5` for independent review. The plugin's `request` command delegates preparation to `plan feature-request`. It takes the feature as a description (`--feature`) or as an intent file (`--intent`, absolute), never both. Plan reads an intent in the form of `tools/plan/intent-form.json`, its one source; how the file is read, and what is refused, is written once, in `docs/design/journal/191.md`. Spec receives the canonical text of the intent as the feature description. Plan loads this preset (or an explicit alternate file), validates the requested routes with the same contracts used by planning and Step, and checks committed prompt specimens for the resulting Step policy. The check is not a receipt and does not replace Admit. The default fast route is declared but unavailable until its Haiku build specimen is held; a fast request does not fall back to normal. Successful preparation creates two new private files without replacing existing files. At execution time, `plan:spec` still uses its request file and Step uses its approved host policy. A model call also depends on the configured transport and account.

```sh
./aos -- npm run --silent plan -- materialize define.json proposal.json policy.json decision.json /absolute/intake/delivery
```

The destination must be new, match the approved Step name and stay outside every Git checkout, including linked worktrees and the `steps/` archive. Materialization revalidates the sources and output fingerprints before making the folder. It writes `brief.md`, configured scout questions and `step.json` last. `step.json` is the policy's Step with `acceptance` set to the approved `acceptance_ids`, in order; a policy that names its own is refused (`PLAN_INPUT_INVALID`): every review of the Step gives one status per criterion, and the host refuses a verdict that does not ([R2](design/exigences-spec.md)). Missing, refused or stale decisions produce exit 2 and leave the destination untouched. To start the sessions, run Step from the root of the target linked worktree. Set `LAUNCHER` to the absolute path of the trusted launcher checkout and pass the folder that Plan just materialized:

```sh
"$LAUNCHER/aos" -- npm --prefix "$LAUNCHER" run step -- /absolute/intake/delivery
```

Step requires the separately issued host receipt `ARCHITECT_OS_STEP_EVIDENCE`, bound to the target tree, input bytes, launcher, reviews and prompt specimens. `npm run admit` issues it ([below](#issue-the-step-admission-receipt)). Step reads the approved folder once and validates `step.json` before launching sessions. The target worktree must be clean and on a `step/<series>` work branch; at its end Step commits the pass and `steps/<name>/` on that branch. The host archives the input hashes and the optional tickets in `steps/<name>/record.json` in the target worktree. Ticket points and dependencies are recorded, not yet used: no code chooses a model, effort or command from them. Session models and commands come from the host policy. Under `ARCHITECT_OS_RUNTIME_ROOT`, reports and verdicts go to `state/steps/<run-id>/delivery/` and raw streams to `run/<run-id>/tmp/steps/delivery/`.

The offline integration scenarios cover Define to Step (`features/integration/define-plan-step.feature`) and the full Define, Plan, admit-with-target, scripted Step and Deliver loop on a third-party fixture tree against a local bare repository and scripted forge client (`features/integration/third-party-delivery.feature`). See the [producer report](../SPEC-PLUG-PRODUCER.md) for the rejected projections from the named checkout. Automated exploration before approval and a live run against GitHub remain future work.

## Preview an independently reviewed Spec Plan

Pass `reviewed-plan.json` in place of `proposal.json` to `plan prepare`, using the exact paired `define.json` written by the Spec planning host (`npm run plan:spec`, [Define](define.md#drive-spec-planning), which prints both paths). Plan verifies both reviews and the bound input bytes. With a matching local approval, `plan materialize` writes the folder as for a proposal. The folder starts nothing: Step refuses it until `npm run admit` has issued its receipt, which requires the specimen proof.

## Issue the Step admission receipt

Only a reviewed Plan can be admitted. Run the issuer from the trusted launcher checkout, the one whose `aos` will start Step, with the same Plan sources and decision, the materialized folder and the root of the clean linked worktree. First print the specimen proof and save it, [read it](#read-and-save-the-specimen-proof), then issue the receipt with that file:

```sh
./aos -- npm run --silent admit -- proof define.json reviewed-plan.json policy.json "$PRIVATE/decision.json" "$INTAKE/delivery" "$WORKTREE" "$TARGET" "$PRIVATE/specimens.json"
./aos -- npm run --silent admit -- define.json reviewed-plan.json policy.json "$PRIVATE/decision.json" "$PRIVATE/specimens.json" "$INTAKE/delivery" "$WORKTREE" "$TARGET"
```

`npm run admit` is a separate entry: `npm run step` never calls it, and a dependency rule lets only the issuing adapter of Plan import the issuer. Before it writes anything, the issuer:

- re-derives the manifest from the three sources as `plan prepare` does, and requires the reviewed Plan (`ADMIT_INPUT_INVALID`, `ADMIT_REVIEWED_PLAN_REQUIRED`). Each review must be by another model than its draft; the provider may be the same (owner decision of 30 November 2026, journal §144).
- requires the decision for that exact approval digest (`ADMIT_NOT_APPROVED`) and, for a v2 decision, the document the launcher's Plan form renders now (`ADMIT_PLAN_DOCUMENT_CHANGED`).
- requires a folder named for the Step and outside every Git checkout (`ADMIT_FOLDER_INVALID`). Step's own pre-session reader must accept it: no blank brief or scout question, no `STEP_CORRECTNESS_PROVIDER` (`ADMIT_STEP_REFUSED`). Its `brief.md`, `step.json` and scout questions must carry the approved digests (`ADMIT_INPUTS_MISMATCH`).
- requires the canonical root of a linked worktree whose tree is clean, and takes its fingerprint (`ADMIT_WORKTREE_INVALID`, `ADMIT_TREE_DIRTY`).
- requires a launcher checkout outside the target worktree (`ADMIT_LAUNCHER_INSIDE_WORKTREE`) and reads the launcher files that this Step will load (`ADMIT_LAUNCHER_UNREADABLE`).
- requires an absolute delivery target description path outside the worktree (`ADMIT_TARGET_INSIDE_WORKTREE`), valid UTF-8/JSON accepted by the target schema (only the launcher's committed `tools/deliver/targets/architect-os.json` may declare a gate; any host file declaring a gate is refused, `ADMIT_TARGET_INVALID`), and every Step check named in `requires.step.checks` present in `step.json` (`ADMIT_TARGET_CHECKS_MISSING`). The receipt binds `{ path, sha256, repository, destination }`.
- derives the specimen proof of every role that the Step launches from the replays committed in the launcher, `packages/sandbox/specimens/results.jsonl` and `specimens/evidence/`, verified exactly as `npm run specimens -- check` verifies them. A file that check refuses or cannot read is refused (`ADMIT_SPECIMENS_REFUSED`: a forged line, one changed evidence byte). Each role needs every specimen of its tool that names its model to be `held` (`ADMIT_SPECIMENS_NOT_HELD`: owed, stale, below the threshold, incomplete, unverified, or no specimen for that model). A replay always runs Claude Code and never renders a rubric, so a non-Claude build and a review by dimension have no derivable proof and are refused the same way. The issuer reads those files from the object store of the launcher checkout's `HEAD` commit, never from the disk: regular files only, each at most 4 MiB, valid UTF-8; a committed link or submodule refuses (`ADMIT_SPECIMENS_REFUSED`). It first refuses a `specimens/` folder whose disk differs from that commit, changed, untracked or ignored (`ADMIT_SPECIMENS_UNCOMMITTED`); like every `git status` of the host it carries `--ignore-submodules=all` and never enters a nested repository, whose recorded form the commit read refuses, so that the operator knows the receipt would not attest what is on disk; files git no longer looks at (`--assume-unchanged`, `--skip-worktree`) are read from the commit all the same. The derived proof must attest every role as Step will judge it, a review with a criteria case (`ADMIT_SPECIMENS_REQUIRED`), and the operator's `specimens.json` must be that proof, role by role, whatever the order of its roles and keys (`ADMIT_SPECIMENS_DISAGREE`; absent or not in the receipt's form: `ADMIT_SPECIMENS_REQUIRED`). The proof form prints it. The receipt carries the derived proof.
- applies the Step check to the sealed receipt (`ADMIT_EVIDENCE_MISMATCH`).

It then creates `<step>-<approved_sha256>.json`, mode 0600, in `~/.config/architect-os/step-admission`. That directory must be mode 0700, owned by the account running the host, canonical and outside the worktree (`ADMIT_AUTHORITY_UNSAFE`). The issuer writes under a temporary name in the same directory, created exclusively without following a link. It then links that file to the final name, so the final name appears only when complete and never replaces a receipt (`ADMIT_RECEIPT_EXISTS`). A failed write or link never leaves the final name (`ADMIT_RECEIPT_WRITE_FAILED`). If the temporary file cannot be removed, it remains, and Step never reads it. On success it prints `{"status":"issued","step",...,"path","approved_sha256"}`; set `ARCHITECT_OS_STEP_EVIDENCE` to that `path`. Exit codes: 0 issued, 2 refused with the code on stderr, 3 unexpected error.

The receipt is unsigned. The separation rests on two facts. Every srt profile denies the sessions `~/.config/architect-os`. Only the issuer module can seal a receipt: `step-admission.ts` only reads and checks it, and the dependency rule allows no other importer.

### Read and save the specimen proof

`specimens.json` is never written by hand. `npm run admit -- proof` takes the inputs of the issuance without that file and prints the proof the issuer derives for this Step, by the same function the issuance uses, so what you read is what your file will be compared with. Its standard output is one line of JSON and nothing else. Name a new file as the last argument (`"$PRIVATE/specimens.json"` above) and the host keeps that line in it, under the conditions of [where the host writes](#where-the-host-writes), after the derivation and only if it succeeded; it still prints the line. Kept, it is the `specimens.json` that `npm run admit` accepts for the same inputs. Redirecting the output of `npm run --silent` into a file instead also works, and then the destination is your shell's: without `--silent` npm prints its own banner before the proof, the saved file is not JSON and `npm run admit` refuses it (`ADMIT_SPECIMENS_REQUIRED`).

It goes through the checks of the issuance up to the derivation: the Plan sources and the decision, the folder, the worktree, the launcher and the committed replays, each with the code listed above, from `ADMIT_INPUT_INVALID` to `ADMIT_SPECIMENS_REQUIRED` for a derived proof Step would refuse. A refusal exits 2 with its code on stderr and leaves stdout empty, so a redirected file is then empty and `npm run admit` refuses it (`ADMIT_SPECIMENS_REQUIRED`). It seals nothing. The check of the sealed receipt (`ADMIT_EVIDENCE_MISMATCH`), the authority directory and the receipt belong to the issuance alone. It issues no receipt and makes no authority directory, and it changes no byte of the launcher checkout or of the target repository (its refs, index, working files and object store included, even on a dirty tree); the Step folder and the Plan sources keep their bytes. The read-only tree fingerprint (`fingerprintTree`) works in a temporary index and a throwaway object directory under the run's temporary directory, with the target's object store as its alternate, and removes both in `finally`; closed git passes `--no-optional-locks` on every call (journal, §155).

The first word selects the form: eight arguments that start with `proof` are never an issuance, and a Define file of that name is written `./proof`.

Read the file before you admit. It holds one entry per role that the Step launches (`build`, `scout:<name>`, `review:<name>`, `fresh`): its model, the hash of the prompt the launcher will give it, and for each specimen of its tool that names its model, the specimen's identifier, the hash of its inputs and its expected outcome, observed as expected. Beside the role names and models of your own `step.json`, it carries only hashes and identifiers that the launcher commits in `packages/sandbox/specimens/specimens.json`: no prompt text, no path of the host, no credential.

The issuance still compares your file with the proof it derives. That comparison binds the admission to the proof you read: `npm run admit` refuses with `ADMIT_SPECIMENS_DISAGREE` when the derived proof differs from the saved one, that is when a specimen of a role's tool and model was added or removed in between, or its prompt, oracle or cases changed and were replayed. Replays added on the same hashes change nothing of the proof: the saved file is still accepted. After a refusal, print the proof again, read it, and admit that one. The file gives no authority. Anyone who can read the launcher checkout and the Step folder can compute it, a session included, and a wrong file can only make the issuance refuse. Keep it with the decision file, outside the worktree a session writes: a session that changed it there would stop your admission, never obtain one.

The specimen file is an array in the receipt's `specimens` form: one entry per role, its case for each specimen, observed as expected. Provenance here means committed and recomputable: the issuer establishes that each counted replay line is the one its committed evidence gives, bound to the current prompt, tool, profile, schema, Claude Code pin, oracle and case. It does not establish that a host session produced that evidence: a self-consistent evidence file written by hand and committed would pass, as it passes the check in CI (journal, §140). The committed specimens are held by three real replays each (journal, §143): a Step can be admitted on them when each of its roles uses the model a specimen names (`claude-opus-5-5` for the review, `claude-sonnet-5-5` for scout, build and fresh inputs).

### Issue the receipt of a `step:next` relaunch pass

After a refused Step, `npm run step:next` writes the next pass folder (pass 2 or 3) outside any checkout with the host-built refusal brief appended to `brief.md` and `pass` advanced in `step.json`. Issue its admission receipt from the trusted launcher checkout:

```sh
./aos -- npm run --silent admit -- next "$PREVIOUS_RECEIPT" "$WORKTREE/steps/$PREV_STEP" "$ARCHITECT_OS_RUNTIME_ROOT/state/steps/$RUN_ID/$PREV_STEP" "$INTAKE/$NEXT_STEP" "$WORKTREE"
```

The worktree must still be at the exact refused pass commit. Before advancing the branch to the refused pass commit, Step writes a private pass completion proof that binds the commit and the published record's SHA-256. The issuer checks this proof against HEAD and the record (`ADMIT_NEXT_COMMIT_MISMATCH`), then reads only the retained attempt and bytes named in `record.kept` (`ADMIT_NEXT_RETAINED_REFUSED`). If the proof cannot be written, Step refuses with `PASS_PROOF_WRITE_REFUSED` before advancing the branch. An older pass without the private proof cannot be readmitted.

It re-derives the next intake from those inputs and requires an exact match with the supplied folder. It re-derives specimens from the current launcher's committed replays and requires agreement with the previous admission. The new receipt binds the next inputs and launcher, the refused worktree commit, and the prior receipt and record digests. Use it for `npm run step` on that worktree. No prior receipt is replaced.

### Issue the receipt of the build specimen

The build specimen replays only under its own narrow receipt (`kind: "specimen"`). Issue it from the same trusted launcher checkout:

```sh
./aos -- npm run --silent admit -- specimen build-anchor
```

The issuer refuses an unknown specimen (`ADMIT_SPECIMEN_UNKNOWN`), one that is not a build (`ADMIT_SPECIMEN_NOT_BUILD`), uncommitted specimens (`ADMIT_SPECIMENS_UNCOMMITTED`) and an unreadable input or launcher file (`ADMIT_LAUNCHER_UNREADABLE`). It binds the specimen, its base, its brief and change and the launcher bytes its replay reads, and writes `specimen.<id>-<approved_sha256>.json`, mode 0600, in the same authority directory, outside the launcher checkout, under the same exclusive creation as a Step receipt. It prints `{"status":"issued","specimen",...,"path","approved_sha256"}`; set `ARCHITECT_OS_SPECIMEN_EVIDENCE` to that `path` for `npm run specimens -- replay build-anchor <model>`. A Step refuses it by its kind (`STEP_ADMISSION_SPECIMEN_KIND`).

## Recorded Define-to-Plan replay

The packaged prd-gen bundle from producer `c5fc803ae0cd5b154c60fdbc8843698be3042d0b` ran all eight Define boundary cases using its shipped stdio launcher. The architect-os commands read the real ready checkpoint `run_mwp11ad2_ieuog8` and prepared a pending preview with approval SHA-256 `4423b720ee20911c5039bba79b3bc7e2f4180b5c883a8d6f3201e54fc5efdf97`. Materialization without a decision returned exit 2. The historical checkpoint `run_mwp118s0_8w13io` produced no Define output. Both checkpoint files were byte-identical before and after reading them.

## Measure the checkpoint-to-Plan path

Use a fresh receipt filename for every attempt. These wrappers run the same command entry points and forward their stdout, stderr and exit status. In the example the operator supplies a trusted policy, the checkpoint ID and the plugin root. Run each next command only after the preceding command succeeds.

```sh
set -e
./aos -- npm run --silent baseline:planning -- 01.jsonl define "$RUN_ID" "$PLUGIN_ROOT" "$BUNDLE_SHA256" > define.json
./aos -- npm run --silent baseline:planning -- 02.jsonl proposal "$RUN_ID" "$PLUGIN_ROOT" "$BUNDLE_SHA256" delivery define.json > proposal.json
./aos -- npm run --silent baseline:planning -- 03.jsonl prepare define.json proposal.json policy.json > preview.json
# After an independent decision on the preview:
./aos -- npm run --silent baseline:planning -- 04.jsonl materialize define.json proposal.json policy.json decision.json "$INTAKE/delivery"
```

To measure a model-drafted proposal, run `draft` in place of `proposal` after `define`. This path selects one provider and model. It uses the native draft receipt, which includes the reported provider usage when available.

```sh
./aos -- npm run --silent baseline:planning -- 02-draft.jsonl draft "$PROVIDER" "$MODEL" delivery define.json "$TIMEOUT_MS" > proposal.json
```

Use the same `prepare` and independent approval commands. Match `run_id`, `define_sha256` and `proposal_sha256` in the draft receipt to the prepared manifest. `proposal` remains the route for the verified Spec projection. See [model drafting](plan-models.md) for the native account setup and receipt fields.

For `define`, `proposal`, `prepare` and `materialize`, the journal starts with an attempt ID and UTC time.
These measurements include process startup. Completed commands record exit status, signal, the SHA-256 of stdout, run ID when available and approval fingerprint when emitted.
A `measurement_failed` event identifies an observer or launch error. A lone start identifies an interrupted observation.
A second read of a checkpoint contributes a new local latency observation. These four stages record `producer_usage` as null because the checkpoint projections supply no generation usage.

The native `draft` chronometer starts in the child after its receipt is opened. Its terminal event records outcome, CLI exit code or signal, and usage when available, and the `proposal` hash on success.
A failure before the receipt opens creates no new journal. Count distinct attempt IDs when combining copies.

For generation, retain the producer's `bench:real` plan, per-call `rows.jsonl`, per-arm `record.json` and `summary.md`. In the native record, use one arm's totals once. The journal and per-purpose breakdown describe those same calls. Preserve requested vs reported models, cache reads/writes, unknown fields, unmetered counts and terminal outcome. Record the producer revision and arm artifact digest. The benchmark drives an in-memory reducer and omits the MCP checkpoint identity and host-session cost. Keep its costs at benchmark-arm scope until a producer supplies an explicit binding to a checkpoint.

On 2026-11-21 the packaged producer at `d5e95362b20b9828b0b2d8b7b14f1cbb3e7c0a3d` reached its implementation gate using the upstream ready delivery fixture and canned host responses. The recorded local commands took 506 ms for Define, 502 ms for the verified proposal and 217 ms for a pending preview. Materialization without a decision returned 2 in 194 ms. The [four attempt journals](../baseline/results/planning-2026-11-21.jsonl) include output fingerprints and the preview approval hash.

A separate paid producer smoke at `7a17fba5` requested Haiku with low effort under a USD 1 cap. The first probe hit the account quota after 2,622 ms of total wall time. Its CLI usage explicitly reported zero input, output, cache-read and cache-creation tokens and USD 0, with one errored invocation and zero unmetered calls. The reported model field was empty. The run stopped before drafting. Cost per successful Define or Plan remains unknown. SHA-256 of the native arm record is `0ce02149c5713d2990e2098a4105013991141397b5a854d17392b618b2514674`; the call journal digest is `aee5264fe0079628220e60b5587587a7365b12cb6d283730897a411db624c197`.
