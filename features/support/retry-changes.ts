import { DAY, FAILURE, HEAD, type Hub, type Run, type Written, pullOf } from './retry-github.js';
import { ENDED, LOST, NO_MACHINE, OTHER, PULLED, echoes, losers, losses, owned } from './retry-losses.js';

/** What the runs that scripts/ci_job_retry.py reads came to, by the name each has in job-retry.feature. */

/** The runs whose jobs met no machine, or look like it. */
function machines(): Record<string, (hub: Hub) => void> {
  const jobs =
    (...words: Written[]) =>
    (hub: Hub) =>
      void (hub.words['41'] = words);
  const queued: Written = ['in the queue', NO_MACHINE];
  const longer: Written = ['in the queue too', NO_MACHINE];
  /** The second attempt lists a job it did not run, without what is written on the original. */
  const again =
    (last: Written[], ...before: Written[]) =>
    (hub: Hub) => {
      jobs(...last)(hub);
      hub.runs[0]!.run_attempt = 2;
      hub.before = before;
    };
  const pulled =
    (pull: Parameters<typeof pullOf>[0], run: Partial<Run> = {}) =>
    (hub: Hub) => {
      jobs(queued)(hub);
      Object.assign(hub.runs[0]!, { ...PULLED, ...run });
      hub.pulls = [pullOf(pull)];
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
    'two jobs met no machine and another was skipped': jobs(queued, longer, [
      '',
      '',
      { conclusion: 'skipped' },
    ]),
    'two jobs met no machine and another ended neutral': jobs(queued, longer, [
      '',
      '',
      { conclusion: 'neutral' },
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
      { repo: 'fork/r', branch: 'main', association: 'NONE' },
      { head_repository: 'fork/r', head_branch: 'main' },
    ),
    'a job of a pull request from a fork that is gone met no machine': pulled(
      { repo: 'fork/r' },
      { head_repository: null },
    ),
    'a job of a closed pull request met no machine': pulled({ state: 'closed' }),
    'a job of a pull request met no machine, under a newer head': pulled({ head: OTHER }),
  };
}

/** The runs of the merge chain: which of its jobs ended how. */
function chains(): Record<string, (hub: Hub) => void> {
  const jobs =
    (...words: Written[]) =>
    (hub: Hub) =>
      void (hub.words['41'] = words);
  const again = { name: 'decide-again' };
  const failed: Written = ['', 'merge held: GitHub answered 403.', again];
  const silent: Written = ['No answer', 'GITHUB', again];
  const queued: Written = ['in the queue', NO_MACHINE];
  const asked: Written = ['decide-again in success', ''];
  const other: Written = ['of another job', ''];
  return {
    'its job decide-again failed': jobs(failed),
    'its job decide-again got no answer': jobs(silent),
    'its jobs resolve and decide-again got no answer': jobs(['No answer', 'GITHUB'], silent),
    'its job decide-again got no answer, and merge met no machine': jobs(queued, silent),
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
    'its job resolve says that its time is spent': jobs([FAILURE, 'TIME_SPENT'], asked),
    'a person cancelled its job decide-again': jobs(['decide-again on a machine', 'The run was canceled']),
  };
}

/** The run becomes one of the review of security, which GitHub files under its pull request. */
function ofSecurity(hub: Hub): void {
  Object.assign(hub.runs[0]!, {
    path: '.github/workflows/claude-security-review.yml',
    display_title: `Claude security review feature ${HEAD}`,
  });
  hub.filed = { 'claude-security-review-of-7': [41] };
}

/** The branch has a pull request into a hundred other ones, which GitHub gives before the one into main. */
function crowded(hub: Hub): void {
  const others = Array.from({ length: 100 }, (_, one) => pullOf({ number: 8 + one, base: `step/${one}` }));
  hub.pulls = [...others, pullOf()];
}

/** The runs beside which GitHub has another of the same file, created after it unless it is said. */
function newer(): Record<string, (hub: Hub) => void> {
  const review = `claude-review-of-${HEAD}`;
  const beside =
    (changed: Partial<Run>, name?: string) =>
    (hub: Hub): void => {
      hub.runs.push({
        ...hub.runs[0]!,
        id: 42,
        conclusion: 'success',
        created_at: DAY + '00:30:00Z',
        updated_at: DAY + '00:40:00Z',
        ...changed,
      });
      if (name !== undefined) hub.filed[name]!.push(42);
    };
  const gated = (change: (hub: Hub) => void) => (hub: Hub) => {
    CHANGES['a job of a pull request met no machine']!(hub);
    change(hub);
  };
  const secured = (change: (hub: Hub) => void) => (hub: Hub) => {
    ofSecurity(hub);
    change(hub);
  };
  return {
    'its branch has a pull request into each of a hundred others': gated(crowded),
    'the branch it read has a pull request into each of a hundred others': crowded,
    'a newer run of its pull request was started after a hundred of another': gated((hub) => {
      for (let one = 0; one < 100; one++) beside({ display_title: 'gate of #8: a title' })(hub);
      beside({})(hub);
    }),
    'a newer run of its pull request was started': gated(beside({})),
    'a newer run of its pull request was started in the same second': gated(
      beside({ created_at: DAY + '00:00:00Z' }),
    ),
    'a run of its pull request was started before it': gated(
      beside({ id: 40, created_at: DAY + '00:00:00Z' }),
    ),
    'a newer run of another pull request of its branch was started': gated((hub) => {
      hub.pulls.push(pullOf({ number: 8, base: 'step/one' }));
      beside({ display_title: 'gate of #8: a title' })(hub);
    }),
    'a newer run of its branch that names no pull request was started': gated(
      beside({ display_title: 'a title' }),
    ),
    'it names no pull request, and a newer run of its branch was started': gated((hub) => {
      hub.runs[0]!.display_title = 'a title';
      beside({ display_title: 'gate of #8: a title' })(hub);
    }),
    'a newer run of the same branch of a fork was started': gated(beside({ head_repository: 'fork/r' })),
    'a newer run of its branch was started by another event': gated(beside({ event: 'push' })),
    'a newer run of another branch was started': gated(beside({ head_branch: 'other' })),
    'a newer run of another file was started': gated(beside({ path: '.github/workflows/live.yml' })),
    'its pull request was closed, and another of its branch is open on its commit': gated((hub) => {
      hub.pulls = [pullOf({ state: 'closed' }), pullOf({ number: 8, base: 'step/one' })];
    }),
    'it names no pull request, and one of its branch is open on its commit': gated((hub) => {
      hub.runs[0]!.display_title = 'a title';
      hub.pulls = [pullOf({ state: 'closed' }), pullOf({ number: 8, base: 'step/one' })];
    }),
    'its pull request was closed, and one of another branch is open on its commit': gated((hub) => {
      hub.runs[0]!.display_title = 'a title';
      hub.pulls = [pullOf({ state: 'closed' }), pullOf({ number: 8, branch: 'other' })];
    }),
    'the pull request of another file has the title of a run of the gate': gated((hub) => {
      hub.runs[0]!.path = '.github/workflows/claude-review-request.yml';
      hub.runs[0]!.display_title = 'gate of #8: a title';
    }),
    'a newer review of its head was admitted': beside({}, review),
    'a newer review that says it is of its head read another': beside(
      { display_title: `PR Review feature ${OTHER}` },
      review,
    ),
    'a newer review of its head found it reviewed already': beside({}),
    'a newer review of security read its pull request': secured(
      beside({ display_title: `Claude security review feature ${OTHER}` }, 'claude-security-review-of-7'),
    ),
    'the review is the one of security, and its pull request is closed': secured((hub) => {
      hub.pulls = [pullOf({ state: 'closed' })];
    }),
    'it was dispatched with the title of a review': (hub) => (hub.runs[0]!.event = 'workflow_dispatch'),
    'a newer review of security read another branch': secured(
      beside({ display_title: `Claude security review other ${HEAD}` }, 'claude-security-review-of-7'),
    ),
  };
}

/** What a run of the default branch names in its title: its issue, or its branch. */
function subjects(): Record<string, (hub: Hub) => void> {
  const titled = (display_title: string) => (hub: Hub) => {
    hub.runs[0]!.display_title = display_title;
  };
  return {
    'what it names is there': () => {},
    'its issue is closed': (hub) => (hub.issues['7'] = 'closed'),
    'its title names no issue': titled('Notes on #7'),
    'its branch has another commit': (hub) => (hub.refs['refs/heads/step/one'] = OTHER),
    'its branch is gone': (hub) => (hub.refs = { 'refs/heads/step/one/more': HEAD }),
    'its title names no branch': titled('Loop stage step/one'),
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
    (words['41'] = [
      ...words['41']!,
      [FAILURE, 'PROVIDER', { name: 'gate / gate-macos' }],
      ['for the others', ''],
    ]),
  'the note has another title': ({ words }) => (words['41'] = [['Another note', 'RATE_LIMIT']]),
  'another failed job says it': ({ words }) => (words['41'] = [['Another note', 'x'], ...words['41']!]),
  'the run is of the main branch of a fork': ({ runs }) =>
    Object.assign(runs[0]!, { head_repository: 'fork/r', event: 'pull_request' }),
  'the run is of another branch': ({ runs }) => (runs[0]!.head_branch = 'feature'),
  'its pull request is a draft': (hub) => (hub.pulls = [pullOf({ draft: true })]),
  'its pull request is closed': (hub) => (hub.pulls = [pullOf({ state: 'closed' })]),
  'its pull request has another head': (hub) => (hub.pulls = [pullOf({ head: OTHER })]),
  'its pull request comes from a fork': (hub) => (hub.pulls = [pullOf({ repo: 'fork/r' })]),
  'its pull request is closed, and another branch has one on its commit': (hub) =>
    (hub.pulls = [pullOf({ state: 'closed' }), pullOf({ number: 8, branch: 'other' })]),
  'another branch has a pull request on its commit too': (hub) =>
    hub.pulls.push(pullOf({ number: 8, branch: 'other' })),
  'it succeeded, its wait written': (hub) => {
    hub.runs[0]!.conclusion = 'success';
    hub.waits[HEAD] = ['pending'];
  },
  'it says to wait, and GitHub gives the runs of every end': (hub) => {
    hub.deaf = true;
    hub.waits[HEAD] = ['pending'];
  },
  'its title names no commit': ({ runs }) => (runs[0]!.display_title = 'PR Review feature'),
  'the review is the one of security': ofSecurity,
  'it succeeded, and its title names no commit': ({ runs }) =>
    Object.assign(runs[0]!, { conclusion: 'success', display_title: 'PR Review feature' }),
  'it succeeded, no wait written': ({ runs }) => (runs[0]!.conclusion = 'success'),
  'it succeeded, and only found its head reviewed already': (hub) => {
    hub.runs[0]!.conclusion = 'success';
    hub.waits[HEAD] = ['pending'];
    hub.filed = {};
  },
  'it succeeded at its first attempt, its wait written by another run': (hub) => {
    Object.assign(hub.runs[0]!, { conclusion: 'success', run_attempt: 1 });
    hub.waits[HEAD] = ['pending'];
  },
  ...newer(),
  ...subjects(),
  ...machines(),
  ...losses(),
  ...losers(),
  ...echoes(),
  ...chains(),
  ...owned(),
};
