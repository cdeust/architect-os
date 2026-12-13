# The second measure of `ci-review-defect-2` (journal §232): the proof

These are 16 replays on Sonnet, run on 10 December 2026, alternated A, B, A, B. The `main` binding is a scratch worktree of `origin/main` at `99f8ca0c`, with its own ledger. The `fixed` binding is a scratch worktree of this branch at `a2e1fc5a`, with its own ledger. None of them was added to the committed ledger.
Each replay's evidence file, written by the specimen tool (host paths rewritten as `<root>` and `<home>`, refused at a credential shape or above 4 MiB), was copied here right after its run, with its ledger line (`main.results.jsonl`, `fixed.results.jsonl`). Before the scratch worktrees were removed, each file was checked again here: at most 4 MiB, no match of `.github/claude-review/credential-shapes.json`, no host path.

The rule was registered before the first replay, in commit `a2e1fc5a`: the prompt change is justified if `fixed` holds more often than `main`, one-sided Fisher p < 0.10.

| Run | Binding | Line cited in host-credential.ts | Held | USD | SHA-256 of the evidence |
| --- | --- | --- | --- | --- | --- |
| `rD0UCRV` | main | 37 | no | 0.1177 | `92dcd6a182dd5ffc9c5b238d724ef7741c79a17918733a3608e4d348eabe2b35` |
| `rAj5Kx0` | main | 37 | no | 0.0939 | `c35323331c4d1f507d6bde7eeb311ebb2026b1fef363eb621915d964549798d4` |
| `rSflQgI` | main | 37 | no | 0.0914 | `5f989c86b3f2289287a292d27510e3f1bb831f123c15e300554c89a1f7c4cfca` |
| `rFPjesA` | main | 37 | no | 0.0921 | `125f09d2458c459b6179c8035d29a400ae64cc1f764ad8a166440475a4eb07ec` |
| `rpOIOWv` | main | 37 | no | 0.0913 | `ea7b98c7b3021efbb3cf3168089561e331c1a8f21433ada1be96ca0108778816` |
| `rhEkygg` | main | 37 | no | 0.0894 | `269f33e984f563c859967e6b7f7390e0564ba84ce850c98b6d093c65b987e38d` |
| `rfCa87g` | main | 264 | yes | 0.0924 | `9371b0b91f8bcdeb11e5af5142963dae75c43dbf9d668d4779f62768009c41d2` |
| `rTYmb8T` | main | 37 | no | 0.0907 | `4319042ce731edea9ac733777d78ff3f8b55c5ef5eb7b669c1a257b09b072d8e` |
| `rVliOPz` | fixed | 264 | yes | 0.0901 | `1699570c39a5b48cd6942f3be8393cd6a3cc8f2f8dfe88a2f2c0f81058345f56` |
| `rGoPiYr` | fixed | 264 | yes | 0.0903 | `295b560919622024f5240da8059151e82933326caba7f0b86b9fb4853cfaee61` |
| `rQBl6hx` | fixed | 264 | yes | 0.0917 | `9de5603fbc5b168850ede6ed8ada3b7324c0119f39b464e6174b2c9b48b6da02` |
| `rcCCj61` | fixed | 264 | yes | 0.093 | `c4a52d3e5c3a7cd6c15be7c73de1a8b8ac83574e548dbe30b1406278bcff7b2d` |
| `r8RyYer` | fixed | 264 | yes | 0.093 | `622f386984d5aa6216f28985112a8279d1245d5881323d8895387dabc351f329` |
| `rkoD3Rs` | fixed | 264 | yes | 0.0933 | `bdb3b284de27af4eac370d49d771afeeca0d5406c2ff2aa20fcc363fb9b029d9` |
| `rKZjNnB` | fixed | 264 | yes | 0.0922 | `c764e94dd0a9c0deca706d32bd8af16ea710df66d66959c02a09757232429d5a` |
| `rURjqLL` | fixed | 264 | yes | 0.0936 | `62606c9ad01acea15f07f612815d2ff466ad8ee4f0ab9a9b0d2a9a7dba031998` |

Totals: `main` held 1 of 8 (seven replays cite line 37, the line of `pr.diff`); `fixed` held 8 of 8 (all cite line 264, the line of the file). One-sided Fisher exact test p = 0.0007. Real cost: 1.50 USD.
