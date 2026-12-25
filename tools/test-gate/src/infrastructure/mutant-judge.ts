import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { lookAnswer, trialAnswer, type Finding, type TrialFacts } from '../domain/finding.js';
import { defectOf } from '../domain/replay.js';
import { detectLimit, type Runner, type Timed } from './replay.js';
import type { Workspace } from './workspace.js';

/** What a run was for: the mutant over the scenarios of its part, a control on the original, a scenario on the mutant. */
export type RunKind = 'look' | 'control' | 'confirmation' | 'recheck';

/** One run of cucumber-js, as the journal of a job records it for whoever measures the gate again. Never judged. */
export interface JudgeRun {
  readonly file: string;
  readonly kind: RunKind;
  readonly scenarios: number;
  readonly limitMs: number;
  readonly elapsedMs: number;
  readonly timedOut: boolean;
}

/** One mutant of `file`, and the part of its scenarios to run. */
export interface Trial {
  readonly file: string;
  readonly source: string;
  readonly mutated: string;
  readonly scenarios: readonly string[];
  /** What these scenarios lasted together on the original, in the first run of the suite. */
  readonly recordedMs: number;
}

const broken = (why: string): Finding => ({ outcome: 'unproven', why });

/**
 * Judges mutants in the working tree. The scenarios run on the mutant first, up to the first that fails. When all
 * pass, the part is over: nothing more can be learned from the original. The one it stopped at, or the first when it
 * broke before any, is then run alone, on the original and on the mutant; when alone it tells nothing, the whole part
 * is run on the original. A mutant is detected only by scenarios that pass cleanly on the original. A run that broke,
 * rather than failed a step, is what a broken machine gives too: the original must then pass once more after it. A run
 * that did not play the scenarios it was given, one stopped before it confirmed them for instance, says nothing.
 *
 * The scenarios of every run are bounded by what they lasted on the original (`detectLimit`), so the bound follows the
 * work and a mutant that never ends costs three times its scenarios, whatever the size of the suite. Controls are kept by
 * scenarios: two mutants of one part share theirs. The file is written back after each run, whatever happens; one that
 * differs from its inventory is never mutated.
 */
export class MutantJudge {
  private readonly controls = new Map<string, Timed>();
  private readonly decide = provedIn('mutant_finding');

  constructor(
    private readonly workspace: Workspace,
    private readonly runner: Runner,
    private readonly onRun: (run: JudgeRun) => void,
  ) {}

  async judge(trial: Trial): Promise<Finding> {
    if (this.workspace.read(trial.file) !== trial.source)
      return broken('le fichier du dépôt diffère de celui de l’inventaire');
    const limit = detectLimit(trial.recordedMs);
    const seen = await this.mutated(trial, 'look', trial.scenarios, limit, (tests, bound) =>
      this.runner.discover(tests, bound),
    );
    const next = lookAnswer(this.decide, {
      passes: defectOf(seen.result, trial.scenarios.length) === null,
      selected: seen.result.selectionFailure === undefined,
      several: trial.scenarios.length > 1,
    });
    if (next === 'one') {
      const stopped = seen.witness ?? seen.last ?? (trial.scenarios[0] as string);
      const alone = await this.alone(trial, [stopped], limit);
      if (alone?.outcome === 'detected') return alone;
    }
    return this.against(trial, trial.scenarios, limit, seen);
  }

  /**
   * One scenario of the part: on the original, then on the mutant within three times what the original took. Undefined
   * when it does not pass alone on the original: it says nothing of the mutant.
   */
  private async alone(trial: Trial, one: readonly string[], limit: number): Promise<Finding | undefined> {
    const control = await this.control(trial, one, limit);
    if (defectOf(control.result, 1) !== null) return undefined;
    const ran = await this.mutated(trial, 'confirmation', one, detectLimit(control.ms), (tests, bound) =>
      this.runner.run(tests, bound),
    );
    return this.against(trial, one, limit, ran);
  }

  /** The finding of `ran`, a run of `scenarios` on the mutant, once the same scenarios ran on the original. */
  private async against(
    trial: Trial,
    scenarios: readonly string[],
    limit: number,
    ran: Timed,
  ): Promise<Finding> {
    const defect = defectOf(ran.result, scenarios.length);
    let why = ran.result.selectionFailure;
    let facts: TrialFacts = {
      passes: defect === null,
      selected: why === undefined,
      failed: defect?.failed === true,
    };
    if (trialAnswer(this.decide, facts) === 'control') {
      const refused = defectOf((await this.control(trial, scenarios, limit)).result, scenarios.length);
      why = `témoin : ${refused?.why}`;
      facts = { ...facts, controlled: true, sound: refused === null };
    }
    if (trialAnswer(this.decide, facts) === 'recheck') {
      const fresh = await this.timed(trial, 'recheck', scenarios, limit, (tests, bound) =>
        this.runner.run(tests, bound),
      );
      const refused = defectOf(fresh.result, scenarios.length);
      why = `témoin après coup : ${refused?.why}`;
      facts = { ...facts, rechecked: true, stillSound: refused === null };
    }
    const outcome = trialAnswer(this.decide, facts);
    if (outcome === 'passes') return { outcome };
    if (outcome === 'unproven') return broken(why as string);
    const failed = ran.witness === undefined ? null : [ran.witness];
    const how = ran.result.timedOut ? 'Timeout' : failed === null ? 'RuntimeError' : 'Killed';
    // A run that broke names no scenario; when it held one only, that one is it.
    return { outcome: 'detected', how, by: failed ?? (scenarios.length === 1 ? scenarios : []) };
  }

  private async control(trial: Trial, scenarios: readonly string[], limit: number): Promise<Timed> {
    const key = JSON.stringify(scenarios);
    const known =
      this.controls.get(key) ??
      (await this.timed(trial, 'control', scenarios, limit, (tests, bound) => this.runner.run(tests, bound)));
    this.controls.set(key, known);
    return known;
  }

  private async mutated(
    trial: Trial,
    kind: RunKind,
    scenarios: readonly string[],
    limit: number,
    start: Runner['run'],
  ): Promise<Timed> {
    const replacement = this.workspace.replacement;
    if (!replacement) throw new Error('GATE_ACTIVE_LEASE_REQUIRED');
    replacement.begin(trial.file, trial.source, trial.mutated);
    try {
      return await this.timed(trial, kind, scenarios, limit, start);
    } finally {
      replacement.restore();
    }
  }

  private async timed(
    trial: Trial,
    kind: RunKind,
    scenarios: readonly string[],
    limitMs: number,
    start: Runner['run'],
  ): Promise<Timed> {
    const ran = await start(scenarios, limitMs);
    this.onRun({
      file: trial.file,
      kind,
      scenarios: scenarios.length,
      limitMs,
      elapsedMs: Math.round(ran.ms),
      timedOut: ran.result.timedOut,
    });
    return ran;
  }
}
