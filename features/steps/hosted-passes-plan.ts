// The Plan the hosted Build of features/repository/hosted-passes.feature is approved for, and the settings of the
// launcher that builds and delivers it. Read by the scenarios, which commit its seven files, and by each job they play.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SpecRoute } from '@architect-os/contracts';
import { requiredStepChecks } from '../../packages/sandbox/src/launcher-delivery-target.js';
import { approvedPlan, type ApprovedPlan } from './approved-plan.js';

const ROOT = join(import.meta.dirname, '../..');
export const STEP = 'change';
export const TARGET = 'tools/deliver/targets/architect-os.json';
/** What the job of a Build reads as the digest of the grounding of its Define. */
export const GROUNDING = 'd'.repeat(64);
export const LIMIT = 600;
/** The models and efforts the held specimens prove, which the issuer asks for. */
export const MODELS = {
  scout: ['claude-sonnet-5-6', 'low'],
  build: ['claude-sonnet-5-6', 'medium'],
  review: ['claude-opus-5-6', 'high'],
} as const;
const session = (role: keyof typeof MODELS) => ({
  model: MODELS[role][0],
  effort: MODELS[role][1],
  limitSeconds: LIMIT,
});

/** What the description of a target says that the run on GitHub shows. */
export interface Described {
  readonly repository: string;
  readonly destination: string;
  readonly workPrefix: string;
  readonly trialPrefix: string;
  readonly operators: readonly number[];
  readonly prepare?: { readonly environment: string };
  readonly requires: {
    readonly identity: { readonly app: string };
    readonly ci: {
      readonly workflow: string;
      readonly jobs: readonly string[];
      readonly dependencies?: Readonly<Record<string, Producers>>;
    };
  };
}
/** The jobs an aggregate of a target waits for. */
interface Producers {
  readonly producers: string[];
  readonly plannedProducers: readonly { readonly prefix: string; readonly suffixes: string[] }[];
}
export const describedIn = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Described;
/** The target of the repository of the launcher. */
export const OWN = describedIn(join(ROOT, TARGET));

const policyOf = (target: Described) => ({
  scouts: [{ name: 'history', ...session('scout') }],
  build: session('build'),
  // Those the target asks of every Step.
  checks: requiredStepChecks(target),
  reviews: [{ name: 'quality', ...session('review') }],
});

interface LauncherSettings {
  readonly drafter: { readonly route: SpecRoute };
  readonly reviewer: { readonly route: SpecRoute };
  readonly policy_source: { readonly path: string };
}

/** The settings of the launcher of this repository, with the policy above for `target` in place of its own. */
export async function launcherSettings(target: Described) {
  const { settingsForLauncher } = (await import(
    new URL('../../scripts/planning-launcher.mjs', import.meta.url).href
  )) as { settingsForLauncher: () => Promise<{ settings: LauncherSettings }> };
  const { settings } = await settingsForLauncher();
  const policy = {
    step: policyOf(target),
    scout_questions: { history: 'Where is the answer of the project written?' },
  };
  return { settings, checks: policy.step.checks, policy: Buffer.from(JSON.stringify(policy) + '\n') };
}

/** What a person approved, with the two criteria the review of a pass answers. */
export async function changePlan(target: Described): Promise<ApprovedPlan> {
  const { settings, policy } = await launcherSettings(target);
  const [drafter, reviewer] = [settings.drafter.route, settings.reviewer.route];
  return approvedPlan({ step: STEP, policy, drafter, reviewer, grounding: GROUNDING, criteria: 2 });
}
