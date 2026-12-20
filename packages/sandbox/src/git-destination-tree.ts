// L'adaptateur git du port `DestinationTree` (review-policy.ts) : l'arbre de la destination de la cible admise, lu dans
// le magasin d'objets du dépôt du worktree. La destination est la référence de suivi `refs/remotes/<distant>/<destination>`,
// celle que la livraison lit (`tools/deliver/src/infrastructure/git-repository.ts`, `remoteHead`) : une session ne
// l'écrit pas, le profil du constructeur refusant le dossier git (CLAUDE.md, « Hard boundaries »). Elle est résolue une
// fois, en une empreinte ; puis une liste de l'arbre et un blob, par `committedTree`. Aucune comparaison de branches,
// aucun `merge-base`, aucun réseau : l'étape ne rafraîchit pas la référence, elle dit dans son enregistrement le commit
// qu'elle a lu. Chaque appel passe par `hostGit`, options et environnement fermés (git-closed.ts).
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PolicyProof } from '@architect-os/contracts';
import { readTargetSkills, recordedTargetSkills, TargetSkillRefusal } from './target-skills.js';
import { admittedDescription } from './admitted-target.js';
import { committedTree } from './committed-tree.js';
import { parseTargetRefs } from './delivery-target.js';
import { machineIndependentGitEnvironment } from './git-closed.js';
import { ReviewPolicyRefusal, type DestinationTree } from './review-policy.js';
import type { AdmittedTarget } from './step-admission.js';
import { hostGit } from './tree-fingerprint.js';

// Stryker disable next-line StringLiteral: équivalent: ce texte n'entre que dans le message d'une erreur que `commit` rattrape pour rendre `undefined`.
const WHAT = 'la lecture de la destination';

/**
 * Le distant et la destination d'une cible : deux noms que son schéma a admis (`refName`), jamais une option ; et les
 * skills qu'elle déclare, des noms de forme fermée (`skillNameSchema`), `"none"` sans déclaration (journal 222).
 */
export interface TargetRefs {
  readonly remote: string;
  readonly destination: string;
  readonly skills: readonly string[] | 'none';
}

/**
 * Le distant, la destination et les skills de la cible que le reçu d'admission lie. Le reçu porte le chemin de la description, son
 * empreinte et sa destination, pas le nom du distant : la description est relue à ce chemin, refusée si ses octets ne
 * sont plus ceux du reçu, ou si sa destination n'est pas la sienne.
 */
export function admittedTargetRefs(target: AdmittedTarget): TargetRefs {
  const refused = new ReviewPolicyRefusal('STEP_REVIEW_POLICY_TARGET');
  // Une description absente, changée, ou qui n'est pas du JSON en UTF-8 strict se lit `undefined`, que le schéma refuse.
  const parsed = parseTargetRefs(admittedDescription(target));
  if (!parsed.ok || parsed.destination !== target.destination) throw refused;
  return { remote: parsed.remote, destination: parsed.destination, skills: parsed.skills };
}

/** Le commit de la référence de suivi de la destination, ou `undefined` quand le dépôt ne la tient pas. */
function trackedCommit(
  root: string,
  { remote, destination }: TargetRefs,
  timeoutMs: number,
): string | undefined {
  try {
    const ref = `refs/remotes/${remote}/${destination}^{commit}`;
    const env = machineIndependentGitEnvironment();
    return hostGit(WHAT, root, ['rev-parse', '--verify', '--quiet', ref], env, timeoutMs).toString().trim();
  } catch {
    // Le dépôt ne tient pas cette référence : l'appelant refuse l'étape par son nom.
  }
  return undefined;
}

/** L'arbre de la destination dans le dépôt du worktree que `root` rend ; chaque appel git est borné à `timeoutMs`. */
export function gitDestinationTree(
  root: () => string,
  refs: () => TargetRefs,
  timeoutMs = 60_000,
): DestinationTree {
  return {
    commit: () => trackedCommit(root(), refs(), timeoutMs),
    entry(commit, path) {
      const tree = committedTree(root(), [path], timeoutMs, commit);
      if (tree.entries.length === 0) return undefined;
      const file = tree.entries.find((entry) => entry.path === path);
      // Des entrées sous ce chemin sans entrée à ce chemin : un dossier, pas un fichier.
      if (file === undefined || !file.regular) return { regular: false };
      return { regular: true, size: file.size, bytes: () => tree.bytes([file])[0]! };
    },
  };
}

/** Read the same target bytes and destination tree for planning, admission and Step. */
export function skillSnapshot(root: () => string, target: AdmittedTarget) {
  const refs = admittedTargetRefs(target);
  const skills = readTargetSkills(
    gitDestinationTree(root, () => refs),
    refs.skills,
  );
  if (skills === 'none') return { skills: 'none' as const };
  const record = recordedTargetSkills(skills, (text) => createHash('sha256').update(text).digest('hex'));
  const target_sha256 = target.sha256;
  return { skills, proof: { target_sha256, ...record }, snapshot: { target_sha256, ...skills } };
}

export function boundTargetSkills(
  root: () => string,
  target: AdmittedTarget,
  expected: PolicyProof | undefined,
) {
  const { skills, proof } = skillSnapshot(root, target);
  if (!isDeepStrictEqual(proof, expected)) throw new TargetSkillRefusal('STEP_TARGET_SKILL_CHANGED');
  return skills;
}
