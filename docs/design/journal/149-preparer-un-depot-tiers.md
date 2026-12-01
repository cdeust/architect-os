## 149. Préparer un dépôt tiers à l’installation (29 novembre 2026)

L’alpha de prévisualisation avait été vérifiée jusqu’à Plan, pas jusqu’aux prérequis de Step sur un dépôt vierge. Le pilote sur `lukeed/clsx` a révélé deux opérations manuelles : créer le worktree lié à l’emplacement contrôlé et initialiser la base de réflexion. Objectif mesurable : zéro opération manuelle de worktree ou de création du journal entre l’installation source et le contrôle d’admission de Step.

L’option explicite `--project` réutilise la politique Git de l’hôte, valide les chemins et prépare une branche locale distincte. Le commit d’origine, l’index et les fichiers du checkout ne sont pas réécrits. Un registre absent est ajouté seul dans un commit ; un registre valide existant n’est pas remplacé. Aucun push, aucune configuration de fournisseur et aucun reçu d’admission. L’archive alpha immuable reste limitée à Plan. Voir [le guide du poste](../workstation.md#prepare-a-project-for-step).

Vérification : clone vierge de `lukeed/clsx` à `925494cf31bcd97d3337aacd34e659e80cae7fe2`, HOME et runtime neufs, remote retiré. Une commande produit le worktree propre ; le seul diff du commit préparatoire est la base de réflexion. HEAD et l’empreinte de l’index du checkout d’origine sont inchangés. Step s’arrête ensuite avec `STEP_ADMISSION_REQUIRED` : l’installation ne change pas la frontière d’autorisation.
