import type { SessionMeasure } from './measure.js';
import { publicCosts, publicTokens } from './step-record.js';

/** Only the numeric part of the SDK result crosses the audit boundary. */
type SessionCost = Pick<
  SessionMeasure,
  | 'resultRead'
  | 'completed'
  | 'durationSeconds'
  | 'costUsd'
  | 'inputTokens'
  | 'outputTokens'
  | 'cacheReadTokens'
  | 'cacheWriteTokens'
  | 'costByModel'
  | 'tokensByModel'
>;

type Role = 'scout' | 'build' | 'fresh' | 'review';

export interface StepSessionAudit {
  beginSession(session: { role: Role; model: string }): (cost: SessionCost | null) => void;
}

function costOf(measure: SessionMeasure): SessionCost {
  return {
    resultRead: measure.resultRead,
    completed: measure.completed,
    durationSeconds: measure.durationSeconds,
    costUsd: measure.costUsd,
    inputTokens: measure.inputTokens,
    outputTokens: measure.outputTokens,
    cacheReadTokens: measure.cacheReadTokens,
    cacheWriteTokens: measure.cacheWriteTokens,
    costByModel: publicCosts(measure.costByModel),
    tokensByModel: publicTokens(measure.tokensByModel),
  };
}

/** Each concurrent session owns its completion. Keep the receipt even if the subsequent verdict fails. */
export async function measuredSession<T extends { measure: SessionMeasure }>(
  audit: StepSessionAudit | undefined,
  role: Role,
  model: string,
  play: () => Promise<T>,
): Promise<T> {
  if (!audit) return play();
  const finish = audit.beginSession({ role, model });
  let result: T | undefined;
  try {
    result = await play();
    return result;
  } finally {
    finish(result ? costOf(result.measure) : null);
  }
}
