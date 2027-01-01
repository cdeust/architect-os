import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Then } from '@cucumber/cucumber';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { heldSpecimens, writeHeldSpecimens } from '../../packages/sandbox/features/steps/specimen-fixture.js';
import { nativeSpecimenBinding } from '../../packages/sandbox/src/native-specimen-evidence.js';
import { nativeSpecimenPorts } from '../../packages/sandbox/src/native-specimens.js';
import type { QualifiedEvidence } from '../../packages/sandbox/features/steps/qualification-fixture.js';
import {
  launcherFilesOf,
  specimenDependencies,
  specimenSources,
} from '../../packages/sandbox/src/specimen-tool.js';
import { parseStepFile } from '../../packages/sandbox/src/step-file.js';
import { launcherFiles } from '../../packages/sandbox/src/step-tool.js';
import { scenarioAuthority } from '../../tools/plan/features/steps/authority-home.js';
import { responsesLauncher } from '../../tools/plan/src/infrastructure/admission.js';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT } from './helpers.js';

const [ASTRA, SOL] = codexModels;

Then('only six successful slots publish a qualification manifest', function (this: ArchitectWorld) {
  const records = this.state['responses-records'] as Map<string, string>;
  const { files } = this.state['responses-proofs'] as QualifiedEvidence;
  const { client, cohort } = JSON.parse([...records.values()][0]!);
  const manifest = files.get('native-openai-' + client.sha256 + '-' + cohort.run_id + '.json');
  assert.ok(manifest);
  for (const trial of ['passed', 'failed', 'wrong-run']) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-responses-driver-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(join(root, 'records.json'), JSON.stringify([...records]));
    writeFileSync(join(root, 'expected.json'), manifest);
    const proc = spawnSync(
      process.execPath,
      [
        '--experimental-test-module-mocks',
        '--disable-warning=ExperimentalWarning',
        '--import',
        'tsx',
        'features/fixtures/qualified-artifact.mjs',
        root,
        trial,
      ],
      { cwd: ROOT, encoding: 'utf8' },
    );
    assert.ifError(proc.error);
    assert.equal(proc.status, 0, proc.stderr);
    assert.equal(proc.stdout, '');
    assert.equal(proc.stderr, '');
  }
});

Then(
  'the hosted Responses issuer and preflight accept only the committed pair of direct proofs',
  async function (this: ArchitectWorld) {
    const proofs = this.state['responses-proofs'] as QualifiedEvidence;
    const checkout = realpathSync(mkdtempSync(join(tmpdir(), 'aos-responses-admission-')));
    this.cleanups.push(() => rmSync(checkout, { recursive: true, force: true }));
    const sandbox = join(checkout, 'packages', 'sandbox');
    const authority = scenarioAuthority(this);
    const local = heldSpecimens();
    writeHeldSpecimens(local, sandbox);
    const read = (file: string) => {
      const bytes = specimenSources().readLauncher(file);
      const copy = join(sandbox, file);
      mkdirSync(dirname(copy), { recursive: true });
      writeFileSync(copy, bytes);
      return bytes;
    };
    read('../../package-lock.json');
    for (const s of local.specimens()) launcherFilesOf(s, read);
    const native = { provider: 'openai', model: ASTRA, backend: 'responses' } as const;
    const step = parseStepFile({
      build: { provider: native.provider, model: native.model, effort: 'high', limitSeconds: 90 },
      reviews: [
        {
          name: 'acceptance',
          provider: native.provider,
          model: SOL,
          effort: 'high',
          limitSeconds: 90,
        },
      ],
      acceptance: ['AC-001'],
    });
    launcherFiles(read, step);
    const specimen = local.specimens().find((s) => s.id === 'build-anchor')!;
    const inputs = {
      brief: local.sources.readInput(specimen.brief),
      patch: specimen.patch ? local.sources.readInput(specimen.patch) : undefined,
    };
    const { launcher } = nativeSpecimenBinding(specimen, inputs, read, native.model, native.backend);
    gitInFixture(checkout, ['init', '-q']);
    commitAllInFixture(checkout, 'Trusted launcher with subscription proofs only');

    const replay = nativeSpecimenPorts();
    const readCommitted = (file: string) =>
      replay.launcher(file, specimenSources(sandbox).readLauncher, sandbox);
    assert.deepEqual(
      nativeSpecimenBinding(specimen, inputs, readCommitted, native.model, native.backend).launcher,
      launcher,
    );
    const host = responsesLauncher(sandbox, proofs.transport);
    const unheld = { message: 'ADMIT_SPECIMENS_NOT_HELD' };
    await assert.rejects(host.preflight(step), unheld);
    const receipt = host.issuers.specimen(specimen.id, native);
    assert.equal(dirname(receipt.path), authority);
    const subject = { ...inputs, specimen: specimen.id, base: specimen.base, launcher, native };
    for (const [file, text] of proofs.files) {
      // Re-open the immutable receipt for each Build. Later slots see earlier files on disk.
      if (file.startsWith('native-build-anchor-')) {
        const proc = {
          ...process,
          env: { ARCHITECT_OS_SPECIMEN_EVIDENCE: receipt.path },
          cwd: () => checkout,
        };
        const deps = specimenDependencies(proc, sandbox);
        assert.equal(deps.admitSpecimen(subject), receipt.approved_sha256);
      }
      writeFileSync(join(sandbox, 'specimens', 'evidence', file), text, { flag: 'wx' });
    }
    await assert.rejects(host.preflight(step), { message: 'ADMIT_SPECIMENS_UNCOMMITTED' });
    commitAllInFixture(checkout, 'Qualified pair in the isolated scenario repository');
    const qualified = await host.preflight(step);
    // The returned issuer must retain this launcher, its backend and the original private receipt.
    assert.throws(() => qualified.specimen(specimen.id, native), { message: 'ADMIT_RECEIPT_EXISTS' });
    await assert.rejects(responsesLauncher(sandbox, async () => Response.json({})).preflight(step), unheld);
    // The public manifest and artifact still match each other. Only one committed slot has changed.
    const active = this.state['responses-records'] as Map<string, string>;
    const record = [...active.keys()].find((name) => name.startsWith('native-review-anchor-'))!;
    assert.equal(JSON.parse(proofs.files.get(record)!).cohort.run_id, proofs.qualification.runId);
    const path = join(sandbox, 'specimens', 'evidence', record);
    writeFileSync(path, '\n', { flag: 'a' });
    commitAllInFixture(checkout, 'Alter one committed review receipt without changing its manifest');
    await assert.rejects(host.preflight(step), unheld);
    writeFileSync(path, proofs.files.get(record)!);
    commitAllInFixture(checkout, 'Restore the reviewed pair before testing launcher drift');
    await host.preflight(step);
    writeFileSync(join(checkout, 'scripts', 'openai-agent.mjs'), '\n', { flag: 'a' });
    assert.throws(() => readCommitted('../../scripts/openai-agent.mjs'), {
      message: 'NATIVE_SPECIMEN_LAUNCHER_DRIFT',
    });
    await assert.rejects(host.preflight(step), unheld);
  },
);
