import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { runHostedGate } from '../../src/infrastructure/hosted-gate.js';
import { FULL_THROUGHPUT } from '../../src/infrastructure/hosted-lots.js';
import { fixtureThroughput } from './full-throughput-fixture.js';
import { FULL_PASS, hostedUnder, plannedLanes } from './hosted-plan.js';
import { Then, When, fixtureGit, repository, type GateRepository } from './repository.js';

// The full pass its estimate refuses (journal 272): the plan names the refusal and leaves its record, every other
// command refuses by name, and the judge of the scheduled pass of main alone claims it, dated, for Maintain.

const ANNOUNCED = 'reports/mutation-lanes.json';
const REFUSAL = 'reports/mutation-full-refusal.json';
const OBSERVATION = 'reports/mutation-observation.json';
const GITHUB_OUTPUT = 'reports/github-output';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const head = (repo: GateRepository, revision = 'HEAD') =>
  fixtureGit(repo.dir, ['rev-parse', revision]).trim();

/** The refusal the judge of a scheduled pass read, and when. */
interface Judged {
  readonly status: number;
  readonly text: string;
  readonly now: Date;
  readonly output: string;
}

/** The record of a refused plan, as `lanes` leaves it. */
interface RefusalRecord {
  readonly lanes: number;
  readonly estimateMs: number;
  readonly lowerBounds: string[];
  readonly throughput: string;
}

/** `hosted-gate refused` in `repo` under `env` at `now`: its exit code and what it wrote. */
async function judge(repo: GateRepository, env: NodeJS.ProcessEnv, now: Date) {
  let text = '';
  const out = { write: (chunk: string) => (text += chunk) };
  const status = await runHostedGate(['refused'], {
    root: repo.dir,
    out,
    workspace: repo.workspace(),
    env,
    now,
  });
  return { status, text };
}

/** The plan names the refusal, announces no lane and leaves the record its judge reads, green. */
async function assertPlanRefused(repo: GateRepository, reason: string): Promise<Record<string, unknown>> {
  repo.write(ANNOUNCED, 'earlier');
  const planned = await hostedUnder(FULL_PASS, repo, 'lanes');
  assert.equal(planned.status, 0, planned.output);
  assert.equal(planned.output, `${reason} -> ${REFUSAL}\n`);
  assert.equal(repo.read(ANNOUNCED), '[]\n');
  const record = JSON.parse(repo.read(REFUSAL)) as Record<string, unknown>;
  assert.deepEqual(Object.keys(record), [
    'reason',
    'lanes',
    'estimateMs',
    'hourMs',
    'lowerBounds',
    'throughput',
  ]);
  assert.deepEqual(record['lowerBounds'], []);
  assert.equal(record['reason'], reason);
  assert.equal(record['lanes'], 3);
  assert.equal(record['hourMs'], 3_600_000);
  assert.equal(record['throughput'], sha256(repo.read(FULL_THROUGHPUT)));
  return record;
}

/**
 * The inventory of a lane derives the plan and refuses it by name. The verification and the replay derive none, and
 * the judge collects on the plan its `lanes` kept, which a refused plan does not keep: each refuses on the file it
 * lacks. The judge names the refusal and is red; outside the scheduled pass of main it holds no claim.
 */
async function assertEveryCommandRefused(repo: GateRepository, reason: string): Promise<void> {
  for (const [args, refusal] of [
    [['inventory', '1'], reason],
    [['verify', '1'], 'reports/mutation-inventory.json absent'],
    [['replay', '1'], 'reports/mutation-shards/1/mutation-inventory.json absent'],
    [['collect', '[1,2,3]'], 'reports/mutation-plan.json absent'],
  ] as const) {
    const refused = await hostedUnder(FULL_PASS, repo, ...args);
    assert.equal(refused.status, 1, args.join(' ') + ' : ' + refused.output);
    assert.equal(refused.output, `porte de test hébergée : ${refusal}\n`, args.join(' '));
  }
  repo.write(OBSERVATION, 'earlier');
  const judged = await hostedUnder(FULL_PASS, repo, 'refused');
  assert.deepEqual(judged, { status: 1, output: `porte de test hébergée : ${reason}\n` });
  assert.equal(repo.exists(OBSERVATION), false);
}

/** A record outside its schema is refused by name before anything is claimed. */
async function assertRecordSchema(repo: GateRepository, record: Record<string, unknown>, reason: string) {
  const written = repo.read(REFUSAL);
  // A bound that is not a term name.
  for (const bounds of [['JudgeMs'], ['judgeMs!'], ['judge Ms'], ['']]) {
    repo.write(REFUSAL, JSON.stringify({ ...record, lowerBounds: bounds }));
    const broken = await hostedUnder(FULL_PASS, repo, 'refused');
    assert.equal(broken.status, 1, JSON.stringify(bounds));
    assert.ok(broken.output.startsWith(`porte de test hébergée : ${REFUSAL} : `), broken.output);
    assert.ok(!broken.output.includes(reason), broken.output);
  }
  // A throughput that is not one digest, before or after its 64 characters.
  for (const throughput of ['x' + String(record['throughput']), String(record['throughput']) + 'x']) {
    repo.write(REFUSAL, JSON.stringify({ ...record, throughput }));
    const broken = await hostedUnder(FULL_PASS, repo, 'refused');
    assert.equal(broken.status, 1, throughput);
    assert.ok(broken.output.startsWith(`porte de test hébergée : ${REFUSAL} : `), broken.output);
  }
  repo.write(REFUSAL, JSON.stringify({ ...record, lowerBounds: ['j'] }));
  assert.deepEqual(await hostedUnder(FULL_PASS, repo, 'refused'), {
    status: 1,
    output: `porte de test hébergée : ${reason}\n`,
  });
  repo.write(REFUSAL, written);
}

/** An admitted plan leaves no record, its judge finds nothing to refuse; the gate of a change never reads it. */
async function assertAdmittedLeavesNone(repo: GateRepository, throughput: string): Promise<void> {
  repo.write(FULL_THROUGHPUT, throughput);
  await plannedLanes(repo, FULL_PASS);
  assert.equal(repo.exists(REFUSAL), false);
  assert.deepEqual(await hostedUnder(FULL_PASS, repo, 'refused'), {
    status: 0,
    output: 'plan du passage complet admis : aucun refus par son estimation\n',
  });
  repo.write(FULL_THROUGHPUT, JSON.stringify(fixtureThroughput(3, 1)));
  await plannedLanes(repo);
}

Then(
  'a later plan of the full scope whose lanes cannot end within the hour is refused by name for every command',
  async function () {
    const repo = repository(this);
    const throughput = repo.read(FULL_THROUGHPUT);
    // A lane of one covered mutant at most: the canary alone holds two in every lane. Three lanes, the most of three
    // free jobs, hold seven, six and five: the slowest, seven mutants of half an hour each.
    repo.write(FULL_THROUGHPUT, JSON.stringify(fixtureThroughput(3, 1)));
    const reason = 'passage complet refusé : 3 lot(s), 211 min estimées, au moins 60';
    try {
      const record = await assertPlanRefused(repo, reason);
      await assertEveryCommandRefused(repo, reason);
      await assertRecordSchema(repo, record, reason);
      await assertAdmittedLeavesNone(repo, throughput);
    } finally {
      repo.write(FULL_THROUGHPUT, throughput);
    }
  },
);

/** The environment of the judge of the scheduled full pass of main, as GitHub gives it. */
function scheduledJudge(repo: GateRepository, output: string): NodeJS.ProcessEnv {
  return {
    ...FULL_PASS,
    GITHUB_ACTIONS: 'true',
    GITHUB_JOB: 'mutation-full',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_WORKFLOW_REF: 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/main',
    GITHUB_RUN_ID: '42',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_SHA: head(repo),
    GITHUB_OUTPUT: output,
  };
}

When(
  'the judge of the scheduled full pass of main names the refusal {int} seconds after the throughput was committed',
  async function (seconds: number) {
    const repo = repository(this);
    const output = repo.path(GITHUB_OUTPUT);
    repo.write(GITHUB_OUTPUT, '');
    const env = scheduledJudge(repo, output);
    // The last commit that changed what decides the estimate, as the judge reads it.
    const decides = ['tools/test-gate/full-pass-throughput.json', 'tools/test-gate/src/domain/full-pass.ts'];
    const changed = fixtureGit(repo.dir, ['log', '-1', '--format=%ct', 'HEAD', '--', ...decides]).trim();
    const now = new Date((Number(changed) + seconds) * 1000);
    let text = '';
    const out = { write: (chunk: string) => (text += chunk) };
    const planned = await runHostedGate(['lanes'], {
      root: repo.dir,
      out,
      workspace: repo.workspace(),
      env,
      now,
    });
    assert.equal(planned, 0, text);
    const status = await runHostedGate(['refused'], {
      root: repo.dir,
      out,
      workspace: repo.workspace(),
      env,
      now,
    });
    this.state['judged refusal'] = { status, text, now, output: repo.read(GITHUB_OUTPUT) };
  },
);

/** The claim the judge wrote, with its digest in the output of its step, and the record it claims. */
function assertClaim(repo: GateRepository, judged: Judged, standing: string): RefusalRecord {
  const body = repo.read(OBSERVATION);
  assert.equal(judged.output, `mutation_observation_sha256=${sha256(body)}\n`);
  const record = JSON.parse(repo.read(REFUSAL)) as RefusalRecord;
  assert.equal(record.throughput, sha256(repo.read(FULL_THROUGHPUT)));
  assert.equal(
    body,
    JSON.stringify({
      version: 1,
      workflow: 'mutation-full.yml',
      job: 'mutation-full',
      run: '42',
      attempt: '1',
      commit: head(repo),
      kind: 'refused-by-estimate',
      observedUtcDay: judged.now.toISOString().slice(0, 10),
      lanes: record.lanes,
      estimateMs: record.estimateMs,
      hourMs: 3_600_000,
      lowerBounds: record.lowerBounds,
      throughput: record.throughput,
      standing: standing === 'new',
    }) + '\n',
  );
  return record;
}

/** The record holds what the reason says: the lanes, the minutes and the lower bounds that refused it, if any. */
function assertReasonOf(record: RefusalRecord, reason: string): void {
  const minutes = Math.ceil(record.estimateMs / 60_000);
  assert.equal(
    reason,
    `passage complet refusé : ${record.lanes} lot(s), ${minutes} min estimées` +
      (record.lowerBounds.length === 0
        ? ', au moins 60'
        : ' sur des bornes basses : ' + record.lowerBounds.join(', ')),
  );
}

/** Every fact of the scheduled pass of main, each changed alone: a judge that differs by one writes no claim. */
const NOT_SCHEDULED = (repo: GateRepository) =>
  [
    ['GITHUB_OUTPUT', undefined],
    ['GITHUB_ACTIONS', 'false'],
    ['GITHUB_JOB', 'mutation-full-plan'],
    ['GITHUB_EVENT_NAME', 'workflow_dispatch'],
    ['GITHUB_WORKFLOW_REF', 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/other'],
    ['GITHUB_RUN_ID', undefined],
    ['GITHUB_RUN_ID', '042'],
    ['GITHUB_RUN_ID', '42x'],
    ['GITHUB_RUN_ID', 'x42'],
    ['GITHUB_RUN_ATTEMPT', undefined],
    ['GITHUB_RUN_ATTEMPT', '1x'],
    ['GITHUB_RUN_ATTEMPT', 'x1'],
    ['GITHUB_SHA', head(repo, 'HEAD~1')],
  ] as const;

/** Only the scheduled pass of main claims; a run and an attempt of several digits are its own. */
async function assertOnlyScheduledClaims(
  repo: GateRepository,
  judged: Judged,
  reason: string,
): Promise<void> {
  const scheduled = scheduledJudge(repo, repo.path(GITHUB_OUTPUT));
  for (const [key, value] of NOT_SCHEDULED(repo)) {
    repo.write(GITHUB_OUTPUT, '');
    repo.remove(OBSERVATION);
    const { status, text } = await judge(repo, { ...scheduled, [key]: value }, judged.now);
    assert.equal(status, 1, key);
    assert.equal(text, `porte de test hébergée : ${reason}\n`, key);
    assert.equal(repo.exists(OBSERVATION), false, `${key}=${value}`);
    assert.equal(repo.read(GITHUB_OUTPUT), '', key);
  }
  repo.write(GITHUB_OUTPUT, '');
  await judge(repo, { ...scheduled, GITHUB_RUN_ID: '4207', GITHUB_RUN_ATTEMPT: '12' }, judged.now);
  assert.match(repo.read(OBSERVATION), /"run":"4207","attempt":"12"/);
}

/** A shallow checkout does not hold the history that tells a new refusal from a held one: the judge refuses to say. */
async function assertShallowRefused(repo: GateRepository, judged: Judged): Promise<void> {
  repo.write('.git/shallow', head(repo) + '\n');
  try {
    repo.write(GITHUB_OUTPUT, '');
    const { status, text } = await judge(repo, scheduledJudge(repo, repo.path(GITHUB_OUTPUT)), judged.now);
    assert.equal(status, 1);
    assert.equal(
      text,
      'porte de test hébergée : historique tronqué : le dernier changement de ' +
        'tools/test-gate/full-pass-throughput.json, tools/test-gate/src/domain/full-pass.ts est illisible\n',
    );
    assert.equal(repo.exists(OBSERVATION), false);
    assert.equal(repo.read(GITHUB_OUTPUT), '');
  } finally {
    repo.remove('.git/shallow');
  }
}

Then(
  'the judge is red with {string} and holds the dated claim of the refusal, {word} for the operator',
  async function (reason: string, standing: string) {
    const repo = repository(this);
    const judged = this.state['judged refusal'] as Judged;
    assert.equal(judged.status, 1);
    assert.equal(judged.text, `${reason} -> ${REFUSAL}\nporte de test hébergée : ${reason}\n`);
    assertReasonOf(assertClaim(repo, judged, standing), reason);
    await assertOnlyScheduledClaims(repo, judged, reason);
    await assertShallowRefused(repo, judged);
  },
);
