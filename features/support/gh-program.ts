import { execFileSync } from 'node:child_process';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../steps/helpers.js';

/** What a program writes for its job when GitHub did not answer (docs/design/journal/445.md). */
export const SILENCE = '::notice title=No answer::GITHUB';

/**
 * The programs that the script of a delivery finds: jq, Python, which starts gh for it, and the `gh` of a fixture. The
 * environment that the script gets names this folder alone as its PATH.
 */
export function deliveryPrograms(directory: string, fixture: string): Record<string, string> {
  for (const name of ['jq', 'python3'])
    symlinkSync(
      execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim(),
      join(directory, name),
    );
  const stub = readFileSync(join(ROOT, 'features/fixtures', fixture), 'utf8');
  writeFileSync(join(directory, 'gh'), `#!/bin/bash\n${stub}\ngh "$@"\n`, { mode: 0o700 });
  return { PATH: directory, GITHUB_WORKSPACE: ROOT };
}
