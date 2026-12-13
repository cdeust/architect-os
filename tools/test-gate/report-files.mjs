// Actions follows links when uploading a directory. Give it the completed, physically checked run tree.
import { createHash } from 'node:crypto';
import { createReadStream, appendFileSync, lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { gateReportPath, gateReportsDirectory } from './src/infrastructure/report-paths.ts';

// Preserve publication on every existing path. Only the scheduled full producer can export
// its red comparison to Maintain, and only while the same files still match. This does not
// assert that a later upload succeeds or certify the bytes returned by GitHub.
async function exportFullObservation(env) {
  const expectedDigest = env.AOS_FULL_COMPARISON;
  if (
    !expectedDigest ||
    env.GITHUB_JOB !== 'mutation-full' ||
    env.GITHUB_EVENT_NAME !== 'schedule' ||
    env.GITHUB_WORKFLOW_REF !== 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/main' ||
    !/^[0-9a-f]{64}$/.test(expectedDigest)
  )
    return;
  const path = (name) => gateReportPath(env, 'reports/' + name);
  try {
    const receipt = path('mutation-observation.json');
    if (lstatSync(receipt).size > 1025) return;
    const body = readFileSync(receipt);
    if (createHash('sha256').update(body).digest('hex') !== expectedDigest) return;
    const claim = JSON.parse(body.toString('utf8'));
    const wire = JSON.stringify(claim);
    if (
      !body.equals(Buffer.from(wire + '\n')) ||
      claim.run !== env.GITHUB_RUN_ID ||
      claim.attempt !== env.GITHUB_RUN_ATTEMPT ||
      claim.commit !== env.GITHUB_SHA
    )
      return;
    const config = JSON.parse(readFileSync(new URL('./gate.json', import.meta.url), 'utf8'));
    for (const [file, expected] of [
      [gateReportPath(env, config.reports.mutation), claim.report],
      [gateReportPath(env, config.replay.record), claim.replay],
      [path('mutation-debt.committed.json'), claim.registry],
    ]) {
      const digest = createHash('sha256');
      for await (const chunk of createReadStream(file)) digest.update(chunk);
      if (digest.digest('hex') !== expected) return;
    }
    appendFileSync(env.GITHUB_OUTPUT, 'mutation_observation=' + wire + '\n');
  } catch {
    // The Gate already refused. Missing or unusable evidence cannot turn this into a handoff.
    process.stderr.write('mutation-full: comparison evidence unavailable for Maintain\n');
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === 'path' && args.length === 1) {
  console.log(gateReportPath(process.env, args[0]));
} else if (command === 'clean' && args.length === 0) {
  const names = [
    'cucumber.ndjson',
    'mutation',
    'replay',
    'gate-plan.json',
    'mutation-lanes.json',
    'gate-report.md',
    'gate-base.json',
  ];
  const paths = names.map((name) => gateReportPath(process.env, 'reports/' + name));
  for (const path of paths) rmSync(path, { recursive: true, force: true });
} else if (command === 'announce' && args.length === 0) {
  // The plan job gives its matrix the lanes `hosted-gate lanes` wrote. A hint: the judge derives its own plan.
  const lanes = readFileSync(gateReportPath(process.env, 'reports/mutation-lanes.json'), 'utf8');
  if (!/^\[[1-9][0-9]{0,2}(,[1-9][0-9]{0,2})*\]\n$/.test(lanes)) throw new Error('GATE_LANES_INVALID');
  appendFileSync(process.env.GITHUB_OUTPUT, 'lanes=' + lanes);
} else if (command === 'publish' && args.length === 0) {
  const root = gateReportsDirectory(process.env);
  const device = lstatSync(root, { bigint: true }).dev;
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      const node = lstatSync(path, { bigint: true });
      if (node.dev !== device || !(node.isDirectory() || (node.isFile() && node.nlink === 1n)))
        throw new Error('GATE_REPORT_PATH_INVALID');
      if (node.isDirectory()) pending.push(path);
    }
  }
  appendFileSync(process.env.GITHUB_OUTPUT, 'reports=' + root + '\n');
  if (process.env.AOS_FULL_COMPARISON) await exportFullObservation(process.env);
} else throw new Error('expected path reports/<name> or clean or announce or publish');
