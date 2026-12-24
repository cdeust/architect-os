import { onlyAppended } from '../../src/domain/append-only.js';
import assert from 'node:assert/strict';
import { ciState } from '../../src/domain/ci.js';
import { planPublication, type Plan } from '../../src/domain/plan.js';
import type { CiJob, CiRun } from '../../src/domain/ports.js';
import { asksDescent, launcherFacts, trialBranch } from '../../src/domain/trial.js';
import { Then, When } from './support.js';

/** A step argument cannot hold a line break as itself. */
const lineBreaks = (text: string): string => text.replaceAll('\\n', '\n');

const REQUIRED = (): string[] => ['gate-linux', 'gate-macos'];

/** `gate-linux=success/runner, gate-macos=cancelled/norunner/failed-step`: name, conclusion (or null), runner, step. */
function parseJobs(text: string): CiJob[] {
  if (text === '') return [];
  return text.split(', ').map((spec) => {
    const [name, rest] = spec.split('=') as [string, string];
    const [conclusion, runner, step] = rest.split('/') as [string, string, string | undefined];
    return {
      name,
      conclusion: conclusion === 'null' ? null : (conclusion as CiJob['conclusion']),
      hadRunner: runner === 'runner',
      failedStep: step !== undefined,
      ...(step === undefined || step === 'failed-step' ? {} : { firstStepFailure: step }),
    };
  });
}

function parseRun(kind: string, jobs: string): CiRun | undefined {
  if (kind === 'none') return undefined;
  return { id: 7, completed: kind === 'completed', jobs: parseJobs(jobs) };
}

Then('the trial branch for the name {string} is {string}', function (name: string, branch: string) {
  assert.equal(trialBranch('sentinel/gate-1a-', lineBreaks(name)), branch);
});

Then('the trial branch for the name {string} is refused', function (name: string) {
  assert.equal(trialBranch('sentinel/gate-1a-', lineBreaks(name)), undefined);
});

Then(
  'the CI state of the {string} run with the jobs {string} is {string}',
  function (kind: string, jobs: string, state: string) {
    assert.equal(ciState(parseRun(kind, jobs), REQUIRED()), state);
  },
);

Then(
  'the CI state of the {string} run with the jobs {string} and the required jobs {string} is {string}',
  function (kind: string, jobs: string, required: string, state: string) {
    assert.equal(ciState(parseRun(kind, jobs), required.split(', ')), state);
  },
);

Then(
  'the completed gate with producers {string} and jobs {string} is {string}',
  function (producerNames: string, jobs: string, state: string) {
    assert.equal(
      ciState(parseRun('completed', jobs), ['linux', 'macos'], {
        linux: { producers: producerNames.split(', '), admissionStep: 'Require all producers' },
      }),
      state,
    );
  },
);

Then(
  'the completed gate with producers {string}, the planned family {string} of {string} and jobs {string} is {string}',
  function (producerNames: string, prefix: string, suffixes: string, jobs: string, state: string) {
    assert.equal(
      ciState(parseRun('completed', jobs), ['linux', 'macos'], {
        linux: {
          producers: producerNames.split(', '),
          plannedProducers: [{ prefix, suffixes: suffixes.split(', ') }],
          admissionStep: 'Require all producers',
        },
      }),
      state,
    );
  },
);

Then(
  'the completed gate with the lanes of {string}, the units of {string} and jobs {string} is {string}',
  function (lanes: string, units: string, jobs: string, state: string) {
    assert.equal(
      ciState(parseRun('completed', jobs), ['linux'], {
        linux: {
          producers: ['plan'],
          plannedProducers: [
            { prefix: lanes, suffixes: [''] },
            { prefix: units, suffixes: [''] },
          ],
          admissionStep: 'Require all producers',
        },
      }),
      state,
    );
  },
);

/** The plan of `hash` over a work branch (`absent`: the remote has none); the commits whose ancestry is asked are kept. */
When(
  'the publication of {string} is planned over the work branch {string}, the commit descending from {string}',
  function (hash: string, work: string, ancestors: string) {
    const descending = ancestors === '' ? [] : ancestors.split(', ');
    const asked: string[] = [];
    this.state['plan'] = planPublication(hash, work === 'absent' ? undefined : work, (ancestor: string) => {
      asked.push(ancestor);
      return descending.includes(ancestor);
    });
    this.state['planAsked'] = asked;
  },
);

Then('the plan pushes the work branch: {word}', function (push: string) {
  assert.deepEqual(this.state['plan'], { ok: true, push: push === 'yes' } satisfies Plan);
});

Then('the plan asked the ancestry of {string}', function (asked: string) {
  assert.deepEqual(this.state['planAsked'], asked === '' ? [] : asked.split(', '));
});

Then('the plan is refused as {string}', function (reason: string) {
  assert.deepEqual(this.state['plan'], { ok: false, reason });
});

Then(
  'the bytes {string} at the base and {string} at the commit are only appended: {word}',
  function (before: string, after: string, expected: string) {
    // `{lf}` is a line break; `none`: the file is absent.
    const bytes = (text: string) =>
      text === 'none' ? undefined : Buffer.from(text.replaceAll('{lf}', '\n'));
    assert.equal(onlyAppended(bytes(before), bytes(after)), expected === 'yes');
  },
);

/** The commit of main in the scenario, absent when the forge names none. */
const mainOf = (world: { state: Record<string, unknown> }) => world.state['main'] as string | undefined;
const LAUNCHER = 'c1';

When(/^the launcher ran at "c1" and main is now (unread|"c[12]")$/, function (main: string) {
  this.state['main'] = main === 'unread' ? undefined : main.slice(1, -1);
});

Then(/^git is (asked|not asked) whether main descends from the launcher$/, function (asked: string) {
  assert.equal(asksDescent(LAUNCHER, mainOf(this)), asked === 'asked');
});

Then(
  /^the facts of the decision are read (yes|no), same (yes|no), and descends as git said$/,
  function (read: string, same: string) {
    for (const descends of [true, false])
      assert.deepEqual(launcherFacts(LAUNCHER, mainOf(this), descends), {
        read: read === 'yes',
        same: same === 'yes',
        descends,
      });
  },
);
