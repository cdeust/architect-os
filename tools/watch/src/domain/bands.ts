// The control bands of one metric (journal, §406): the types `bands.yaml` and `ci-test-failure-rate.json` are read
// into, and the days the calculation counts in.

/** The tiers of `bands.yaml`, lowest first, named by how far the metric is from its baseline. */
export const SIGMA_TIERS = ['1sigma', '2sigma', '3sigma'] as const;
export type SigmaTier = (typeof SIGMA_TIERS)[number];

/** The runbook of the playbook that sends users back to the version before (`release.yml`, journal §422). */
export const ROLLBACK = 'runbook:rollback-deploy';
/** Where a proposal goes: the review gate, by a pull request, and the rollback when the band names it. */
export type Routes = readonly ['pull_request'] | readonly ['pull_request', typeof ROLLBACK];

interface DiagnosingBand {
  readonly action: 'diagnose';
  /** The tools of the diagnosis, as Claude Code reads them. */
  readonly tools: string;
}
interface ProposingBand {
  readonly action: 'propose';
  readonly tools: string;
  readonly routes: Routes;
}
/** What a tier does when it asks the model. A tier that only logs has no tools to give. */
export type AskingBand = DiagnosingBand | ProposingBand;
export type Band = { readonly action: 'log' } | AskingBand;

export interface Bands {
  readonly metric: string;
  readonly baselineDays: number;
  readonly tiers: Readonly<Record<SigmaTier, Band>>;
}

/** What the metric counts, and the fixed words of its intent. */
export interface Metric {
  readonly metric: string;
  /** The workflow file whose runs are judged, and what a run must come from to be believed. */
  readonly workflow: string;
  readonly repository: string;
  readonly branch: string;
  readonly events: readonly string[];
  /** Steps that fail because the run was asked for another commit: it judged nothing. */
  readonly refusals: readonly string[];
  /** Steps that repeat the result of another job: they are no evidence of their own. */
  readonly derived: readonly string[];
  readonly minimumPoints: number;
  /** The complete days each run looks back on, so that a missed schedule or a refused diagnosis is taken up. */
  readonly lookBackDays: number;
  readonly diagnoses: {
    readonly workflow: string;
    readonly events: readonly string[];
    readonly perBreach: number;
    readonly perLookBack: number;
  };
  readonly intent: BandIntent;
}

/** The free texts a diagnosis returns. */
export const ANSWERS = ['cause', 'outcome', 'affected', 'questions'] as const;
export type Answer = (typeof ANSWERS)[number];

/** Fixed text of the intent. The host adds the evidence; the answer of the model is quoted below it. */
export interface BandIntent {
  readonly title: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly sections: Readonly<Record<string, string>>;
  /** The part of the form that receives the evidence. */
  readonly evidence: string;
  /** The part of the form that quotes each text of the diagnosis. */
  readonly answers: Readonly<Record<Answer, string>>;
}

/** A refusal by name; `part` is a file, a status or an identifier, never text a run or a model wrote. */
export class BandsRefusal extends Error {
  constructor(code: string, part?: string) {
    super(part === undefined ? code : `${code}: ${part}`);
  }
}

/** The UTC day `days` after `day`, both `YYYY-MM-DD`. */
export function dayAfter(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
