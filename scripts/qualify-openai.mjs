// Standalone owner dispatch, never a PR event. The identity mode does no inference.
// Each charged slot has its own ./aos run. All six share this job's private authority and budget.
import './require-sandbox-room.mjs';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { hash } from 'node:crypto';

// Resolve installed packages and the TypeScript loader only after the runtime guard.
const { runResponsesSpecimen } = await import('../packages/sandbox/dist/src/native-specimens.js');
const { cohortSchema, manifestName, qualificationManifest, qualificationSlots, sameCohort } =
  await import('../packages/sandbox/dist/src/openai-qualification.js');
const { privateStateDirectory } = await import('../packages/sandbox/dist/src/state-journal.js');
const { responsesIssuers } = await import('../tools/plan/dist/src/infrastructure/admission.js');
const { loadHostedModelPreset } = await import('../tools/plan/dist/src/infrastructure/model-preset.js');
const { sessionProcess } = await import('./hosted-launcher.mjs');
const { directClient, specimenAgent } = await import('./openai-agent.mjs');
const { openaiHost } = await import('./openai-host.mjs');
const { identityRefusalStage, workloadIdentity } = await import('./openai-wif.mjs');

const launcher = dirname(import.meta.dirname);
const write = (file, data) => writeFileSync(file, data, { mode: 0o600, flag: 'wx', flush: true });

// Derive the order from the trusted specimen definitions, independently of the workflow.
function cases() {
  const { specimens } = JSON.parse(
    readFileSync(join(launcher, 'packages/sandbox/specimens/specimens.json'), 'utf8'),
  );
  const { execution } = loadHostedModelPreset('openai');
  return ['build', 'review'].flatMap((role) => {
    const id = role + '-anchor';
    const item = specimens.find((s) => s.id === id);
    const model = execution[role].model;
    return Array.from({ length: item.threshold.replays }, (_, i) => ({
      id,
      model,
      slot: id + ':' + (i + 1),
      attempt: i + 1,
    }));
  });
}

// The initial exchange uses the launcher's existing 60-second host operation limit
// (hosted-grounding.mjs). No token crosses process boundaries.
export async function qualifyOpenAI(env, args, transport = fetch) {
  if (env.GITHUB_JOB !== 'qualify' || args.length > 1) throw Error();
  if (env.AOS_OPENAI_MODE === 'identity' && !args.length) {
    await workloadIdentity(env, transport)(AbortSignal.timeout(60_000));
    return 0;
  }
  if (env.AOS_OPENAI_MODE !== 'specimens') throw Error();
  const host = openaiHost(env, transport);
  const root = env.ARCHITECT_OS_RUNTIME_ROOT;
  const dir = privateStateDirectory(root, ['openai', 'qualification-' + env.GITHUB_RUN_ID]);
  const admission = join(dir, 'admission');
  const output = join(env.RUNNER_TEMP, 'openai-specimens');
  const slots = cases();
  const cohort = cohortSchema().parse({
    run_id: Number(env.GITHUB_RUN_ID),
    run_attempt: Number(env.GITHUB_RUN_ATTEMPT),
    launcher_sha: env.GITHUB_SHA,
  });
  if (
    slots.length !== qualificationSlots.length ||
    slots.some(({ slot }, i) => slot !== qualificationSlots[i])
  )
    throw Error();
  if (!args.length) {
    host.requireCapacity(slots.length);
    await host.probe(AbortSignal.timeout(60_000));
    mkdirSync(output, { mode: 0o700 });
    const first = slots[0];
    const receipt = responsesIssuers.specimen(first.id, {
      provider: 'openai',
      model: first.model,
      backend: 'responses',
    });
    write(admission, receipt.path);
    return 0;
  }

  const index = slots.findIndex(({ slot }) => slot === args[0]);
  if (index < 0) throw Error();
  const hashes = {};
  for (const [i, earlier] of slots.slice(0, index).entries()) {
    const passed = JSON.parse(readFileSync(join(dir, 'passed-' + (i + 1)), 'utf8'));
    if (passed.slot !== earlier.slot || !sameCohort(cohort, passed.cohort)) throw Error();
    hashes[earlier.slot] = passed.sha256;
  }
  const { id, model, attempt, slot } = slots[index];
  const proc = sessionProcess({
    root,
    run: env.ARCHITECT_OS_RUN_DIR,
    PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
    worktree: launcher,
  });
  const path = readFileSync(admission, 'utf8');
  write(join(dir, 'reserved-' + (index + 1)), slot);
  const code = await runResponsesSpecimen(
    {
      ...proc,
      argv: [process.execPath, 'qualify-openai', 'replay', id, model, 'responses'],
      env: { ...proc.env, ARCHITECT_OS_SPECIMEN_EVIDENCE: path },
    },
    specimenAgent(host),
    (name, raw) => {
      if (
        name !== basename(name) ||
        !name.startsWith('native-' + id + '-' + model + '-responses-') ||
        !name.endsWith('-' + cohort.run_id + '-' + attempt + '.json')
      )
        throw Error();
      write(join(output, name), raw);
      hashes[slot] = hash('sha256', raw);
    },
    cohort,
    undefined,
    attempt,
  );
  if (code) return code;
  if (!hashes[slot]) throw Error();
  write(join(dir, 'passed-' + (index + 1)), JSON.stringify({ cohort, slot, sha256: hashes[slot] }));
  if (index + 1 === slots.length) {
    const manifest = qualificationManifest(cohort, hashes);
    write(join(output, manifestName(directClient().sha256, cohort.run_id)), manifest);
    appendFileSync(env.GITHUB_OUTPUT, 'manifest=' + hash('sha256', manifest) + '\n');
  }
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = await qualifyOpenAI(process.env, process.argv.slice(2));
    if (!process.exitCode && process.argv.length === 2)
      console.log('OpenAI workload identity verified. No inference in this probe.');
  } catch (error) {
    console.error('HOSTED_OPENAI_QUALIFICATION_REFUSED');
    const stage = identityRefusalStage(process.env.AOS_OPENAI_MODE, error);
    if (stage) console.error('HOSTED_OPENAI_IDENTITY_STAGE=' + stage);
    process.exitCode = 2;
  }
}
