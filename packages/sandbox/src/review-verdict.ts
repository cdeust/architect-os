import { z } from 'zod';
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

/** Contrat de `prompts/review-verdict.schema.json`, que le fichier committé doit égaler. */
export const ReviewVerdictSchema = z.strictObject({
  verdict: z.enum(['accept', 'request_changes']),
  findings: z.array(
    z.strictObject({
      level: z.enum(findingLevels()),
      file: z.string(),
      line: z.number().int(),
      quote: z.string(),
      reason: z.string(),
      // Le scénario qui échoue : la ligne de son titre dans un fichier `.feature`, et l'étape qui échoue, telle qu'elle
      // est écrite. Exigé d'un constat `correctness` ; l'hôte le cherche dans le worktree (`findingsRefusal`).
      scenario: z
        .strictObject({
          file: z.string().min(1).max(300),
          line: z.number().int().min(1),
          step: quoted(),
        })
        .optional(),
    }),
  ),
  not_checked: z.array(z.string()),
  // Un statut par critère d'acceptation du brief approuvé, dans son ordre (exigence R2, docs/design/exigences-spec.md).
  criteria: z.array(
    z.strictObject({
      id: z.string().regex(/^AC-\d{1,9}$/),
      status: z.enum(['met', 'unmet', 'not_established']),
      evidence: z
        .array(
          z.strictObject({
            file: z.string().min(1).max(300),
            line: z.number().int().min(1),
            quote: quoted(),
          }),
        )
        .max(10),
      reason: z.string(),
    }),
  ),
});
export type ReviewVerdict = z.infer<typeof ReviewVerdictSchema>;

export const parseReviewVerdict = (raw: unknown): ReviewVerdict => ReviewVerdictSchema.parse(raw);

/**
 * Un verdict qui contredit ses propres constats bloque : `accept` avec un constat qui n'est pas une proposition, ou avec
 * un critère d'acceptation qui n'est pas satisfait.
 */
export const blocks = (verdict: ReviewVerdict): boolean =>
  verdict.verdict === 'request_changes' ||
  verdict.findings.some((finding) => finding.level !== 'proposal') ||
  verdict.criteria.some((criterion) => criterion.status !== 'met');

/**
 * Pourquoi l'hôte refuse les critères d'un verdict, ou `undefined` s'il les reçoit. Le verdict nomme exactement les
 * critères de l'étape, dans leur ordre ; un critère satisfait porte au moins une preuve, et chaque preuve est une ligne
 * que l'hôte retrouve telle quelle dans le worktree (`rejection`, la vérification des citations d'éclaireurs). Juger qu'une ligne satisfait le
 * critère reste au relecteur ; l'hôte établit seulement que ce qu'il cite existe.
 */
export function criteriaRefusal(
  verdict: ReviewVerdict,
  expected: readonly string[],
  read: (path: string) => string | undefined,
): string | undefined {
  const named = verdict.criteria.map(({ id }) => id);
  if (JSON.stringify(named) !== JSON.stringify(expected))
    return `critères du verdict ${JSON.stringify(named)}, attendus ${JSON.stringify(expected)}`;
  for (const { id, status, evidence } of verdict.criteria) {
    if (status !== 'met') continue;
    if (evidence.length === 0) return `${id} satisfait sans preuve`;
    for (const proof of evidence) {
      const reason = rejection(proof, read);
      if (reason !== undefined) return `${id} : preuve refusée (${reason})`;
    }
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
  readonly read: (path: string) => string | undefined;
  /**
   * Le chemin d'un fichier ou d'un dossier, relatif à la racine du worktree, tel que le système de fichiers le nomme ;
   * `''` pour la racine, `undefined` s'il n'y est pas.
   */
  readonly locate: (path: string) => string | undefined;
  /** Les contrôles réussis, dans l'ordre de l'étape, et les chemins que chacun déclare jouer en entier (`runs`). */
  readonly passed: readonly { readonly check: string; readonly runs?: readonly string[] | undefined }[];
}

/** Le premier contrôle réussi dont un chemin, nommé comme le disque le nomme, est le fichier cité ou le contient. */
function coveredBy(cited: string, context: FindingsContext): string | undefined {
  return context.passed.find(({ runs }) =>
    runs?.some((run) => {
      const at = context.locate(run);
      return at !== undefined && (at === '' || cited === at || cited.startsWith(`${at}/`));
    }),
  )?.check;
}

/**
 * Pourquoi l'hôte refuse les constats d'un verdict, ou `undefined` s'il les reçoit, par un nom : un niveau que la grille
 * de la dimension n'admet pas (`REVIEW_LEVEL_OUT_OF_DIMENSION`), un constat de correction sans scénario
 * (`REVIEW_SCENARIO_REQUIRED`), un scénario que l'hôte ne retrouve pas (`REVIEW_SCENARIO_NOT_FOUND`), ou qu'un contrôle
 * a joué sans échec (`REVIEW_SCENARIO_PASSED`) : les revues ne tournent qu'après des contrôles réussis, un scénario
 * qu'ils ont joué n'a donc pas échoué.
 */
export function findingsRefusal(verdict: ReviewVerdict, context: FindingsContext): string | undefined {
  for (const [index, finding] of verdict.findings.entries()) {
    const at = `constat ${index + 1}`;
    if (!context.levels.includes(finding.level))
      return `${at} : REVIEW_LEVEL_OUT_OF_DIMENSION (${finding.level})`;
    const { scenario } = finding;
    if (scenario === undefined) {
      if (finding.level === 'correctness') return `${at} : REVIEW_SCENARIO_REQUIRED`;
      continue;
    }
    const missing = scenarioRejection(scenario, context.read);
    if (missing !== undefined) return `${at} : REVIEW_SCENARIO_NOT_FOUND (${missing})`;
    // Lu par `read`, le fichier doit aussi se nommer : sinon l'hôte ne peut pas dire qu'aucun contrôle ne l'a joué.
    const cited = context.locate(scenario.file);
    if (cited === undefined) return `${at} : REVIEW_SCENARIO_NOT_FOUND (chemin non localisé)`;
    const check = coveredBy(cited, context);
    if (check !== undefined) return `${at} : REVIEW_SCENARIO_PASSED (${check})`;
  }
  return undefined;
}
