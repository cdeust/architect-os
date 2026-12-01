// The limit of a whole-suite replay run and the projection that guards it (docs/design/platform-v3-srt.md §7,
// « Limite d'un run de rejeu »). The numbers are in tools/test-gate/replay-limit.json; nothing here reads a clock.

/** What tools/test-gate/replay-limit.json states, in milliseconds but the ratio and the counts. */
export interface ReplayLimit {
  /** `replay.limitMs` of gate.json, repeated in the file and refused at load when they differ. */
  readonly limitMs: number;
  /** The fraction of `limitMs` a projected run may reach before the gate is red. */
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

/**
 * Why a suite of `scenarios` scenarios would no longer fit its limit with the margin the file states, or null while
 * it does. A projection from a count, never from a clock: it gives the same answer on any runner.
 */
export function limitAlarm(limit: ReplayLimit, scenarios: number, file: string): string | null {
  const projected = projectedRunMs(limit, scenarios);
  const alarm = limit.alarmRatio * limit.limitMs;
  return projected > alarm
    ? `${file} : ${scenarios} scénarios projettent un run de ${projected} ms, au-delà de ${alarm} ms ` +
        `(${limit.alarmRatio} de replay.limitMs, ${limit.limitMs} ms) : relever la limite selon provenance.refresh`
    : null;
}
