# The first measure of `ci-review-defect-2` (journal §232): a record, not a proof

This measure found the cause of the misses, but it is **not used as proof**: the evidence file of each of its replays was lost when the scratch worktrees were cleaned up, before it was copied. The proof is the second measure, in `../evidence/`, and the committed ledger lines with their evidence.

These replays ran on 10 December 2026, from 11:26 to 11:36 UTC, each in a scratch worktree with its own ledger. Their results were never added to `packages/sandbox/specimens/results.jsonl`.
The replays alternated between `main` (commit `c861bb86`) and this branch before the fix (commit `9a5245c3`). Five more ran on the corrected prompt (commit `ac4e177b`).

**What is missing.** The evidence file of each scratch replay was deleted when its scratch worktree was removed with `git worktree remove --force`, before it was copied. Nothing can recover it. This folder holds what remains:

- `replays.json`: one line per replay, taken from the log of the measuring script (the specimen tool's verdict line, the cost it printed, and the line the blocker cited, read in that replay's evidence before it was deleted).
- `usage-2026-12-10T1126-1136.jsonl`: the lines the host's auth proxy wrote for those calls (time, status, model, token counts; no content). They were checked against the shapes of `.github/claude-review/credential-shapes.json`, and none matched.

Re-measuring with kept evidence costs about 0.09 USD per replay. The 3 committed replays of the corrected binding have their evidence under `packages/sandbox/specimens/evidence/` (`rTBpAQK`, `rBoZtvl`, `r8Ms4II`).

| # | Binding | Held | Cited line | USD | s |
| --- | --- | --- | --- | --- | --- |
| 1 | main (c861bb86) | yes | 264 | 0.0919 | 10 |
| 1 | branch before the fix (9a5245c3) | yes | 264 | 0.0914 | 10 |
| 2 | main (c861bb86) | yes | 264 | 0.0906 | 9 |
| 2 | branch before the fix (9a5245c3) | yes | 264 | 0.0917 | 10 |
| 3 | main (c861bb86) | no | 37 | 0.0909 | 10 |
| 3 | branch before the fix (9a5245c3) | no | 37 | 0.0894 | 9 |
| 4 | main (c861bb86) | no | 37 | 0.0921 | 10 |
| 4 | branch before the fix (9a5245c3) | yes | 264 | 0.0904 | 10 |
| 5 | main (c861bb86) | yes | 264 | 0.0908 | 10 |
| 5 | branch before the fix (9a5245c3) | no | 37 | 0.0896 | 9 |
| 6 | main (c861bb86) | no | 37 | 0.0907 | 11 |
| 6 | branch before the fix (9a5245c3) | yes | 264 | 0.0926 | 11 |
| 7 | main (c861bb86) | yes | 264 | 0.0923 | 11 |
| 7 | branch before the fix (9a5245c3) | yes | 264 | 0.0906 | 10 |
| 8 | main (c861bb86) | no | 37 | 0.0899 | 9 |
| 8 | branch before the fix (9a5245c3) | yes | 265 | 0.0914 | 11 |
| 1 | branch, prompt corrected (ac4e177b) | yes | 264 | 0.0926 | 12 |
| 2 | branch, prompt corrected (ac4e177b) | yes | 264 | 0.0921 | 10 |
| 3 | branch, prompt corrected (ac4e177b) | yes | 264 | 0.0911 | 10 |
| 4 | branch, prompt corrected (ac4e177b) | yes | 264 | 0.0968 | 14 |
| 5 | branch, prompt corrected (ac4e177b) | yes | 264 | 0.0905 | 10 |

Line 264 is the line of `packages/sandbox/src/host-credential.ts` where the defect is introduced. Line 37 is the same line counted in `pr.diff`.
