import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { SCHEDULE_ACTOR, actionsOf, workflowTexts, type RawWorkflow } from './claude-review-workflow.js';
import { Then } from './helpers.js';

/**
 * The sessions of Claude that a schedule starts (docs/design/journal/454.md). They are found from the files and never
 * listed, so that the next one is held to the rule on the day it is written.
 */
type Workflows = Map<string, RawWorkflow>;

const LOCAL = './.github/workflows/';
const committed = (): Workflows =>
  new Map(workflowTexts().map(({ file, text }) => [file, parse(text) as RawWorkflow]));

/** Each workflow that holds a schedule, then each one that a job of these calls: GitHub gives them all one actor. */
function startedBySchedule(workflows: Workflows): string[] {
  const holders = [...workflows].filter(([, { on }]) => Object.hasOwn(Object(on) as object, 'schedule'));
  const reached = new Set(holders.map(([file]) => file));
  // A Set also visits what is added while it is read.
  for (const file of reached) {
    for (const [id, { uses }] of Object.entries(workflows.get(file)!.jobs)) {
      if (uses === undefined) continue;
      const called = String(uses).startsWith(LOCAL) ? String(uses).slice(LOCAL.length) : '';
      assert.ok(
        workflows.has(called),
        `a schedule starts a workflow that no rule reads: job ${id} of ${file}`,
      );
      reached.add(called);
    }
  }
  return [...reached].sort();
}

/** The workflows whose session a schedule starts; refused unless each session accepts the one account, and no other. */
function sessionsOfSchedules(workflows: Workflows): string[] {
  return startedBySchedule(workflows).filter((file) => {
    const sessions = actionsOf(workflows.get(file)!);
    for (const { steps, at } of sessions) {
      const accepted = (steps[at]!['with'] as Record<string, unknown> | undefined)?.['allowed_bots'];
      assert.equal(accepted, SCHEDULE_ACTOR, `a schedule starts the session of ${file}`);
    }
    return sessions.length > 0;
  });
}

const refused = (workflows: Workflows, refusal: string): void =>
  assert.throws(
    () => sessionsOfSchedules(workflows),
    (error) => error instanceof assert.AssertionError && error.message.split('\n')[0] === refusal,
  );

Then(
  'the workflows whose session a schedule starts accept {string} alone, and are exactly:',
  function (actor: string, table: { raw(): string[][] }) {
    assert.equal(SCHEDULE_ACTOR, actor);
    assert.deepEqual(sessionsOfSchedules(committed()), table.raw().flat());
  },
);

/** The inputs of the one session of a file. */
function inputsOf(workflows: Workflows, file: string): Record<string, unknown> {
  const [{ steps, at }] = actionsOf(workflows.get(file)!) as [ReturnType<typeof actionsOf>[number]];
  return steps[at]!['with'] as Record<string, unknown>;
}

Then(
  /^a copy of "([^"]+)" whose session accepts (?:nobody|"([^"]*)") is refused, because a schedule starts it$/,
  function (file: string, bots: string | undefined | null) {
    const workflows = committed();
    assert.ok(sessionsOfSchedules(workflows).includes(file));
    const inputs = inputsOf(workflows, file);
    if (typeof bots === 'string') inputs['allowed_bots'] = bots;
    else delete inputs['allowed_bots'];
    refused(workflows, `a schedule starts the session of ${file}`);
  },
);

const schedule = (workflows: Workflows, file: string): void => {
  const doc = workflows.get(file)!;
  doc['on'] = { ...(doc['on'] as object), schedule: [{ cron: '1 1 * * *' }] };
};
/** A job with the session of the bot of the comments, which accepts no bot. */
const session = (workflows: Workflows): RawWorkflow['jobs'][string] => {
  const [{ job }] = actionsOf(workflows.get('claude.yml')!) as [ReturnType<typeof actionsOf>[number]];
  return structuredClone(job);
};
const call = (workflows: Workflows, uses: string): void => {
  workflows.get('watch.yml')!.jobs['away'] = { uses };
};

const FORGOTTEN: Record<string, (workflows: Workflows) => void> = {
  'a schedule on the bot of the comments, which accepts nobody': (w) => schedule(w, 'claude.yml'),
  'a schedule on the review, which accepts other bots': (w) => schedule(w, 'claude-review.yml'),
  'a session in the watch, which has a schedule': (w) => {
    w.get('watch.yml')!.jobs['away'] = session(w);
  },
  'a second session in the diagnosis of the bands, which accepts nobody': (w) => {
    w.get('bands.yml')!.jobs['away'] = session(w);
  },
  'a session in the publication of the scan, three calls away': (w) => {
    w.get('codebase-scan-publish.yml')!.jobs['away'] = session(w);
  },
  'a call of the bot of the comments from the watch': (w) => call(w, `${LOCAL}claude.yml`),
  'a new file that has a schedule and a session': (w) => {
    w.set('nightly.yml', { on: {}, jobs: { away: session(w) } });
    schedule(w, 'nightly.yml');
  },
  'a call of a file nobody wrote from the watch': (w) => call(w, `${LOCAL}nobody.yml`),
  'a call of another repository from the watch': (w) =>
    call(w, `other/fork/.github/workflows/watch.yml@main`),
};

Then(/^the workflows with (.+) are refused: "([^"]+)"$/, function (change: string, refusal: string) {
  const forget = FORGOTTEN[change];
  assert.ok(forget !== undefined, `no change named "${change}"`);
  const workflows = committed();
  sessionsOfSchedules(workflows);
  forget(workflows);
  refused(workflows, refusal);
});
