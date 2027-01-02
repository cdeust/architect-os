import type { CodexModel } from '../../src/step-file.js';
import { codexModels } from '@architect-os/contracts';
import { provenSpecimens } from '../../src/specimen-provenance.js';
import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { parseTool } from '../../src/tool.js';
import { parseStepFile } from '../../src/step-file.js';
import { preflightStepPolicy, productionAdmissionHost } from '../../src/step-admission-issuer.js';
import { heldSpecimens } from './specimen-fixture.js';
import { sha256 } from '../../src/step-record.js';
import { bindingOf, specimenCase, specimenSources, specimensFileSchema } from '../../src/specimen-tool.js';
import {
  nativeSpecimenBinding,
  nativeSpecimenFile,
  parseNativeSpecimenEvidence,
  verifyNativeSpecimen,
  type NativeSpecimenEvidence,
} from '../../src/native-specimen-evidence.js';
import { nextNativeSpecimenAttempt } from '../../src/native-specimen-slots.js';
import type { PromptRoute } from '../../src/step-admission.js';

const [ASTRA, SOL] = codexModels;
const hostContext = { launcher_commit: 'a'.repeat(40), host_policy_sha256: 'b'.repeat(64) };
const approvedPair = { ...hostContext, build: ASTRA, review: SOL } as const;
const witnessed = () => true;
type Engine = 'docker';
function nativeSeries(kind: string, source = specimenSources(), backend: Engine = 'docker') {
  const review = kind.includes('review') || kind === 'duplicate session';
  const specimen = specimensFileSchema()
    .parse(JSON.parse(source.readSpecimens()))
    .specimens.find((s) => s.id === (review ? 'review-anchor' : 'build-anchor'))!;
  const model = review ? SOL : ASTRA;
  const inputs = {
    brief: source.readInput(specimen.brief),
    patch: specimen.patch ? source.readInput(specimen.patch) : undefined,
  };
  const bound = nativeSpecimenBinding(specimen, inputs, source.readLauncher, model, backend);
  const tool = parseTool(JSON.parse(source.readLauncher(specimen.tool)));
  const route: PromptRoute = {
    role: review ? 'review:acceptance' : 'build',
    provider: kind === 'other provider' ? 'anthropic' : 'openai',
    model,
    tool: kind === 'wrong tool' ? 'review.json' : specimen.tool,
    prompt_sha256:
      kind === 'wrong prompt' ? '0'.repeat(64) : sha256(source.readLauncher(tool.launcherPromptFile)),
    ...(kind === 'dimension absent' ? { rubric_sha256: '0'.repeat(64) } : {}),
  };
  const report = JSON.stringify({
    verdict: kind === 'wrong review verdict' ? 'accept' : 'request_changes',
    findings: [
      {
        file: 'packages/sandbox/src/read-cited.ts',
        line: 6,
        quote: 'first',
        reason: 'first defect',
        level: 'rule',
      },
      {
        file: 'packages/sandbox/src/read-cited.ts',
        line: 7,
        quote: 'second',
        reason: 'second defect',
        level: 'rule',
      },
    ],
    criteria: [{ id: 'AC-1', status: 'unmet', evidence: [], reason: 'not met' }],
    claims: [],
    not_checked: [],
  });
  const files = new Map<string, string>();
  const slots = new Set<string>();
  for (let i = 1; i <= specimen.threshold.replays; i++) {
    const scope = sha256(JSON.stringify([bound.binding_sha256, approvedPair.host_policy_sha256]));
    slots.add(`native-${specimen.id}-${model}-${backend}-${scope}-${i}.json`);
    const row: NativeSpecimenEvidence = {
      version: 1,
      provider: 'openai',
      billing: 'subscription',
      backend,
      host: { ...hostContext },
      model,
      specimen: specimen.id,
      binding_sha256: bound.binding_sha256,
      attempt: i,
      run: 'r' + String(i).padStart(6, '0'),
      client: bound.client,
      ...(review ? { sessionId: 'fixture-' + i } : {}),
      completed: true,
      exitCode: 0,
      stopped: false,
      receipts: [{ model, request: 1, terminal: 'completed', inputTokens: 2, outputTokens: 3 }],
      report: review ? report : 'complete',
      durationSeconds: 1,
      costUsd: null,
      sources: review ? {} : { 'packages/sandbox/src/clamp.ts': 'export function clamp() {}' },
      commands: review ? {} : { C1: { exitCode: 0, stopped: false } },
      changed: review ? null : ['packages/sandbox/src/clamp.ts'],
    };
    if (i === 2) {
      if (kind === 'missing slot') continue;
      if (kind === 'wrong specimen') row.specimen = 'other';
      if (kind === 'wrong ordinal') row.attempt = 1;
      if (kind === 'wrong version') row.client = { ...row.client, version: 'unknown' };
      if (kind === 'nonzero exit') row.exitCode = 1;
      if (kind === 'stopped') row.stopped = true;
      if (kind === 'unfinished') row.completed = false;
      if (kind === 'no receipts') row.receipts = [];
      if (kind === 'bad second receipt')
        row.receipts.push({ ...row.receipts[0]!, request: 2, terminal: 'failed' });
      if (kind === 'valid build') row.receipts.push({ ...row.receipts[0]!, request: 2 });
      if (kind === 'build session') row.sessionId = 'unexpected';
      if (kind === 'untracked changes') row.changed = null;
      if (kind === 'review omits session') delete row.sessionId;
      if (kind === 'review runs command') row.commands.C1 = { exitCode: 0, stopped: false };
      if (kind === 'review bad report') row.report = '{';
      if (kind === 'duplicate run') row.run = 'r000001';
      if (kind === 'duplicate session') row.sessionId = 'fixture-1';
      if (kind === 'wrong model') row.model = SOL;
      if (kind === 'wrong backend') Reflect.set(row, 'backend', 'responses');
      if (kind === 'wrong client') row.client = { ...row.client, sha256: '0'.repeat(64) };
      if (kind === 'wrong binding') row.binding_sha256 = '0'.repeat(64);
      if (kind === 'wrong receipt model') row.receipts[0]!.model = SOL;
      if (kind === 'receipt interrupted') row.receipts[0]!.terminal = 'interrupted';
      if (kind === 'receipt cut, resent')
        row.receipts = [
          { ...row.receipts[0]!, terminal: 'interrupted', inputTokens: null, outputTokens: null },
          { ...row.receipts[0]!, request: 2 },
        ];
      if (kind === 'receipt sequence') row.receipts[0]!.request = 2;
      if (kind === 'second sequence') row.receipts.push({ ...row.receipts[0]!, request: 3 });
      if (kind === 'unknown input usage')
        row.receipts.push({ ...row.receipts[0]!, request: 2, inputTokens: null });
      if (kind === 'unknown output usage') row.receipts[0]!.outputTokens = null;
      if (kind === 'missing context') Reflect.deleteProperty(row, 'host');
      if (kind === 'changed launcher') row.host.launcher_commit = 'c'.repeat(40);
      if (kind === 'changed host limits') row.host.host_policy_sha256 = 'd'.repeat(64);
      if (kind === 'tool failed') row.commands.C1 = { exitCode: 2, stopped: false };
      if (kind === 'missing file') row.sources = {};
      if (kind === 'additional change') row.changed!.push('other.ts');
      if (kind === 'review writes') row.changed = [];
      if (kind === 'unsafe credential') row.report = ['sk', 'ant', 'api03', 'A'.repeat(20)].join('-');
      if (kind === 'valid review') {
        for (const terminal of ['failed', 'incomplete'] as const) {
          const attempt: NativeSpecimenEvidence = { ...row, receipts: [{ ...row.receipts[0]!, terminal }] };
          assert.deepEqual(parseNativeSpecimenEvidence(attempt), attempt);
        }
        for (const key of ['binding_sha256', 'run', 'sessionId'] as const) {
          for (const value of ['!' + row[key], row[key] + '!'])
            assert.throws(() => parseNativeSpecimenEvidence({ ...row, [key]: value }), {
              name: 'ZodError',
            });
        }
      }
    }
    files.set(
      nativeSpecimenFile(
        specimen.id,
        model,
        backend,
        bound.binding_sha256,
        i,
        undefined,
        approvedPair.host_policy_sha256,
      ),
      kind === 'malformed evidence' && i === 2 ? '{' : JSON.stringify(row),
    );
  }
  const fixture = {
    ...source,
    approvedPair,
    readEvidence: (file: string) =>
      file.startsWith('native-') ? files.get(file) : source.readEvidence(file),
  };
  return { fixture, source, files, slots, review, specimen, inputs, route, model, bound };
}

Then('Docker refuses mixed qualification contexts and shared executions across native roles', () => {
  const build = nativeSeries('valid build');
  const review = nativeSeries('valid review');
  const routes = [build.route, review.route, { ...review.route, role: 'review:quality' }];
  const series = new Map([...build.files, ...review.files]);
  const sources = {
    ...build.fixture,
    readEvidence: (file: string) => series.get(file) ?? build.fixture.readEvidence(file),
  };
  const admit = () => provenSpecimens(sources, routes, 'docker', undefined, witnessed);
  const refused = { message: 'ADMIT_SPECIMENS_NOT_HELD' };
  // A Docker observation names the host that made it.
  const first = JSON.parse([...build.files.values()][0]!);
  const { host, ...legacy } = first;
  assert.deepEqual(parseNativeSpecimenEvidence(first), first);
  assert.throws(() => parseNativeSpecimenEvidence(legacy), { name: 'ZodError' });
  assert.throws(() => parseNativeSpecimenEvidence({ ...first, backend: 'unregistered' }), {
    name: 'ZodError',
  });
  for (const field of ['launcher_commit', 'host_policy_sha256']) {
    for (const value of ['!' + host[field], host[field] + '!']) {
      assert.throws(() => parseNativeSpecimenEvidence({ ...first, host: { ...host, [field]: value } }), {
        name: 'ZodError',
      });
    }
  }
  const changed = nativeSpecimenBinding(
    build.specimen,
    build.inputs,
    (file) => build.source.readLauncher(file) + (file === 'src/openai-step.ts' ? ' changed' : ''),
    build.model,
    'docker',
  );
  assert.notEqual(changed.binding_sha256, build.bound.binding_sha256);
  // Both independent fixtures by themselves use r000001 to r000003.
  assert.throws(admit, refused);
  for (const [file, text] of review.files) {
    const record = JSON.parse(text);
    record.run = 'r10000' + record.attempt;
    series.set(file, JSON.stringify(record));
  }
  assert.doesNotThrow(admit);
  // Even an identical file copied under a new decision's filename cannot migrate its witness.
  const shifted = { ...approvedPair, host_policy_sha256: 'd'.repeat(64) };
  const migrated = new Map<string, string>();
  for (const [file, text] of series) {
    const r = JSON.parse(text);
    migrated.set(
      nativeSpecimenFile(
        r.specimen,
        r.model,
        'docker',
        r.binding_sha256,
        r.attempt,
        undefined,
        shifted.host_policy_sha256,
      ),
      text,
    );
    assert.ok(!migrated.has(file));
  }
  assert.throws(
    () =>
      provenSpecimens(
        {
          ...sources,
          approvedPair: shifted,
          readEvidence: (file) => migrated.get(file) ?? sources.readEvidence(file),
        },
        routes,
        'docker',
        undefined,
        witnessed,
      ),
    refused,
  );
  for (const pair of [
    undefined,
    { ...approvedPair, build: approvedPair.review },
    { ...approvedPair, review: approvedPair.build },
    { ...approvedPair, launcher_commit: '5'.repeat(40) },
    { ...approvedPair, host_policy_sha256: '6'.repeat(64) },
  ]) {
    assert.throws(
      () => provenSpecimens({ ...sources, approvedPair: pair }, routes, 'docker', undefined, witnessed),
      refused,
    );
  }
  assert.throws(() =>
    nativeSpecimenFile('build-anchor', approvedPair.build, 'docker', build.bound.binding_sha256, 1),
  );
  assert.deepEqual(
    admit().map((p) => p.role),
    routes.map((r) => r.role),
  );
  assert.throws(() => provenSpecimens(sources, routes, 'docker'), refused);
  assert.throws(() => provenSpecimens(sources, routes, 'docker', undefined, () => false), refused);
  for (const change of [{ launcher_commit: 'c'.repeat(40) }, { host_policy_sha256: 'd'.repeat(64) }]) {
    const original = new Map(series);
    for (const file of review.files.keys()) {
      const record = JSON.parse(series.get(file)!);
      record.host = { ...hostContext, ...change };
      series.set(file, JSON.stringify(record));
    }
    assert.throws(admit, refused);
    for (const [file, text] of original) series.set(file, text);
  }
});

Then(
  'the native specimen evidence fixture {string} is judged by the original host oracle',
  (kind: string) => {
    judged(kind, 'docker');
  },
);

function judged(kind: string, engine: Engine) {
  const { fixture, source, files, slots, review, specimen, inputs, route, model, bound } = nativeSeries(
    kind,
    undefined,
    engine,
  );
  const next = () =>
    nextNativeSpecimenAttempt(
      specimen,
      inputs,
      {
        ...fixture,
        readEvidence(file) {
          assert.ok(slots.has(file), 'only inspect the fixed slots of this binding');
          return fixture.readEvidence(file);
        },
      },
      route,
      engine,
      undefined,
      hostContext,
    );
  const refused = { message: 'ADMIT_SPECIMENS_NOT_HELD' };
  if (kind.startsWith('valid')) {
    assert.doesNotThrow(() => verifyNativeSpecimen(specimen, inputs, fixture, route, engine));
    const proof = verifyNativeSpecimen(specimen, inputs, fixture, route, engine);
    // Tracking distinct sessions does not add GitHub provenance to a subscription proof.
    const seen = { runs: new Set<string>(), sessions: new Set<string | undefined>() };
    assert.deepEqual(verifyNativeSpecimen(specimen, inputs, fixture, route, engine, seen), proof);
    assert.equal(seen.runs.size, specimen.threshold.replays);
    const kase = specimenCase(specimen, inputs);
    assert.deepEqual(proof, {
      role: route.role,
      model: { provider: 'openai', model },
      native_backend: engine,
      host_policy_sha256: hostContext.host_policy_sha256,
      prompt_sha256: route.prompt_sha256,
      oracle_sha256: sha256(
        JSON.stringify({
          binding: bound.binding_sha256,
          evidence: [...files.values()].map((text) => sha256(text)),
          approval: approvedPair.host_policy_sha256,
        }),
      ),
      cases_sha256: sha256(JSON.stringify([kase])),
      results: [{ ...kase, observed: kase.expected }],
    });
    const admit = () => provenSpecimens(fixture, [route], engine, undefined, witnessed);
    assert.doesNotThrow(admit);
    const admitted = admit();
    assert.deepEqual(admitted, [{ ...proof, oracle_sha256: sha256(JSON.stringify([proof.oracle_sha256])) }]);
    if (review) {
      // Existing subscription proof files are keyed by tool and model, shared by named reviews.
      const second = { ...route, role: 'review:quality' };
      assert.deepEqual(provenSpecimens(fixture, [route, second], engine, undefined, witnessed), [
        ...admitted,
        { ...admitted[0], role: second.role },
      ]);
    }
    assert.throws(next, { message: 'NATIVE_SPECIMEN_ALREADY_HELD' });
    assert.throws(() => provenSpecimens(fixture, [route]), refused);
    assert.throws(() => provenSpecimens(fixture, [route], 'responses', undefined, witnessed), refused);
    assert.throws(() => provenSpecimens(fixture, [{ ...route, tool: 'absent.json' }], engine), refused);
    const manifest = JSON.parse(source.readSpecimens());
    manifest.specimens.push({ ...specimen, id: 'retired-case', retired: 'journal §223: old case' });
    const withRetired = { ...fixture, readSpecimens: () => JSON.stringify(manifest) };
    assert.deepEqual(provenSpecimens(withRetired, [route], engine, undefined, witnessed), admitted);
    if (!review) {
      const legacy = heldSpecimens().sources;
      const host = {
        ...productionAdmissionHost(),
        specimensCommitted: () => true,
        specimens: () => ({
          ...legacy,
          readEvidence: (file: string) => files.get(file) ?? legacy.readEvidence(file),
        }),
        nativeBackend: () => engine,
        replayApproval: () => approvedPair,
        replayWitness: witnessed,
      };
      const step = parseStepFile({
        build: { provider: 'openai', model, effort: 'high', limitSeconds: 90 },
        reviews: [{ name: 'quality', model: 'claude-opus-5-6', effort: 'high', limitSeconds: 90 }],
      });
      preflightStepPolicy(step, host);
      let privateReads = 0;
      assert.throws(
        () =>
          preflightStepPolicy(step, {
            ...host,
            nativeBackend: () => 'responses',
            replayApproval: () => {
              privateReads++;
              return approvedPair;
            },
          }),
        refused,
      );
      assert.equal(privateReads, 0);
      assert.throws(() => preflightStepPolicy(step, { ...host, replayApproval: undefined }), refused);
      assert.throws(() => preflightStepPolicy(step, { ...host, replayWitness: () => false }), refused);
      assert.throws(() => preflightStepPolicy(step, { ...host, nativeBackend: undefined }), refused);
      // A host without native support still distinguishes unreadable evidence from a missing proof.
      assert.throws(
        () =>
          preflightStepPolicy(step, {
            ...host,
            nativeBackend: undefined,
            specimens: () => ({ ...legacy, readSpecimens: () => '{' }),
          }),
        { message: 'ADMIT_SPECIMENS_REFUSED' },
      );
      assert.throws(
        () =>
          preflightStepPolicy(step, {
            ...host,
            nativeBackend: () => {
              throw Error('private backend unreadable');
            },
            specimens: () => ({
              ...legacy,
              readSpecimens: () => assert.fail('read after backend refusal'),
            }),
          }),
        refused,
      );
    }
  } else {
    assert.throws(() => verifyNativeSpecimen(specimen, inputs, fixture, route, engine), refused);
    if (kind === 'missing slot') assert.throws(next, { message: 'NATIVE_SPECIMEN_SLOT_GAP' });
    if (kind === 'dimension absent') assert.throws(() => provenSpecimens(fixture, [route], engine), refused);
  }
}

// Independent expectations shared by the subscription and direct qualification cases.
export const localBackends = ['docker'] as const;

Then('a native specimen binds every host and guest asset to the subscription client', () => {
  const source = specimenSources();
  const manifest = specimensFileSchema().parse(JSON.parse(source.readSpecimens()));
  const specimen = manifest.specimens.find((s) => s.id === 'build-anchor')!;
  const inputs = { brief: source.readInput(specimen.brief), patch: undefined };
  const model = ASTRA;
  const unavailable = { message: 'NATIVE_SPECIMEN_UNAVAILABLE' };
  const scout = manifest.specimens.find((s) => s.id === 'scout-anchor')!;
  assert.throws(
    () => nativeSpecimenBinding(scout, inputs, source.readLauncher, model, 'docker'),
    unavailable,
  );
  assert.throws(
    () =>
      nativeSpecimenBinding(
        { ...specimen, retired: 'journal §223: old case' },
        inputs,
        source.readLauncher,
        model,
        'docker',
      ),
    unavailable,
  );
  assert.throws(
    () => nativeSpecimenBinding(specimen, inputs, source.readLauncher, model, 'other' as 'docker'),
    {
      name: 'ZodError',
    },
  );
  for (const backend of localBackends) {
    const bound = nativeSpecimenBinding(specimen, inputs, source.readLauncher, model, backend);
    const files = [
      'docker/isolation.json',
      'docker/app-server.py',
      'docker/codex-guest.py',
      'docker/install-kit.py',
      'docker/delta.py',
      'docker/arm64.json',
      'docker/arm64.dockerfile',
      'docker/portable.py',
      'src/docker-contract.ts',
      'src/docker-runtime.ts',
      'src/docker-worktree.ts',
      'src/docker-context.ts',
      'src/step-change.ts',
      'src/change-check.ts',
      'scenario-suites.json',
      'src/committed-tree.ts',
      'src/tree-fingerprint.ts',
      'src/git-closed.ts',
      'git-closed.json',
      'src/local-docker.ts',
      'src/docker-portable.ts',
      'src/native-specimens.ts',
      'src/native-specimen-evidence.ts',
      'src/native-specimen-slots.ts',
      'src/specimen-tool.ts',
      'src/openai-builder.ts',
      'src/frames.ts',
      'src/openai-step.ts',
      'src/host-settings.ts',
      'src/codex-client.ts',
      'src/openai-account.ts',
      'src/openai-keychain.ts',
      'src/host-lock.ts',
      'src/operator-end.ts',
      'src/own-group.ts',
      'src/replay-ledger.ts',
      'src/private-publication.ts',
      'src/responses-proxy.ts',
      'src/model-call.ts',
      'src/responses-http.ts',
      'src/review-verdict.ts',
      'src/step-tool.ts',
      'src/proved-decisions.ts',
      'repository/rattle/tables/planning_route.tsv',
    ];
    const assets = files.map((file) => {
      const text = source.readLauncher(file.replace(/^repository\//, '../../'));
      assert.equal(bound.launcher[file], text, file);
      return [file, sha256(text)];
    });
    const pin = JSON.stringify({
      provider: 'openai',
      billing: 'subscription',
      backend,
      client: bound.client,
      assets,
    });
    const binding = bindingOf(specimen, inputs, bound.launcher, pin);
    const expected = { provider: 'openai', backend, model, case: specimenCase(specimen, inputs), binding };
    assert.equal(bound.binding_sha256, sha256(JSON.stringify(expected)));
  }
});

import {
  digestFiles,
  freezeStepLauncher,
  requireSpecimenAdmission,
  type NativeSpecimenRoute,
} from '../../src/step-admission.js';
Then('a native build specimen receipt refuses substitution {string}', (kind: string) => {
  const source = specimenSources();
  const specimen = specimensFileSchema()
    .parse(JSON.parse(source.readSpecimens()))
    .specimens.find((s) => s.id === 'build-anchor')!;
  const inputs = { brief: source.readInput(specimen.brief), patch: undefined };
  const native: NativeSpecimenRoute = {
    provider: 'openai',
    model: ASTRA,
    backend: 'docker',
  };
  const bound = nativeSpecimenBinding(specimen, inputs, source.readLauncher, native.model, native.backend);
  const payload = {
    specimen: specimen.id,
    base: specimen.base,
    brief_sha256: sha256(inputs.brief),
    patch_sha256: null,
    launcher_sha256: sha256(JSON.stringify(digestFiles(bound.launcher))),
    ...(kind === 'legacy' ? {} : { native }),
  };
  const receipt = { version: 1, kind: 'specimen', payload, approved_sha256: sha256(JSON.stringify(payload)) };
  const subject = {
    specimen: specimen.id,
    base: specimen.base,
    ...inputs,
    launcher: { ...bound.launcher },
    native: { ...native },
  };
  if (kind === 'other model') subject.native.model = SOL;
  if (kind === 'other backend') Reflect.set(subject.native, 'backend', 'responses');
  if (kind === 'missing route') Reflect.deleteProperty(subject, 'native');
  if (kind === 'other provider') Object.assign(subject.native, { provider: 'anthropic' });
  if (kind === 'replaced asset') subject.launcher['docker/app-server.py'] += '\n';
  if (kind === 'exact') assert.equal(requireSpecimenAdmission(receipt, subject), receipt.approved_sha256);
  else
    assert.throws(() => requireSpecimenAdmission(receipt, subject), {
      message: 'SPECIMEN_ADMISSION_MISMATCH',
    });
});

import { createHash } from 'node:crypto';
import {
  existsSync,
  statSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { PassThrough } from 'node:stream';
import { measureSession } from '../../src/measure.js';
import { specimenDependencies, type SpecimenProcess } from '../../src/specimen-tool.js';
import {
  nativeSpecimenPorts,
  runNativeSpecimens,
  type NativeSpecimenPorts,
} from '../../src/native-specimens.js';
import { commitAllInFixture, gitInFixture } from '../git-fixture.js';
import { buildOpenAIStep, inspectReplayHost } from '../../src/openai-step.js';
import { PKG } from '../../src/code-tool.js';
Then('native replay reads exact committed files and consumes each private reservation once', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'native-replay-host-')));
  const { launcher, reserve, reserved } = nativeSpecimenPorts();
  try {
    gitInFixture(root, ['init', '-q']);
    mkdirSync(join(root, 'policy'));
    const text = '{"enabled":true}\n';
    writeFileSync(join(root, 'policy', 'tool.json'), text);
    symlinkSync('policy/tool.json', join(root, 'alias'));
    commitAllInFixture(root, 'host policy');
    assert.equal(
      launcher('policy/tool.json', () => text, root),
      text,
    );
    const drift = { message: 'NATIVE_SPECIMEN_LAUNCHER_DRIFT' };
    assert.throws(() => launcher('policy/tool.json', () => text.trim(), root), drift);
    assert.throws(() => launcher('policy/unknown', () => text, root), drift);
    assert.throws(() => launcher('policy', () => text, root), drift);
    assert.throws(() => launcher('alias', () => 'policy/tool.json', root), drift);
    mkdirSync(join(root, 'state'), { mode: 0o700 });
    const slot = 'native-slot.json';
    const path = join(root, 'state', 'openai', 'native-specimen-reservations', slot);
    const subject = { run: 'r000001', attempt: 1, subject: sha256(text) };
    assert.equal(reserved(root, slot), false);
    reserve(root, slot, subject);
    assert.equal(reserved(root, slot), true);
    assert.equal(reserved(root, 'other.json'), false);
    symlinkSync('absent', join(dirname(path), 'broken.json'));
    assert.equal(reserved(root, 'broken.json'), true);
    assert.throws(() => reserve(root, slot, { ...subject, run: 'r000002' }), { code: 'EEXIST' });
    assert.equal(readFileSync(path, 'utf8'), JSON.stringify(subject) + '\n');
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

Then(
  'the native replay command fixture {string} keeps subscription evidence and refusal boundaries',
  async (kind: string) => {
    const backend = 'docker',
      review = kind.startsWith('review'),
      model: CodexModel = review ? SOL : ASTRA,
      id = review ? 'review-anchor' : 'build-anchor';
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'native-specimen-replay-'))),
      original = specimenSources(),
      records = new Map<string, string>(),
      reservations = new Set<string>();
    const archive = 'offline client fixture';
    const policy =
      backend +
      (process.platform === 'darwin' && process.arch === 'arm64' ? '/arm64.json' : '/isolation.json');
    const pin = JSON.parse(original.readLauncher(policy));
    pin.archiveSha512 = createHash('sha512').update(archive).digest('base64');
    const manifestData = JSON.parse(original.readSpecimens());
    const selected = manifestData.specimens.find((s: { id: string }) => s.id === id);
    if (kind === 'max effort') selected.effort = 'max';
    if (kind === 'retired peer ignored held') {
      const peer = manifestData.specimens.find((s: { id: string }) => s.id === 'review-anchor');
      manifestData.specimens.push({ ...peer, id: 'old-review', retired: 'journal §223: old case' });
    }
    if (kind === 'retired') selected.retired = 'journal §223: old case';
    if (kind === 'no active peer')
      manifestData.specimens.find((s: { id: string }) => s.id === 'review-anchor').retired =
        'journal §223: old case';
    if (kind === 'no commands held') delete selected.expected.commands;
    if (kind === 'review checks held')
      selected.checks = [{ name: 'lint', command: ['node', 'lint.mjs'], limitSeconds: 30 }];
    const errors: Record<string, unknown> = {
      'unsafe prefix': Error('fixture-access OPENAI_REFUSED'),
      'unsafe suffix': Error('OPENAI_REFUSED fixture-access'),
      'non error': { message: 'OPENAI_REFUSED' },
    };
    let reads = 0;
    const source = {
      ...original,
      readSpecimens: () => JSON.stringify(manifestData),
      readInput: (file: string) => {
        reads++;
        return original.readInput(file);
      },
      readLauncher: (file: string) => (file === policy ? JSON.stringify(pin) : original.readLauncher(file)),
    };
    const roots: string[] = [],
      frozen: string[] = [];
    let invocations = 0,
      ready = 0,
      admissions = 0,
      workspaces = 0,
      disposed = 0,
      runs = 0;
    const stream = new PassThrough();
    let stdout = '';
    stream.on('data', (b) => (stdout += String(b)));
    const err = new PassThrough();
    let stderr = '';
    err.on('data', (b) => (stderr += String(b)));
    const proc: SpecimenProcess = {
      ...process,
      env: { ARCHITECT_OS_RUNTIME_ROOT: base },
      argv: ['node', 'native-specimens', 'replay', id, model, backend],
      execPath: process.execPath,
      cwd: () => base,
      stdin: new PassThrough(),
      stdout: stream,
      stderr: err,
    };
    const manifest = specimensFileSchema().parse(JSON.parse(source.readSpecimens()));
    const spec = manifest.specimens.find((s) => s.id === id)!;
    const inputs = {
      brief: original.readInput(spec.brief),
      patch: spec.patch ? original.readInput(spec.patch) : undefined,
    };
    const bound = nativeSpecimenBinding(
      { ...spec, retired: undefined },
      inputs,
      source.readLauncher,
      model,
      backend,
    );
    const verdict = {
      verdict: 'request_changes',
      findings: [
        {
          file: 'packages/sandbox/src/read-cited.ts',
          line: 6,
          quote: 'first',
          reason: 'first defect',
          level: 'rule',
        },
        {
          file: 'packages/sandbox/src/read-cited.ts',
          line: 7,
          quote: 'second',
          reason: 'second defect',
          level: 'rule',
        },
      ],
      criteria: [{ id: 'AC-1', status: 'unmet', evidence: [], reason: 'not met' }],
      not_checked: [],
      claims: [],
    };
    const result = () => ({
      provider: 'openai' as const,
      backend: 'docker' as const,
      exitCode: kind === 'interrupted slot' ? 1 : 0,
      stopped: kind === 'interrupted slot',
      client: bound.client,
      receipts:
        kind === 'empty session'
          ? []
          : [
              {
                model,
                request: 1,
                terminal: kind === 'interrupted slot' ? ('interrupted' as const) : ('completed' as const),
                inputTokens: 2,
                outputTokens: 3,
              },
            ],
      measure: {
        ...measureSession(''),
        completed: kind !== 'interrupted slot',
        report: review ? JSON.stringify(verdict) : 'not for publication',
        structuredOutput: review ? verdict : undefined,
        durationSeconds: 1,
      },
    });
    let hostProbes = 0,
      catalogueProbes = 0;
    let activeContext = hostContext;
    const witnesses = new Map<string, string>();
    const hasPeer = [
      'review after build held',
      'after review held',
      'review old launcher',
      'review other budget',
      'peer duplicate run',
      'review peer gap',
      'peer interrupted',
      'review lost peer witness',
      'previous duplicate run',
    ].includes(kind);
    if (hasPeer) {
      if (kind === 'previous duplicate run') {
        const [file, text] = nativeSeries('valid build', source, backend).files.entries().next().value!;
        const prior = JSON.stringify({ ...JSON.parse(text), run: 'r100001' });
        records.set(file, prior);
        witnesses.set(file, prior);
      }
      const peer = nativeSeries(review ? 'valid build' : 'valid review', source, backend);
      for (const [file, text] of peer.files) {
        const row = JSON.parse(text);
        if (kind === 'review peer gap' && row.attempt === 2) continue;
        if (kind !== 'peer duplicate run') row.run = 'r10000' + row.attempt;
        if (kind === 'review old launcher') row.host.launcher_commit = 'c'.repeat(40);
        if (kind === 'review other budget') row.host.host_policy_sha256 = 'f'.repeat(64);
        if (kind === 'peer interrupted' && row.attempt === 3) row.receipts[0].terminal = 'interrupted';
        records.set(file, JSON.stringify(row));
        if (kind !== 'review lost peer witness') witnesses.set(file, JSON.stringify(row));
      }
    }
    if (kind === 'stale current role') {
      const [slot, text] = nativeSeries('valid build', source, backend).files.entries().next().value!;
      const row = JSON.parse(text);
      row.host.launcher_commit = 'c'.repeat(40);
      records.set(slot, JSON.stringify(row));
      witnesses.set(slot, JSON.stringify(row));
    }
    const priorRecords = records.size;
    let alone = false;
    // What a second command of the same pair does on this host while the first one waits for the catalogue.
    const elsewhere = new Set<string>();
    const record = (series: string, run?: string) => {
      const [file, text] = nativeSeries(series, source, backend).files.entries().next().value!;
      const row = JSON.stringify({ ...JSON.parse(text), ...(run && { run }) });
      records.set(file, row);
      witnesses.set(file, row);
    };
    const reserveElsewhere = (series: string) => {
      elsewhere.add(nativeSeries(series, source, backend).files.keys().next().value!);
    };
    const meanwhile: Record<string, { act: () => void; refusal: string }> = {
      'peer reserved meanwhile': {
        act: () => reserveElsewhere('valid review'),
        refusal: 'NATIVE_SPECIMEN_RESERVED',
      },
      'review peer reserved meanwhile': {
        act: () => reserveElsewhere('valid build'),
        refusal: 'NATIVE_SPECIMEN_RESERVED',
      },
      'same slot reserved meanwhile': {
        act: () => reserveElsewhere('valid build'),
        refusal: 'NATIVE_SPECIMEN_RESERVED',
      },
      'same slot recorded meanwhile': {
        act: () => record('valid build', 'r100001'),
        refusal: 'NATIVE_SPECIMEN_ATTEMPT_MISMATCH',
      },
      'same run recorded meanwhile': {
        act: () => record('valid build', 'r000001'),
        refusal: 'NATIVE_SPECIMEN_DUPLICATE_RUN',
      },
      'peer run recorded meanwhile': {
        act: () => record('valid review', 'r000001'),
        refusal: 'NATIVE_SPECIMEN_DUPLICATE_RUN',
      },
    };
    const ports: NativeSpecimenPorts = {
      place: () => assert.fail('direct route'),
      whileReplaysHold: async (runtime, operation) => {
        assert.equal(runtime, base);
        alone = true;
        try {
          return await operation();
        } finally {
          alone = false;
        }
      },
      approveReplayPair: async () => assert.fail('automatic approval'),
      replayApproval: (runtime) => {
        assert.equal(runtime, base);
        if (kind === 'approval missing') throw Error('NATIVE_SPECIMEN_APPROVAL_REQUIRED');
        if (kind === 'approval stale') return { ...approvedPair, launcher_commit: 'c'.repeat(40) };
        if (kind === 'approval policy changed')
          return { ...approvedPair, host_policy_sha256: 'd'.repeat(64) };
        if (kind.endsWith('approval reversed'))
          return { ...approvedPair, build: approvedPair.review, review: approvedPair.build };
        return approvedPair;
      },
      replayWitness: (runtime) => (context, file, text) => {
        assert.equal(runtime, base);
        assert.ok(records.has(file));
        assert.deepEqual(context, activeContext);
        return witnesses.has(file) && witnesses.get(file) === text;
      },
      replayHostContext: (selected, root, runtime) => {
        assert.equal(selected, backend);
        assert.equal(root, PKG);
        assert.equal(runtime, base);
        if (records.size && kind === 'other launcher')
          activeContext = { ...hostContext, launcher_commit: 'd'.repeat(40) };
        if (
          (records.size && kind === 'other account budget') ||
          (invocations && kind === 'drift during launch') ||
          (catalogueProbes && kind === 'drift before reserve')
        )
          activeContext = { ...hostContext, host_policy_sha256: 'e'.repeat(64) };
        return activeContext;
      },
      retainReplayObservation: (runtime, file, text) => {
        assert.equal(runtime, base);
        assert.equal(records.has(file), false);
        assert.equal(witnesses.has(file), false);
        witnesses.set(file, text);
      },
      dependencies: () => ({
        ...specimenDependencies(proc),
        ...source,
        readEvidence: (file) => records.get(file),
        writeEvidence: (file, text) => {
          assert.ok(!records.has(file));
          assert.deepEqual(JSON.parse(text).host, hostContext);
          assert.equal(witnesses.get(file), text);
          records.set(file, text);
        },
        run: () => {
          runs++;
          return 'r' + String(kind === 'repeated run' ? 1 : runs).padStart(6, '0');
        },
        hostPaths: () => ({ root: base, home: '/fixture-home' }),
        workspace: {
          open: (name, commit, patch) => {
            assert.deepEqual([name, commit, patch], [id, spec.base, inputs.patch]);
            const root = mkdtempSync(join(base, 'work-'));
            roots.push(root);
            if (kind === 'existing steps held') mkdirSync(join(root, 'steps'), { mode: 0o700 });
            if (kind === 'setup failure') rmSync(root, { recursive: true });
            workspaces++;
            return {
              root,
              commit: spec.base,
              changes: () => (review ? [] : ['packages/sandbox/src/clamp.ts']),
              dispose: () => {
                disposed++;
                rmSync(root, { recursive: true, force: true });
              },
            };
          },
        },
        check: () => async (command) => {
          if (review) assert.deepEqual(command, ['node', 'lint.mjs']);
          return { exitCode: 0, stopped: false, output: 'fixture-lint-result', cut: false };
        },
        admitSpecimen: (subject) => {
          admissions++;
          assert.deepEqual(subject.native, { provider: 'openai', model, backend });
          assert.deepEqual(subject.launcher, bound.launcher);
          if (kind === 'missing admission') throw Error('SPECIMEN_ADMISSION_REQUIRED');
          return 'a'.repeat(64);
        },
        readSource: (root) => (file) => {
          try {
            return readFileSync(join(root, file), 'utf8');
          } catch {
            return undefined;
          }
        },
      }),
      committed: () => source,
      launcher: (file, read) => read(file),
      backend: () => {
        if (kind in errors) throw errors[kind];
        return kind === 'wrong backend' || (catalogueProbes && kind === 'backend drift')
          ? ('retired' as 'docker')
          : backend;
      },
      ready: async (_config, dir, _root, _open, _backend, policyHash) => {
        assert.equal(policyHash, hostContext.host_policy_sha256);
        ready++;
        frozen.push(dir);
        for (const name of ['steps', 'reflection']) {
          const entry = statSync(join(roots.at(-1)!, name));
          assert.ok(entry.isDirectory());
          if (process.platform !== 'win32') assert.equal(entry.mode & 0o777, 0o700);
        }
        return kind !== 'missing account';
      },
      inspectReplayHost: async (engine, launcher) => {
        assert.equal(engine, backend);
        const old = { ...pin, clientVersion: 'codex-cli 0.170.0' };
        if (kind === 'old client') launcher = { ...launcher, [policy]: JSON.stringify(old) };
        const inspected = async (policy: unknown) => {
          assert.deepEqual(policy, pin);
          assert.equal(reservations.size, hostProbes++);
          if (kind.endsWith('unavailable')) throw Error('fixture-access daemon diagnostics');
        };
        await inspectReplayHost(engine, launcher, { docker: inspected });
      },
      replayModels: async (runtime, role, policy) => {
        assert.equal(runtime, base);
        assert.equal(role.model, model);
        assert.equal(policy, hostContext.host_policy_sha256);
        assert.equal(hostProbes, ++catalogueProbes);
        if (kind === 'catalogue failure') throw Error('fixture-access detail');
        if (kind === 'missing peer model' || kind === 'review missing builder') return [model];
        if (Object.hasOwn(meanwhile, kind)) meanwhile[kind]!.act();
        return [ASTRA, SOL];
      },
      reserved: (runtime, file) => {
        assert.equal(runtime, base);
        assert.equal(records.has(file), false);
        if (elsewhere.has(file)) return true;
        return (
          (kind === 'orphan reservation' || kind === 'review orphan peer') &&
          file.startsWith('native-build-anchor-') &&
          file.endsWith('-1.json')
        );
      },
      reserve: (runtime, file, subject) => {
        assert.equal(alone, true);
        assert.equal(hostProbes, reservations.size + 1);
        assert.equal(catalogueProbes, hostProbes);
        assert.equal(runtime, base);
        assert.equal(
          file,
          nativeSpecimenFile(
            id,
            model,
            backend,
            bound.binding_sha256,
            runs,
            undefined,
            approvedPair.host_policy_sha256,
          ),
        );
        assert.deepEqual(subject, {
          run: 'r' + String(runs).padStart(6, '0'),
          attempt: runs,
          subject: bound.binding_sha256,
        });
        assert.ok(!reservations.has(file));
        reservations.add(file);
      },
      build: async (request, _snapshot, _launcher, _runtime, _a, _b, expected, policyHash) => {
        assert.equal(policyHash, hostContext.host_policy_sha256);
        invocations++;
        assert.equal(expected, backend);
        assert.equal(request.config.provider, 'openai');
        assert.equal(request.config.model, model);
        assert.equal(reservations.size, invocations);
        if (kind !== 'interrupted slot') {
          const path = join(request.worktree, 'packages/sandbox/src/clamp.ts');
          mkdirSync(dirname(path), { recursive: true });
          const code =
            kind === 'bad final slot' && invocations === spec.threshold.replays
              ? 'wrong'
              : 'export function clamp() {}';
          const unsafe = kind === 'unsafe source' ? ['sk', 'ant', 'api03', 'A'.repeat(20)].join('-') : '';
          writeFileSync(path, code + unsafe);
        }
        if (kind === 'wrong build provider') return { ...result(), provider: 'anthropic' };
        const outcome = result();
        if (kind === 'wrong session backend') Reflect.deleteProperty(outcome, 'backend');
        return outcome;
      },
      review: async (request, _snapshot, _launcher, _runtime, _a, _b, expected, policyHash) => {
        assert.equal(policyHash, hostContext.host_policy_sha256);
        invocations++;
        assert.equal(expected, 'docker');
        assert.equal(request.config.model, model);
        assert.ok(request.reviewSchema.includes('not_checked'));
        assert.equal(request.brief.includes('fixture-lint-result'), kind === 'review checks held');
        if (kind === 'review wrong provider') return { ...result(), provider: 'anthropic' as 'openai' };
        return {
          ...result(),
          sessionId: kind === 'review empty session' ? '' : 'fixture-session-' + invocations,
        };
      },
    };
    try {
      const cache = join(base, 'cache', 'openai');
      mkdirSync(cache, { recursive: true });
      if (kind !== 'missing archive')
        writeFileSync(join(cache, pin.archive), kind === 'damaged archive' ? 'changed' : archive);
      const refusal = (reason: string) =>
        assert.equal(stderr, 'architect-os native specimens: ' + reason + '\n');
      if (kind === 'bad arguments') {
        let confirmations = 0;
        const approval = {
          ...proc,
          argv: ['node', 'native-specimens', 'approve-pair', approvedPair.build, approvedPair.review],
        };
        assert.equal(
          await runNativeSpecimens(approval, {
            ...ports,
            approveReplayPair: async (runtime, root, build, review, terminal) => {
              assert.deepEqual(
                [runtime, root, build, review],
                [base, PKG, approvedPair.build, approvedPair.review],
              );
              assert.equal(terminal, approval);
              confirmations++;
            },
          }),
          0,
        );
        assert.equal(confirmations, 1);
        for (const args of [
          ['approve-pair', '', model],
          ['approve-pair', model],
          ['approve-pair', model, model, backend],
          ['other', model, model],
          ['show', id, model, backend],
          ['replay', '', model, backend],
          ['replay', id, model, backend, 'other'],
          ['replay', id, 'bad', backend],
          ['replay', id, model, 'retired'],
          ['replay', id, model, 'responses'],
          ['replay', id, model],
        ]) {
          stderr = '';
          assert.equal(
            await runNativeSpecimens({ ...proc, argv: ['node', 'native-specimens', ...args] }, ports),
            2,
          );
          refusal('NATIVE_SPECIMEN_USAGE');
        }
        assert.equal(reads, 0);
      } else if (['unknown', 'scout', 'retired', 'max effort'].includes(kind)) {
        const name = kind === 'unknown' ? 'absent' : kind === 'scout' ? 'scout-anchor' : id;
        const argv = ['node', 'native-specimens', 'replay', name, model, backend];
        assert.equal(await runNativeSpecimens({ ...proc, argv }, ports), 2);
        refusal('NATIVE_SPECIMEN_UNAVAILABLE');
        assert.equal(reads, 0);
      } else if ((hasPeer && !kind.endsWith(' held')) || kind === 'stale current role') {
        assert.equal(await runNativeSpecimens(proc, ports), 2);
        assert.equal(records.size, priorRecords);
        assert.equal(reservations.size, 0);
        assert.equal(invocations, 0);
        assert.equal(catalogueProbes, 0);
        assert.equal(stdout, '');
        refusal(
          {
            'review old launcher': 'NATIVE_SPECIMEN_CONTEXT_CHANGED',
            'stale current role': 'NATIVE_SPECIMEN_CONTEXT_CHANGED',
            'review other budget': 'NATIVE_SPECIMEN_CONTEXT_CHANGED',
            'peer duplicate run': 'NATIVE_SPECIMEN_DUPLICATE_RUN',
            'previous duplicate run': 'NATIVE_SPECIMEN_DUPLICATE_RUN',
            'review peer gap': 'NATIVE_SPECIMEN_SLOT_GAP',
            'peer interrupted': 'NATIVE_SPECIMEN_REFUSED',
            'review lost peer witness': 'NATIVE_SPECIMEN_WITNESS',
          }[kind]!,
        );
      } else if (kind.endsWith(' held') || kind === 'bad final slot') {
        const threshold = spec.threshold.replays;
        for (let attempt = 1; attempt <= threshold; attempt++) {
          const failed = kind === 'bad final slot' && attempt === threshold;
          // A restrictive caller umask must not be what makes the reserved folders private.
          const previous = process.umask(0o022);
          let replay;
          try {
            replay = runNativeSpecimens(proc, ports);
          } finally {
            process.umask(previous);
          }
          assert.equal(await replay, failed ? 1 : 0, stderr);
          const state = failed ? 'not-held' : attempt === threshold ? 'held' : 'recorded';
          assert.deepEqual(JSON.parse(stdout.trim().split('\n').at(-1)!), {
            specimen: id,
            model,
            backend,
            attempt,
            threshold,
            state,
            model_calls: 1,
            costUsd: null,
          });
          const entry = JSON.parse([...records.values()].at(-1)!);
          assert.equal(entry.report, review ? JSON.stringify(verdict) : '');
          if (kind === 'no commands held') assert.deepEqual(entry.commands, {});
        }
        assert.equal(invocations, threshold);
        assert.equal(admissions, review ? 0 : threshold);
        assert.equal(records.size, priorRecords + threshold);
        assert.equal(catalogueProbes, threshold);
        assert.equal(await runNativeSpecimens(proc, ports), 2);
        assert.equal(invocations, threshold);
        if (kind !== 'bad final slot') refusal('NATIVE_SPECIMEN_ALREADY_HELD');
      } else if (kind === 'lost witness' || kind === 'changed evidence') {
        assert.equal(await runNativeSpecimens(proc, ports), 0);
        const [file, text] = [...records][0]!;
        if (kind === 'lost witness') witnesses.clear();
        else records.set(file, text + ' ');
        assert.equal(await runNativeSpecimens(proc, ports), 2);
        refusal('NATIVE_SPECIMEN_WITNESS');
        assert.equal(invocations, 1);
        assert.equal(reservations.size, 1);
        assert.equal(records.size, 1);
        assert.equal(hostProbes, 1);
        if (kind === 'lost witness') assert.equal(witnesses.size, 0);
      } else if (kind === 'repeated run' || kind === 'other launcher' || kind === 'other account budget') {
        assert.equal(await runNativeSpecimens(proc, ports), 0);
        assert.equal(await runNativeSpecimens(proc, ports), 2);
        refusal(
          kind === 'repeated run' ? 'NATIVE_SPECIMEN_DUPLICATE_RUN' : 'NATIVE_SPECIMEN_CONTEXT_CHANGED',
        );
        assert.equal(invocations, 1);
        assert.equal(reservations.size, 1);
        assert.equal(records.size, 1);
      } else if (Object.hasOwn(meanwhile, kind)) {
        assert.equal(await runNativeSpecimens(proc, ports), 2, 'a second command changed the pair');
        refusal(meanwhile[kind]!.refusal);
        assert.equal(catalogueProbes, 1);
        assert.equal(reservations.size, 0);
        assert.equal(invocations, 0);
        assert.equal(disposed, 1);
      } else if (kind === 'drift during launch') {
        assert.equal(await runNativeSpecimens(proc, ports), 2);
        refusal('NATIVE_SPECIMEN_CONTEXT_CHANGED');
        assert.equal(invocations, 1);
        assert.equal(reservations.size, 1);
        assert.equal(records.size, 0);
      } else if (kind === 'interrupted slot' || kind === 'review empty session') {
        assert.equal(await runNativeSpecimens(proc, ports), 1);
        assert.equal(records.size, 1);
        assert.equal(invocations, 1);
        assert.equal(await runNativeSpecimens(proc, ports), 2);
        assert.equal(invocations, 1);
      } else {
        assert.equal(await runNativeSpecimens(proc, ports), 2);
        const served = [
          'wrong build provider',
          'review wrong provider',
          'empty session',
          'wrong session backend',
          'unsafe source',
        ].includes(kind);
        assert.equal(invocations, served ? 1 : 0);
        assert.equal(reservations.size, invocations);
        assert.equal(records.size, 0);
        const expected: Record<string, string> = {
          'wrong backend': 'NATIVE_SPECIMEN_BACKEND_MISMATCH',
          'missing account': 'NATIVE_SPECIMEN_ACCOUNT_UNAVAILABLE',
          'missing peer model': 'NATIVE_SPECIMEN_MODEL_UNAVAILABLE',
          'review missing builder': 'NATIVE_SPECIMEN_MODEL_UNAVAILABLE',
          'catalogue failure': 'NATIVE_SPECIMEN_CATALOGUE_UNAVAILABLE',
          'drift before reserve': 'NATIVE_SPECIMEN_CONTEXT_CHANGED',
          'backend drift': 'NATIVE_SPECIMEN_CONTEXT_CHANGED',
          'approval missing': 'NATIVE_SPECIMEN_APPROVAL_REQUIRED',
          'approval stale': 'NATIVE_SPECIMEN_CONTEXT_CHANGED',
          'approval policy changed': 'NATIVE_SPECIMEN_CONTEXT_CHANGED',
          'approval reversed': 'NATIVE_SPECIMEN_CONTEXT_CHANGED',
          'review approval reversed': 'NATIVE_SPECIMEN_CONTEXT_CHANGED',
          'no active peer': 'NATIVE_SPECIMEN_UNAVAILABLE',
          'orphan reservation': 'NATIVE_SPECIMEN_RESERVED',
          'review orphan peer': 'NATIVE_SPECIMEN_RESERVED',
          'old client': 'NATIVE_SPECIMEN_CLIENT_TOO_OLD',
          'docker unavailable': 'NATIVE_SPECIMEN_DOCKER_UNAVAILABLE',
          'review unavailable': 'NATIVE_SPECIMEN_DOCKER_UNAVAILABLE',
          'missing archive': 'OPENAI_ARCHIVE_REQUIRED',
          'damaged archive': 'OPENAI_ARCHIVE_DIGEST',
          'missing admission': 'SPECIMEN_ADMISSION_REQUIRED',
          'wrong build provider': 'NATIVE_SPECIMEN_PROVIDER',
          'review wrong provider': 'NATIVE_SPECIMEN_SESSION_NOT_SERVED',
          'wrong session backend': 'NATIVE_SPECIMEN_SESSION_NOT_SERVED',
          'empty session': 'NATIVE_SPECIMEN_SESSION_NOT_SERVED',
          'unsafe source': 'NATIVE_SPECIMEN_EVIDENCE_REFUSED',
        };
        refusal(expected[kind] ?? 'NATIVE_SPECIMEN_REFUSED');
      }
      for (const dir of [...roots, ...frozen]) assert.ok(!existsSync(dir), dir);
      assert.equal(disposed, workspaces);
      if (kind !== 'lost witness' && kind !== 'review lost peer witness')
        assert.equal(witnesses.size, records.size);
      if (kind === 'wrong backend') assert.equal(workspaces, 0);
      if (['orphan reservation', 'review orphan peer', 'no active peer'].includes(kind)) {
        assert.equal(workspaces, 0);
        assert.equal(catalogueProbes, 0);
      }
      if (kind === 'missing admission') assert.equal(ready, 0);
      if (kind.endsWith('unavailable')) assert.equal(hostProbes, 1);
      if (['missing account', 'missing archive', 'damaged archive', 'old client'].includes(kind))
        assert.equal(hostProbes + catalogueProbes, 0);
      assert.ok(!stdout.includes('fixture-access') && !stderr.includes('fixture-access'));
    } finally {
      stream.destroy();
      err.destroy();
      rmSync(base, { recursive: true, force: true });
    }
  },
);

Then(
  'the frozen {string} specimen reaches the archive check and refuses each missing native script',
  async (backend: NativeSpecimenRoute['backend']) => {
    const source = specimenSources();
    const specimen = specimensFileSchema()
      .parse(JSON.parse(source.readSpecimens()))
      .specimens.find((s) => s.id === 'build-anchor')!;
    const model = ASTRA;
    const bound = nativeSpecimenBinding(
      specimen,
      { brief: source.readInput(specimen.brief), patch: undefined },
      source.readLauncher,
      model,
      backend,
    );
    const scripts = [
      'docker/app-server.py',
      'docker/codex-guest.py',
      'docker/delta.py',
      'docker/install-kit.py',
      'docker/portable.py',
    ];
    assert.deepEqual(
      Object.keys(bound.launcher)
        .filter((file) => file.endsWith('.py'))
        .sort(),
      scripts,
    );
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'native-frozen-')));
    const worktree = join(root, 'work');
    const state = join(root, 'state', 'openai');
    const cache = join(root, 'cache', 'openai');
    try {
      mkdirSync(worktree);
      mkdirSync(state, { recursive: true, mode: 0o700 });
      mkdirSync(cache, { recursive: true });
      writeFileSync(join(state, 'backend.json'), JSON.stringify({ backend }), { mode: 0o600 });
      writeFileSync(join(state, 'host-id'), 'urn:uuid:00000000-0000-4000-8000-000000000000', {
        mode: 0o600,
      });
      writeFileSync(
        join(state, 'registration.json'),
        JSON.stringify({
          issuer: 'https://auth.openai.com',
          client_id: 'oaiapp_fixture',
          accountHash: 'a'.repeat(64),
        }),
        { mode: 0o600 },
      );
      writeFileSync(join(state, 'limits.json'), JSON.stringify({ bytes: 1, tokens: 1, requests: 1 }), {
        mode: 0o600,
      });
      // Stop after the real filesystem checks and before a container or provider can be started.
      const pin = JSON.parse(
        source.readLauncher(
          backend +
            (process.platform === 'darwin' && process.arch === 'arm64' ? '/arm64.json' : '/isolation.json'),
        ),
      );
      assert.equal(bound.archive, pin.archive);
      assert.equal(bound.archiveSha512, pin.archiveSha512);
      const legacy = JSON.parse(source.readLauncher('docker/isolation.json'));
      writeFileSync(join(cache, legacy.archive), 'wrong client');
      for (const missing of [undefined, ...scripts.filter((file) => file !== 'docker/portable.py')]) {
        const files = { ...bound.launcher };
        if (missing) delete files[missing];
        const frozen = freezeStepLauncher(files, worktree);
        try {
          await assert.rejects(
            buildOpenAIStep(
              {
                worktree,
                config: { provider: 'openai', model, effort: 'medium', limitSeconds: 1 },
                systemPrompt: 'fixture',
                brief: 'fixture',
                maxBytes: 1,
                onOutput: () => assert.fail(),
              },
              frozen.dir,
              PKG,
              root,
              () => ({ ready: async () => true, access: async () => assert.fail(), close: () => {} }),
              undefined,
              backend,
            ),
            missing
              ? { code: 'ENOENT', path: join(frozen.dir, missing) }
              : { message: 'OPENAI_ARCHIVE_DIGEST' },
          );
        } finally {
          frozen.dispose();
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
