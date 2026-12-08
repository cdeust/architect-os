## 167. Preuve des routes et approbation humaine dans le plugin de livraison (7 décembre 2026)

**Constat.** Le plugin pouvait préparer une politique que le vrai hôte refusait : il demandait une grille de revue sans spécimen correspondant et annonçait Haiku en mode rapide sans témoin de construction. Le test simulait une preuve positive que le vrai producteur n'émettait pas.

**Correction.** Le plugin délègue la préparation à Plan et lui laisse la validation du préréglage. Plan emploie la vérification des spécimens de l'émetteur avant toute publication ou session ; il n'émet pas de reçu à ce stade. Le vrai `admit proof` confirme un second refus : même sans grille, Step réserve les noms `correctness` et `justesse` aux routes de construction d’un autre fournisseur. Le rôle `acceptance` reste une revue générale à critères et garde cette règle intacte ; la préparation appelle la même règle de route que Step. Sans témoin Haiku, le mode rapide est refusé avec `ADMIT_SPECIMENS_NOT_HELD`, sans repli. Les fichiers de préparation sont nouveaux, privés et hors du checkout. Admit reste obligatoire et revérifie les preuves effectives de l'étape. Le coût total des passes reste inconnu dès qu'une passe ne rapporte pas de coût.

**Interaction.** La clarification utilise les choix structurés s'ils sont disponibles et ne décide pas du Plan. L'opérateur approuve explicitement le document Markdown dans son terminal ; la décision relie ce document au manifeste qu'Admit vérifie.

**Ce qui n'est pas prouvé.** Une validation locale ou un refus natif déterministe ne prouvent ni un nouveau spécimen Haiku, ni une livraison de bout en bout sous Claude Code connecté à un compte.
