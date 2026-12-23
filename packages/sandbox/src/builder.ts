import { measureSession, type SessionMeasure } from './measure.js';
import type { StepFile } from './step-file.js';

export type ToolFile =
  'code.json' | 'review.json' | 'scout.json' | 'fresh.json' | 'reflect.json' | 'spec.json' | 'ci-review.json';

/** Une session de l'outil : son code de sortie, et si la limite l'a arrêtée. `onOutput` reçoit sa sortie au fil de l'eau. */
export type StepSession = (
  tool: ToolFile,
  argv: readonly string[],
  brief: string,
  limitSeconds: number,
  onOutput: (chunk: Uint8Array) => void,
) => Promise<{ exitCode: number; stopped: boolean }>;

export interface BuildRequest {
  readonly config: StepFile['build'];
  readonly worktree: string;
  readonly systemPrompt: string;
  readonly brief: string;
  readonly onOutput: (chunk: Uint8Array) => void;
}

export type BuildOutcome = {
  readonly exitCode: number;
  readonly stopped: boolean;
  readonly measure: SessionMeasure;
} & (
  | {
      readonly provider: 'anthropic';
    }
  | {
      readonly provider: 'openai';
      readonly client: { version: string; sha256: string };
      readonly receipts: readonly import('./responses-proxy.js').ResponseReceipt[];
    }
);

export interface Builder {
  build(request: BuildRequest): Promise<BuildOutcome>;
}

/**
 * The admitted SRT launcher appends the frozen system prompt named by code.json. The builder keeps the whole stream: what
 * a channel of a session may give is bounded once, by the launcher (`output-guard.ts`), at the value the operator admitted.
 */
export class ClaudeBuilder implements Builder {
  constructor(private readonly launch: StepSession) {}

  async build({ config, brief, onOutput }: BuildRequest): Promise<BuildOutcome> {
    if (config.provider === 'openai') throw Error('BUILDER_PROVIDER');
    const chunks: Buffer[] = [];
    const { exitCode, stopped } = await this.launch(
      'code.json',
      [
        '-p',
        '--verbose',
        '--output-format',
        'stream-json',
        '--model',
        config.model,
        '--effort',
        config.effort,
      ],
      brief,
      config.limitSeconds,
      (chunk) => {
        chunks.push(Buffer.from(chunk));
        onOutput(chunk);
      },
    );
    return {
      provider: 'anthropic',
      exitCode,
      stopped,
      measure: measureSession(Buffer.concat(chunks).toString()),
    };
  }
}

export class InMemoryBuilder implements Builder {
  constructor(
    private readonly outcome: BuildOutcome,
    private readonly stream: Uint8Array,
  ) {}

  async build(request: BuildRequest): Promise<BuildOutcome> {
    request.onOutput(this.stream);
    return this.outcome;
  }
}
