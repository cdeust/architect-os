import { DAY, FAILURE, HEAD, type Hub, type Run, type Written, pullOf } from './retry-github.js';

/** The runs whose jobs GitHub lost, or that repeat what others came to, by the name each has in job-retry.feature. */

/** The annotation GitHub writes on a job it found no machine for (run 51252698831, 23 December 2026). */
export const NO_MACHINE = 'The job was not acquired by Runner of type hosted even after multiple attempts';
export const OTHER = 'b'.repeat(40);
/** The one it writes on a job whose machine it lost (run 51539066578, 24 December 2026). */
export const LOST =
  'The hosted runner lost communication with the server. Anything in your workflow that terminates the runner process, ' +
  'starves it for CPU/Memory, or blocks its network access can cause this error.';
/** What git writes when no server answers it, and when what it asks for is not there. */
const DOWN =
  "unable to access 'https://github.com/o/r/': Failed to connect to github.com port 443 after 19 ms";
const ABSENT = "A branch or tag with the name 'claude/fix-error-503' could not be found";
/** The end of a job of an earlier attempt, which no job of the last one has: that would be a copy of it. */
const EARLIER = DAY + '00:10:00Z';
const NEVER_RAN = { conclusion: 'cancelled', runner_id: 0, steps: [] };
/** How a job ended, by the title its annotation has here. GitHub gives the first two an empty title. */
export const ENDED: Hub['ended'] = {
  'in the queue': { ...NEVER_RAN, completed_at: DAY + '00:50:00Z' },
  'in the queue too': { ...NEVER_RAN, name: 'gate / gate-macos', completed_at: DAY + '00:40:00Z' },
  'on a machine': { conclusion: 'cancelled' },
  'with no step': { conclusion: 'cancelled', steps: [] },
  'in success': { conclusion: 'success' },
  'for the others': { name: 'gate-macos', steps: ['Repeat the macOS verdict of the called gate'] },
  'for the others and by itself': {
    name: 'gate-macos',
    steps: ['Repeat the macOS verdict of the called gate', 'Work'],
  },
  'under the name of one that waits': { name: 'gate-macos' },
  'without its machine': {
    name: 'gate / gate-macos',
    steps: [],
    open: ['Work'],
    completed_at: DAY + '00:50:00Z',
  },
  'without its machine too': { steps: [], open: ['Work'], completed_at: DAY + '00:40:00Z' },
  'at its checkout': { steps: ['Checkout'] },
  'at a step without a name': {
    steps: ['Run actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1'],
  },
  'at the end of its checkout': { steps: ['Post Checkout'] },
  'before its first step': { steps: ['Set up job'] },
  'at the image of an action': { steps: ['Pull ghcr.io/ossf/scorecard-action:v2.6.0'] },
  'at a step named like the one of an image': { steps: ['Pull the images'] },
  'at its checkout, then at a step': { steps: ['Checkout', 'Work'] },
  'at a step, then at its upload': { steps: ['Work', 'Upload reports'] },
  'at a step named like one': { steps: ['Checkout of another kind'] },
  'decide-again without its machine': { name: 'decide-again', steps: [], open: ['Work'] },
  'decide-again in the queue': { ...NEVER_RAN, name: 'decide-again', completed_at: DAY + '00:50:00Z' },
  'decide-again in success': { name: 'decide-again', conclusion: 'success' },
  'decide-again on a machine': { name: 'decide-again', conclusion: 'cancelled' },
};

/** The runs one of whose jobs GitHub may run for the owner alone, by the name of that job. */
export function owned(): Record<string, (hub: Hub) => void> {
  const ends = {
    'lost its machine': ['without its machine', LOST],
    'met no machine': ['in the queue', NO_MACHINE],
    'got no answer': ['No answer', 'GITHUB'],
  } as const;
  const names = [
    'publish',
    'deliver-intent / prepare',
    'deliver-intent / publish',
    'Read what the branch owes',
  ];
  return Object.fromEntries(
    [...names, 'Replay one'].flatMap((name) =>
      Object.entries(ends).map(([end, [title, message]]) => [
        `its job "${name}" ${end}`,
        (hub: Hub) => void (hub.words['41'] = [[title, message, { name }]]),
      ]),
    ),
  );
}

/** What GitHub says of a run of the gate for the pull request 7, whose title the workflow writes. */
export const PULLED: Partial<Run> = {
  event: 'pull_request',
  head_branch: 'feature',
  display_title: 'gate of #7: a\u2028ti\u0085tle',
};

/** The runs that lost a job, or look like it. */
export function losses(): Record<string, (hub: Hub) => void> {
  const jobs =
    (...words: Written[]) =>
    (hub: Hub) =>
      void (hub.words['41'] = words);
  const lost: Written = ['without its machine', LOST];
  const at = (title: string, word = DOWN) => jobs([title, word]);
  const script = 'Base of the count (artifact of the last green main run)';
  const unanswered = jobs(['No answer', 'GITHUB', { steps: [script] }]);
  const of = (run: Partial<Run>, change = jobs(lost)) => {
    return (hub: Hub) => {
      change(hub);
      Object.assign(hub.runs[0]!, run);
    };
  };
  const pushed = (refs: Record<string, string>, change = jobs(lost)) => {
    const run = of({ event: 'push', head_branch: 'step/one' }, change);
    return (hub: Hub) => {
      run(hub);
      hub.pulls = [];
      hub.refs = refs;
    };
  };
  const pulled = PULLED;
  /** A run of the files of a fork, whose pull request is open on this head; null when that fork is gone. */
  const forked = (change = jobs(lost), run: Partial<Run> = {}) => {
    return (hub: Hub) => {
      of({ ...pulled, head_repository: 'fork/r', head_branch: 'main', ...run }, change)(hub);
      hub.pulls = [pullOf({ repo: 'fork/r', branch: 'main', association: 'NONE' })];
    };
  };
  /** A run of the pull request that is open from the default branch into a stage. */
  const fromMain = (event: string) => (hub: Hub) => {
    of({ event }, () => {})(hub);
    hub.pulls = [pullOf({ branch: 'main', base: 'step/one' })];
  };
  return {
    'a job lost its machine': jobs(lost),
    'a job lost its machine and another failed': jobs([FAILURE, 'AUTH'], lost),
    'two jobs lost their machine': jobs(lost, ['without its machine too', LOST]),
    'two jobs lost their machine and another failed': jobs(
      lost,
      ['without its machine too', LOST],
      [FAILURE, 'AUTH'],
    ),
    // GitHub gives a hundred jobs a page, and the one it lost is on the second.
    'a job lost its machine after a hundred that passed': jobs(
      ...Array.from({ length: 100 }, (_, one): Written => [
        'in success',
        one === 0 ? LOST : '',
        { id: 1000 + one },
      ]),
      [lost[0], LOST, { id: 410 }],
    ),
    'a job failed at a script of the gate that got no answer': unanswered,
    'a job of a pull request failed at a script of the gate that got no answer': of(pulled, unanswered),
    'a job of a pull request from a fork failed at a script of the gate that got no answer':
      forked(unanswered),
    'a job of a pull request failed at a step of its own and wrote that it got no answer': of(
      pulled,
      at('No answer', 'GITHUB'),
    ),
    'a job lost its machine and another waited for it': jobs(lost, ['for the others', '']),
    'a job lost its machine and another met none': jobs(lost, ['in the queue', NO_MACHINE]),
    'a job failed at its checkout': at('at its checkout'),
    'a job failed at its checkout for want of what it asked for': at('at its checkout', ABSENT),
    'a job failed at a step for want of a service': at('of another job', DOWN),
    'a job was cut by GitHub': jobs([
      'on a machine',
      'GitHub Actions has encountered an internal error when running your job.',
    ]),
    'a job had its machine shut down': at(
      'without its machine',
      'The runner has received a shutdown signal. This can happen when the runner service is stopped.',
    ),
    'a job failed at an action without a name': at('at a step without a name'),
    'a job failed at the end of its checkout': at('at the end of its checkout'),
    'a job failed before its first step': at('before its first step'),
    'a job failed at its checkout and at what came after': at('at its checkout, then at a step'),
    'a job of a pull request lost its machine': of(pulled),
    'a job failed at the image of an action': at('at the image of an action'),
    'a job failed at a step named almost like the one of an image': at(
      'at a step named like the one of an image',
    ),
    'a job of a pull request failed at its checkout': of(pulled, at('at its checkout')),
    'a job of a pull request failed at the image of an action': of(pulled, at('at the image of an action')),
    'a job of a pull request failed before its first step': of(pulled, at('before its first step')),
    'a job of a pull request from the main branch of a fork lost its machine': forked(),
    'a job of the approval of a pull request from a fork lost its machine': forked(jobs(lost), {
      event: 'pull_request_review',
    }),
    'a job of a pull request from a fork failed at its checkout': forked(at('at its checkout')),
    'a job of a pull request from a fork failed at the image of an action': forked(
      at('at the image of an action'),
    ),
    'a job of a pull request from a fork failed before its first step': forked(at('before its first step')),
    'a job of a pull request from a fork failed at its checkout and wrote that it lost its machine': forked(
      at('at its checkout', LOST),
    ),
    'a job of the approval of a pull request from a fork failed at its checkout': forked(
      at('at its checkout'),
      { event: 'pull_request_review' },
    ),
    'a job of a pull request from a fork that is gone failed at its checkout': forked(at('at its checkout'), {
      head_repository: null,
    }),
    'a job of the approval of a pull request lost its machine': of({
      ...pulled,
      event: 'pull_request_review',
    }),
    'a job of a push to a branch lost its machine': pushed({
      'refs/heads/step/one': HEAD,
      'refs/heads/step/one/more': OTHER,
    }),
    'a job failed at a step and at its upload': at('at a step, then at its upload'),
    'a job failed at a step named almost like a checkout': at('at a step named like one'),
    'a job that failed at a step wrote that it lost its machine': at('of another job', LOST),
    'a job stopped without a step that failed or a word': at('without its machine', 'something else'),
    'a job of a closed pull request lost its machine': (hub) => {
      of(pulled)(hub);
      hub.pulls = [pullOf({ state: 'closed' })];
    },
    'a job of a push to a branch lost its machine, under a newer head': pushed({
      'refs/heads/step/one': OTHER,
      'refs/heads/step/one/more': HEAD,
    }),
    'a job of a push to a branch lost its machine, and the branch is gone': pushed({}),
    'it was dispatched on the default branch': of({ event: 'workflow_dispatch' }, () => {}),
    'it was pushed to another branch': pushed({ 'refs/heads/step/one': HEAD }, () => {}),
    'it is of a pull request': of(pulled, () => {}),
    'it is of a pull request from the default branch': fromMain('pull_request'),
    'it is of the approval of one from the default branch': fromMain('pull_request_review'),
    'it is of the main branch of a fork, by an event of no pull request': of(
      { event: 'pull_request_target', head_repository: 'fork/r' },
      () => {},
    ),
  };
}

/** The runs of the gate where a job repeats what others came to. */
export function echoes(): Record<string, (hub: Hub) => void> {
  const jobs =
    (...words: Written[]) =>
    (hub: Hub) =>
      void (hub.words['41'] = words);
  const named = (name: string, conclusion = 'success'): Written => ['', '', { name, conclusion }];
  const passed = named('gate / gate-macos');
  const unread: Written = ['for the others', 'Process completed with exit code 1.'];
  const lost: Written = ['without its machine', LOST];
  const producer = named('gate / gate-linux-plan');
  const compared: Written = [
    '',
    'Process completed with exit code 1.',
    { name: 'gate / gate-linux', steps: ['Require all producers'] },
  ];
  /** One attempt more than the run was given, whose earlier one ended ten minutes after it began. */
  const after = (before: Written[], last: Written[]) => (hub: Hub) => {
    jobs(...last)(hub);
    hub.before = before.map(([title, word, ended]) => [title, word, { ...ended, completed_at: EARLIER }]);
  };
  return {
    'every job passed and the one that repeats the verdict got no answer': jobs(passed, unread),
    'every job passed and the one that repeats the verdict got no answer, in a fork': (hub) => {
      jobs(passed, unread)(hub);
      Object.assign(hub.runs[0]!, { ...PULLED, head_repository: 'fork/r' });
      hub.pulls = [pullOf({ repo: 'fork/r' })];
    },
    'the one that repeats a verdict finds no job of that name': jobs(named('gate / gate-linux'), unread),
    'every producer passed and the job that compares them failed': jobs(producer, compared),
    'two producers lost their machine and the two jobs that repeat them waited': jobs(
      [lost[0], LOST, { name: 'gate / gate-linux-units' }],
      ['without its machine too', LOST, { name: 'gate / gate-linux-first-1 / part' }],
      producer,
      compared,
      ['', '', { name: 'gate-linux', steps: ['Repeat the Linux verdict of the called gate'] }],
    ),
    'two replays lost their machine and the job that adds them waited': jobs(
      [lost[0], LOST, { name: 'Replay one' }],
      ['without its machine too', LOST, { name: 'Replay two' }],
      named('Read what the branch owes'),
      ['', '', { name: 'Add the replays to the branch', steps: ['Require that the branch owes nothing'] }],
    ),
    'two jobs lost their machine and the job that compares the producers failed by itself': jobs(
      lost,
      ['without its machine too', LOST],
      producer,
      named('gate / gate-linux-record', 'skipped'),
      compared,
    ),
    'the one that repeats the verdict got no answer again': after([passed, unread], [passed, unread]),
    'the one that repeats the verdict got no answer, then lost its machine beside a job that failed': after(
      [passed, unread],
      [named('gate / gate-macos', 'failure'), ['', LOST, { ...ENDED[lost[0]], name: 'gate-macos' }]],
    ),
    'the one that repeats the verdict waited before and gets no answer now': after(
      [lost, unread],
      [passed, unread],
    ),
  };
}

/** The runs whose last attempt, or an earlier one, lost a job. */
export function losers(): Record<string, (hub: Hub) => void> {
  const lost: Written = ['without its machine', LOST];
  const other: Written = ['without its machine too', LOST];
  const failed: Written = [FAILURE, 'AUTH'];
  const earlier = ([title, word]: Written): Written => [title, word, { completed_at: EARLIER }];
  const attempts = (before: Written[], last: Written[]) => (hub: Hub) => {
    hub.words['41'] = last;
    hub.before = before;
  };
  const again = (change: string) => (hub: Hub) => {
    losses()[change]!(hub);
    hub.before = hub.words['41']!.map(earlier);
  };
  return {
    'a job failed at its checkout again': again('a job failed at its checkout'),
    'a job lost its machine again': again('a job lost its machine'),
    'a job of a pull request lost its machine again': again('a job of a pull request lost its machine'),
    'a job lost its machine, which failed by itself before': attempts(
      [[FAILURE, 'AUTH', { name: 'gate / gate-macos', completed_at: EARLIER }]],
      [lost],
    ),
    'a job lost its machine, and another had before': attempts(
      [earlier(lost), failed],
      [
        ['', '', { name: 'gate / gate-macos', conclusion: 'success' }],
        ['', LOST, { ...ENDED[other[0]], name: 'job 1' }],
      ],
    ),
    'the second of two lost jobs waits for the end of the first': attempts(
      [lost, other, failed],
      [
        ['', '', { ...ENDED[lost[0]], conclusion: 'success', completed_at: DAY + '01:00:00Z' }],
        [other[0], ''],
        [FAILURE, ''],
      ],
    ),
    'a job lost its machine again, and another for the first time': attempts(
      [earlier(lost), ['', '', { conclusion: 'success' }]],
      [lost, other],
    ),
  };
}
