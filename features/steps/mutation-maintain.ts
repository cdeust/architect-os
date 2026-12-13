import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  writeFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseIntent } from '@architect-os/contracts';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { parseGateConfig } from '../../tools/test-gate/src/infrastructure/config.js';
import { CONFIG_PATH, runGate } from '../../tools/test-gate/src/infrastructure/gate.js';
import { repository } from '../../tools/test-gate/features/steps/repository.js';
import { compareDebt } from '../../tools/test-gate/src/infrastructure/debt.js';
import type { Workspace } from '../../tools/test-gate/src/infrastructure/workspace.js';
import type { GitRepository } from '../../tools/test-gate/src/infrastructure/git.js';
import { runScheduledWatch } from '../../tools/watch/src/main.js';
import { ROOT, Then } from './helpers.js';

const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const commit = 'a'.repeat(40);
const file = 'tools/example/src/math.ts';
const scope = {
  GITHUB_ACTIONS: 'true',
  GITHUB_REPOSITORY: 'cdeust/architect-os',
  GITHUB_RUN_ID: '500',
  GITHUB_RUN_ATTEMPT: '4',
  GITHUB_SHA: commit,
  GITHUB_JOB: 'mutation-full',
  GITHUB_EVENT_NAME: 'schedule',
  GITHUB_WORKFLOW_REF: 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/main',
  AOS_FULL_REPLAY: 'success',
  GITHUB_OUTPUT: 'synthetic-output',
};
const make = (name = 'normal', override: NodeJS.ProcessEnv = {}) => {
  const config = parseGateConfig(read('tools/test-gate/gate.json'));
  assert.ok(!('failure' in config) && config.canary && config.replay);
  const c = config.canary;
  const source = 'const n = 2;\n';
  const base = {
    id: '7',
    mutatorName: 'NumberLiteral',
    replacement: '1',
    static: false,
    status: name === 'no coverage' ? 'NoCoverage' : 'Survived',
    location: { start: { line: 1, column: 11 }, end: { line: 1, column: 12 } },
    coveredBy: ['s1'],
  };
  const names = Object.keys(c.functions);
  const canary = {
    source: names.map((n) => 'export function ' + n + '() { return 2; }').join('\n'),
    mutants: names.map((n, i) => ({
      ...base,
      id: 'c' + i,
      mutatorName: 'BlockStatement',
      replacement: '{}',
      status: name === 'canary' && i === 0 ? 'Survived' : c.functions[n]!,
      location: {
        start: { line: i + 1, column: 20 + n.length },
        end: { line: i + 1, column: 33 + n.length },
      },
      killedBy: ['s1'],
    })),
  };
  const mutants = name === 'retired' ? [] : [base];
  if (['mixed', 'duplicate', 'Pending', 'CompileError', 'older', 'two'].includes(name))
    mutants.push({
      ...base,
      id: '8',
      replacement: name === 'duplicate' ? '1' : '3',
      status:
        name === 'mixed' ? 'NoCoverage' : ['Pending', 'CompileError'].includes(name) ? name : 'Survived',
    });
  const files = { [file]: { source, mutants }, [c.file]: canary };
  const mutate = [...config.production.include, c.file, ...config.production.exclude.map((g) => '!' + g)];
  const report = JSON.stringify({
    config: { mutate: name === 'filtered' ? [file] : mutate },
    ...(name === 'projection' ? { gateNativeScope: [{ file, whole: true, lines: [] }] } : {}),
    files,
    testFiles: { 'example.feature': { tests: [{ id: 's1', location: { start: { line: 1, column: 1 } } }] } },
  });
  const replay = JSON.stringify({
    report: name === 'wrong report' ? hash('other') : hash(report),
    mutants: Object.entries(files).flatMap(([file, f]) =>
      f.mutants
        .filter(
          (m) =>
            !['Pending', 'CompileError', 'NoCoverage'].includes(m.status) &&
            !(name === 'partial replay' && m.id === '7'),
        )
        .map((m) => ({
          file,
          id: m.id,
          status: m.status,
          divergence: name === 'diverged' ? 'not replayed' : null,
        })),
    ),
  });
  const registered = {
    file,
    start: { line: 1, column: 11 },
    end: { line: 1, column: 12 },
    mutator: 'NumberLiteral',
    original: '2',
    replacement: '1',
  };
  const previous = [
    'retired',
    'registered',
    'format',
    'moved',
    'older',
    'retired plus new',
    'duplicate prior',
    'unresolved',
  ].includes(name)
    ? [registered]
    : [];
  if (name === 'retired plus new') registered.replacement = '3';
  if (name === 'duplicate prior') previous.push(registered);
  if (name === 'unresolved') registered.original = '4';
  if (name === 'moved') {
    registered.start.line = 2;
    registered.end.line = 2;
  }
  const registry =
    name === 'malformed'
      ? '{}'
      : JSON.stringify({ survivors: previous }, null, name === 'format' ? 0 : 2) + '\n';
  const map = new Map([
    [config.reports.mutation, report],
    [config.replay.record, replay],
  ]);
  if (name === 'missing replay') map.delete(config.replay.record);
  if (name === 'missing report') map.delete(config.reports.mutation);
  const workspace = {
    exists: (path: string) => map.has(path),
    read: (path: string) =>
      name === 'missing computation' && path === 'reports/mutation-debt.computed.json'
        ? null
        : (map.get(path) ?? null),
    write: (p: string, v: string) => map.set(p, v),
    replace: (p: string, v: string) => map.set(p, v),
    append: (p: string, v: string) => map.set(p, (map.get(p) ?? '') + v),
    remove: (p: string) => map.delete(p),
  } as unknown as Workspace;
  const git = {
    commits: () => ({ head: commit }),
    show: (ref: string, p: string) =>
      p === config.debt
        ? ref === commit && name === 'changed registry'
          ? '{}'
          : registry
        : p === file
          ? name === 'changed source'
            ? 'other'
            : source
          : name === 'changed canary'
            ? 'other'
            : canary.source,
  } as unknown as GitRepository;
  const result = compareDebt(config, workspace, git, { ...scope, ...override });
  const line = map.get(scope.GITHUB_OUTPUT);
  const body = map.get('reports/mutation-observation.json');
  assert.equal(line, body ? 'mutation_observation_sha256=' + hash(body) + '\n' : undefined);
  const wire = body?.trimEnd();
  return { result, map, wire, report, replay, registry, config, files };
};

Then(
  'a replayed arithmetic survivor names the report and committed debt, without changing the refusal',
  () => {
    const sample = make();
    assert.deepEqual(sample.result, { failure: 'registre de dette différent du rapport complet' });
    assert.ok(sample.wire, 'the canonical comparison has not emitted the typed observation');
    const observation = JSON.parse(sample.wire);
    assert.equal(observation.report, hash(sample.report));
    assert.equal(observation.registry, hash(sample.registry));
    assert.equal(observation.replay, hash(sample.replay));
    assert.equal(observation.added, 1);
    const identity = (n: number) => file + ':1:11-1:12 NumberLiteral "2" -> "' + n + '"';
    assert.equal(observation.fingerprint, hash(JSON.stringify([identity(1)])));
    const older = JSON.parse(make('older').wire!);
    assert.equal(older.added, 1);
    assert.equal(older.fingerprint, hash(JSON.stringify([identity(3)])));
    const two = JSON.parse(make('two').wire!);
    assert.equal(two.added, 2);
    assert.equal(two.fingerprint, hash(JSON.stringify([identity(1), identity(3)])));
    assert.doesNotMatch(sample.wire, /math\.ts|const n/);
    assert.equal(sample.map.get('reports/mutation-observation.json'), sample.wire + '\n');
    for (const name of [
      'no coverage',
      'retired',
      'registered',
      'format',
      'moved',
      'malformed',
      'canary',
      'filtered',
      'wrong report',
      'diverged',
      'mixed',
      'duplicate',
      'Pending',
      'CompileError',
      'projection',
      'retired plus new',
      'duplicate prior',
      'unresolved',
      'missing computation',
      'changed source',
      'changed registry',
      'changed canary',
      'partial replay',
      'missing replay',
      'missing report',
    ]) {
      const other = make(name);
      assert.equal(other.wire, undefined, name);
      assert.equal('failure' in other.result, name !== 'registered', name);
    }
    for (const [key, value] of Object.entries({ ...scope, GITHUB_SHA: 'b'.repeat(40) })) {
      const mismatch = make('normal', { [key]: key === 'GITHUB_SHA' ? value : undefined });
      assert.equal(mismatch.wire, undefined, key);
    }
  },
);

Then(
  'an unavailable comparison channel preserves the registry refusal and withholds the handoff',
  async function () {
    const box = repository(this);
    const { config, registry, files, report, replay } = make();
    box.write(CONFIG_PATH, read(CONFIG_PATH));
    box.write(config.debt, registry);
    for (const [file, row] of Object.entries(files)) box.write(file, row.source);
    box.commit('arithmetic');
    box.write(config.reports.mutation, report);
    box.write(config.replay!.record, replay);
    const receipt = 'reports/mutation-observation.json';
    const env = { ...scope, GITHUB_SHA: box.rev('HEAD'), GITHUB_OUTPUT: box.path('step-output') };
    const verdict = 'porte de test : registre de dette différent du rapport complet\n';
    const unavailable = 'mutation-full : constat de comparaison indisponible pour Maintain\n';
    const command = ['debt', 'compare'];
    await box.run(command, env);
    assert.equal(box.exitCode, 1);
    assert.equal(box.output, verdict);
    assert.ok(box.exists(receipt));
    // GitHub gives each step its own output. An unavailable channel is an ordinary filesystem error.
    const next = { ...env, GITHUB_RUN_ATTEMPT: '5' };
    const prior = box.read(receipt);
    const workspace = box.workspace();
    const remove = workspace.remove.bind(workspace);
    workspace.remove = (name) => {
      if (name === receipt) throw new Error('test: receipt is busy');
      remove(name);
    };
    const lines: string[] = [];
    assert.equal(
      await runGate(
        ['node', 'main.ts', ...command],
        box.dir,
        { ...next, GITHUB_OUTPUT: box.path('unavailable') },
        { write: (line) => lines.push(line) },
        workspace,
      ),
      1,
    );
    assert.deepEqual(lines, [verdict, unavailable]);
    assert.equal(box.read(receipt), prior);
    assert.equal(box.exists('unavailable'), false);
    await box.run(command, { ...next, GITHUB_OUTPUT: box.path('reports') });
    assert.equal(box.exitCode, 1);
    assert.equal(box.output, verdict + unavailable);
    assert.equal(box.exists(receipt), false);
    // A busy atomic destination must not result in a readable receipt, even with an output digest.
    box.write(receipt + '.' + process.pid + '.tmp', 'busy');
    await box.run(command, { ...next, GITHUB_OUTPUT: box.path('next-output') });
    assert.equal(box.exitCode, 1);
    assert.equal(box.output, verdict + unavailable);
    assert.equal(box.exists(receipt), false);
    assert.match(box.read('next-output'), /^mutation_observation_sha256=[0-9a-f]{64}\n$/);
  },
);

const source = {
  ...scope,
  GITHUB_JOB: 'maintain',
  AOS_MUTATION_RUN: '500',
  AOS_MUTATION_ATTEMPT: '4',
  AOS_MUTATION_ARTIFACT: '115',
  AOS_MUTATION_ARCHIVE: '3'.repeat(64),
  AOS_MUTATION_REPLAY: 'success',
  AOS_MUTATION_COMPARE: 'failure',
  AOS_MUTATION_UPLOAD: 'success',
  AOS_MUTATION_EXPORT: 'success',
  AOS_MUTATION_RESULT: 'failure',
};
const consume = async (env: NodeJS.ProcessEnv) => {
  const run = mkdtempSync(join(tmpdir(), 'full-maintain-'));
  const box = join(run, 'state', 'watch-intents');
  try {
    mkdirSync(join(run, 'state'));
    const lines: string[] = [];
    const write = (line: string) => lines.push(line);
    const code = await runScheduledWatch({
      env: { ...env, ARCHITECT_OS_RUN_DIR: run },
      argv: ['node', 'hosted.ts'],
      stdout: { write },
      stderr: { write },
      cwd: () => ROOT,
    });
    const names = existsSync(box) ? readdirSync(box) : [];
    return { code, lines, names, text: names.length ? readFileSync(join(box, names[0]!), 'utf8') : '' };
  } finally {
    rmSync(run, { recursive: true, force: true });
  }
};
Then('only the same finished job and uploaded reports yield one held mutation intent', async () => {
  const producer = make();
  assert.ok(producer.wire);
  const claims = JSON.parse(producer.wire);
  const inputs = { ...source, AOS_MUTATION_OBSERVATION: producer.wire };
  const held = await consume(inputs);
  assert.equal(held.code, 0, held.lines.join(' '));
  assert.deepEqual(held.names, ['mutation-full.intent.md']);
  assert.deepEqual(held.lines, [
    'record mutation-full failure queue-eligible ' + claims.observedUtcDay + ' run 500 attempt 4\n',
    "queue mutation-full held for the operator's triage: mutation-full.intent.md\n",
  ]);
  assert.match(held.text, /Detected by mutation-full\.yml, job mutation-full, run 500, attempt 4/);
  assert.doesNotMatch(held.text, /math\.ts|const n/);
  for (const field of [
    claims.commit,
    claims.report,
    claims.registry,
    claims.replay,
    claims.fingerprint,
    inputs.AOS_MUTATION_ARCHIVE,
    'archive 115',
    'New survivors: 1.',
  ])
    assert.ok(held.text.includes(field), field);
  const form = parseIntentForm(JSON.parse(read('tools/plan/intent-form.json')));
  assert.throws(() => parseIntent(form, held.text), /INTENT_FIELD_VALUE_NOT_ACCEPTED: Status/);
  assert.ok(parseIntent(form, held.text.replace('Status: draft', 'Status: ready')));
  const reject = async (changes: NodeJS.ProcessEnv) => {
    const checked = await consume({ ...inputs, ...changes });
    assert.deepEqual(checked.names, [], JSON.stringify(changes));
    assert.ok(!checked.lines.some((s) => s.startsWith('queue ')), JSON.stringify(changes));
  };
  for (const [key, value] of Object.entries({
    GITHUB_REPOSITORY: 'owner/elsewhere',
    GITHUB_WORKFLOW_REF: 'cdeust/architect-os/.github/workflows/watch.yml@refs/heads/main',
    GITHUB_JOB: 'other',
    GITHUB_SHA: 'b'.repeat(40),
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    AOS_MUTATION_RUN: '501',
    AOS_MUTATION_ATTEMPT: '3',
    AOS_MUTATION_ARTIFACT: '0',
    AOS_MUTATION_ARCHIVE: '3'.repeat(63),
    AOS_MUTATION_REPLAY: 'failure',
    AOS_MUTATION_COMPARE: 'success',
    AOS_MUTATION_UPLOAD: 'failure',
    AOS_MUTATION_EXPORT: 'failure',
    AOS_MUTATION_RESULT: 'success',
    AOS_MUTATION_OBSERVATION: '{}',
  })) {
    await reject({ [key]: value });
    await reject({ [key]: undefined });
  }
  for (const result of ['cancelled', 'skipped', 'unknown']) await reject({ AOS_MUTATION_RESULT: result });
  for (const [key, value] of Object.entries({
    version: 2,
    workflow: 'watch.yml',
    job: 'advisories',
    run: '501',
    attempt: '3',
    commit: 'c'.repeat(40),
    kind: 'NoCoverage',
    observedUtcDay: '2026-02-29',
    report: 'a',
    registry: 'b',
    replay: 'c',
    fingerprint: 'd',
    added: 0,
    extra: true,
  }))
    await reject({ AOS_MUTATION_OBSERVATION: JSON.stringify({ ...claims, [key]: value }) });
  await reject({ AOS_MUTATION_OBSERVATION: ' '.repeat(1025) + producer.wire });
});
Then('only the unchanged files in the scheduled report export retain their observation', async () => {
  const producer = make();
  assert.ok(producer.wire);
  const claims = JSON.parse(producer.wire);
  const scratch = mkdtempSync(join(tmpdir(), 'full-export-'));
  const output = join(scratch, 'out');
  const files = [
    'mutation-observation.json',
    'mutation/mutation.json',
    'mutation/replay.json',
    'mutation-debt.committed.json',
  ];
  try {
    mkdirSync(join(scratch, 'mutation'));
    for (const name of files) writeFileSync(join(scratch, name), producer.map.get('reports/' + name)!);
    // Each admitted invocation owns a new report directory. Mutate only this arithmetic fixture.
    for (const change of [
      'no option',
      'unchanged',
      ...files,
      'missing',
      'no receipt',
      'wrong digest',
      'previous run',
      'previous attempt',
      'previous commit',
    ]) {
      writeFileSync(output, '');
      const proc: SpawnSyncReturns<string> = spawnSync(
        join(ROOT, 'aos'),
        [
          '--',
          'bash',
          '-ec',
          `
        folder="$ARCHITECT_OS_RUN_DIR/reports"
        mkdir -p "$folder"
        cp -R "$EXAMPLE"/mutation* "$folder/"
        case "$CHANGE" in
          'no option'|'unchanged'|'wrong digest'|'previous run'|'previous attempt'|'previous commit') ;;
          'no receipt') mv "$folder/mutation-observation.json" "$folder/unread.json" ;;
          'missing') mv "$folder/mutation/replay.json" "$folder/unread.json" ;;
          *) printf ' ' >> "$folder/$CHANGE" ;;
        esac
        node tools/test-gate/report-files.mjs publish
      `,
        ],
        {
          cwd: ROOT,
          encoding: 'utf8',
          env: {
            ...process.env,
            ...scope,
            EXAMPLE: scratch,
            CHANGE: change,
            GITHUB_OUTPUT: output,
            GITHUB_SHA: change === 'previous commit' ? 'b'.repeat(40) : scope.GITHUB_SHA,
            GITHUB_RUN_ID: change === 'previous run' ? '501' : scope.GITHUB_RUN_ID,
            GITHUB_RUN_ATTEMPT: change === 'previous attempt' ? '5' : scope.GITHUB_RUN_ATTEMPT,
            AOS_FULL_COMPARISON:
              change === 'no option'
                ? undefined
                : change === 'wrong digest'
                  ? hash('other')
                  : hash(producer.wire + '\n'),
          },
        },
      );
      assert.equal(proc.status, 0, proc.stderr);
      const lines = readFileSync(output, 'utf8').trimEnd().split('\n');
      assert.match(lines[0]!, /^reports=.+\/reports$/);
      assert.deepEqual(
        lines.slice(1),
        change === 'unchanged' ? ['mutation_observation=' + producer.wire] : [],
        change,
      );
      if (change !== 'unchanged') {
        const run = await consume({ ...source, AOS_MUTATION_OBSERVATION: lines[1] });
        assert.deepEqual(run.names, []);
      }
    }
    assert.equal(claims.commit, commit);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

Then('the full mutation consumer depends only on the failed producer and verifies its export', () => {
  const wf = parse(read('.github/workflows/mutation-full.yml'));
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(wf.jobs), ['mutation-full', 'maintain']);
  const producer = wf.jobs['mutation-full'],
    hold = wf.jobs.maintain;
  assert.deepEqual(producer.outputs, {
    run: '${{ github.run_id }}',
    attempt: '${{ github.run_attempt }}',
    replay: '${{ steps.replay.outcome }}',
    compare: '${{ steps.compare.outcome }}',
    export: '${{ steps.exports.outcome }}',
    upload: '${{ steps.archive.outcome }}',
    observation: '${{ steps.exports.outputs.mutation_observation }}',
    artifact: '${{ steps.archive.outputs.artifact-id }}',
    archive: '${{ steps.archive.outputs.artifact-digest }}',
  });
  assert.equal(producer['continue-on-error'], undefined);
  assert.deepEqual(
    producer.steps.slice(-4).map((s: any) => s.id),
    ['replay', 'compare', 'exports', 'archive'],
  );
  const [replay, compare, exp, archive] = producer.steps.slice(-4);
  assert.equal(
    replay.run,
    'sh tools/runtime/gate-job.sh -- node --import tsx tools/test-gate/src/main.ts replay --all',
  );
  assert.equal(
    compare.run,
    'sh tools/runtime/gate-job.sh -- node --import tsx tools/test-gate/src/main.ts debt compare',
  );
  assert.equal(compare.if, 'success() || failure()');
  assert.equal(compare.env.AOS_FULL_REPLAY, '${{ steps.replay.outcome }}');
  assert.equal(exp.env.AOS_FULL_COMPARISON, '${{ steps.compare.outputs.mutation_observation_sha256 }}');
  assert.equal(exp.run, 'sh tools/runtime/gate-job.sh -- node tools/test-gate/report-files.mjs publish');
  assert.equal(archive.with.overwrite, undefined);
  const attempts =
    /^\$\{\{ github\.run_attempt == '1' && '([^']+)' \|\| format\('([^']+)', github\.run_attempt\) \}\}$/.exec(
      archive.with.name,
    );
  assert.ok(attempts, 'a retried upload must not collide with the first artifact');
  const names = [1, 2, 3].map((n) => (n === 1 ? attempts[1] : attempts[2]!.replace('{0}', String(n))));
  assert.deepEqual(names, ['mutation-full-reports', 'mutation-full-reports-2', 'mutation-full-reports-3']);
  assert.equal(archive.with.path, '${{ steps.exports.outputs.reports }}/');
  assert.equal(
    hold.if,
    "${{ !cancelled() && github.event_name == 'schedule' && github.ref == 'refs/heads/main' && github.repository == 'cdeust/architect-os' && needs.mutation-full.result == 'failure' }}",
  );
  assert.deepEqual(hold.needs, ['mutation-full']);
  assert.equal(hold.permissions, undefined);
  assert.equal(hold['continue-on-error'], undefined);
  for (const job of [producer, hold])
    for (const step of job.steps) assert.equal(step['continue-on-error'], undefined);
  const [consumer, verify, publish] = hold.steps.slice(-3);
  assert.ok(consumer.run.includes('node --import tsx tools/watch/src/hosted.ts'));
  assert.equal(consumer.env.AOS_MUTATION_RESULT, '${{ needs.mutation-full.result }}');
  for (const name of Object.keys(producer.outputs))
    assert.equal(
      consumer.env['AOS_MUTATION_' + name.toUpperCase()],
      '${{ needs.mutation-full.outputs.' + name + ' }}',
    );
  assert.equal(verify.if, "${{ success() && steps.hold.outputs.held == 'yes' }}");
  assert.equal(verify.run, exp.run);
  assert.equal(publish.if, "${{ success() && steps.exports.outcome == 'success' }}");
  assert.equal(publish.uses, archive.uses);
  assert.deepEqual(publish.with, {
    name: 'watch-intent-${{ github.run_id }}-${{ github.run_attempt }}',
    path: '${{ steps.exports.outputs.reports }}/mutation-full.intent.md',
    'if-no-files-found': 'error',
  });
});
