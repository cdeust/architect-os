import { z } from 'zod';
import { readableText } from '@architect-os/contracts';
import { citedIn, noTree, type CitedTrees, type CommittedLine, type SourceReader } from './cited-trees.js';
import { rejection } from './scout-facts.js';

/**
 * Les niveaux d'un constat. `correctness` : un défaut de fonctionnement, rendu avec le scénario qui échoue ; `rule` : un
 * refus de la barre du dépôt ou d'un plancher de sécurité, qu'aucun scénario ne reproduit ; `contradiction` : une
 * décision écrite contredite ; `proposal` : une préférence, qui ne bloque jamais.
 */
export function findingLevels() {
  return ['correctness', 'rule', 'contradiction', 'proposal'] as const;
}
export type FindingLevel = ReturnType<typeof findingLevels>[number];

/** Une ligne citée : 1 à 300 caractères, sans saut de ligne ni retour chariot. */
const quoted = () =>
  z
    .string()
    .min(1)
    .max(300)
    .regex(/^[^\r\n]*$/);

/** Au plus dix lignes citées, chacune un fichier, une ligne et le texte d'une seule ligne que l'hôte y retrouve. */
function proofs() {
  return z
    .array(
      z.strictObject({
        file: z.string().min(1).max(300),
        line: z.number().int().min(1),
        quote: quoted(),
      }),
    )
    .max(10);
}

/**
 * Un texte que la revue écrit de ses propres mots (une raison, une chose qu'elle n'a pas vérifiée) : il est cité dans le
 * rapport de l'étape (journal, §287), et refusé s'il porte un caractère qu'une personne ne voit pas tel qu'il est écrit
 * (la classe du contrat, journal §282), le saut de ligne excepté. Une citation du dépôt (un chemin, une ligne) ne l'est
 * pas : c'est le texte du changement, montré par le code de chaque tel caractère. Le schéma JSON n'en change pas.
 */
const ownWords = () => readableText(z.string());

/** Contrat de `prompts/review-verdict.schema.json`, que le fichier committé doit égaler. */
export const ReviewVerdictSchema = z.strictObject({
  verdict: z.enum(['accept', 'request_changes']),
  findings: z.array(
    z.strictObject({
      level: z.enum(findingLevels()),
      file: z.string(),
      line: z.number().int(),
      quote: z.string(),
      reason: ownWords(),
      // Le scénario qui échoue : la ligne de son titre dans un fichier `.feature`, et l'étape qui échoue, telle qu'elle
      // est écrite. Exigé d'un constat `correctness` ; l'hôte le cherche dans le worktree (`findingsReplays`).
      scenario: z
        .strictObject({
          file: z.string().min(1).max(300),
          line: z.number().int().min(1),
          step: quoted(),
        })
        .optional(),
    }),
  ),
  not_checked: z.array(ownWords()),
  // Un statut par critère d'acceptation du brief approuvé, dans son ordre (exigence R2, docs/design/exigences-spec.md).
  criteria: z.array(
    z.strictObject({
      id: z.string().regex(/^AC-\d{1,9}$/),
      status: z.enum(['met', 'unmet', 'not_established']),
      evidence: proofs(),
      reason: ownWords(),
    }),
  ),
  // Un statut par écart que la construction a déclaré et que l'hôte a validé, dans l'ordre de ses identifiants
  // (`src/build-claims.ts`) : l'affirmation est vérifiée, réfutée ou non vérifiée, avec les preuves du relecteur.
  claims: z.array(
    z.strictObject({
      id: z.string().regex(/^CL-\d{1,9}$/),
      status: z.enum(['verified', 'refuted', 'not_checked']),
      evidence: proofs(),
      reason: ownWords(),
    }),
  ),
});
export type ReviewVerdict = z.infer<typeof ReviewVerdictSchema>;

export const parseReviewVerdict = (raw: unknown): ReviewVerdict => ReviewVerdictSchema.parse(raw);

/**
 * Le schéma du verdict pour `--json-schema`, tel que la session le reçoit : Claude Code 2.1.325 refuse le `$schema`
 * 2020-12 (mesuré). Une étape et le rejeu d'un spécimen donnent le même texte ; le spécimen en garde l'empreinte.
 */
export const verdictJsonSchema = (): string =>
  JSON.stringify(z.toJSONSchema(ReviewVerdictSchema, { target: 'draft-07' }));

/**
 * Un verdict qui contredit ses propres constats bloque : `accept` avec un constat qui n'est pas une proposition,
 * avec un critère d'acceptation qui n'est pas satisfait, ou avec un écart déclaré que la revue n'a pas vérifié.
 */
export const blocks = (verdict: ReviewVerdict): boolean =>
  verdict.verdict === 'request_changes' ||
  verdict.findings.some((finding) => finding.level !== 'proposal') ||
  verdict.criteria.some((criterion) => criterion.status !== 'met') ||
  verdict.claims.some((claim) => claim.status !== 'verified');

/**
 * Pourquoi l'hôte refuse l'une des preuves d'une entrée, ou `undefined` s'il les retrouve toutes, chacune dans le
 * worktree que la construction a laissé ou à l'un des commits de départ (`citedIn`).
 */
function proofsRefusal(
  id: string,
  evidence: ReviewVerdict['criteria'][number]['evidence'],
  trees: CitedTrees,
): string | undefined {
  for (const proof of evidence) {
    const found = citedIn(proof, trees);
    if (typeof found === 'object') return `${id} : preuve refusée (${found.refused})`;
  }
  return undefined;
}

/** Les critères d'un verdict dont une réception relit les preuves : tous, ou les satisfaits seuls. */
type ReadCriterion = (status: ReviewVerdict['criteria'][number]['status']) => boolean;
const EVERY_CRITERION: ReadCriterion = () => true;
const MET_CRITERION: ReadCriterion = (status) => status === 'met';

function criteriaRead(
  verdict: ReviewVerdict,
  expected: readonly string[],
  trees: CitedTrees,
  reads: ReadCriterion,
): string | undefined {
  const named = verdict.criteria.map(({ id }) => id);
  if (JSON.stringify(named) !== JSON.stringify(expected))
    return `critères du verdict ${JSON.stringify(named)}, attendus ${JSON.stringify(expected)}`;
  for (const { id, status, evidence } of verdict.criteria) {
    if (status === 'met' && evidence.length === 0) return `${id} satisfait sans preuve`;
    if (!reads(status)) continue;
    const refused = proofsRefusal(id, evidence, trees);
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * Pourquoi l'hôte refuse les critères d'un verdict, ou `undefined` s'il les reçoit. Le verdict nomme exactement les
 * critères de l'étape, dans leur ordre ; un critère satisfait porte au moins une preuve, et chaque preuve citée, quel
 * que soit le statut, est une ligne que l'hôte retrouve telle quelle dans le worktree que la construction a laissé ou,
 * pour une ligne retirée, au commit de départ de la passe ou de l'étape (`citedIn`) : le rapport de l'étape montre toute
 * preuve citée comme une ligne que l'hôte a retrouvée, et où (journal, §287). Juger qu'une ligne satisfait le critère
 * reste au relecteur ; l'hôte établit seulement que ce qu'il cite existe.
 */
export function criteriaRefusal(
  verdict: ReviewVerdict,
  expected: readonly string[],
  trees: CitedTrees,
): string | undefined {
  return criteriaRead(verdict, expected, trees, EVERY_CRITERION);
}

/**
 * La règle des critères sous laquelle les rejeux commités des spécimens ont été enregistrés (avant §287) : seules les
 * preuves d'un critère satisfait sont relues. La preuve d'un rejeu ne garde que les fichiers que l'hôte a lus alors
 * (`sources`) : elle ne peut pas répondre à la règle de `criteriaRefusal`, qui en lit d'autres, sans un nouveau rejeu
 * réel (journal, §287, étape nommée *rejeu des spécimens de revue*).
 */
export function recordedCriteriaRefusal(
  verdict: ReviewVerdict,
  expected: readonly string[],
  read: SourceReader,
): string | undefined {
  // La preuve d'un rejeu ne garde aucun arbre de départ, ni de l'étape ni de la passe : seul le worktree du spécimen est relu.
  return criteriaRead(verdict, expected, { built: read, base: noTree, origin: noTree }, MET_CRITERION);
}

/**
 * Pourquoi l'hôte refuse les revendications d'un verdict, ou `undefined` s'il les reçoit. Le verdict nomme exactement
 * les écarts que la construction a déclarés, dans leur ordre ; une revendication vérifiée ou réfutée porte au moins une
 * preuve, et chaque preuve citée, quel que soit le statut, est une ligne que l'hôte retrouve telle quelle dans le
 * worktree ou à l'un des commits de départ (`citedIn`). Juger que la preuve tient reste au relecteur.
 */
export function claimsRefusal(
  verdict: ReviewVerdict,
  expected: readonly string[],
  trees: CitedTrees,
): string | undefined {
  const named = verdict.claims.map(({ id }) => id);
  if (JSON.stringify(named) !== JSON.stringify(expected))
    return `revendications du verdict ${JSON.stringify(named)}, attendues ${JSON.stringify(expected)}`;
  for (const { id, status, evidence } of verdict.claims) {
    if (status !== 'not_checked' && evidence.length === 0) return `${id} ${status} sans preuve`;
    const refused = proofsRefusal(id, evidence, trees);
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * Le bloc que les revues reçoivent après le brief quand l'étape porte des critères : les identifiants que le verdict
 * doit couvrir, dans l'ordre, chacun encodé en chaîne JSON. Leur texte est dans le brief approuvé ; ce bloc ne porte
 * aucune consigne venue d'un fichier.
 */
export function renderAcceptance(ids: readonly string[]): string {
  return [
    '## Acceptance criteria the verdict covers',
    '',
    'The host requires `criteria` to give one entry for each identifier below, in this order, and no other.',
    '',
    ...ids.map((id) => `- ${JSON.stringify(id)}`),
    '',
  ].join('\n');
}

/** Un scénario cité par un constat. */
export type CitedScenario = NonNullable<ReviewVerdict['findings'][number]['scenario']>;

/**
 * Le titre d'un scénario Gherkin, et ce qui clôt son corps : le titre suivant, ou une règle, dont la description est un
 * texte libre. Un fond ne suit un scénario qu'après une règle, et une étiquette précède un titre : ni l'un ni l'autre
 * ne clôt un corps plus tôt.
 */
const scenarioTitle = (text: string): boolean =>
  /^(Scenario|Scenario Outline|Scenario Template|Example):/.test(text);
const bodyEnd = (text: string): boolean => scenarioTitle(text) || text.startsWith('Rule:');

/**
 * Pourquoi l'hôte ne retrouve pas un scénario cité, ou `undefined` s'il le retrouve : un fichier `.feature` du worktree
 * (le chemin passe par la même garde que les citations), dont la ligne citée est le titre d'un scénario, et dont le
 * corps porte l'étape citée, mot pour mot, une ligne à elle seule. Juger que l'étape échoue reste au relecteur ; l'hôte
 * établit que le scénario existe.
 */
export function scenarioRejection(
  scenario: CitedScenario,
  read: (path: string) => string | undefined,
): string | undefined {
  if (!scenario.file.endsWith('.feature')) return 'pas un fichier .feature';
  if (!/^(Given|When|Then|And|But|\*) \S/.test(scenario.step)) return 'pas une étape Gherkin';
  const title = rejection({ file: scenario.file, line: scenario.line, quote: '' }, read);
  if (title !== undefined) return title;
  // Le fichier est lu : `rejection` l'a trouvé et la ligne y est.
  const lines = (read(scenario.file) as string).split('\n').map((text) => text.trim());
  if (!scenarioTitle(lines[scenario.line - 1] as string)) return 'pas un titre de scénario à cette ligne';
  for (const text of lines.slice(scenario.line)) {
    if (bodyEnd(text)) break;
    if (text === scenario.step) return undefined;
  }
  return 'étape absente du scénario';
}

/** Ce que l'hôte sait pour juger les constats d'un verdict. */
export interface FindingsContext {
  /** Les niveaux que la grille de la revue admet ; tous, sans grille. */
  readonly levels: readonly FindingLevel[];
  /** Le worktree que la construction a laissé : un scénario cité y est cherché, puisqu'il y est rejoué. */
  readonly read: SourceReader;
  /** Le commit de départ de la passe, où une ligne citée que la construction a retirée est retrouvée. */
  readonly base: SourceReader;
  /** Le commit de départ de l'étape, où est retrouvée celle qu'une passe d'avant a retirée ; vide à la première passe. */
  readonly origin: SourceReader;
  /** Le chemin d'un fichier, relatif à la racine du worktree, tel que le système de fichiers le nomme ; `undefined` s'il n'y est pas. */
  readonly locate: (path: string) => string | undefined;
}

/** Un scénario que l'hôte rejoue : le constat qui le cite (de 1), et le seul argument ajouté au lanceur, `fichier:ligne`. */
export interface Replay {
  readonly finding: number;
  readonly target: string;
}

/**
 * Un chemin que l'hôte passe au lanceur : des lettres, chiffres, `_`, `.`, `-` et `/`, sans `-` en tête ni segment `..`
 * ni segment `.git` (quelle que soit la casse), fini par `.feature`. Ni deux-points, ni blanc, ni guillemet :
 * l'argument `fichier:ligne` ne se lit que d'une façon, et aucun ne passe pour une option.
 */
function replayable(path: string): boolean {
  return (
    /^[A-Za-z0-9_][A-Za-z0-9_./-]*\.feature$/.test(path) &&
    path.split('/').every((segment) => segment !== '..' && segment.toLowerCase() !== '.git')
  );
}

/** Le rejeu du scénario qu'un constat cite (de 1), ou le refus qui le nomme : le chemin sûr, le scénario retrouvé et localisé. */
function scenarioReplay(
  finding: number,
  scenario: CitedScenario,
  context: FindingsContext,
): { refused: string } | Replay {
  const at = `constat ${finding}`;
  if (!replayable(scenario.file)) return { refused: `${at} : REVIEW_SCENARIO_UNSAFE` };
  const missing = scenarioRejection(scenario, context.read);
  if (missing !== undefined) return { refused: `${at} : REVIEW_SCENARIO_NOT_FOUND (${missing})` };
  const located = context.locate(scenario.file);
  if (located === undefined) return { refused: `${at} : REVIEW_SCENARIO_NOT_FOUND (chemin non localisé)` };
  if (!replayable(located)) return { refused: `${at} : REVIEW_SCENARIO_UNSAFE` };
  return { finding, target: `${located}:${scenario.line}` };
}

/**
 * Les constats d'un verdict, jugés sans lancer de processus : un refus par un nom, ou les scénarios cités à rejouer.
 * Refusés : un niveau que la grille n'admet pas (`REVIEW_LEVEL_OUT_OF_DIMENSION`), un constat de correction sans scénario
 * (`REVIEW_SCENARIO_REQUIRED`), un scénario que l'hôte ne retrouve pas ou ne sait pas nommer (`REVIEW_SCENARIO_NOT_FOUND`),
 * un chemin qui ne peut pas devenir un argument sûr (`REVIEW_SCENARIO_UNSAFE`), une ligne citée que l'hôte ne retrouve
 * telle quelle ni dans le worktree ni à l'un des commits de départ, quel que soit le niveau
 * (`REVIEW_CITATION_NOT_FOUND`, journal §287 : le rapport la montre comme une ligne retrouvée, et où), et plus de `cap`
 * scénarios à rejouer (`REVIEW_REPLAY_CAP`). Le cap est vérifié avant tout rejeu.
 */
export function findingsReplays(
  verdict: ReviewVerdict,
  context: FindingsContext,
  cap: number,
): { refused: string } | { replays: Replay[] } {
  const replays: Replay[] = [];
  const trees = { built: context.read, base: context.base, origin: context.origin };
  for (const [index, finding] of verdict.findings.entries()) {
    const at = `constat ${index + 1}`;
    if (!context.levels.includes(finding.level))
      return { refused: `${at} : REVIEW_LEVEL_OUT_OF_DIMENSION (${finding.level})` };
    const { scenario } = finding;
    if (scenario === undefined && finding.level === 'correctness')
      return { refused: `${at} : REVIEW_SCENARIO_REQUIRED` };
    const replay = scenario === undefined ? undefined : scenarioReplay(index + 1, scenario, context);
    if (replay !== undefined && 'refused' in replay) return replay;
    const cited = citedIn(finding, trees);
    if (typeof cited === 'object') return { refused: `${at} : REVIEW_CITATION_NOT_FOUND (${cited.refused})` };
    if (replay !== undefined) replays.push(replay);
  }
  if (replays.length > cap) return { refused: `REVIEW_REPLAY_CAP (${replays.length} > ${cap})` };
  return { replays };
}

/**
 * Ce que l'hôte conclut du rejeu d'un scénario cité : `undefined` s'il a échoué (code non nul, sans arrêt) ; sinon un
 * refus nommé. Réussi, il n'est pas le scénario qui échoue (`REVIEW_SCENARIO_PASSED`) ; arrêté par sa limite, fini sur un
 * signal, ou jamais lancé faute de lanceur, il n'a pas été joué jusqu'au bout (`REVIEW_SCENARIO_NOT_RUN`).
 */
export function replayRefusal(
  finding: number,
  outcome: { exitCode: number | null; stopped: boolean } | undefined,
): string | undefined {
  const at = `constat ${finding}`;
  if (outcome === undefined) return `${at} : REVIEW_SCENARIO_NOT_RUN (aucun lanceur)`;
  if (outcome.stopped || outcome.exitCode === null) return `${at} : REVIEW_SCENARIO_NOT_RUN`;
  return outcome.exitCode === 0 ? `${at} : REVIEW_SCENARIO_PASSED` : undefined;
}

/**
 * Les lignes qu'un verdict reçu cite et que le worktree ne tient plus, chacune avec le commit où l'hôte l'a trouvée : les
 * preuves des critères et les lignes des constats, celles que le rapport montre (journal, §287). Le verdict a été reçu :
 * chacune est dans l'un des arbres.
 */
export function committedLines(verdict: ReviewVerdict, trees: CitedTrees): CommittedLine[] {
  return [...verdict.criteria.flatMap(({ evidence }) => evidence), ...verdict.findings].flatMap(
    ({ file, line, quote }) => {
      const tree = citedIn({ file, line, quote }, trees);
      return tree === 'base' || tree === 'origin' ? [{ file, line, quote, tree }] : [];
    },
  );
}
