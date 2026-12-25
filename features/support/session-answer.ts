import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const PROGRAM = '.github/claude/answer.py';
/** The review whose session answers, by the name of its folder in `.github`. */
export type Review = 'claude-review' | 'claude-security-review';
export const publisherOf = (review: Review): string => `.github/${review}/publish.py`;

/** What a session left on the machine of its job, and how the step that keeps its answer ended. */
export interface Kept {
  status: number | null;
  stdout: string;
  stderr: string;
  outputs: string;
  file: string;
}
/**
 * `.github/claude/answer.py` run in `root` as the workflows of the two reviews run it, once the action has succeeded: on a
 * file of its shape, whose last messages are `results`.
 */
export function keepAnswer(
  root: string,
  review: Review,
  results: readonly object[],
  part = '1',
  attempt = '1',
): Kept {
  const execution = join(root, 'claude-execution-output.json');
  const messages = results.map((result) => ({ type: 'result', subtype: 'success', ...result }));
  writeFileSync(
    execution,
    JSON.stringify([{ type: 'system' }, { type: 'assistant', message: 'WALRUS' }, ...messages]),
  );
  const outputs = join(root, 'outputs');
  writeFileSync(outputs, '');
  const { status, stdout, stderr } = spawnSync('python3', ['-I', join(ROOT, PROGRAM)], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'],
      EXECUTION_FILE: execution,
      RUNNER_TEMP: root,
      GITHUB_OUTPUT: outputs,
      PUBLISHER: publisherOf(review),
      PART: part,
      ATTEMPT: attempt,
    },
  });
  const file = join(root, `model-answer/${part}-${attempt}.json`);
  return { status, stdout, stderr, outputs: readFileSync(outputs, 'utf8'), file };
}

/** What GitHub says of the job of a session whose steps before that one succeeded: a step that fails ends it so. */
export const conclusionOf = ({ status }: Kept): 'success' | 'failure' =>
  status === 0 ? 'success' : 'failure';

/** The same for a session of `review` that gave no structured output, in a folder that goes at once. */
export function conclusionWithoutAnswer(review: Review): 'success' | 'failure' {
  const root = mkdtempSync(join(tmpdir(), 'aos-session-'));
  try {
    return conclusionOf(keepAnswer(root, review, [{ result: 'WALRUS' }]));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
