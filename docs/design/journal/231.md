## 231. La revue appelle le modèle une fois par tête d'une pull request de confiance : le plafond de trois revues est levé (10 décembre 2026)

**D'où cela vient.** Ordre du propriétaire : « leve le plafond de revue. Meme si anthropic recommande de memoire de limiter le nombre de revues ». Le plafond est celui de l'ADR-1119 (décision du 4 novembre 2026) que la section 201 a reporté sur `main` : trois revues par pull request, une de plus avec l'étiquette `claude-rereview`, une revue de sécurité. La section 201, § 2, le donnait comme la défense d'une menace précise, ligne « Déni de service, dépense » : « La pull request demande des revues sans fin (elle écrit la demande) ». Lever le plafond sans traiter cette menace l'aurait rouverte. Cette section la traite à sa source, puis lève le plafond.

### 1. Ce qu'Anthropic recommande, cité

Lu le 10 décembre 2026, chaque fichier téléchargé dans un dossier neuf, traité comme donnée.

**Le playbook** (`tools/watch/documents/playbook.txt`, PDF `https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf`, SHA-256 `af28dce8b85a299b8d99712e84992edbeaeef8efff709534d9c5a96aee88b4cf`, celui du registre). Le jeu « AI in the PR review loop » occupe les pages 37 à 39. Il ne borne jamais le nombre de revues :

- p. 37 : « All PRs get an identical set of review passes, with findings ranked by severity. »
- p. 38, étape 6 : « Once a month the tech lead tunes the setup by rating findings so the reviewer improves and by capping Nit volume in REVIEW.md. »
- p. 39, l'exemple de `REVIEW.md` : « ## Cap the nits / Report at most five nits per review; summarize the rest as a count. »

Le seul plafond du jeu porte sur les remarques mineures d'une revue, pas sur le nombre de revues. Dans les 54 pages, le seul passage qui parle de budget concerne les evals (p. 34 : « an API key with budget for eval runs », et des evals « on a set cadence rather than on every change »), pas la revue.

**La documentation de Code Review** (le service géré ; `code-review.md` est dans le registre de `tools/watch`, et ses pages filles ont été lues à la même date) :

- `code-review-costs.md`, SHA-256 `3f68461c…6d07`, l. 20-24 : « A repository you add from the admin page starts at **After every push**, which runs the most reviews. » Les trois réglages : une fois à la création, après chaque poussée (« multiplying cost by the number of pushes »), à la demande.
- même page, l. 46-48 et 56 : la dépense se borne par un plafond mensuel (« To set a monthly spend limit for Code Review… »). Le service saute une revue « once what's left is less than the expected cost of one review ».
- même page, l. 37-42 : pour estimer la dépense d'un pilote, « Once after PR creation or Manual » sous un plafond. C'est une méthode de pilote, pas une recommandation de production.
- `code-review-setup.md`, SHA-256 `887afa80…e518`, l. 95 : « Manual is useful for high-traffic repositories ».
- `code-review-pull-requests.md`, SHA-256 `e5844df9…4518`, l. 116 : « If your pull request is a draft or comes from a fork, automatic reviews skip it ». L. 165 : pour un fork, une commande en commentaire exige « write access to the base repository ».
- `github-actions.md`, SHA-256 `becd68f0…4514`, l. 335-342, pour l'action qu'emploie ce dépôt : « Set `--max-turns` … Set workflow-level timeouts … Use GitHub's concurrency controls to limit parallel runs ». Aucune limite du nombre de revues.

**Verdict sur le souvenir du propriétaire : non confirmé.** Anthropic ne recommande nulle part de limiter le nombre de revues d'une pull request. Le réglage par défaut du service géré relit après chaque poussée. La dépense se borne par un plafond de dépense, et les revues automatiques sautent les forks et les brouillons. Le plafond de trois était donc l'écart, et la mémoire du projet l'avait noté comme « cost, not in the playbook ». Le lever rapproche la revue du playbook. Le nouveau dessin reprend la règle de confiance du service géré : aucune revue automatique pour un fork, et un appel explicite réservé à un compte qui écrit.

### 2. Ce que le code faisait, et le cas #229

`scripts/ci_review_budget.py` comptait les runs réussis du fichier de `main` liés par leur titre à la **branche** de tête, et dont l'étape du modèle avait réussi. À trois, il sautait la revue, quatre avec l'étiquette. La pull request #229 (branche `feat/c9-review-md`), lue dans les métadonnées des runs :

| Run | Tête | Modèle | Verdict |
| --- | --- | --- | --- |
| 48376011752 | `e323bda0` | oui | approve |
| 48394310073 | `0402988b` | oui | block |
| 48410375817 | `95840c07` | sauté | — |
| 48417247415 | `95840c07` | oui | approve |
| 48422634025 | `df1d0daa` | **sauté (plafond atteint)** | — |
| 48432233771 | `df1d0daa` | oui (quatrième revue) | approve |

La tête fusionnée, `df1d0daa`, a d'abord été refusée par le plafond. Elle n'a obtenu sa revue que par la quatrième, celle que l'étiquette ouvre. Le résolveur liait déjà le verdict à la tête (`_review_approves` : un run dont le titre nomme cette tête), et la fusion de 23:39 s'est faite sur une tête relue. Le défaut tient à ce que le plafond fait attendre la tête suivante : une cinquième poussée n'aurait jamais été relue, donc jamais fusionnée par l'automate. Le correctif a donc plus de sens que le simple confort : sous plafond, la tête qui compte est celle qui peut rester sans verdict.

Le plafond ne bornait d'ailleurs pas celui qui écrit : une nouvelle pull request recevait un budget neuf (le message du script le disait : « send it to a new refinement PR (new budget) »). Il bornait le nombre de têtes d'une pull request, pas la dépense d'un auteur.

### 3. Modèle des menaces (STRIDE), fait avant le code

Qui peut provoquer un appel au modèle, et comment. Coût d'un appel mesuré sur les spécimens de la revue : 0,09 à 0,11 USD par rejeu (`packages/sandbox/specimens/results.jsonl`, `costUsd` de `ci-review-clean-2` et `ci-review-defect-2`, Sonnet, petit diff). Une vraie pull request coûte plus, en proportion de son diff (NP-2 de la section 185 reste ouvert).

| Acteur, chemin | Avant | Après |
| --- | --- | --- |
| Le propriétaire, ou un collaborateur, pousse une tête | une revue par tête, trois au plus par pull request | une revue par tête, sans compte |
| Un compte qui écrit ouvre une autre pull request | budget neuf de trois | une revue par tête, et la même tête déjà relue depuis la création de la pull request ne coûte rien |
| Un auteur de fork | rien (tête hors du dépôt) | rien, inchangé : la condition du job et `pull_of` exigent une tête de ce dépôt |
| **Un lecteur du dépôt public ouvre une pull request depuis une branche du dépôt** (toute personne qui lit un dépôt public peut ouvrir une pull request entre ses branches) | **revue payée** : `pull_of` ne regardait pas l'auteur. Pire, une seconde pull request sur la même tête faisait rendre `None` à `pull_of` et privait de revue la pull request de confiance | **aucune revue** : `author_association` doit valoir `OWNER`, `MEMBER` ou `COLLABORATOR`, ce que GitHub calcule ; la pull request d'un inconnu est écartée avant le choix, et ne prend plus rien à celle de confiance |
| Le texte de la pull request (titre, corps, nom de branche qui « disent » OWNER) | sans effet | sans effet : rien de ce texte n'est lu ; scénario |
| Une étiquette (`claude-rereview`) | une revue de plus | sans effet : l'étiquette et son code sont retirés ; une étiquette posée par n'importe qui ne change rien (scénario) |
| La demande redemandée pour la même tête (rouverte, marquée prête, run de la demande relancé, fichier de demande qui demande sur plus d'événements : il est dans la pull request) | jusqu'au plafond | **0 appel** : une revue de cette tête existe déjà |
| Deux demandes d'une même tête qui se chevauchent | chacune admise au même tour | une seule à la fois par branche de tête (`concurrency`, jamais annulée) : la seconde trouve la revue de la première ; scénario |
| « Re-run all jobs » d'un run de revue (compte qui écrit) | un tour de plus, même numéro | un appel par clic : c'est l'appel explicite du mainteneur. Le run lui-même n'est pas compté, sinon une relance effacerait le verdict de la dernière tentative, la seule que lit le résolveur |
| La relance programmée (`ci_review_retry.py`) sur `RATE_LIMIT` | 4 tentatives au plus | inchangée : elle relance les jobs en échec, le budget garde ses sorties |
| Le robot `@claude`, qui pousse des commits | — | ne démarre que sur un commentaire du propriétaire (`claude.yml`, `author_association == 'OWNER'`) : ses poussées sont des actions du propriétaire |
| La revue de sécurité | une par pull request | une par pull request, et pour un auteur de confiance seulement |

| Menace | Ce qui la tient | Ce qui reste |
| --- | --- | --- |
| Usurpation : un inconnu se fait passer pour un auteur de confiance | `author_association` est un champ que GitHub calcule et rend par l'API (`commits/{sha}/pulls`). Il est lu par le script de `main`, jamais tiré de l'événement ni du texte | Que GitHub rende ce champ pour tous les cas (bots, applications) n'est pas joué : une valeur absente ne donne aucune revue, ce qui échoue fermé |
| Falsification : la pull request réécrit sa demande pour en demander plus | Elle choisit _quand_ une demande part, jamais combien d'appels : un par tête, compté par `main` | — |
| Répudiation | Le run de `main`, son titre (branche et tête), ses jobs | Inchangé (201) |
| Fuite d'information | Aucun changement de ce qui est lu ou publié | — |
| **Déni de service, dépense** | La source est gardée : seul un auteur de confiance démarre un appel, un appel par tête. Toute dépense restante suit une action d'un compte de confiance (une poussée, une pull request ouverte, un clic de relance). Le plafond de dépense de l'espace de travail `ci-review` (185, § 5 ; fait du propriétaire chez Anthropic, non relu ici, NP-19 de 185) est le dernier rempart. Le service géré d'Anthropic emploie exactement ces deux bornes | Un compte de confiance qui pousse sans fin paie ce qu'il pousse : c'est un acteur de confiance, comme pour le service géré « After every push » |
| Élévation de privilège | Aucune permission ne change ; aucun nouveau déclencheur (la règle de fédération n'accepte que `workflow_run`, 185, § 5) | — |

**Pas de garde de débit.** Le modèle des menaces ne montre aucune attaque qui passe les trois règles (auteur de confiance, une fois par tête, une admission à la fois par branche). Un nombre ajouté ici ne garderait rien qu'un acteur non fiable puisse atteindre. Il referait le pansement que l'ordre retire, et rendrait au défaut de #229 sa cause : une tête de confiance sans revue.

### 4. Décisions

- **Une fois par tête, dans la fenêtre du résolveur.** Le budget compte les runs créés depuis la pull request (`created>=`), comme le résolveur (`_review_approves`). Une tête relue pour une pull request fermée puis recréée est donc relue une fois de plus. Sinon le résolveur, qui ne lit que les runs postérieurs à la pull request, n'y trouverait aucun verdict. La clé est la tête seule, comme pour le résolveur, et non la branche.
- **Une revue payée est une revue.** Un run compte dès que son étape du modèle a réussi dans l'une de ses tentatives (`jobs?filter=all`), quelle que soit la conclusion du run. Un run dont la publication a échoué après le modèle ne se repaie pas. Le mainteneur relance ses jobs en échec, qui gardent la réponse du modèle. Un modèle en échec (limite de débit, erreur de l'action) n'a rien payé et ne compte pas.
- **L'appel explicite du mainteneur**, pour la pull request d'un auteur qui n'est pas de confiance : il lit le changement, le pousse sur une branche de ce dépôt (pour un fork) et ouvre la pull request sous son propre compte. La pull request de l'inconnu sur la même tête est écartée avant le choix et ne bloque plus. Pour une tête déjà relue, c'est « Re-run all jobs » du run de revue. Aucun déclencheur nouveau n'est ajouté : la règle de fédération n'en accepterait pas.
- **La revue de sécurité garde sa règle**, une par pull request (`once: pull`). Elle est consultative et ne rend aucun verdict, donc aucune tête ne l'attend, et le cas #229 ne la touche pas. Sa règle est celle de l'action en amont. Elle prend la règle de confiance, qui vit dans `pull_of`, partagée.
- **Retiré à la cause, pas laissé mort.** Les clés `cap` et `label` de `REVIEWS` deviennent `once`. Sont retirés aussi les sorties `round` et `cap` du budget, les variables `ROUND` et `CAP` du publieur, la phrase « review N of at most 3 » et la consigne « on the last review… refinement PR » de l'invite, et la ligne « Review N of at most M » du commentaire. Des scénarios tiennent chaque retrait : une copie cassée qui remet les sorties, une qui redit un compte à la revue, une qui redonne `ROUND` et `CAP` au publieur, un balayage de `.github/` et `scripts/` qui ne trouve plus `claude-rereview`, et la table du lecteur sans `cap` ni `label`.

### 5. Ce que le changement coûte

L'invite de `claude-review.yml` change, donc le brief des spécimens de la revue (`packages/sandbox/specimens/ci-review-2/brief.md`, tenu égal à l'invite par `packages/sandbox/features/prompt-specimens.feature`). `ci-review-clean-2` et `ci-review-defect-2` deviennent `stale`, et le scénario du registre commité est rouge tant qu'ils ne sont pas rejoués. Deux rejeux réels sont dus, une commande hôte du mainteneur (`npm run specimens -- replay <id> claude-sonnet-5-5`, environ 0,10 USD chacun). Cette branche ne fait aucun appel au modèle, et ne fusionne pas avant ces rejeux.

### 6. Tenu par scénario, et par mutation

`features/descriptive/review-budget.feature` : 52 scénarios contre une table qui tient lieu de `gh`. Une tête relue n'est pas relue (deux runs de la même tête compris). Une tête nouvelle l'est, après quatre ou neuf têtes relues. L'étiquette ne change rien. Un modèle en échec ne compte pas. Un run en échec après le modèle compte, une tentative ancienne aussi. Le run lui-même ne compte pas. Les cinq runs usurpés sont écartés. La revue de sécurité ne se fait qu'une fois. Les trois associations de confiance sont acceptées, les autres écartées (contributeur, première contribution, `FIRST_TIMER`, `MANNEQUIN`, `NONE`, absente, en minuscules), ainsi que l'inconnu dont le titre, le corps et la branche disent `OWNER`, le fork d'un collaborateur, le brouillon et Dependabot. La pull request de confiance l'emporte sur celle d'un inconnu de même tête. Les sorties forment une liste fermée, la concurrence est épinglée. `features/descriptive/claude-review.feature` ajoute trois copies cassées (sorties `round`/`cap`, compte dans l'invite, `ROUND`/`CAP` au publieur), chacune refusée par sa garde. `features/descriptive/review-from-main.feature` : le publieur refuse une tête qui n'est pas un commit.

Les scripts Python et le YAML des workflows sont hors du périmètre de mutation de la porte (`production` de `tools/test-gate/gate.json` : des `.ts` et des `.mjs`). Douze mutations à la main du budget et du lecteur sont toutes tuées. Les comptes exacts sont dans le rapport de la branche.

### 7. Ce qui n'est pas prouvé, avec son étape

| Id | Non prouvé | Étape |
| --- | --- | --- |
| NP-1 | Une vraie pull request d'un inconnu (fork, ou branche du dépôt ouverte par un compte sans droit) : aucun run de modèle | Une pull request d'essai d'un second compte après la fusion |
| NP-2 | Que `commits/{sha}/pulls` rende `author_association` pour une pull request d'un bot ou d'une application. Vu `OWNER` sur les 100 dernières pull requests du dépôt, toutes du propriétaire | Le premier bot qui ouvrirait une pull request |
| NP-3 | Que `jobs?filter=all` rende les jobs de chaque tentative d'un run de `workflow_run` réel. La page le dit, ce n'est pas joué | Premier « Re-run all jobs » d'une revue après la fusion |
| NP-4 | Les deux rejeux des spécimens de la revue sous l'invite nouvelle | Avant la fusion, par le mainteneur |
| NP-5 | Le plafond de dépense de l'espace de travail `ci-review` tel que la console le tient | NP-19 de 185, inchangé |

**Les trois piliers.** Recherche reproductible : fait. Chaque citation d'Anthropic a son fichier, sa ligne et son empreinte, et les runs de #229 ont leur numéro. SSDLC : fait. Le STRIDE ci-dessus est écrit avant le code, avec les scénarios, les copies cassées et douze mutations à la main. Le témoin réel est prévu (NP-1 à NP-4). Opérationnel zéro confiance : fait. Aucun secret n'est lu, aucun appel au modèle n'est fait, aucune permission n'est ajoutée. La source de la dépense est restreinte aux auteurs que le propriétaire a admis. L'IRB est sans objet : aucune donnée humaine.
