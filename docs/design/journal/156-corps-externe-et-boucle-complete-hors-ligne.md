## 156. Corps de pull request pour un lecteur externe et boucle complète hors ligne (3 décembre 2026)

**D'où cela vient.** Troisième et dernière pull request de la conception D4 (§152, §154). La deuxième avait lié l'identité de la cible dans le reçu d'admission et imposé les six contrôles de la phase 1 avant tout push. Il restait à rendre le corps de la pull request compréhensible par un mainteneur externe qui ne connaît pas Architect OS (§2.8 de la conception) et à prouver toute la boucle hors ligne sur un dépôt tiers (Define, Plan, admission avec cible, Step avec sessions scriptées et Deliver vers un dépôt nu local et un client de forge scripté).

**Ce qui est construit.**

1. *Corps de pull request pour un lecteur externe (`tools/deliver/src/domain/pull-request.ts`, `tools/deliver/src/application/deliver.ts`).*
   - Ouverture en deux phrases fixes : ce qui a ouvert la pull request (`npm run deliver`), et le fait qu'aucun modèle n'a écrit ce texte, rendu par l'hôte depuis les champs typés de `steps/<name>/record.json` de ce commit.
   - Section « What was asked » : lien encodé par segment vers `steps/<name>/brief.md` au commit livré.
   - Section « Sessions » : rôle (avec nom pour éclaireur ou revue), modèle, effort, durée en secondes, coût en USD, et ligne `Total` (marquée `partial (<connu> known)` dès qu'une session porte `costUsd: null`).
   - Section « Checks » enrichie de la commande de chaque contrôle, lue depuis `steps/<name>/step.json` du commit et acceptée **uniquement** si son empreinte SHA-256 égale `record.inputs['step.json']` (`stepCheckCommands`) ; en cas d'absence, d'empreinte divergente ou de JSON mal formé, la colonne affiche `unavailable` et une note signale l'omission.
   - Section « Invented inputs » présente uniquement lorsque `record.freshInputs` est renseigné, avec l'issue et la durée de chaque entrée inventée et les raisons éventuelles.
   - Section « Admission » portant l'empreinte SHA-256 du reçu d'admission (`record.admission_sha256`).
   - Section « What the delivery required » complétée par l'issue exigée de l'étape (`passed` ou `any`) et les chemins en ajout seul (`appendOnly` ou `none declared`), suivie d'une ligne explicite portant les deux empreintes (reçu d'admission et fichier appliqué) lorsque les exigences de la cible ont changé après l'admission.
   - Section « What this does not establish » : phrases fixes choisies selon l'état (absence de CI déclarée, absence de porte déclarée, protections de branche et rulesets non lus sur la forge, contrôles joués sur la machine de l'opérateur, reçu d'admission et transcriptions restant sur l'hôte).
   - Section « Files added under `steps/<name>/` » listant les fichiers committés sous `steps/<name>/` dans l'ordre trié.
   - Toutes les valeurs restent typées, placées en span de code et rendues inertes (aucune mention `@`, référence `#`, backtick ni mot-clé de fermeture d'issue), et la limite de 65 536 caractères de la forge reste vérifiée avant tout push.
   - Mutation Stryker sur les lignes modifiées : `pull-request.ts` 350/350 tués (0 survivant, 100 %), `deliver.ts:183-205` 12/12 tués (0 survivant, 100 %).

2. *Scénario d'intégration complet hors ligne et documentation (`features/integration/third-party-delivery.feature`, `features/steps/third-party-delivery.ts`, docs, `docs/diagrams/architecture.svg`).*
   - Un scénario hors ligne rejoue la chaîne complète sur un dépôt tiers jetable : lecteur Define sur stdio, `plan prepare` / approbation / `plan materialize` d'un Plan revu, création d'un dépôt tiers avec distant nu local et fichier cible externe sans porte ni CI, `admit proof` puis `admit` sur les spécimens tenus du lanceur, `runStep` avec sessions de construction, contrôle et revue scriptées produisant un vrai commit de passe, puis `runDeliver` vers le dépôt nu local et `fake-gh.mjs`. Il vérifie le code 0, le push de `aos/delivery`, `main` intacte, l'absence de branche d'essai et l'intégralité du dossier externe envoyé à la forge.
   - Mise à jour de `CLAUDE.md`, `docs/plan.md`, `docs/workstation.md`, `docs/technical-reference.md` (retrait du corps externe et du scénario hors ligne des éléments `next`, maintien du fork comme tête, de la porte isolée pour dépôt tiers, de l'approbation liée au commit et de l'essai réel GitHub), `README.md` et `docs/diagrams/architecture.svg` (carte visuelle et `<desc id="d">`).

**Ce qui n'est pas prouvé ici.** Aucun appel à la forge réelle GitHub ; le fork comme tête de pull request, la porte isolée pour un arbre tiers et l'approbation liée au commit restent en `next`.
