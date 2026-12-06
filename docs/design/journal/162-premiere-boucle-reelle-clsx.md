## 162. Première boucle réelle de bout en bout sur un dépôt tiers (6 décembre 2026)

**Le fait.** Le 6 décembre 2026, la chaîne complète `plan:spec` → `plan` → `admit` → `step` → `deliver` a tourné de bout en bout sur des sessions Claude réelles, depuis une exigence jusqu’à l’ouverture d’une vraie pull request sur GitHub : [`cdeust/clsx-aos-demo#1`](https://github.com/cdeust/clsx-aos-demo/pull/1). C’est le premier parcours complet sur modèles réels entre `ai-architect-mcp-spec` et `architect-os`, sans réponses scriptées ni forge factice.

**Conditions et empreintes.**

- **Lanceur** : `architect-os` `origin/main` au commit `7b7df63270fea03ce55cfca5f9345cd51878ae35` (PR #201).
- **Producteur Spec** : `ai-architect-mcp-spec` `origin/main` au commit `013204a3b796a22d201a041ff421bc0dbaa9f439` (PRs #435, #437, #438), bundle `mcp-server/index.js` SHA‑256 `d3d0d8a9d470e1692cd727eb5271f3fab422336928dda9eb818e424714ba58ea` (construit depuis `main`, pas encore une release publiée).
- **Dépôt cible** : fork tiers de démonstration `cdeust/clsx-aos-demo` (`clsx` v2.1.1 + `reflection/errors.json` vide au commit `14d7709d0cbc8cfcb52e4f1b1134883120c1e149`, arbre `a2f82ba697c6a93e0b88c5cce83f348bf388eb46`), avec `gate: "none"` et `ci: "none"` déclarés dans `clsx-aos-demo.target.json` (SHA‑256 `264a950e7b5d221c1d67f3d01a5ab9b8264354ba86bf04f468f53e5d1b5e50f4`).
- **Authentification** : clé API hôte (`ARCHITECT_OS_CLAUDE_AUTH=api-key`, `NODE_USE_ENV_PROXY=1`). L’abonnement OAuth avait renvoyé HTTP 429 (`rate_limit_error`) plus tôt le même jour ; des essais antérieurs du 3 décembre 2026 avaient prouvé Define/D5 en direct sous OAuth.

**Déroulé mesuré.**

| Phase | Modèle / exécutant | Durée / coût | Issue et empreintes vérifiées |
| --- | --- | --- | --- |
| `plan:spec` (`e2e-live-12`, `run_mxc1mdte_28hcj2`) | `claude-sonnet-5-5` (rédacteur), `claude-opus-5-5` (relecteur indépendant) | — | Code 0, `status: "reviewed"`, Define `clear` + Plan `clear`. `define.json` SHA‑256 `fd73c3e64ed0b255798c13b77d94be296cf11316c8035dcffee15500e3be7385` ; `reviewed-plan.json` SHA‑256 `5d3d76316bb55a664d1ee33393bd17114ac42ffc6e536b9ac21a1f52f6edc505`. |
| `plan` (`prepare` / `approve` / `materialize`) | Hôte | — | `approval_sha256` `467f6ca557b2e4d6a9996c52de948bca2e051a25b6867c346f27910eb00e0856` ; `brief.md` SHA‑256 `90f67efef5046f71eca07756007ac37152d33452397cbd5a5fab85fb4c119382` ; `step.json` SHA‑256 `f070675b77133f4f6dd861079e02ea8fb4277c314cbb4085466c7d150a569c66`. |
| `admit` (`admit proof` + `admit`) | Hôte | — | Reçu `approved_sha256` `b139cedd1292688fff92d0bf2d6ace5a8ab4ea8c08e43d91f8d167c5b121efb6` lié à `clsx-aos-demo.target.json`. |
| `step` (`map-entries`) — `build` | `claude-sonnet-5-5` (medium) | 17 s · $0.0467 | `+7` lignes dans `src/index.js`, `src/lite.js` intact. |
| `step` (`map-entries`) — `checks` | Hôte (`checker` srt, sans modèle) | 3 × 1 s · $0 | 3/3 réussis (`map-entries`, `map-nested`, `lite-unchanged`). |
| `step` (`map-entries`) — `review (architecture)` | `claude-opus-5-5` (high) | 42 s · $0.1893 | `verdict: "accept"`, `0` constat, `16/16` critères (`AC-001`..`AC-016`) `met`. Total Step : 59 s, $0.2359 ; commit `641fd5eaa30de4454fa40e362c0e8eeb9fea33a1`, `record.json` SHA‑256 `4526e223eec23223702227ba47fa8d0a66c8ddb1352cea0ce0c593baa8793878`. |
| `deliver` | Hôte (`Forge` GitHub) | — | Code 0, `outcome: "delivered"`, branche `aos/map-entries` poussée, PR #1 ouverte sur `cdeust/clsx-aos-demo` avec corps externe rendu par l’hôte (`body` SHA‑256 `b3c96c0c1bb3322e834de7b5ed8415a02656fffba361de883c3c595e2485117e`). |

**Ce qui change dans le dépôt.** Les schémas [`docs/diagrams/architecture.svg`](../../diagrams/architecture.svg) et [`docs/diagrams/workflow-overview.svg`](../../diagrams/workflow-overview.svg), ainsi que [`README.md`](../../../README.md), [`docs/technical-reference.md`](../../technical-reference.md) et [`docs/bricks.md`](../../bricks.md), enregistrent ce premier parcours réel de bout en bout et mettent à jour les cartes et lignes `next` pour refléter ce qui reste ouvert.

**Ce qui n’est pas prouvé.**

- Le bundle Spec était épinglé depuis `main` de Spec (`013204a3`), pas encore depuis une release publiée de Spec.
- Le dépôt cible déclarait `gate: "none"` et `ci: "none"` : une livraison réelle de bout en bout sur `architect-os` lui-même (avec porte locale et CI hébergée) reste à jouer.
- L’authentification a utilisé `api-key` et non l’abonnement OAuth (en HTTP 429 ce jour-là).
- La phase `fresh inputs` n’était pas activée sur cette Step ; elle reste à prouver sur sessions réelles.
- L’essai de patch Codex sur abonnement (`build-sbx-trial`) et la vérification du trousseau Linux Secret Service restent ouverts.
