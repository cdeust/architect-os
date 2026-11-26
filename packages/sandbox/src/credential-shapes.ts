// Les formes de secrets que le dépôt reconnaît, en un seul module : ce qu'un texte venu d'une session ne doit pas
// porter jusque dans le dépôt (la passe qui suit un refus, `refusal-brief.ts` ; le magasin des étapes s'y adossera).
// Les mêmes formes que la garde des commentaires de la revue CI (`.github/claude-review/comment-guard.py`, `KEY`), écrite
// en Python parce qu'elle tourne sans rien d'installé : les préfixes des clés et des jetons OAuth de la console Claude
// (`sk-ant-`, dont `sk-ant-oat` pour l'abonnement et `sk-ant-api` pour l'API) et ceux des jetons de GitHub
// (https://github.blog/engineering/platform-security/behind-githubs-new-authentication-token-formats/).

export interface CredentialShape {
  /** Le nom que le refus peut donner, sans jamais répéter le texte. */
  readonly name: string;
  readonly pattern: RegExp;
}

/**
 * Les formes, de la plus précise à la plus large : la première qui correspond nomme le secret. Construites dans une
 * fonction : un littéral au niveau du module ferait rejouer toute la suite pour chacun de ses mutants (Stryker).
 */
export function credentialShapes(): readonly CredentialShape[] {
  return [
    { name: 'anthropic-oauth-token', pattern: /sk-ant-oat\d{2}-[A-Za-z0-9_-]{8,}/ },
    { name: 'anthropic-api-key', pattern: /sk-ant-api\d{2}-[A-Za-z0-9_-]{8,}/ },
    { name: 'anthropic-key', pattern: /sk-ant-[A-Za-z0-9_-]{8,}/ },
    { name: 'github-token', pattern: /gh[opsur]_[A-Za-z0-9]{20,}/ },
    { name: 'github-fine-grained-token', pattern: /github_pat_[A-Za-z0-9_]{20,}/ },
  ];
}

/**
 * Le nom de la première forme de secret que `text` porte tel qu'il se lit, ou `undefined`. Comme la garde : les
 * caractères de format retirés (un caractère de largeur nulle ne coupe pas une clé), les formes de compatibilité
 * repliées (NFKC : `ｓｋ` est `sk`).
 */
export function findCredential(text: string): string | undefined {
  const visible = text.replace(/\p{Cf}/gu, '').normalize('NFKC');
  return credentialShapes().find(({ pattern }) => pattern.test(visible))?.name;
}
