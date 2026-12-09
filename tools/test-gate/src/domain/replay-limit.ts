// The limit of a whole-suite replay run: the ceiling the lot of a hosted replay allows, the bound of a run derived
// from the number of scenarios under it, and the projection that guards the ceiling (docs/design/platform-v3-srt.md
// §7, « Limite d'un run de rejeu »). The numbers are in tools/test-gate/replay-limit.json; nothing here reads a clock.

/** What tools/test-gate/replay-limit.json states, in milliseconds but the ratio and the counts. */
export interface ReplayLimit {
  /**
   * `replay.limitMs` of gate.json, repeated in the file and refused at load when they differ: the ceiling of a run,
   * which the worst case of a mutant must hold under within the timeout of a replay lot (`hardBound` of the file).
   */
  readonly limitMs: number;
  /**
   * The fraction of its bound a run at the measured rate takes: a run is bounded at its projection over this ratio,
   * and the gate is red when the projection passes this fraction of `limitMs`.
   */
  readonly alarmRatio: number;
  /** The longest whole-suite run measured: a lower bound when a run was stopped at its limit. */
  readonly maxRunMs: number;
  /** The scenarios of the suite when it was measured. */
  readonly scenarios: number;
}

/** The duration of a run of `scenarios` scenarios if it grows with their number as the measured run did. */
export function projectedRunMs(limit: ReplayLimit, scenarios: number): number {
  return Math.ceil((limit.maxRunMs * scenarios) / limit.scenarios);
}

const MINUTE_MS = 60_000;

/**
 * The bound of one run of the replay for a suite of `scenarios` scenarios: its projected duration over the ratio,
 * rounded up to the minute, one minute at least, and never above the ceiling. It follows the suite: a suite that
 * grows gets a longer bound, and a run is stopped when it is slower than the measured rate by more than the ratio
 * allows.
 */
export function runLimitMs(limit: ReplayLimit, scenarios: number): number {
  const minutes = Math.ceil(projectedRunMs(limit, scenarios) / limit.alarmRatio / MINUTE_MS);
  // Never zero, which Node reads as no timeout (child_process.spawn, `timeout`): a report without a scenario, which
  // starts no run, still states a bound.
  return Math.min(limit.limitMs, Math.max(1, minutes) * MINUTE_MS);
}

/**
 * Why a suite of `scenarios` scenarios would no longer fit the ceiling of a run with the margin the file states, or
 * null while it does. A projection from a count, never from a clock: it gives the same answer on any runner.
 */
export function limitAlarm(limit: ReplayLimit, scenarios: number, file: string): string | null {
  const projected = projectedRunMs(limit, scenarios);
  const alarm = limit.alarmRatio * limit.limitMs;
  return projected > alarm
    ? `${file} : ${scenarios} scénarios projettent un run de ${projected} ms, au-delà de ${alarm} ms ` +
        `(${limit.alarmRatio} de replay.limitMs, ${limit.limitMs} ms, le plafond d'un run) : suivre provenance.refresh`
    : null;
}
