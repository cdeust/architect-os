// The strict schemas of the control bands (journal, §406): `bands.yaml`, `ci-test-failure-rate.json`, the ledger of the
// triage, and what one job of `bands.yml` hands to the next. What a tier may do has a ceiling the files cannot raise.
import { unseenCharacter } from '@architect-os/contracts';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { Alert, Diagnosis } from '../application/diagnosis.js';
import { ANSWERS, BandsRefusal, ROLLBACK, type Bands, type Metric } from '../domain/bands.js';
import { DECISIONS, type Finding, type Triage } from '../domain/triage.js';

/** The one set of tools of a diagnosis: the text of p. 48 of the playbook. */
export const DIAGNOSIS_TOOLS = 'Read,Grep,Bash(gh run view *)';

/** The two routes of the playbook, in its order. The pull request is never left out. */
const routes = () =>
  z.union([z.tuple([z.literal('pull_request')]), z.tuple([z.literal('pull_request'), z.literal(ROLLBACK)])]);

const bandsSchema = () => {
  const log = z.strictObject({ action: z.literal('log') });
  const diagnose = z.strictObject({ action: z.literal('diagnose'), tools: z.literal(DIAGNOSIS_TOOLS) });
  const propose = z.strictObject({
    action: z.literal('propose'),
    tools: z.literal(DIAGNOSIS_TOOLS),
    routes: routes(),
  });
  return z
    .strictObject({
      metric: z.literal('ci_test_failure_rate'),
      baseline: z.string().regex(/^rolling_(3[0-9]|[4-8][0-9]|90)d$/),
      rules: z.literal('western_electric'),
      // A dismissal may lower what a tier does, or lengthen the baseline. Nothing raises a tier.
      tiers: z.strictObject({
        '1sigma': log,
        '2sigma': z.discriminatedUnion('action', [log, diagnose]),
        '3sigma': z.discriminatedUnion('action', [log, diagnose, propose]),
      }),
    })
    .transform(({ metric, baseline, tiers }): Bands => ({
      metric,
      baselineDays: Number(baseline.slice('rolling_'.length, -1)),
      tiers,
    }));
};

/** `bands.yaml`, or a refusal that names what is wrong with the copy. */
export function parseBands(text: string): Bands {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch {
    throw new BandsRefusal('BANDS_NOT_YAML');
  }
  return checked(bandsSchema(), raw, 'BANDS_REFUSED');
}

/** The value of the schema, or the refusal with the path of the first fault: a key of the schema, never a value. */
function checked<T>(schema: z.ZodType<T>, raw: unknown, code: string): T {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  throw new BandsRefusal(code, parsed.error.issues[0]!.path.join('.') || 'root');
}

export function json<T>(schema: z.ZodType<T>, text: string, code: string): T {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BandsRefusal(code, 'not JSON');
  }
  return checked(schema, raw, code);
}

/** One line of fixed text that holds nothing Markdown reads as structure, as in `maintain-schema.ts`. */
export const words = () => z.string().regex(/^[A-Za-z][^\n\r<>`~#\\]{0,599}$/);
const count = () => z.int().min(1);

const metricSchema = (): z.ZodType<Metric> =>
  z
    .strictObject({
      metric: z.literal('ci_test_failure_rate'),
      workflow: z.literal('gate-push.yml'),
      repository: z.literal('cdeust/architect-os'),
      branch: z.literal('main'),
      events: z.tuple([z.literal('push'), z.literal('workflow_dispatch')]),
      refusals: z.array(words()).min(1),
      derived: z.array(words()).min(1),
      minimumPoints: count(),
      lookBackDays: count(),
      diagnoses: z.strictObject({
        workflow: z.literal('bands.yml'),
        events: z.tuple([z.literal('schedule'), z.literal('workflow_dispatch')]),
        perBreach: count(),
        perLookBack: count(),
      }),
      intent: z.strictObject({
        title: words(),
        fields: z.record(z.string(), words()),
        sections: z.record(z.string(), words()),
        evidence: z.string(),
        answers: z.strictObject({
          cause: z.string(),
          outcome: z.string(),
          affected: z.string(),
          questions: z.string(),
        }),
      }),
    })
    // An answer whose part has no fixed words would be left out of the intent without a word.
    .refine(
      ({ intent }) =>
        [intent.evidence, ...Object.values(intent.answers)].every((title) =>
          Object.hasOwn(intent.sections, title),
        ),
      { path: ['intent', 'answers'] },
    );

export const parseMetric = (text: string): Metric => json(metricSchema(), text, 'METRIC_REFUSED');

const number = () => z.string().regex(/^[1-9][0-9]{0,19}$/);
const sha = () => z.string().regex(/^[0-9a-f]{40}$/);
const breach = () => z.string().regex(/^ci_test_failure_rate-\d{4}-\d{2}-\d{2}-[23]sigma$/);
const tier = () => z.enum(['2sigma', '3sigma']);
const time = () => z.iso.datetime();

const alertSchema = (): z.ZodType<Alert> =>
  z.strictObject({
    breach: breach(),
    metric: z.literal('ci_test_failure_rate'),
    tier: tier(),
    action: z.enum(['diagnose', 'propose']),
    routes: z.union([z.tuple([]), routes()]),
    breachedAt: time(),
    reading: z.record(z.string(), z.unknown()),
    failures: z
      .array(z.strictObject({ run: number(), attempt: count(), sha: sha(), first: z.boolean() }))
      .min(1),
    commits: z.array(z.strictObject({ run: number(), sha: sha() })).min(1),
  });

export const parseAlert = (text: string): Alert => json(alertSchema(), text, 'ALERT_REFUSED');

/** The bound of each text of the answer, as `.github/claude-bands/diagnosis.schema.json` asks for it. */
export const ANSWER_MAX = 4000;
export const CLAIMS_MAX = 12;
export const CLAIM_MAX = 600;
export const SOURCE_MAX = 300;

/**
 * The answer of the model. A character nobody can read, the mark of an HTML comment, which would make the Plan refuse
 * the intent, and the shape of a credential are refused by name: the answer is never corrected.
 */
export function parseDiagnosis(text: string, credential: (text: string) => string | undefined): Diagnosis {
  const words = (most: number) => z.string().trim().min(1).max(most);
  const answer = words(ANSWER_MAX);
  const diagnosis: Diagnosis = json(
    z.strictObject({
      cause: answer,
      outcome: answer,
      affected: answer,
      questions: answer,
      claims: z.array(z.strictObject({ claim: words(CLAIM_MAX), source: words(SOURCE_MAX) })).max(CLAIMS_MAX),
      revert: z.union([z.literal(''), sha()]),
    }),
    text,
    'DIAGNOSIS_REFUSED',
  );
  const claims = diagnosis.claims.map(({ claim, source }) => ['claims', `${claim} [${source}]`] as const);
  for (const [name, said] of [...ANSWERS.map((name) => [name, diagnosis[name]] as const), ...claims]) {
    if (unseenCharacter(said, true) !== undefined) throw new BandsRefusal('DIAGNOSIS_UNREADABLE', name);
    if (said.includes('<!--') || said.includes('-->')) throw new BandsRefusal('DIAGNOSIS_HIDDEN_TEXT', name);
    if (credential(said) !== undefined) throw new BandsRefusal('DIAGNOSIS_CREDENTIAL', name);
  }
  return diagnosis;
}

const finding = () => ({
  breach: breach(),
  tier: tier(),
  breachedAt: time(),
  run: number(),
  attempt: number(),
  heldAt: time(),
});

export const parseFinding = (text: string): Finding =>
  json(z.strictObject(finding()), text, 'TRIAGE_FINDING_REFUSED');

const ledgerSchema = (): z.ZodType<{ version: 1; triage: Triage[] }> =>
  z
    .strictObject({
      version: z.literal(1),
      triage: z.array(
        z.strictObject({
          ...finding(),
          decision: z.enum(DECISIONS),
          decidedAt: time(),
          reason: words(),
          shipped: z
            .strictObject({ pullRequest: count(), specimen: z.string().min(1), recordedAt: time() })
            .optional(),
        }),
      ),
    })
    .refine(({ triage }) => new Set(triage.map((entry) => entry.breach)).size === triage.length, {
      path: ['triage'],
    })
    .refine(
      ({ triage }) =>
        triage.every(({ decision, shipped }) => decision !== 'dismiss' || shipped === undefined),
      {
        path: ['triage', 'shipped'],
      },
    );

export const parseLedger = (text: string): Triage[] =>
  json(ledgerSchema(), text, 'TRIAGE_LEDGER_REFUSED').triage;

/** The ledger as the file holds it, read back through its schema so that a refused entry is never written. */
export function ledgerText(triage: readonly Triage[]): string {
  const text = `${JSON.stringify({ version: 1, triage }, null, 2)}\n`;
  parseLedger(text);
  return text;
}

/** The identifiers of the eval suite, `packages/sandbox/specimens/specimens.json`. */
export const parseSpecimens = (text: string): string[] =>
  json(
    z.object({ specimens: z.array(z.object({ id: z.string() })) }),
    text,
    'TRIAGE_SPECIMENS_REFUSED',
  ).specimens.map(({ id }) => id);
