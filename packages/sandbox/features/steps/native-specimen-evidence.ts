import { provenSpecimens } from '../../src/specimen-provenance.js';
import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { parseTool } from '../../src/tool.js';
import { sha256 } from '../../src/step-record.js';
import { specimenSources, specimensFileSchema } from '../../src/specimen-tool.js';
import {
  nativeSpecimenBinding,
  nativeSpecimenFile,
  verifyNativeSpecimen,
  type NativeSpecimenEvidence,
} from '../../src/native-specimen-evidence.js';
import type { PromptRoute } from '../../src/step-admission.js';
Then(
  'the native specimen evidence fixture {string} is judged by the original host oracle',
  (kind: string) => {
    const source = specimenSources();
    const review = ['valid review', 'duplicate session', 'wrong review verdict', 'review writes'].includes(
      kind,
    );
    const specimen = specimensFileSchema()
      .parse(JSON.parse(source.readSpecimens()))
      .specimens.find((s) => s.id === (review ? 'review-anchor' : 'build-anchor'))!;
    const model = review ? 'gpt-6.2-sol' : 'gpt-6.2-astra';
    const inputs = {
      brief: source.readInput(specimen.brief),
      patch: specimen.patch ? source.readInput(specimen.patch) : undefined,
    };
    const bound = nativeSpecimenBinding(specimen, inputs, source.readLauncher, model, 'docker');
    const tool = parseTool(JSON.parse(source.readLauncher(specimen.tool)));
    const route: PromptRoute = {
      role: review ? 'review:acceptance' : 'build',
      provider: kind === 'other provider' ? 'anthropic' : 'openai',
      model,
      tool: specimen.tool,
      prompt_sha256: sha256(source.readLauncher(tool.launcherPromptFile)),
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
    for (let i = 1; i <= specimen.threshold.replays; i++) {
      const row: NativeSpecimenEvidence = {
        version: 1,
        provider: 'openai',
        billing: 'subscription',
        backend: 'docker',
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
        if (kind === 'duplicate run') row.run = 'r000001';
        if (kind === 'duplicate session') row.sessionId = 'fixture-1';
        if (kind === 'wrong model') row.model = 'gpt-6.2-sol';
        if (kind === 'wrong backend') row.backend = 'sbx';
        if (kind === 'wrong client') row.client = { ...row.client, sha256: '0'.repeat(64) };
        if (kind === 'wrong binding') row.binding_sha256 = '0'.repeat(64);
        if (kind === 'wrong receipt model') row.receipts[0]!.model = 'gpt-6.2-sol';
        if (kind === 'receipt interrupted') row.receipts[0]!.terminal = 'interrupted';
        if (kind === 'receipt sequence') row.receipts[0]!.request = 2;
        if (kind === 'tool failed') row.commands.C1 = { exitCode: 2, stopped: false };
        if (kind === 'missing file') row.sources = {};
        if (kind === 'additional change') row.changed!.push('other.ts');
        if (kind === 'review writes') row.changed = [];
        if (kind === 'unsafe credential') row.report = ['sk', 'ant', 'api03', 'A'.repeat(20)].join('-');
      }
      files.set(
        nativeSpecimenFile(specimen.id, model, 'docker', bound.binding_sha256, i),
        JSON.stringify(row),
      );
    }
    const fixture = {
      ...source,
      readEvidence: (file: string) => files.get(file) ?? source.readEvidence(file),
    };
    if (kind.startsWith('valid')) {
      const proof = verifyNativeSpecimen(specimen, inputs, fixture, route, 'docker');
      assert.deepEqual(proof.model, { provider: 'openai', model });
      assert.equal(proof.results.length, 1);
      assert.deepEqual(proof.results[0]!.expected, proof.results[0]!.observed);
      const admitted = provenSpecimens(fixture, [route], 'docker');
      assert.equal(admitted[0]?.native_backend, 'docker');
      assert.deepEqual(admitted[0]?.results, proof.results);
      assert.throws(() => provenSpecimens(fixture, [route]), { message: 'ADMIT_SPECIMENS_NOT_HELD' });
      assert.throws(() => provenSpecimens(fixture, [route], 'sbx'), { message: 'ADMIT_SPECIMENS_NOT_HELD' });
    } else assert.throws(() => verifyNativeSpecimen(specimen, inputs, fixture, route, 'docker'));
  },
);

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
  const native: NativeSpecimenRoute = { provider: 'openai', model: 'gpt-6.2-astra', backend: 'docker' };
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
  if (kind === 'other model') subject.native.model = 'gpt-6.2-sol';
  if (kind === 'other backend') subject.native.backend = 'sbx';
  if (kind === 'replaced asset') subject.launcher['docker/app-server.py'] += '\n';
  if (kind === 'exact') assert.equal(requireSpecimenAdmission(receipt, subject), receipt.approved_sha256);
  else
    assert.throws(() => requireSpecimenAdmission(receipt, subject), {
      message: 'SPECIMEN_ADMISSION_MISMATCH',
    });
});

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { PassThrough } from 'node:stream';
import { measureSession } from '../../src/measure.js';
import { specimenDependencies, type SpecimenProcess } from '../../src/specimen-tool.js';
import { runNativeSpecimens, type NativeSpecimenPorts } from '../../src/native-specimens.js';
import { buildSbxStep } from '../../src/sbx-step.js';
import { PKG } from '../../src/code-tool.js';
Then(
  'the native replay command fixture {string} keeps subscription evidence and refusal boundaries',
  async (kind: string) => {
    const review = kind === 'review held',
      model: 'gpt-6.2-sol' | 'gpt-6.2-astra' = review ? 'gpt-6.2-sol' : 'gpt-6.2-astra',
      id = review ? 'review-anchor' : 'build-anchor';
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'native-specimen-replay-'))),
      original = specimenSources(),
      records = new Map<string, string>(),
      reservations = new Set<string>();
    const archive = 'offline client fixture';
    const pin = JSON.parse(original.readLauncher('docker/isolation.json'));
    pin.archiveSha512 = createHash('sha512').update(archive).digest('base64');
    const source = {
      ...original,
      readLauncher: (file: string) =>
        file === 'docker/isolation.json' ? JSON.stringify(pin) : original.readLauncher(file),
    };
    let invocations = 0,
      ready = 0,
      admissions = 0,
      workspaces = 0,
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
      argv: ['node', 'native-specimens', 'replay', id, model, 'docker'],
      execPath: process.execPath,
      cwd: () => base,
      stdin: new PassThrough(),
      stdout: stream,
      stderr: err,
    };
    const manifest = specimensFileSchema().parse(JSON.parse(source.readSpecimens()));
    const spec = manifest.specimens.find((s) => s.id === id)!;
    const inputs = {
      brief: source.readInput(spec.brief),
      patch: spec.patch ? source.readInput(spec.patch) : undefined,
    };
    const bound = nativeSpecimenBinding(spec, inputs, source.readLauncher, model, 'docker');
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
      receipts: [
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
        report: review ? JSON.stringify(verdict) : '',
        structuredOutput: review ? verdict : undefined,
        durationSeconds: 1,
      },
    });
    const ports: NativeSpecimenPorts = {
      dependencies: () => ({
        ...specimenDependencies(proc),
        ...source,
        readEvidence: (file) => records.get(file),
        writeEvidence: (file, text) => {
          assert.ok(!records.has(file));
          records.set(file, text);
        },
        run: () => 'r' + String(++runs).padStart(6, '0'),
        hostPaths: () => ({ root: base, home: '/fixture-home' }),
        workspace: {
          open: () => {
            const root = mkdtempSync(join(base, 'work-'));
            workspaces++;
            return {
              root,
              commit: spec.base,
              changes: () => (review ? [] : ['packages/sandbox/src/clamp.ts']),
              dispose: () => rmSync(root, { recursive: true, force: true }),
            };
          },
        },
        check: () => async () => ({ exitCode: 0, stopped: false, output: '', cut: false }),
        admitSpecimen: (subject) => {
          admissions++;
          assert.deepEqual(subject.native, { provider: 'openai', model, backend: 'docker' });
          assert.equal(
            sha256(subject.launcher['docker/app-server.py']!),
            sha256(bound.launcher['docker/app-server.py']!),
          );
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
      backend: () => (kind === 'wrong backend' ? 'sbx' : 'docker'),
      ready: async () => {
        ready++;
        return kind !== 'missing account';
      },
      reserve: (_runtime, file) => {
        assert.ok(!reservations.has(file));
        reservations.add(file);
      },
      build: async (request, _snapshot, _launcher, _runtime, _a, _b, expected) => {
        invocations++;
        assert.equal(expected, 'docker');
        assert.equal(request.config.provider, 'openai');
        assert.equal(request.config.model, model);
        assert.equal(reservations.size, invocations);
        if (kind !== 'interrupted slot') {
          const path = join(request.worktree, 'packages/sandbox/src/clamp.ts');
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, 'export function clamp() {}');
        }
        return result();
      },
      review: async (request, _snapshot, _launcher, _runtime, _a, _b, expected) => {
        invocations++;
        assert.equal(expected, 'docker');
        assert.equal(request.config.model, model);
        assert.ok(request.reviewSchema.includes('not_checked'));
        return { ...result(), sessionId: 'fixture-session-' + invocations };
      },
    };
    try {
      const cache = join(base, 'cache', 'sbx');
      mkdirSync(cache, { recursive: true });
      if (kind !== 'missing archive')
        writeFileSync(join(cache, pin.archive), kind === 'damaged archive' ? 'changed' : archive);
      if (kind === 'build held' || kind === 'review held') {
        for (let i = 0; i < 3; i++) assert.equal(await runNativeSpecimens(proc, ports), 0);
        assert.equal(invocations, 3);
        assert.equal(records.size, 3);
        assert.equal(JSON.parse(stdout.trim().split('\n').at(-1)!).state, 'held');
        assert.equal(await runNativeSpecimens(proc, ports), 2);
        assert.equal(invocations, 3);
      } else if (kind === 'interrupted slot') {
        assert.equal(await runNativeSpecimens(proc, ports), 1);
        assert.equal(records.size, 1);
        assert.equal(invocations, 1);
        assert.equal(await runNativeSpecimens(proc, ports), 2);
        assert.equal(invocations, 1);
      } else {
        assert.equal(await runNativeSpecimens(proc, ports), 2);
        assert.equal(invocations, 0);
        assert.equal(reservations.size, 0);
      }
      if (kind === 'wrong backend') assert.equal(workspaces, 0);
      if (kind === 'missing admission') assert.equal(ready, 0);
      if (kind === 'missing archive') assert.match(stderr, /SBX_ARCHIVE_REQUIRED/);
      if (kind === 'damaged archive') assert.match(stderr, /SBX_ARCHIVE_DIGEST/);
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
    const model = 'gpt-6.2-astra';
    const bound = nativeSpecimenBinding(
      specimen,
      { brief: source.readInput(specimen.brief), patch: undefined },
      source.readLauncher,
      model,
      backend,
    );
    const scripts =
      backend === 'docker'
        ? ['docker/app-server.py', 'docker/codex-guest.py', 'docker/delta.py', 'docker/install-kit.py']
        : ['sbx/codex-guest.py'];
    assert.deepEqual(
      Object.keys(bound.launcher)
        .filter((file) => file.endsWith('.py'))
        .sort(),
      scripts,
    );
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'native-frozen-')));
    const worktree = join(root, 'work');
    const state = join(root, 'state', 'sbx');
    const cache = join(root, 'cache', 'sbx');
    try {
      mkdirSync(worktree);
      mkdirSync(state, { recursive: true, mode: 0o700 });
      mkdirSync(cache, { recursive: true });
      writeFileSync(join(state, 'backend.json'), JSON.stringify({ backend }), { mode: 0o600 });
      writeFileSync(join(state, 'limits.json'), JSON.stringify({ bytes: 1, tokens: 1, requests: 1 }), {
        mode: 0o600,
      });
      // Stop after the real filesystem checks and before a VM, container or provider can be started.
      const pin = JSON.parse(source.readLauncher(backend + '/isolation.json'));
      assert.equal(bound.archive, pin.archive);
      assert.equal(bound.archiveSha512, pin.archiveSha512);
      writeFileSync(join(cache, pin.archive), 'wrong client');
      for (const missing of [undefined, ...scripts]) {
        const files = { ...bound.launcher };
        if (missing) delete files[missing];
        const frozen = freezeStepLauncher(files, worktree);
        try {
          await assert.rejects(
            buildSbxStep(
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
              () => ({ access: async () => assert.fail(), close: () => {} }),
              undefined,
              backend,
            ),
            missing ? { code: 'ENOENT', path: join(frozen.dir, missing) } : { message: 'SBX_ARCHIVE_DIGEST' },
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
