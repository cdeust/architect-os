## 146. Le résolveur fait juger son commit de fusion, et une revue arrêtée par la limite de débit est relancée (1er décembre 2026)

**D'où cela vient.** Le diagnostic du 1er décembre (PR #172, les relecteurs) et le plan du résolveur : depuis #150, aucune fusion du résolveur n'a eu de run `gate-push` sur `main`, car une fusion faite avec `GITHUB_TOKEN` ne lance aucun run `push` (docs.github.com, « GITHUB_TOKEN » : seuls `workflow_dispatch` et `repository_dispatch` en lancent) ; la recherche de `pipeline.yml`, fichier de Cortex absent ici, répondait 404 sur le seul chemin qui la lisait ; les sorties `tested_sha` et `run_tests` n'avaient aucun lecteur ; 22 des 42 runs de la revue de Claude des 28 et 29 novembre ont échoué sur la limite de débit et rien ne les a relancés.

**Ce qui est fait.** Le résolveur lit Claude par son login, son identifiant (209825114) et son type, et épingle la tête dans sa fusion (`sha` de la fusion REST). Sa règle de fusion reste celle de `main` : la porte verte et le verdict de Claude sur la tête. Aucun verdict de Codex n'est lu : observé le 1er décembre sur 25 pull requests publiques, Codex ne lie à un commit qu'une revue avec constats ; sans constat il laisse une réaction 👍 et un commentaire modifiable (docs/infrastructure.md, « The Codex verdict »). Le job `test` (`actions: write` seul) déclenche `gate-push.yml` sur `main` avec le commit de fusion (`POST …/dispatches`) ; chaque job de la porte refuse un run déclenché dont la tête n'est pas ce commit ; la base du compte est publiée et lue pour ces runs ; un run déclenché en échec ne couvre pas un commit (il a pu être refusé pour un autre). `claude-review-retry.yml`, toutes les deux heures depuis `main`, relance au plus trois fois par run une revue dont le job a écrit `RATE_LIMIT`, et écrit l'attente sur la tête (statut `Claude review wait`).

**Modélisation des menaces (STRIDE).**

| Menace | Contre-mesure | Frontière ou friction |
| --- | --- | --- |
| S — un compte nommé comme `claude[bot]` laisse un verdict | Login, identifiant numérique et type ; scénarios avec un autre identifiant et un type `User` | Frontière (identifiants attribués par GitHub) |
| T — un verdict d'une tête plus ancienne | Le verdict doit lier un run de `claude-review.yml` de cette tête | Frontière (le `head_sha` du run est écrit par GitHub) |
| T — un push entre les contrôles et la fusion | `sha` de la tête dans la fusion ; GitHub refuse si la tête a bougé ; relecture après fusion | Frontière |
| T — un run déclenché jugé sur un autre commit | Chaque job refuse sauf `main`, entrée = `GITHUB_SHA` = `HEAD` extrait ; le run rouge est enregistré sur la tête plus récente, jugée par son propre run | Frontière pour le commit du contrôle |
| T — un run déclenché refusé pris pour un jugement | `_push_covers_commit` n'accepte un run déclenché qu'en cours ou vert | Frontière (lecture du résolveur) |
| R — rejeu du déclenchement | Rejuge le même commit sur `main` ; la base prend le run vert le plus récent | Sans effet |
| E — une PR modifie le résolveur, la relance ou la porte | `workflow_run` et `schedule` tournent depuis la branche par défaut ; la porte relève de la revue (R-6) | Frontière pour résolveur et relance ; revue pour `gate.yml` |
| E — jeton plus large | `test` : `actions: write` seul ; relance : `contents: read`, `actions: write`, `checks: read`, `pull-requests: read`, `statuses: write`, aucun secret, extraction de `main` | Moindre privilège offert ; `actions: write` dépasse l'usage (friction : le script, tenu par ses scénarios) |
| T — une PR fait relancer sa propre revue | Une PR qui réécrit `claude-review.yml` peut écrire `RATE_LIMIT` et obtenir au plus trois runs de plus de son propre fichier, l'exposition de trois pushs (défaut ouvert de `main` sur le jeton de l'abonnement) | Borne : `run_attempt` ≤ 4, écrit par GitHub |
| D — boucle de relances | ≤ 3 relances par run, un passage toutes les deux heures, `RATE_LIMIT` seul, puis `failure` et une personne | Frontière (`run_attempt`) |
| I — fuite | Rien de nouveau n'est imprimé ; la relance ne lit ni commentaire ni diff | — |

**Ce qui n'est pas prouvé.** Un vrai déclenchement avec `actions: write` seul, la base publiée par un run déclenché, `inputs.sha` vide sans erreur sur `pull_request`, une relance demandée avec `GITHUB_TOKEN` et son réveil du résolveur par `workflow_run` : seulement sur GitHub, après la fusion, au premier run du résolveur et à la première limite de débit.

**Trois piliers.** Recherche : pages de GitHub et de Codex lues et citées, formes de Codex observées en lecture seule, rouge puis vert ciblés, mutants manuels. SSDLC : STRIDE ci-dessus ; moindre privilège par job ; actions épinglées ; aucun `pull_request_target`. Opérationnel : aucune donnée humaine ; preuves sur GitHub prévues au premier run après fusion.

