## 166. Outil unifié `architect-os-deliver` et compétence humaine `deliver-feature` (7 décembre 2026)

**D'où cela vient.** Les primitives vérifiées de l'hôte (`plan:spec`, `plan prepare`/`materialize`, `admit proof`, `admit`, `admit next`, `step`, `step:next`, `deliver`, `specimens.json`, `decision.json`, `ARCHITECT_OS_STEP_EVIDENCE`) garantissent l'intégrité de chaque passage, mais exposaient toute la plomberie technique à l'opérateur humain.

**Ce qui est construit.**

- *Compétence `plugins/architect-os/skills/deliver-feature/SKILL.md`.* Compétence à invocation manuelle (`disable-model-invocation: true`) qui pilote la livraison exclusivement via `architect-os-deliver` et interdit d'afficher à l'humain les enveloppes JSON brutes, les empreintes SHA-256, `decision.json`, `specimens.json`, `ARCHITECT_OS_STEP_EVIDENCE` ou les séquences de commandes bas niveau. L'humain ne prend que trois décisions : décrire et clarifier le besoin, approuver ou refuser le résumé Markdown lisible (`plan-summary`), puis relire la pull request auditée.
- *Exécutable `plugins/architect-os/bin/architect-os-deliver` et module `plugins/architect-os/lib/deliver.mjs`.* Reprend la garde de `architect-os-check` (chemin absolu du lanceur, `./aos` fichier exécutable ordinaire, liens symboliques refusés) et délègue chaque étape aux primitives vérifiées du lanceur sans affaiblir aucun invariant de sécurité :
  - `request` génère `request.json` et `policy.json` depuis le préréglage `tools/plan/models.json` (`claude-fable-5-2` pour la préparation, `claude-opus-5-5` pour les revues, `claude-sonnet-5-5` pour la construction, ou `claude-haiku-5-5` avec `--fast`, avec surcharge `--model-preset` validée) et calcule le SHA-256 réel du bundle Spec.
  - `plan-start`, `plan-resume`, `plan-summary`, `plan-approve`, `plan-materialize` et `deliver` enveloppent les commandes correspondantes dans le répertoire de travail attendu.
  - `admit` enchaîne `admit proof` → écriture privée de `specimens.json` → `admit` en un seul appel et propage tout refus.
  - `run-step` lance `step` avec `ARCHITECT_OS_STEP_EVIDENCE`, relit `kept.run` dans `record.json` en cas de refus (`outcome === "refused"`) et enchaîne automatiquement `step:next` → `admit next` → `step` jusqu'à la borne de passes de l'hôte (`STEP_NEXT_PASSES_EXHAUSTED`), sans boucle d'attente temporelle.

**Vérifications.** `features/descriptive/deliver-feature-plugin.feature` vérifie la compétence, les gardes de chemin et de lien symbolique, le routage par défaut et `--fast`, le refus d'un préréglage non Anthropic, l'enchaînement `admit proof` → `admit`, la relance automatique `step:next` → `admit next` → `step` sur refus, l'escalade sur épuisement des passes et la propagation des refus hôte, contre un lanceur `./aos` simulé déterministe.
