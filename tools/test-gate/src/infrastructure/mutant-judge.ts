import { provedIn } from '@architect-os/sandbox/proved-decisions';
import {
  brokeAlike,
  failedInEach,
  lookAnswer,
  trialAnswer,
  type Finding,
  type TrialFacts,
} from '../domain/finding.js';
import { defectOf } from '../domain/replay.js';
import { recorded, type Durations } from '../domain/work.js';
import { detectLimit, sha256, type Runner, type Timed } from './replay.js';
import type { Workspace } from './workspace.js';

/**
 * What a run was for: a part of the scenarios on the mutant, one of them alone there, a control on the original, some of
 * them on the mutant again, then on the original once more.
 */
export type RunKind = 'look' | 'alone' | 'control' | 'again' | 'recheck';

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
  /** The SHA-256 of the text that the inventory of the mutants of `file` was made from. */
  readonly sourceSha256: string;
  /** That text with the mutant in it. */
  readonly mutate: (source: string) => string;
  readonly scenarios: readonly string[];
  /** What each scenario lasted on the original, in the first run of the suite. */
  readonly durations: Durations;
}

/** A trial whose file holds the text of the inventory: that text, and the one of the mutant. */
interface Placed extends Trial {
  readonly source: string;
  readonly mutated: string;
}

/** A run, and why it is not a clean pass of the scenarios it was given: null when it is one. */
interface Ran extends Timed {
  readonly defect: string | null;
}

const broken = (why: string): Finding => ({ outcome: 'unproven', why });

/** What `scenarios` may take, from what they lasted on the original in the first run of the suite. */
const limitOf = ({ durations }: Trial, scenarios: readonly string[]) =>
  detectLimit(recorded(scenarios, durations));

/**
 * Judges mutants in the working tree. The scenarios run on the mutant first, up to the first that fails. When all
 * pass, the part is over: nothing more can be learned from the original. The one that failed is then run alone, on the
 * original and on the mutant again. When alone it tells nothing, the scenarios played up to it are, in the same way, and
 * to their end: the first that failed gets its second run whatever the ones before it do.
 *
 * A mutant is killed by a scenario that failed on it, passed on the original after that, then failed on it again: all
 * three for this mutant, in this order. Every control is a run of its own, so what the original did before the mutant
 * failed, for this one or for another, is never evidence. Two scenarios that failed once each prove nothing: what a
 * machine did once is never the work of the mutant.
 *
 * A run that broke, rather than failed a step, is what a broken machine gives too, and names no scenario. The last one it
 * played is run alone on the mutant, and only what it does there counts for it. The same scenarios must then not pass
 * twice, and pass on the original after each. Beside a run that names the scenario that failed in it, one that broke
 * counts only when its own report shows it in that scenario (`brokeIn`): a hook of the whole run that fails once every
 * scenario passed is in none. A run that did not play the scenarios it was given, one stopped before it confirmed them
 * for instance, says nothing. One that began none counts only beside another that began none.
 *
 * The scenarios of every run are bounded by what they lasted on the original (`detectLimit`), so the bound follows the
 * work and a mutant that never ends costs three times its scenarios, whatever the size of the suite. The file is written
 * back after each run, whatever happens; one whose text is not that of its inventory is never mutated.
 */
export class MutantJudge {
  private readonly decide = provedIn('mutant_finding');

  constructor(
    private readonly workspace: Workspace,
    private readonly runner: Runner,
    private readonly onRun: (run: JudgeRun) => void,
  ) {}

  async judge(asked: Trial): Promise<Finding> {
    const source = this.workspace.read(asked.file);
    if (source === null || sha256(source) !== asked.sourceSha256)
      return broken('le fichier du dépôt diffère de celui de l’inventaire');
    const trial = { ...asked, source, mutated: asked.mutate(source) };
    const seen = await this.first(trial, 'look', trial.scenarios);
    const next = lookAnswer(this.decide, {
      passes: seen.defect === null,
      selected: seen.result.selectionFailure === undefined,
      several: seen.played.length > 1,
      named: seen.failed.length > 0,
    });
    if (next === 'one' || next === 'last') {
      const one = seen.played.slice(-1);
      const alone = await this.finding(
        trial,
        one,
        next === 'one' ? seen : await this.first(trial, 'alone', one),
      );
      if (alone.outcome === 'detected') return alone;
    }
    return this.finding(trial, seen.played, seen);
  }

  /** What `scenarios` say of the mutant, once `first`, a run on it, says something of them: `trialAnswer` asks for each run. */
  private async finding(trial: Placed, scenarios: readonly string[], first: Ran): Promise<Finding> {
    const limit = limitOf(trial, trial.scenarios);
    const runs = [first];
    let why = first.defect;
    let bound = limit;
    let facts: TrialFacts = {
      passes: first.defect === null,
      selected: first.result.selectionFailure === undefined,
    };
    if (trialAnswer(this.decide, facts) === 'control') {
      const control = await this.whole(trial, 'control', scenarios, limit);
      why = `témoin : ${control.defect}`;
      facts = { ...facts, controlled: true, sound: control.defect === null };
      bound = Math.min(limit, detectLimit(control.ms));
    }
    if (trialAnswer(this.decide, facts) === 'repeat') {
      const again = await this.again(trial, scenarios, bound);
      runs.push(again);
      const unread = again.result.selectionFailure;
      const stopped = again.began ? 'autre échec que le premier' : 'aucun scénario n’a commencé';
      const other = again.defect === null ? 'aucun échec' : `${stopped}, ${again.defect}`;
      why = `second passage sur le mutant : ${unread ?? other}`;
      facts = {
        ...facts,
        repeated: true,
        sameScenario: failedInEach(runs).length > 0,
        sameRun: again.defect !== null && unread === undefined && first.played.length === scenarios.length,
        broke: brokeAlike(this.decide, first, again),
      };
    }
    if (trialAnswer(this.decide, facts) === 'recheck') {
      const recheck = await this.whole(trial, 'recheck', scenarios, limit);
      why = `témoin après coup : ${recheck.defect}`;
      facts = { ...facts, rechecked: true, stillSound: recheck.defect === null };
    }
    const outcome = trialAnswer(this.decide, facts);
    if (outcome === 'passes') return { outcome };
    if (outcome === 'killed') return { outcome: 'detected', how: 'Killed', by: failedInEach(runs) };
    if (outcome === 'broken')
      return {
        outcome: 'detected',
        how: runs.every(({ result }) => result.timedOut) ? 'Timeout' : 'RuntimeError',
        by: [],
      };
    return broken(why as string);
  }

  /** A first run on the mutant, up to the first scenario that fails: one is enough to go to the original. */
  private first(trial: Placed, kind: RunKind, scenarios: readonly string[]): Promise<Ran> {
    return this.mutated(trial, () =>
      this.timed(trial, kind, scenarios, limitOf(trial, scenarios), (tests, limit) =>
        this.runner.discover(tests, limit),
      ),
    );
  }

  /** The second one, to its end: a scenario that fails before the one that failed first must not hide it. */
  private again(trial: Placed, scenarios: readonly string[], limit: number): Promise<Ran> {
    return this.mutated(trial, () => this.whole(trial, 'again', scenarios, limit));
  }

  /** The scenarios to their end, on what the tree holds. */
  private whole(trial: Trial, kind: RunKind, scenarios: readonly string[], limit: number): Promise<Ran> {
    return this.timed(trial, kind, scenarios, limit, (tests, bound) => this.runner.run(tests, bound));
  }

  private async mutated(trial: Placed, run: () => Promise<Ran>): Promise<Ran> {
    const replacement = this.workspace.replacement;
    if (!replacement) throw new Error('GATE_ACTIVE_LEASE_REQUIRED');
    replacement.begin(trial.file, trial.source, trial.mutated);
    try {
      return await run();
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
  ): Promise<Ran> {
    const ran = await start(scenarios, limitMs);
    this.onRun({
      file: trial.file,
      kind,
      scenarios: scenarios.length,
      limitMs,
      elapsedMs: Math.round(ran.ms),
      timedOut: ran.result.timedOut,
    });
    return { ...ran, defect: defectOf(ran.result, scenarios.length)?.why ?? null };
  }
}
