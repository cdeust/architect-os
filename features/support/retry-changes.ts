import { DAY, FAILURE, HEAD, type Hub, type Run, pullOf } from './retry-github.js';

/** What the runs that scripts/ci_job_retry.py reads came to, by the name each has in job-retry.feature. */

/** The annotation GitHub writes on a job it found no machine for (run 51252698831, 23 December 2026). */
const NO_MACHINE = 'The job was not acquired by Runner of type hosted even after multiple attempts';
/** The one it writes on a job whose machine it lost (run 51539066578, 24 December 2026). */
const LOST =
  'The hosted runner lost communication with the server. Anything in your workflow that terminates the runner process, ' +
  'starves it for CPU/Memory, or blocks its network access can cause this error.';
const NEVER_RAN = { conclusion: 'cancelled', runner_id: 0, steps: [] };
/** How a job ended, by the title its annotation has here. GitHub gives the first two an empty title. */
export const ENDED: Hub['ended'] = {
  'in the queue': { ...NEVER_RAN, completed_at: DAY + '00:50:00Z' },
  'in the queue too': { ...NEVER_RAN, completed_at: DAY + '00:40:00Z' },
  'on a machine': { conclusion: 'cancelled' },
  'with no step': { conclusion: 'cancelled', steps: [] },
  'in success': { conclusion: 'success' },
  'for the others': { name: 'gate-macos', steps: ['Repeat the macOS verdict of the called gate'] },
  'for the others and by itself': {
    name: 'gate-macos',
    steps: ['Repeat the macOS verdict of the called gate', 'Work'],
  },
  'under the name of one that waits': { name: 'gate-macos' },
  'without its machine': { steps: [], open: ['Work'], completed_at: DAY + '00:50:00Z' },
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
  'decide-again': { name: 'decide-again' },
  'decide-again without its machine': { name: 'decide-again', steps: [], open: ['Work'] },
  'decide-again in the queue': { ...NEVER_RAN, name: 'decide-again', completed_at: DAY + '00:50:00Z' },
  'decide-again in success': { name: 'decide-again', conclusion: 'success' },
  'decide-again on a machine': { name: 'decide-again', conclusion: 'cancelled' },
};

/** The runs whose jobs met no machine, or look like it. */
function machines(): Record<string, (hub: Hub) => void> {
  const jobs =
    (...words: [string, string][]) =>
    (hub: Hub) =>
      void (hub.words['41'] = words);
  const queued: [string, string] = ['in the queue', NO_MACHINE];
  const longer: [string, string] = ['in the queue too', NO_MACHINE];
  /** The second attempt lists a job it did not run, without what is written on the original. */
  const again =
    (last: [string, string][], ...before: [string, string][]) =>
    (hub: Hub) => {
      jobs(...last)(hub);
      hub.runs[0]!.run_attempt = 2;
      hub.before = before;
    };
  const pulled =
    (pull: object, run: Partial<Run> = {}) =>
    (hub: Hub) => {
      jobs(queued)(hub);
      Object.assign(hub.runs[0]!, { event: 'pull_request', head_branch: 'feature', ...run });
      hub.pulls[HEAD] = [pullOf(pull)];
    };
  return {
    'a job met no machine': jobs(queued),
    'a job met no machine and another failed': jobs([FAILURE, 'AUTH'], queued),
    'two jobs met no machine': jobs(queued, longer),
    'two jobs met no machine and another failed': jobs(queued, longer, [FAILURE, 'AUTH']),
    'two jobs met no machine and a person cancelled another': jobs(longer, queued, ['on a machine', 'x']),
    'two jobs met no machine and another waited for them': jobs(queued, longer, ['for the others', '']),
    'two jobs met no machine and one that waited failed by itself': jobs(queued, longer, [
      'for the others and by itself',
      '',
    ]),
    'two jobs met no machine and one that waits failed before': jobs(queued, longer, [
      'under the name of one that waits',
      '',
    ]),
    'the job that met no machine is a copy of the attempt before': again([['in the queue', '']], queued),
    'one of the two that met no machine is a copy': again([queued, ['in the queue too', '']], queued, longer),
    'a person cancelled the job that met no machine before': again([['in the queue', '']], longer),
    'a job of another name met no machine before': again([['in the queue', '']], ['in success', 'x'], queued),
    'a person cancelled a job in the queue': jobs(['in the queue', 'The run was canceled by @owner.']),
    'a job cancelled on its machine wrote those words': jobs(['on a machine', NO_MACHINE]),
    'a job cancelled on its machine before its first step': jobs(['with no step', NO_MACHINE]),
    'a job that failed wrote those words': jobs(['another title', NO_MACHINE]),
    'a job that succeeded wrote those words': jobs(['in success', NO_MACHINE]),
    'a job of a pull request met no machine': pulled({}),
    'a job of a draft met no machine': pulled({ draft: true }),
    'a job of a pull request into a stage met no machine': pulled({ base: 'step/one' }),
    'a job of a pull request from a fork met no machine': pulled(
      { repo: 'fork/r', association: 'NONE' },
      { head_repository: 'fork/r', head_branch: 'main' },
    ),
    'a job of a closed pull request met no machine': pulled({ state: 'closed' }),
    'a job of a pull request met no machine, under a newer head': pulled({ head: 'b'.repeat(40) }),
  };
}

/** The runs that lost a job, or look like it. */
function losses(): Record<string, (hub: Hub) => void> {
  const jobs =
    (...words: [string, string][]) =>
    (hub: Hub) =>
      void (hub.words['41'] = words);
  const lost: [string, string] = ['without its machine', LOST];
  const at = (title: string, word = 'Process completed with exit code 128.') => jobs([title, word]);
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
      hub.pulls = {};
      hub.refs = refs;
    };
  };
  const pulled = { event: 'pull_request', head_branch: 'feature' };
  /** A run of the files of a fork, whose pull request is open on this head; null when that fork is gone. */
  const forked = (change = jobs(lost), run: Partial<Run> = {}) => {
    return (hub: Hub) => {
      of({ ...pulled, head_repository: 'fork/r', head_branch: 'main', ...run }, change)(hub);
      hub.pulls[HEAD] = [pullOf({ repo: 'fork/r', association: 'NONE' })];
    };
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
    'a job lost its machine and another waited for it': jobs(lost, ['for the others', '']),
    'a job lost its machine and another met none': jobs(lost, ['in the queue', NO_MACHINE]),
    'a job failed at its checkout': at('at its checkout'),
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
      'refs/heads/step/one/more': 'b'.repeat(40),
    }),
    'a job failed at a step and at its upload': at('at a step, then at its upload'),
    'a job failed at a step named almost like a checkout': at('at a step named like one'),
    'a job that failed at a step wrote that it lost its machine': at('of another job', LOST),
    'a job stopped without a step that failed or a word': at('without its machine', 'something else'),
    'a job of a closed pull request lost its machine': (hub) => {
      of(pulled)(hub);
      hub.pulls[HEAD] = [pullOf({ state: 'closed' })];
    },
    'a job of a push to a branch lost its machine, under a newer head': pushed({
      'refs/heads/step/one': 'b'.repeat(40),
      'refs/heads/step/one/more': HEAD,
    }),
    'a job of a push to a branch lost its machine, and the branch is gone': pushed({}),
    'it was dispatched on the default branch': of({ event: 'workflow_dispatch' }, () => {}),
    'it was pushed to another branch': pushed({ 'refs/heads/step/one': HEAD }, () => {}),
    'it is of a pull request': of(pulled, () => {}),
    'it is of a pull request from the default branch': of({ event: 'pull_request' }, () => {}),
    'it is of the approval of one from the default branch': of({ event: 'pull_request_review' }, () => {}),
  };
}

/** The runs of the merge chain: which of its jobs ended how. */
function chains(): Record<string, (hub: Hub) => void> {
  const jobs =
    (...words: [string, string][]) =>
    (hub: Hub) =>
      void (hub.words['41'] = words);
  const failed: [string, string] = ['decide-again', ''];
  const queued: [string, string] = ['in the queue', NO_MACHINE];
  const asked: [string, string] = ['decide-again in success', ''];
  const other: [string, string] = ['of another job', ''];
  return {
    'its job decide-again failed': jobs(failed),
    'its jobs resolve and decide-again failed': jobs(other, failed),
    'its job decide-again failed, and merge met no machine': jobs(queued, failed),
    'its job decide-again met no machine': jobs(['decide-again in the queue', NO_MACHINE]),
    'its jobs resolve and decide-again met no machine': jobs(queued, [
      'decide-again in the queue',
      NO_MACHINE,
    ]),
    'its job decide-again lost its machine': jobs(['decide-again without its machine', LOST]),
    'its job merge lost its machine and decide-again succeeded': jobs(['without its machine', LOST], asked),
    'its job resolve failed at its checkout and decide-again succeeded': jobs(['at its checkout', ''], asked),
    'its job resolve failed and decide-again succeeded': jobs(other, asked),
    'its job merge met no machine and decide-again succeeded': jobs(queued, asked),
    'its job resolve says the model did not answer': jobs([FAILURE, 'RATE_LIMIT'], asked),
    'a person cancelled its job decide-again': jobs(['decide-again on a machine', 'The run was canceled']),
  };
}

export const CHANGES: Record<string, (hub: Hub) => void> = {
  'its note is on the attempt before': (hub) => {
    hub.before = hub.words['41']!;
    hub.words['41'] = [[FAILURE, '']];
  },
  'two failed jobs say it': ({ words }) => (words['41'] = [...words['41']!, [FAILURE, 'PROVIDER']]),
  'two failed jobs say it beside another': ({ words }) =>
    (words['41'] = [['Another note', 'x'], ...words['41']!, [FAILURE, 'PROVIDER']]),
  'two failed jobs say it and another waited for them': ({ words }) =>
    (words['41'] = [...words['41']!, [FAILURE, 'PROVIDER'], ['for the others', '']]),
  'the note has another title': ({ words }) => (words['41'] = [['Another note', 'RATE_LIMIT']]),
  'another failed job says it': ({ words }) => (words['41'] = [['Another note', 'x'], ...words['41']!]),
  'the run is of the main branch of a fork': ({ runs }) =>
    Object.assign(runs[0]!, { head_repository: 'fork/r', event: 'pull_request' }),
  'the run is of another branch': ({ runs }) => (runs[0]!.head_branch = 'feature'),
  'its pull request is a draft': ({ pulls }) => (pulls[HEAD] = [pullOf({ draft: true })]),
  'its pull request is closed': ({ pulls }) => (pulls[HEAD] = [pullOf({ state: 'closed' })]),
  'its pull request has another head': ({ pulls }) => (pulls[HEAD] = []),
  'its pull request comes from a fork': ({ pulls }) => (pulls[HEAD] = [pullOf({ repo: 'fork/r' })]),
  'it succeeded, its wait written': (hub) => {
    hub.runs[0]!.conclusion = 'success';
    hub.waits[HEAD] = ['pending'];
  },
  'it says to wait, and GitHub gives the runs of every end': (hub) => {
    hub.deaf = true;
    hub.waits[HEAD] = ['pending'];
  },
  'its title names no commit': ({ runs }) => (runs[0]!.display_title = 'PR Review feature'),
  'the review is the one of security': ({ runs }) =>
    Object.assign(runs[0]!, {
      path: '.github/workflows/claude-security-review.yml',
      display_title: `Claude security review feature ${HEAD}`,
    }),
  'it succeeded, no wait written': ({ runs }) => (runs[0]!.conclusion = 'success'),
  ...machines(),
  ...losses(),
  ...chains(),
};
