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
    const fixture = { ...source, readEvidence: (file: string) => files.get(file) };
    if (kind.startsWith('valid')) {
      const proof = verifyNativeSpecimen(specimen, inputs, fixture, route, 'docker');
      assert.deepEqual(proof.model, { provider: 'openai', model });
      assert.equal(proof.results.length, 1);
      assert.deepEqual(proof.results[0]!.expected, proof.results[0]!.observed);
    } else assert.throws(() => verifyNativeSpecimen(specimen, inputs, fixture, route, 'docker'));
  },
);

import { digestFiles, requireSpecimenAdmission, type NativeSpecimenRoute } from '../../src/step-admission.js';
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
