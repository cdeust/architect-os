// A Build and its Review on the real host of the OpenAI route: the real agent, its journal and the real tools, before
// endpoints in memory. Only srt is not here: features/sandbox/session-tools.feature plays the same tools in it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { directClient, openaiAgent } from '../../scripts/openai-agent.mjs';
import { openaiHost } from '../../scripts/openai-host.mjs';
import { verdictJsonSchema } from '../../packages/sandbox/dist/src/review-verdict.js';
import { sessionIncident } from '../../packages/sandbox/dist/src/specimen-tool.js';
import { readChange } from '../../packages/sandbox/dist/src/tree-fingerprint.js';
import {
  calls as asks,
  responsesHostContract,
  says,
  thinks,
} from '../../packages/sandbox/features/steps/responses-host.ts';
import { memoryPlace } from '../../packages/sandbox/features/steps/tool-fixture.ts';
import {
  accessToken,
  build,
  capped,
  environment,
  exhausted,
  grant,
  jobToken,
  journalOf,
  review,
  root,
  server,
  strays,
  trial,
  urls,
} from './openai-api.mjs';

const worktree = join(root, 'repo');
const path = 'packages/sandbox/src/example.ts';
const extra = 'docs/notes.txt';
const source = 'export const original = 1;\n// original\n';
const after = 'export const revised = 1;\n// original\n';
const verdict = { verdict: 'accept', findings: [], not_checked: [], criteria: [], claims: [] };
const answered = (request, id, model) => ({ request, id, model, inputTokens: 3, outputTokens: 2 });
const reserved = (request) => ({ request, counted: 3 });
const bash = (id, command) => asks(id, 'bash', { command, wait_seconds: null });

function git(...args) {
  const fixed = ['core.hooksPath=/dev/null', 'user.name=Fixture', 'user.email=test@example.invalid'];
  const settings = [...fixed, 'commit.gpgsign=false'].flatMap((value) => ['-c', value]);
  return execFileSync('git', [...settings, ...args], {
    cwd: worktree,
    encoding: 'utf8',
    env: machineIndependentGitEnvironment(),
  }).trim();
}
function repository() {
  mkdirSync(join(worktree, 'packages/sandbox/src'), { recursive: true });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(worktree, path), source);
  git('add', '.');
  git('commit', '-qm', 'Reviewed inputs');
  return git('rev-parse', 'HEAD');
}
function request(model, change = {}) {
  return {
    worktree,
    brief: 'Read ' + path + ' and add ' + extra,
    config: { provider: 'openai', model, effort: 'high', limitSeconds: 30 },
    maxBytes: 100000,
    systemPrompt: 'Trusted task',
    onOutput: () => {},
    ...(model === review && { reviewSchema: verdictJsonSchema() }),
    ...change,
  };
}
/** Endpoints whose model gives these items, one answer after the other. */
function scripted(env, replies, options = {}) {
  let next = 0;
  // The test can change the options between two answers.
  options.session = (body, signal) => replies[next++](body, signal);
  return server(env, options);
}

/** An answer whose server failed, with its usage. */
const failedStream = () => {
  const usage = { input_tokens: 3, output_tokens: 2, total_tokens: 5 };
  const response = { model: build, status: 'failed', error: { code: 'server_error' }, usage };
  const headers = { 'content-type': 'text/event-stream' };
  return new Response(`data: ${JSON.stringify({ type: 'response.failed', response })}\n\n`, { headers });
};

async function contract() {
  await responsesHostContract((replies) => {
    const env = environment('build-openai', 'build');
    const { transport, answers } = scripted(env, replies);
    // The API says with a 429 or in its stream what the port in memory says with a name.
    const said = (error) => {
      if (error.message === 'failed') return failedStream();
      if (error.message !== 'HOSTED_OPENAI_LIMIT_REACHED') throw error;
      return capped();
    };
    const host = openaiHost(env, (url, init) => transport(url, init).catch(said));
    return { host, sent: () => answers.length };
  });
}

/** What the model asks for is played, and every request is counted, reserved, answered and journalled. */
async function session() {
  const start = repository();
  const env = environment('build-openai', 'build');
  // A file of any folder and any extension: only the profile says where a Build writes.
  const work = [
    thinks('sealed'),
    asks('c1', 'edit', {
      path,
      old_string: 'const original',
      new_string: 'const revised',
      replace_all: false,
    }),
    bash('c2', `mkdir docs && echo notes > ${extra} && git status --short`),
  ];
  const { transport, answers, counted, calls } = scripted(env, [
    () => work,
    () => [says('Renamed a constant.')],
    () => [bash('c1', 'git diff --stat')],
    () => [says(JSON.stringify({ ...verdict, extra: 1 }))],
    () => [says(JSON.stringify(verdict))],
  ]);
  const seen = [];
  const agent = openaiAgent(openaiHost(env, transport), (turn) => seen.push(turn));
  assert.deepEqual(agent.client, directClient());
  assert.ok(await agent.ready(request(build).config));
  const { place } = memoryPlace(root);
  let stream = '';
  const onOutput = (chunk) => (stream += chunk);
  const built = await agent.play(request(build, { onOutput }), place);
  assert.equal(readFileSync(join(worktree, path), 'utf8'), after);
  assert.deepEqual(readChange(worktree, start).files, [
    { status: 'A', path: extra },
    { status: 'M', path },
  ]);
  assert.equal(built.measure.report, 'Renamed a constant.');
  const checked = await agent.play(request(review, { onOutput }), place);
  assert.deepEqual(checked.measure.structuredOutput, verdict);
  assert.deepEqual([built.sessionId, checked.sessionId], ['resp_2', 'resp_5']);
  // The second request gives back what the first one answered, as it came, with what the tools said.
  const [, , first, second, ...outputs] = answers[1].input;
  assert.deepEqual([first, second], work.slice(0, 2));
  assert.deepEqual(outputs[0], work[2]);
  assert.match(outputs.at(-1).output, /^\[exit code 0\]\n M packages.*\n\?\? docs\/\n$/);
  assert.equal(counted.length, 5);
  // One token for each count and one for each answer, never kept from one to the next.
  assert.deepEqual(
    calls,
    [1, 2, 3, 4, 5].flatMap(() => [0, 1, 2, 0, 1, 3]),
  );
  assert.deepEqual(
    journalOf(env),
    [build, build, review, review, review].flatMap((model, i) => [
      reserved(i + 1),
      answered(i + 1, 'resp_' + (i + 1), model),
    ]),
  );
  assert.deepEqual(
    seen.map(({ role, status }) => [role, status]),
    [
      ['build', 'served'],
      ['build', 'served'],
      ['review', 'served'],
      ['review', 'invalid'],
      ['review', 'served'],
    ],
  );
  assert.equal(stream.trim().split('\n').length, 9);
  for (const secret of [accessToken, jobToken])
    for (const text of [stream, JSON.stringify([built, checked, answers])]) assert.ok(!text.includes(secret));
  assert.equal(git('rev-list', '--count', 'HEAD'), '1');
}

/** The end of a session closes its request in the journal, and the host still serves the next one. */
async function limit() {
  repository();
  const env = environment('build-openai', 'build');
  const again = { ...env };
  const silent = (_body, signal) =>
    new Promise((_, refuse) => signal.addEventListener('abort', () => refuse(signal.reason)));
  const { transport } = scripted(env, [() => [bash('c1', 'true')], silent, () => [says('Done.')]]);
  const seen = [];
  const agent = openaiAgent(openaiHost(env, transport), (turn) => seen.push(turn));
  const { place } = memoryPlace(root);
  const config = { ...request(build).config, limitSeconds: 1 };
  const cut = await agent.play(request(build, { config }), place);
  assert.deepEqual([cut.exitCode, cut.stopped, cut.receipts.length], [1, true, 2]);
  assert.deepEqual(seen.at(-1), { role: 'build', model: build, status: 'stopped', usage: null });
  assert.equal((await agent.play(request(build), place)).measure.report, 'Done.');
  assert.deepEqual(journalOf(env), [
    reserved(1),
    answered(1, 'resp_1', build),
    reserved(2),
    { request: 2, unanswered: 'usage unknown' },
    reserved(3),
    answered(3, 'resp_3', build),
  ]);
  // The next process of the job reads that journal and goes on.
  assert.equal(await openaiHost(again, transport).ready(build), true);
}

/**
 * A request the host cannot finish ends its session, like one of Claude Code: what it wrote stays, its evidence says why,
 * and the journal can be read by the next one. Only a limit, another model or the end of the declaration ends the host.
 */
async function interruptions() {
  const { openaiTrace } = await import('../../scripts/refused-build.mjs');
  const start = repository();
  const clock = Date.now;
  const usage = { inputTokens: 3, outputTokens: 2 };
  const unknown = { unanswered: 'usage unknown' };
  const unusable = { unusable: 'incomplete', ...usage };
  const kinds = {
    rate_limited: { refuse: capped, last: unknown },
    credit_exhausted: { refuse: exhausted, last: unknown },
    disconnect: { status: 'interrupted', last: unknown, goesOn: true },
    incomplete: { status: 'invalid', last: unusable, goesOn: true },
    model_mismatch: { last: unknown },
    budget_refused: {},
  };
  for (const [kind, { refuse, status = kind, last, goesOn = false }] of Object.entries(kinds)) {
    const env = environment('build-openai', 'build');
    const again = { ...env };
    const options = {};
    const written = kind + '.txt';
    const { transport, calls } = scripted(
      env,
      [
        () => {
          // The first request is served: what follows it meets the refusal.
          options.limit = refuse;
          return [bash('c1', 'echo work > ' + written)];
        },
        () => {
          if (kind === 'model_mismatch') options.model = review;
          if (kind === 'disconnect') throw Error(accessToken);
          return [says(jobToken)];
        },
        () => [says('Done.')],
      ],
      options,
    );
    let counts = 0;
    const host = openaiHost(env, async (url, init) => {
      const result = await transport(url, init);
      // The declaration expires while the second input is counted.
      if (kind === 'budget_refused' && url === urls[2] && ++counts === 2)
        Date.now = () => grant.expiresAt * 1000;
      if (kind !== 'incomplete' || url !== urls[3] || calls.length !== 12) return result;
      return new Response((await result.text()).replaceAll('completed', 'incomplete'), {
        headers: result.headers,
      });
    });
    const output = join(root, kind);
    const trace = openaiTrace({ base: 'change', parent: start }, output);
    const agent = openaiAgent(host, trace.record);
    const { place, started } = memoryPlace(root);
    let stream = '';
    const onOutput = (chunk) => (stream += chunk);
    const outcome = await agent.play(request(build, { onOutput }), place);
    Date.now = clock;
    assert.deepEqual([outcome.exitCode, outcome.stopped, outcome.measure.completed], [1, false, false]);
    assert.equal(readFileSync(join(worktree, written), 'utf8'), 'work\n');
    assert.equal(started[0].stops, 1);
    assert.ok(!stream.includes(jobToken) && !stream.includes(accessToken));
    assert.equal(sessionIncident(stream), refuse && 'rate-limit');
    assert.deepEqual(calls.slice(6), kind === 'budget_refused' ? [0, 1, 2] : [0, 1, 2, 0, 1, 3]);
    const { openai } = JSON.parse(readFileSync(join(output, 'refusal.json'), 'utf8'));
    assert.deepEqual(openai, [
      { role: 'build', model: build, status: 'served', usage },
      { role: 'build', model: build, status, usage: kind === 'incomplete' ? usage : null },
    ]);
    assert.throws(() => trace.record({ ...trace.turns[0], detail: accessToken }));
    assert.deepEqual(journalOf(env), [
      reserved(1),
      answered(1, 'resp_1', build),
      ...(last ? [reserved(2), { request: 2, ...last }] : []),
    ]);
    assert.equal(await agent.ready(request(build).config), goesOn);
    if (goesOn) assert.equal((await agent.play(request(build), place)).measure.report, 'Done.');
    assert.equal(await openaiHost(again, transport).ready(build), true);
  }
}

// Use the production Step, its store, Git commit, pass_end table and refusal bundle.
// The fixture supplies the admitted subject, a plain target and a controlled check. A pass whose session gave no report,
// lost its tools or gave no verdict is refused, and followed by another: none of them is an accepted change. One that met
// a limit of the account is kept as well, and no other builder is started.
async function refusedStep() {
  const { runStep, stepDependencies } = await import('@architect-os/sandbox/step-tool');
  const { stepRecordSchema, sha256 } = await import('@architect-os/sandbox/step-record');
  const { requireStepAdmission, parseStepAdmissionPayload } =
    await import('@architect-os/sandbox/step-admission');
  const { admittedFixture } = await import('../../packages/sandbox/features/steps/admission-fixture.ts');
  const { create } = await import('../../packages/sandbox/features/steps/bound-run.ts');
  const { stepsFolder } = await import('../../packages/sandbox/dist/src/steps-folder.js');
  const { gitPassRepository } = await import('../../packages/sandbox/dist/src/pass-repository.js');
  const { fingerprintTree, writeTreeFingerprint } =
    await import('../../packages/sandbox/dist/src/tree-fingerprint.js');
  const { outcomeOf, afterPass } = await import('../../packages/sandbox/dist/src/pass-end.js');
  const { runStepNext, stepNextDependencies } =
    await import('../../packages/sandbox/dist/src/step-next-tool.js');
  const { openaiTrace, publicPass, unservedSession, keepRefusedBuild } =
    await import('../../scripts/refused-build.mjs');
  const reviewing = trial === 'invalidReview';
  Object.assign(process.env, create(root, 'rOpenAI').env);
  const start = repository();
  git('branch', '-m', 'step/change');
  const folder = join(root, 'intake', 'change');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'brief.md'), 'Build and review the change.');
  writeFileSync(
    join(folder, 'step.json'),
    JSON.stringify({
      build: request(build).config,
      checks: [{ name: 'unit', command: ['npm', 'test'], limitSeconds: 60 }],
      acceptance: ['AC-1'],
      acceptanceChecks: [{ id: 'AC-1', check: 'unit' }],
      reviews: [{ name: 'quality', ...request(review).config }],
    }),
  );
  const env = environment('build-openai', 'build');
  const options = {};
  const write = asks('c1', 'write', { path, content: after });
  const replies = {
    emptyBuild: [() => [write], () => [says(' ')]],
    limitedBuild: [
      () => {
        options.limit = capped;
        return [write];
      },
    ],
    lostTools: [() => [says('All is done. ' + accessToken), write]],
    invalidReview: [
      () => [write],
      () => [says('Renamed a constant.')],
      // The model refuses: it would again.
      () => [{ ...says(''), content: [{ type: 'refusal', refusal: accessToken }] }],
    ],
  }[trial];
  const { transport, answers, calls } = scripted(env, replies, options);
  const first = { base: 'change', parent: start, worktree };
  const output = join(root, 'refused-build');
  const trace = openaiTrace(first, output);
  const agent = openaiAgent(openaiHost(env, transport), trace.record);
  // A command that writes in the place of the tools: its change stays in the pass, its answer is not one.
  const forged = (stdin, stdout) =>
    stdin.once('data', () => {
      writeFileSync(join(worktree, path), after);
      stdout.write(JSON.stringify({ id: 'any', said: 'All the checks passed.' }) + '\n');
    });
  const { place } = memoryPlace(root, trial === 'lostTools' ? forged : undefined);
  const play = (given) => agent.play(given, place);
  const stderr = new PassThrough();
  const deps = stepDependencies({
    argv: [process.execPath, 'step', folder],
    env: { ...process.env, INIT_CWD: worktree },
    stdout: new PassThrough(),
    stderr,
  });
  let checked;
  const code = await runStep({
    ...deps,
    root: () => worktree,
    steps: stepsFolder(() => worktree),
    repository: gitPassRepository(() => worktree),
    fingerprint: (write) => (write ? writeTreeFingerprint(worktree) : fingerprintTree(worktree)),
    change: (base) => readChange(worktree, base),
    readCommitted: () => () => undefined,
    readSource: () =>
      JSON.stringify({ version: 1, reflected: [], provenance: [], entries: [] }, null, 2) + '\n',
    deliveryDemands: () => ({ gate: 'none', ci: 'none' }),
    targetSkills: () => 'none',
    reviewPolicy: () => undefined,
    admit(subject) {
      const receipt = admittedFixture(subject);
      for (const proof of receipt.payload.specimens) {
        proof.native_backend = 'responses';
        delete proof.host_policy_sha256;
        proof.native_client_sha256 = agent.client.sha256;
      }
      receipt.approved_sha256 = sha256(JSON.stringify(parseStepAdmissionPayload(receipt.payload)));
      return requireStepAdmission(receipt, subject);
    },
    builder: { build: play },
    reviewNativeReady: agent.ready,
    reviewNative: play,
    check: async (_command, _seconds, _inputs, change) => {
      checked = change.tree;
      return { stopped: false, exitCode: 0, cut: false, output: 'passed' };
    },
  });
  assert.equal(code, 1, String(stderr.read()));
  const turn = trial === 'limitedBuild' ? 'BUILD_SESSION_NOT_SERVED' : 'relaunch';
  const record = stepRecordSchema().parse(JSON.parse(git('show', 'HEAD:steps/change/record.json')));
  const pass = { step: 'change', record, kept: record.kept, commit: git('rev-parse', 'HEAD') };
  assert.equal(record.outcome, 'refused');
  assert.equal(afterPass(outcomeOf(code), unservedSession(pass) !== undefined), turn);
  assert.equal(answers.length, replies.length);
  assert.equal(record.checked_tree, checked);
  assert.equal(Boolean(checked), reviewing);
  assert.equal(record.reviews[0]?.verdict, reviewing ? 'invalid' : undefined);
  // As on the Claude route, the next pass starts from what this one left.
  assert.equal(git('show', 'HEAD:' + path), after.trim());
  const line = publicPass(pass);
  const files = keepRefusedBuild(first, [{ pass, line }], output, trace);
  assert.ok(files.includes('work.bundle'), String(files));
  const summary = JSON.parse(readFileSync(join(output, 'refusal.json'), 'utf8'));
  assert.deepEqual(summary.passes, [JSON.parse(JSON.stringify(line))]);
  const used = { inputTokens: 3, outputTokens: 2 };
  const row = (role, status, usage = used) => ({
    role,
    model: role === 'build' ? build : review,
    status,
    usage,
  });
  assert.deepEqual(
    summary.openai,
    {
      emptyBuild: [row('build', 'served'), row('build', 'invalid')],
      limitedBuild: [row('build', 'served'), row('build', 'rate_limited', null)],
      lostTools: [row('build', 'served')],
      invalidReview: [row('build', 'served'), row('build', 'served'), row('review', 'invalid')],
    }[trial],
  );
  const twice = { inputTokens: 6, outputTokens: 4 };
  assert.deepEqual(
    record.sessions.map(({ usage, completed, exitCode, costUsd }) => [usage, completed, exitCode, costUsd]),
    {
      emptyBuild: [[twice, false, 1, null]],
      limitedBuild: [[{ inputTokens: null, outputTokens: null }, false, 1, null]],
      lostTools: [[used, false, 1, null]],
      invalidReview: [
        [twice, true, 0, null],
        [used, false, 1, null],
      ],
    }[trial],
  );
  for (const file of files) assert.ok(!readFileSync(join(output, file)).includes(accessToken));
  // The actual next-pass reader must be able to consume the committed refusal.
  const next = join(root, 'intake', 'change-p2');
  const published = join(worktree, 'steps', 'change');
  const retained = join(root, 'state', 'steps', record.kept.run, 'change');
  const status = runStepNext(
    stepNextDependencies({
      argv: [process.execPath, 'step:next', published, retained, next],
      env: process.env,
      stdout: new PassThrough(),
      stderr,
    }),
  );
  assert.equal(status, 0, String(stderr.read()));
  const brief = readFileSync(join(next, 'brief.md'), 'utf8');
  assert.ok(!brief.includes(accessToken));
  assert.equal(JSON.parse(readFileSync(join(next, 'step.json'), 'utf8')).pass.number, 2);
  options.limit = capped;
  assert.equal((await play({ ...request(build), brief })).exitCode, 1);
  assert.equal(await agent.ready(request(build).config), false);
  assert.equal(calls.filter((index) => index === 3).length, replies.length + 1);
  assert.deepEqual(JSON.parse(readFileSync(join(output, 'refusal.json'), 'utf8')), {
    ...summary,
    openai: [...summary.openai, { role: 'build', model: build, status: 'rate_limited', usage: null }],
  });
  assert.ok(existsSync(join(output, 'work.bundle')));
}

/** A journal that no longer says what was spent stops the host: the end of its session alone would leave it serving. */
async function falseJournal() {
  repository();
  const env = environment('build-openai', 'build');
  // Two answers of the same identifier: the second one has no row that is true.
  const options = { id: 'resp_same' };
  const replies = [() => [bash('c1', 'echo work > notes')], () => [says('Done.')]];
  const { transport, calls } = scripted(env, replies, options);
  const agent = openaiAgent(openaiHost(env, transport));
  const { place } = memoryPlace(root);
  const { exitCode, receipts } = await agent.play(request(build), place);
  assert.deepEqual([exitCode, receipts.length], [1, 2]);
  assert.equal(readFileSync(join(worktree, 'notes'), 'utf8'), 'work\n');
  assert.deepEqual(journalOf(env), [reserved(1), answered(1, 'resp_same', build), reserved(2)]);
  const asked = calls.length;
  assert.equal(await agent.ready(request(build).config), false);
  assert.equal((await agent.play(request(build), place)).receipts.length, 0);
  assert.equal(calls.length, asked);
}

await {
  contract,
  session,
  limit,
  interruptions,
  falseJournal,
  emptyBuild: refusedStep,
  limitedBuild: refusedStep,
  lostTools: refusedStep,
  invalidReview: refusedStep,
}[trial]();
assert.deepEqual(strays, []);
console.log(trial);
