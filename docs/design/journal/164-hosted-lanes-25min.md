## 164. Recalibrage des lots de mutation hébergés sous 25 minutes (7 décembre 2026)

**Le fait.** Sur la PR #205 (231 à 265 mutants actifs dans le périmètre), le plan hébergé n’a ouvert que 3 lots sur 16 disponibles, faisant dépasser 25 minutes au lot le plus chargé sur trois exécutions consécutives :

- Run [`47716968129`](https://github.com/cdeust/architect-os/actions/runs/47716968129) (`da338e7f`, 265 mutants) : 3 lots — `lane-2` **56m51s** (+ 23m42s de rejeu), `lane-1` 19m14s (+ 20m29s), `lane-3` 11m31s (+ 2m59s).
- Run [`47728341417`](https://github.com/cdeust/architect-os/actions/runs/47728341417) (`b8991e56`, 237 mutants) : 3 lots — `lane-1` **32m18s**, `lane-2` 14m40s, `lane-3` 11m30s (~2554 s de mutation pure après retrait des 3 × 318 s d’essai à blanc et préparation).
- Run [`47733329851`](https://github.com/cdeust/architect-os/actions/runs/47733329851) (`67ecb5ce`, 231 mutants, 0 survivant) : 3 lots — `lane-1` **34m08s** (+ 6m06s de rejeu), `lane-2` 21m21s (+ 7m35s), `lane-3` 12m27s (+ 3m16s) (~3122 s de mutation pure).

**Deux causes conjuguées.**

1. **Sous-estimation du coût unitaire par mutant.** Le repli global de `tools/test-gate/hosted-mutation-cost.json` valait `3150` ms (ajusté en novembre sur les runs `45771449037`, `45770810106` et `45767197864`), soit ~728 s estimées pour 231 mutants contre ~3122 s réellement mesurées sur `47733329851` (~13,5 s/mutant) et ~2554 s sur `47728341417` (~10,8 s/mutant). `lanesWorth` n’ouvrait donc que 2 à 3 lots.
2. **Effondrement des fichiers imbriqués en un seul lot.** Dans `tools/test-gate/src/infrastructure/hosted-lots.ts`, tout fichier dont la profondeur d’imbrication des portées atteint le nombre de lots (`depth >= count`) est versé entier dans un seul seau pour préserver l’invariant d’antichaîne de Stryker. Avec `count = 3`, tout fichier TypeScript imbriqué à profondeur ≥ 3 ne pouvait plus être découpé entre lots.

**Ce qui change.**

1. `tools/test-gate/hosted-mutation-cost.json` : le repli global passe de `3150` à `12100` ms, moyenne pondérée des runs `47728341417` et `47733329851` (`(2554 + 3122) / (237 + 231) = 12,13` s/mutant). Un périmètre de 231 mutants ouvre désormais 10 lots (~5,2 min de mutation + ~5,3 min d’essai à blanc ≈ ~10,5 min par lot, sous le plafond de 25 min) ; un périmètre vide ou petit (≤ 43 mutants) reste à 1 lot.
2. `tools/test-gate/src/domain/hosted-lanes.ts` et `tools/test-gate/src/infrastructure/hosted-lots.ts` : `lanesForFiles` conserve `lanesWorth` comme base, mais lorsqu’un périmètre ouvre déjà plus d’un lot (`base > 1`) et qu’un fichier plus lourd que `laneTargetMs` a `maxDepth >= count` avec `maxDepth + 1 <= maxLanes`, le plan élargit à `maxDepth + 1` lots (borné par `maxLanes: 16`) pour découper ce fichier en antichaînes au lieu de le verser entier dans un seul lot. Les invariants existants restent intacts : déterminisme pur, canari dans chaque lot, aucun lot sans mutant de production, `maxLanes: 16`.
3. `tools/test-gate/hosted-lanes.json` : les runs `47716968129`, `47728341417` et `47733329851` sont ajoutés à `provenance.runs` et les champs `loadTime` et `rule` décrivent le recalibrage.

**Ce qui est prouvé, et ce qui reste à observer.** Les scénarios ajoutés dans `tools/test-gate/features/hosted-plan.feature` prouvent qu’un périmètre de 231 mutants répartis sur 3 fichiers imbriqués à profondeur 5 ouvre au moins 8 lots (10 sous la politique committée) sans effondrer aucun fichier entier, qu’un périmètre multi-lots s’élargit à `maxDepth + 1` pour découper un fichier lourd imbriqué, qu’un petit périmètre imbriqué reste sur 1 lot, et qu’un fichier plus profond que `maxLanes` reste borné par `maxLanes`. Le temps réel par lot sur un futur run hébergé de ~230 mutants reste à confirmer en CI.
