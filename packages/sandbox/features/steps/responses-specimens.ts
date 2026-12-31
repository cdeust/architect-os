import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { measureSession } from '../../src/measure.js';
import {
  nativeSpecimenBinding,
  parseNativeSpecimenEvidence,
  responsesClient,
  verifyNativeSpecimen,
} from '../../src/native-specimen-evidence.js';
import {
  nativeSpecimenPorts,
  runNativeSpecimens,
  runResponsesSpecimen,
  type NativeSpecimenPorts,
} from '../../src/native-specimens.js';
import type { ResponsesAgent, SessionPlace } from '../../src/responses-agent.js';
import { provenSpecimens } from '../../src/specimen-provenance.js';
import {
  bindingOf,
  specimenCase,
  specimenDependencies,
  specimenSources,
  specimensFileSchema,
} from '../../src/specimen-tool.js';
import { nativeSpecimenRouteSchema, parseSpecimens, type PromptRoute } from '../../src/step-admission.js';
import { sha256 } from '../../src/step-record.js';
import { heldSpecimens } from './specimen-fixture.js';
import { cohort, qualificationFixture, type QualifiedEvidence } from './qualification-fixture.js';
import { localBackends } from './native-specimen-evidence.js';
import { stored, Then } from './helpers.js';

const [ASTRA, SOL] = codexModels;

function anchor(id: 'build-anchor' | 'review-anchor') {
  const sources = specimenSources();
  const review = id === 'review-anchor';
  const specimen = specimensFileSchema()
    .parse(JSON.parse(sources.readSpecimens()))
    .specimens.find((s) => s.id === id)!;
  assert.ok(specimen.tool === 'code.json' || specimen.tool === 'review.json');
  const inputs = {
    brief: sources.readInput(specimen.brief),
    patch: specimen.patch ? sources.readInput(specimen.patch) : undefined,
  };
  const model = review ? SOL : ASTRA;
  const bind = (read = sources.readLauncher) =>
    nativeSpecimenBinding(specimen, inputs, read, model, 'responses');
  const bound = bind();
  const route: PromptRoute = {
    provider: 'openai',
    model,
    role: review ? 'review:acceptance' : 'build',
    tool: specimen.tool,
    prompt_sha256: bound.prompt_sha256,
  };
  return { sources, specimen, model, inputs, bind, bound, route, review };
}

Then('each direct Responses client asset changes the admitted replay binding', () => {
  const { sources, specimen, model, inputs, bind, bound } = anchor('build-anchor');
  assert.equal(
    nativeSpecimenRouteSchema.safeParse({ provider: 'openai', model, backend: 'responses' }).success,
    false,
  );
  assert.equal(bound.archive, undefined);
  assert.equal(bound.archiveSha512, undefined);
  const assets = [
    'repository/.github/workflows/openai-qualification.yml',
    'repository/scripts/openai-host.mjs',
    'repository/scripts/openai-agent.mjs',
    'repository/scripts/openai-retry.mjs',
    'repository/scripts/openai-wif.mjs',
    'repository/scripts/qualify-openai.mjs',
    'repository/scripts/hosted-launcher.mjs',
    'repository/tools/plan/models-openai.json',
    'spec.json',
    'src/native-specimens.ts',
    'src/native-specimen-evidence.ts',
    'src/native-specimen-slots.ts',
    'src/openai-qualification.ts',
    'src/specimen-tool.ts',
    'src/responses-agent.ts',
    'src/responses-conversation.ts',
    'src/responses-text.ts',
    'src/responses-proxy.ts',
    'src/model-call.ts',
    'src/tool-session.ts',
    'src/tool-guest.ts',
    'src/tool-guest-main.mjs',
    'src/frames.ts',
    'src/srt-runner.ts',
    'src/profile.ts',
    'src/session-shell.ts',
    'src/state-journal.ts',
    'src/step-record.ts',
    'src/review-verdict.ts',
    'src/step-tool.ts',
    'src/proved-decisions.ts',
    'repository/rattle/tables/planning_route.tsv',
  ];
  const digests = assets.map((file) => {
    const path = file.replace(/^repository\//, '../../');
    const text = sources.readLauncher(path);
    assert.equal(bound.launcher[file], text, path);
    const changed = (key: string) => (key === path ? text + '\n' : sources.readLauncher(key));
    assert.notEqual(bind(changed).binding_sha256, bound.binding_sha256);
    assert.notEqual(responsesClient(changed).sha256, bound.client.sha256);
    return [file, sha256(text)];
  });
  assert.deepEqual(bound.client, { version: 'responses-v1', sha256: sha256(JSON.stringify(digests)) });
  assert.deepEqual(responsesClient(sources.readLauncher), bound.client);
  const pin = JSON.stringify({
    provider: 'openai',
    billing: 'api-grant',
    backend: 'responses',
    client: bound.client,
    assets: digests,
  });
  const binding = bindingOf(specimen, inputs, bound.launcher, pin);
  assert.equal(
    bound.binding_sha256,
    sha256(
      JSON.stringify({
        provider: 'openai',
        backend: 'responses',
        model,
        case: specimenCase(specimen, inputs),
        binding,
      }),
    ),
  );
  for (const local of localBackends) {
    const subscription = nativeSpecimenBinding(specimen, inputs, sources.readLauncher, model, local);
    assert.notEqual(subscription.binding_sha256, bound.binding_sha256);
    assert.notEqual(subscription.client.sha256, bound.client.sha256);
  }
  assert.equal(
    Object.keys(bound.launcher).some((path) => localBackends.some((name) => path.startsWith(name + '/'))),
    false,
  );
});

// Exercise the actual replay and evidence readers. Nothing is written to a real proof slot.
function replayFixture() {
  const records = new Map<string, string>();
  const imported = new Map<string, string>();
  const captured = new Map<string, string>();
  const reservations = new Set<string>();
  const verdict = {
    verdict: 'request_changes',
    findings: [6, 7].map((line) => ({
      file: 'packages/sandbox/src/read-cited.ts',
      line,
      quote: 'fixture',
      reason: 'defect',
      level: 'rule',
    })),
    criteria: [{ id: 'AC-1', status: 'unmet', evidence: [], reason: 'not met' }],
    claims: [],
    not_checked: [],
  };
  const buildFile = 'packages/sandbox/src/clamp.ts';
  const importedCommit = '9'.repeat(40);
  const stream = new PassThrough();
  let errors = '';
  const err = new PassThrough();
  err.on('data', (b) => (errors += String(b)));
  const state = {
    account: true,
    checker: 0,
    admission: 0,
    calls: 0,
    runs: 0,
    ignoreRun: false,
    rejectCheck: false,
    missing: false,
    cohort: { ...cohort, run_id: Number(cohort.run_id) },
  };
  const run = async (
    id: 'build-anchor' | 'review-anchor',
    backend = 'responses',
    expectedAttempt?: number,
  ) => {
    const { sources, specimen, model, inputs, bound, review } = anchor(id);
    const proc = {
      ...process,
      env: { ARCHITECT_OS_RUNTIME_ROOT: '/fixture' },
      argv: ['node', 'qualify', 'replay', id, model, backend],
      execPath: process.execPath,
      cwd: () => '/fixture',
      stdin: stream,
      stdout: stream,
      stderr: err,
    };
    const ports: NativeSpecimenPorts = {
      ...nativeSpecimenPorts(),
      dependencies: () => ({
        ...specimenDependencies(proc),
        ...sources,
        readEvidence: (file) => records.get(file) ?? imported.get(file),
        writeEvidence: (file, text) => {
          assert.ok(!records.has(file));
          records.set(file, text);
        },
        workspace: {
          open: (name, base, patch) => {
            assert.deepEqual([name, base, patch], [id, specimen.base, inputs.patch]);
            const root = realpathSync(mkdtempSync(join(tmpdir(), 'responses-replay-')));
            return {
              root,
              commit: importedCommit,
              changes: () => (review ? [] : [buildFile]),
              dispose: () => rmSync(root, { recursive: true, force: true }),
            };
          },
        },
        admitSpecimen: (subject) => {
          assert.ok(!review);
          assert.deepEqual(subject.native, { provider: 'openai', backend, model });
          assert.deepEqual(subject.launcher, bound.launcher);
          if (state.missing) throw Error('SPECIMEN_ADMISSION_REQUIRED');
          state.admission++;
          return 'a'.repeat(64);
        },
        run: () => 'r' + String(state.ignoreRun ? state.runs : ++state.runs).padStart(6, '0'),
        readSource: () => (path) => (path === buildFile ? 'export function clamp() {}' : undefined),
        check: (_root, launcher) => async (command) => {
          assert.ok(!review && specimen.tool === 'code.json');
          assert.deepEqual(launcher, bound.launcher);
          assert.deepEqual(command, specimen.expected.commands![0]!.command);
          state.checker++;
          return { exitCode: state.rejectCheck ? 1 : 0, stopped: false, output: '', cut: false };
        },
        hostPaths: () => ({ root: '/fixture', home: '/home/fixture' }),
      }),
      launcher: (file, read) => read(file),
      committed: () => ({
        ...sources,
        readInput: (file) => {
          assert.ok(file === specimen.brief || file === specimen.patch, 'unexpected input from another role');
          return sources.readInput(file);
        },
      }),
      reserve: (_runtime, file, subject) => {
        assert.equal(subject.subject, bound.binding_sha256);
        assert.ok(!reservations.has(file));
        reservations.add(file);
      },
      backend: () => assert.fail('subscription backend read'),
      ready: async () => assert.fail('subscription preflight'),
      inspectReplayHost: async () => assert.fail('private host inspection on direct route'),
      whileReplaysHold: async () => assert.fail('private replay lock on direct route'),
      replayModels: async () => assert.fail('subscription catalogue on direct route'),
      reserved: () => assert.fail('private slot inspection on direct route'),
      replayApproval: () => assert.fail('private selection on direct route'),
      approveReplayPair: async () => assert.fail('approval on direct route'),
      build: async () => assert.fail('subscription build'),
      review: async () => assert.fail('subscription review'),
      // The sandbox of a session is made from the launcher this replay froze.
      place: (given, launcherRoot) => {
        assert.equal(given, proc);
        for (const [file, text] of Object.entries(bound.launcher))
          if (!file.startsWith('repository/'))
            assert.equal(readFileSync(join(launcherRoot, file), 'utf8'), text);
        return place;
      },
    };
    const place = {} as SessionPlace;
    const result = () => {
      assert.equal(reservations.size, ++state.calls);
      return {
        provider: 'openai' as const,
        backend: 'responses' as const,
        billing: 'api-grant' as const,
        sessionId: 'resp_fixture_' + state.calls,
        client: bound.client,
        exitCode: 0,
        stopped: false,
        receipts: [{ model, request: 1, terminal: 'completed' as const, inputTokens: 2, outputTokens: 3 }],
        measure: {
          ...measureSession(''),
          completed: true,
          durationSeconds: 1,
          report: review ? JSON.stringify(verdict) : '',
          structuredOutput: review ? verdict : undefined,
        },
      };
    };
    const agent: ResponsesAgent = {
      client: bound.client,
      ready: async (config) => {
        assert.deepEqual(config, {
          provider: 'openai',
          model,
          effort: specimen.effort,
          limitSeconds: specimen.limitSeconds,
        });
        return state.account;
      },
      play: async (request, given) => {
        assert.equal(given, place);
        assert.equal(request.config.model, model);
        if (review) assert.ok('reviewSchema' in request && request.reviewSchema.includes('not_checked'));
        else assert.ok(!('reviewSchema' in request) && request.brief === inputs.brief);
        return result();
      },
    };
    errors = '';
    if (backend === 'responses') {
      assert.equal(await runNativeSpecimens(proc, ports), 2);
      assert.match(errors, /NATIVE_SPECIMEN_USAGE/);
      errors = '';
    }
    const code = await runResponsesSpecimen(
      proc,
      agent,
      (file, text) => {
        assert.ok(reservations.has(file));
        assert.equal(records.get(file), text);
        assert.ok(!captured.has(file));
        captured.set(file, text);
      },
      state.cohort,
      ports,
      expectedAttempt,
    );
    assert.deepEqual(records, captured);
    if (code === 0 || code === 1) {
      // Even the last successful slot is only recorded until GitHub confirms the whole job.
      assert.equal(JSON.parse(stream.read().toString()).state, code === 0 ? 'recorded' : 'not-held');
    }
    return { code, errors };
  };
  return {
    run,
    records,
    imported,
    state,
    dispose() {
      stream.destroy();
      err.destroy();
    },
  };
}

function checkProof(
  { files, qualification }: Pick<QualifiedEvidence, 'files'> & Partial<QualifiedEvidence>,
  buildOnly = false,
) {
  const existing = heldSpecimens().sources;
  const routes = [anchor('build-anchor').route, anchor('review-anchor').route];
  return provenSpecimens(
    {
      ...existing,
      readLauncher: specimenSources().readLauncher,
      readEvidence: (file) => files.get(file) ?? existing.readEvidence(file),
    },
    buildOnly ? routes.slice(0, 1) : routes,
    'responses',
    qualification,
  );
}

Then('a new Responses dispatch records six fresh slots beside the previous six', async function () {
  const fixture = replayFixture();
  this.cleanups.push(() => fixture.dispose());
  const record = async () => {
    for (const id of ['build-anchor', 'review-anchor'] as const) {
      for (let attempt = 1; attempt <= anchor(id).specimen.threshold.replays; attempt++) {
        const result = await fixture.run(id, 'responses', attempt);
        assert.equal(result.code, 0, result.errors);
      }
    }
  };
  await record();
  const first = new Map(fixture.records);
  const old = qualificationFixture(first);
  const previous = await old.verify();
  const before = checkProof(previous);
  const refused = { message: 'ADMIT_SPECIMENS_NOT_HELD' };
  old.artifact.expired = true;
  await assert.rejects(old.verify(), refused);
  await assert.rejects(
    old.verify(async (url, init) =>
      String(url).endsWith('/artifacts/384') ? new Response(null, { status: 404 }) : old.transport(url, init),
    ),
    refused,
  );
  fixture.state.cohort.run_id++;
  await record();
  assert.equal(fixture.state.calls, 12);
  assert.equal(fixture.records.size, 12);
  for (const [file, raw] of first) assert.equal(fixture.records.get(file), raw);
  const records = new Map([...fixture.records].filter(([name]) => !first.has(name)));
  const fresh = qualificationFixture(records, undefined, fixture.state.cohort, 385);
  assert.notEqual(fresh.manifest, old.manifest);
  assert.equal(fresh.source, old.source);
  for (const [file, raw] of old.files) {
    if (file === old.source) fresh.files.set(file, raw + fresh.files.get(file)!);
    else {
      assert.equal(fresh.files.has(file), false);
      fresh.files.set(file, raw);
    }
  }
  const renewed = await fresh.verify();
  assert.deepEqual(fresh.calls, [
    'https://api.github.com/repos/cdeust/architect-os/actions/runs/193',
    'https://api.github.com/repos/cdeust/architect-os/actions/artifacts/385',
  ]);
  const after = checkProof(renewed);
  for (const [i, proof] of after.entries()) {
    assert.equal(proof.native_client_sha256, before[i]!.native_client_sha256);
    assert.notEqual(proof.oracle_sha256, before[i]!.oracle_sha256);
  }
  // An old snapshot must fail on the new selection, even with its own six files still intact.
  assert.throws(() => checkProof({ ...previous, files: renewed.files }), refused);
  for (const [file, raw] of records) {
    renewed.files.delete(file);
    assert.throws(() => checkProof(renewed), refused);
    const stale = first.get(file.replace('-193-', '-192-'));
    assert.ok(stale);
    renewed.files.set(file, stale);
    assert.throws(() => checkProof(renewed), refused);
    renewed.files.set(file, raw);
  }
  this.state['responses-proofs'] = renewed;
  this.state['responses-records'] = records;
  fresh.artifact.expired = true;
  await assert.rejects(fresh.verify(), refused);
  fresh.artifact.expired = false;
});

Then('the direct Responses replay verifies the immutable slots of both roles', async function () {
  const fixture = replayFixture();
  this.cleanups.push(() => fixture.dispose());
  for (const id of ['build-anchor', 'review-anchor'] as const) {
    const { specimen, model, bound } = anchor(id);
    for (let i = 1; i <= specimen.threshold.replays; i++) {
      const result = await fixture.run(id);
      assert.equal(result.code, 0, result.errors);
      const file =
        'native-' + id + '-' + model + '-responses-' + bound.binding_sha256 + '-192-' + i + '.json';
      const evidence = parseNativeSpecimenEvidence(JSON.parse(fixture.records.get(file)!));
      assert.deepEqual(evidence.backend === 'responses' && evidence.cohort, cohort);
      assert.equal(evidence.billing, 'api-grant');
      assert.equal(evidence.sessionId, 'resp_fixture_' + fixture.state.calls);
      assert.equal(evidence.backend, 'responses');
      assert.deepEqual(evidence.client, bound.client);
    }
    const calls = fixture.state.calls;
    assert.match((await fixture.run(id)).errors, /NATIVE_SPECIMEN_ALREADY_HELD/);
    assert.equal(fixture.state.calls, calls);
  }
  assert.equal(fixture.state.admission, anchor('build-anchor').specimen.threshold.replays);
  assert.equal(fixture.state.checker, fixture.state.admission);
  const qualified = await qualificationFixture(fixture.records).verify();
  let proofs!: ReturnType<typeof checkProof>;
  assert.doesNotThrow(() => {
    proofs = checkProof(qualified);
  });
  for (const proof of proofs) assert.equal(Object.hasOwn(proof, 'host_policy_sha256'), false);
  const client = responsesClient(specimenSources().readLauncher);
  assert.deepEqual(
    proofs.map((p) => [p.native_backend, p.native_client_sha256]),
    [
      ['responses', client.sha256],
      ['responses', client.sha256],
    ],
  );
  // The issuer compares canonical JSON on both the initial issuance and the next pass.
  assert.equal(JSON.stringify(parseSpecimens(proofs)), JSON.stringify(proofs));
  const [build, review] = proofs;
  assert.throws(() => parseSpecimens([{ ...build, native_client_sha256: undefined }]));
  assert.throws(() => parseSpecimens([{ ...build, results: [] }]));
  for (const native_client_sha256 of [undefined, 'not-a-digest', '0'.repeat(64)])
    assert.throws(() => parseSpecimens([{ ...build, native_client_sha256 }, review]));
  for (const native_backend of [undefined, ...localBackends])
    assert.throws(() => parseSpecimens([{ ...build, native_backend }]));
  this.state['responses-proofs'] = qualified;
  this.state['responses-records'] = fixture.records;
});

Then(
  'the direct Responses verifier refuses mismatched billing, usage and reused evidence',
  async function () {
    const records = stored<Map<string, string>>(this, 'responses-records');
    const [first, second] = [...records.values()].map((raw) => JSON.parse(raw));
    const file = [...records.keys()][0]!;
    const review = JSON.parse([...records.values()].at(-1)!);
    for (const sessionId of ['resp_0', 'resp_-'.padEnd(199, 'A') + '_']) {
      assert.equal(parseNativeSpecimenEvidence({ ...first, sessionId }).sessionId, sessionId);
    }
    // Rebind the manifest and source too. Refusal must still depend on the independent replay checks.
    const verified = (override: object) =>
      qualificationFixture(new Map(records).set(file, JSON.stringify({ ...first, ...override }))).verify();
    const refused = async (override: object) => {
      const repacked = await verified(override);
      assert.throws(() => checkProof(repacked), { message: 'ADMIT_SPECIMENS_NOT_HELD' });
    };
    for (const sessionId of [
      undefined,
      'thread_123',
      'resp_',
      'resp_0!',
      '0resp_0',
      'resp_'.padEnd(201, 'a'),
      second.sessionId,
      review.sessionId,
    ])
      await refused({ sessionId });
    for (const run of [review.run, second.run]) await refused({ run });
    for (const key of ['inputTokens', 'outputTokens'])
      for (const value of [undefined, null, 0, -1, 0.1, '1', false, Number.MAX_SAFE_INTEGER + 1])
        await refused({ receipts: [{ ...first.receipts[0], [key]: value }] });
    // A session has as many answers as it needs, numbered in the order the host asked for them.
    const third = { ...first.receipts[0], request: 3 };
    await refused({ receipts: [...first.receipts, third] });
    await refused({ receipts: [] });
    await refused({ receipts: [{ ...first.receipts[0], terminal: 'interrupted' }] });
    // A request that was cut and sent again does not lose the replay, when an answer comes after it.
    const lost = { ...first.receipts[0], terminal: 'interrupted', inputTokens: null, outputTokens: null };
    const whole = { ...first.receipts[0], request: 2 };
    checkProof(await verified({ receipts: [lost, whole] }));
    await refused({ receipts: [first.receipts[0], { ...lost, request: 2 }] });
    // So was an answer that failed on the side of the provider, metered or not.
    checkProof(await verified({ receipts: [{ ...lost, terminal: 'failed' }, whole] }));
    checkProof(await verified({ receipts: [{ ...first.receipts[0], terminal: 'failed' }, whole] }));
    await refused({ receipts: [{ ...lost, terminal: 'incomplete' }, whole] });
    await refused({ billing: 'subscription' });
    for (const backend of localBackends) {
      await refused({ backend });
      await refused({ billing: 'subscription', backend, sessionId: undefined });
    }
    await refused({ client: { ...first.client, sha256: '0'.repeat(64) } });
    await refused({ changed: null });
    await refused({ changed: ['other.ts'] });
    await refused({ costUsd: 0 });
    for (const changed of [
      undefined,
      { ...cohort, run_id: 193 },
      { ...cohort, run_attempt: 2 },
      { ...cohort, launcher_sha: 'b'.repeat(40) },
    ])
      await refused({ cohort: changed });
  },
);

Then('the direct Responses replay refuses a missing or changed qualification file', async function () {
  const records = stored<Map<string, string>>(this, 'responses-records');
  const good = stored<QualifiedEvidence>(this, 'responses-proofs');
  const refused = { message: 'ADMIT_SPECIMENS_NOT_HELD' };
  const fixture = () => qualificationFixture(records);
  const { manifest, source } = fixture();
  assert.throws(() => checkProof(good, true), refused);
  assert.throws(() => checkProof({ files: good.files }), refused);
  const { specimen, inputs, sources, route } = anchor('build-anchor');
  const local = { ...sources, readEvidence: (file: string) => good.files.get(file) };
  assert.throws(() => verifyNativeSpecimen(specimen, inputs, local, route, 'responses'), refused);
  // Without a verified selection there is no Responses filename to look up, even on a miss.
  const guarded = { ...sources, readEvidence: () => assert.fail('read before selecting a dispatch') };
  assert.throws(() => verifyNativeSpecimen(specimen, inputs, guarded, route, 'responses'), refused);
  // A Responses record in the slot of a local backend is refused by name, with no dispatch selected.
  const misplaced = { ...sources, readEvidence: () => [...records.values()][0] };
  for (const backend of localBackends) {
    const bound = nativeSpecimenBinding(specimen, inputs, sources.readLauncher, route.model, backend);
    const slot = { ...route, prompt_sha256: bound.prompt_sha256 };
    for (const seen of [undefined, { runs: new Set<string>(), sessions: new Set<string | undefined>() }])
      assert.throws(() => verifyNativeSpecimen(specimen, inputs, misplaced, slot, backend, seen), refused);
  }
  for (const name of good.files.keys()) {
    const changed = fixture();
    changed.files.delete(name);
    if (name === manifest || name === source) {
      await assert.rejects(changed.verify(), refused);
      assert.deepEqual(changed.calls, []);
    }
    assert.throws(() => checkProof({ ...good, files: changed.files }), refused);
    changed.files.set(name, good.files.get(name) + ' ');
    assert.throws(() => checkProof({ ...good, files: changed.files }), refused);
  }
});

Then(
  'the direct Responses replay refuses each unserved or failed slot before another invocation',
  async function () {
    const fixture = replayFixture();
    this.cleanups.push(() => fixture.dispose());
    const { run, state } = fixture;
    const id = 'build-anchor';
    for (const backend of localBackends)
      assert.match((await run(id, backend)).errors, /NATIVE_SPECIMEN_USAGE/);
    assert.match((await run(id, 'responses', 2)).errors, /NATIVE_SPECIMEN_ATTEMPT_MISMATCH/);
    assert.equal(state.admission, 0);
    state.missing = true;
    assert.match((await run(id)).errors, /SPECIMEN_ADMISSION_REQUIRED/);
    state.missing = false;
    state.account = false;
    assert.match((await run(id)).errors, /NATIVE_SPECIMEN_ACCOUNT_UNAVAILABLE/);
    assert.equal(state.calls, 0);
    state.account = true;
    assert.equal((await run(id, 'responses', 1)).code, 0);
    state.cohort.run_id++;
    assert.match((await run(id, 'responses', 2)).errors, /NATIVE_SPECIMEN_ATTEMPT_MISMATCH/);
    assert.equal(state.calls, 1);
    const [file, raw] = [...fixture.records][0]!;
    const foreign = file.replace('-192-', '-193-');
    assert.notEqual(foreign, file);
    fixture.imported.set(foreign, raw);
    const mixed = await run(id, 'responses', 2);
    assert.equal(mixed.code, 2);
    assert.equal(state.calls, 1);
    state.cohort.launcher_sha = 'b'.repeat(40);
    state.cohort.run_id--;
    assert.equal((await run(id, 'responses', 2)).code, 2);
    assert.equal(state.calls, 1);
    state.cohort.launcher_sha = cohort.launcher_sha;
    state.ignoreRun = true;
    assert.match((await run(id)).errors, /NATIVE_SPECIMEN_DUPLICATE_RUN/);
    assert.equal(state.calls, 1);
    state.ignoreRun = false;
    state.rejectCheck = true;
    assert.equal((await run(id)).code, 1);
    assert.equal(fixture.records.size, 2);
    assert.equal((await run(id)).code, 2);
    assert.equal(state.calls, 2);
  },
);
