// A repository the loop does not own, for the scenarios of the hosted jobs that work on one: its default branch is
// `aos`, it is a project in Python, and the forge that serves it is a bare repository of this machine. The addresses of
// GitHub reach that repository through a git put first on the PATH, for the calls that go to the network alone.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { admittedEnvironment } from './admitted-environment.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/**
 * The commit of this checkout, the one a target calls the loop at. Read by the scenario that needs it, never when a file
 * of steps loads: the copy of the mutation run loads them all and is no Git checkout.
 */
export const launcherCommit = () =>
  execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();

export const FOREIGN = 'someone/snakes';
export const FOREIGN_BRANCH = 'aos';
export const FOREIGN_APP = 'aos-livraison-someone';
export const FOREIGN_WORKFLOW = '.github/workflows/loop-stage.yml';

/** The description a target commits in `.aos/target.json`. */
export const foreignDescription = () => ({
  description: 'A project in Python the loop works on.',
  repository: FOREIGN as string,
  remote: 'origin',
  destination: FOREIGN_BRANCH as string,
  workPrefix: 'aos-build-',
  pullRequestTitle: 'Deliver the step ${name}',
  trialPrefix: 'aos-trial-',
  requires: {
    step: {
      outcome: 'passed',
      checks: [{ name: 'tests', command: ['python3', '-I', 'tests/check.py'], limitSeconds: 60 }],
    },
    gate: 'none' as unknown,
    ci: { workflow: 'Tests', jobs: ['test'] } as unknown,
    identity: { app: FOREIGN_APP } as unknown,
  },
  appendOnly: [],
  skills: 'none',
  operators: [3167767],
});

/** How a file of a target calls a workflow of the launcher at a commit. */
export const foreignCaller = (at: string) => `name: Loop stage
on:
  workflow_run:
    workflows: [Loop entry]
jobs:
  loop:
    uses: cdeust/architect-os/${FOREIGN_WORKFLOW}@${at}
    with:
      launcher: ${at}
`;

/** The empty ledger of the errors a target starts with. */
export const EMPTY_LEDGER =
  JSON.stringify({ version: 1, reflected: [], provenance: [], entries: [] }, null, 2) + '\n';

/** The files such a target commits on its default branch: its caller, its description, its ledger and its project. */
export const foreignTree = (
  at: string,
  description: object = foreignDescription(),
): Record<string, string> => ({
  [FOREIGN_WORKFLOW]: foreignCaller(at),
  '.github/workflows/intent-delivery.yml': foreignCaller(at),
  '.github/workflows/upstream-branch.yml': foreignCaller(at),
  '.aos/target.json': JSON.stringify(description),
  'reflection/errors.json': EMPTY_LEDGER,
  'snakes/__init__.py': 'def length(scales):\n    return 2 * scales\n',
  'tests/check.py': 'import snakes\n\nassert snakes.length(7) == 14\n',
});

export interface ForeignTarget {
  readonly temp: string;
  readonly origin: string;
  readonly sha: string;
  /** What GitHub and the caller of the target give a job of the launcher. */
  readonly env: Record<string, string>;
}

/** Commits `files` as the default branch of the target, and gives the environment of one of its jobs. */
export function foreignTarget(
  files: Readonly<Record<string, string>>,
  launcher: string,
  repository: string = FOREIGN,
): ForeignTarget {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'foreign-target-')));
  const origin = join(temp, 'origin.git');
  const author = join(temp, 'author');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Someone', '-c', 'user.email=someone@example.invalid', ...args], {
      cwd: author,
      encoding: 'utf8',
    }).trim();
  mkdirSync(author);
  git('init', '-q', '-b', FOREIGN_BRANCH);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(author, path)), { recursive: true });
    writeFileSync(join(author, path), text);
  }
  git('add', '.');
  git('commit', '-qm', 'Settle the loop');
  git('clone', '-q', '--bare', author, origin);
  return {
    temp,
    origin,
    sha: git('rev-parse', 'HEAD'),
    env: {
      ...admittedEnvironment(),
      PATH: gitTo(temp, origin, 'https://github.com/' + repository) + delimiter + process.env.PATH,
      GITHUB_REPOSITORY: repository,
      GITHUB_REF: 'refs/heads/' + FOREIGN_BRANCH,
      GITHUB_WORKFLOW_REF: `${repository}/${FOREIGN_WORKFLOW}@refs/heads/${FOREIGN_BRANCH}`,
      GITHUB_SHA: git('rev-parse', 'HEAD'),
      GITHUB_TOKEN: 'offline-only',
      RUNNER_TEMP: temp,
      AOS_LAUNCHER: launcher,
    },
  };
}

/** A folder whose git reaches `origin` by `address`, for the calls that go to the network alone. */
export function gitTo(temp: string, origin: string, address: string): string {
  const bin = join(temp, 'bin');
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'git'),
    `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    fetch | push | ls-remote) exec '${real}' -c "url.${origin}.insteadOf=${address}" "$@" ;;
  esac
done
exec '${real}' "$@"
`,
  );
  chmodSync(join(bin, 'git'), 0o755);
  return bin;
}
