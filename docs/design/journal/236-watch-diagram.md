## 236. La brique de veille décrit le mécanisme, pas le dernier état de l'audit

**Constat.** Après [#249](https://github.com/cdeust/architect-os/pull/249) et [§235](235.md), le catalogue affichait encore un avis npm comme s'il faisait partie du contrat de la veille. Le registre de lectures et l'audit des dépendances sont deux faits différents. La lecture de §235 ne prouve pas non plus que toutes les sources sont à jour.

**Décision.** Corriger la [déclaration de la brique](../../diagrams/architecture/bricks/watch.json), seule source du texte du catalogue. La comparaison hebdomadaire signale les sources changées ou en retard ; une lecture est enregistrée séparément. Ni le statut de la brique ni la couverture du playbook ne changent. Les résultats d'audit restent dans leur job et leur historique.

**Critère de vérification.** Zéro mention de l'ancien avis dans la brique et le catalogue, texte visible et description accessible identiques à la déclaration, aucune autre brique modifiée. Le statut des sources n'a pas été mesuré de nouveau.
