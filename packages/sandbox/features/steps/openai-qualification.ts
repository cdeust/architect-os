import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { qualificationManifest, sameCohort } from '../../src/openai-qualification.js';
import { EVIDENCE_MAX_BYTES } from '../../src/specimen-tool.js';
import { sha256 } from '../../src/step-record.js';
import { cohort, qualificationFixture } from './qualification-fixture.js';

const client = 'c'.repeat(64);
const names = [
  'build-anchor:1',
  'build-anchor:2',
  'build-anchor:3',
  'review-anchor:1',
  'review-anchor:2',
  'review-anchor:3',
];
const records = new Map(names.map((name) => [name, 'record ' + name]));
const fixture = () => qualificationFixture(records, client);
const refused = { message: 'ADMIT_SPECIMENS_NOT_HELD' };

Then('the qualification binds each exact record and the pinned GitHub source', async () => {
  const f = fixture();
  const { qualification } = await f.verify();
  const { files, manifest, source } = f;
  const slots = Object.fromEntries([...records].map(([key, raw]) => [key, sha256(raw)]));
  const text = JSON.stringify({ version: 1, cohort, slots }) + '\n';
  assert.equal(manifest, 'native-openai-' + client + '-192.json');
  assert.equal(source, 'native-openai-' + client + '.source.jsonl');
  assert.equal(qualification.runId, 192);
  assert.equal(files.get(manifest), text);
  const pin = { run_id: 192, id: 384, digest: 'sha256:' + 'b'.repeat(64) };
  assert.equal(files.get(source), JSON.stringify(pin) + '\n');
  assert.equal(qualification.digest, sha256(JSON.stringify([sha256(text), pin])));
  const sources = { readEvidence: (file: string) => files.get(file) };
  for (const [slot, raw] of records) {
    assert.equal(qualification.holds(sources, client, cohort, slot, raw), true);
    assert.equal(qualification.holds(sources, client, cohort, slot, raw + ' '), false);
    assert.equal(qualification.holds(sources, client, cohort, 'other', raw), false);
    assert.equal(qualification.holds(sources, client, { ...cohort, run_id: 193 }, slot, raw), false);
    assert.equal(
      qualification.holds(sources, client, { ...cohort, launcher_sha: 'b'.repeat(40) }, slot, raw),
      false,
    );
  }
  // The recorder also compares a prior receipt read directly from JSON in qualify-openai.mjs.
  assert.equal(sameCohort(cohort, JSON.parse(JSON.stringify({ ...cohort, run_attempt: 2 }))), false);
  const slot = 'build-anchor:1';
  for (const name of [manifest, source]) {
    const saved = files.get(name)!;
    files.delete(name);
    assert.equal(qualification.holds(sources, client, cohort, slot, records.get(slot)!), false);
    await assert.rejects(f.verify(), refused);
    files.set(name, saved);
  }
  assert.equal(f.calls.length, 2);
});

Then('the qualification refuses malformed source and manifest bytes before contacting GitHub', async () => {
  const { manifest, source, slots } = fixture();
  const missing = { ...slots };
  delete missing['review-anchor:3'];
  assert.throws(() => qualificationManifest(cohort, missing));
  assert.throws(() => qualificationManifest(cohort, { ...slots, extra: 'c'.repeat(64) }));
  const f = fixture();
  for (const append of [(s: string) => s + '0', (s: string) => '0' + s]) {
    assert.throws(() =>
      qualificationManifest({ ...cohort, launcher_sha: append(cohort.launcher_sha) }, slots),
    );
    assert.throws(() =>
      qualificationManifest(cohort, { ...slots, 'build-anchor:1': append(slots['build-anchor:1']!) }),
    );
    f.files.set(source, JSON.stringify({ run_id: 192, id: 384, digest: append(f.artifact.digest) }) + '\n');
    await assert.rejects(f.verify(), refused);
  }
  f.files.set(source, fixture().files.get(source)!);
  const canonical = f.files.get(manifest)!;
  f.files.set(manifest, JSON.stringify({ version: 1, cohort, slots: missing }));
  await assert.rejects(f.verify(), refused);
  f.files.set(manifest, canonical.trim());
  await assert.rejects(f.verify(), refused);
  assert.deepEqual(f.calls, []);
});

Then('qualification refuses a broken or repeated selection without trying an older archive', async () => {
  const f = fixture();
  const { files, manifest, source, calls } = f;
  const line = files.get(source)!;
  const next = line.replace('"run_id":192', '"run_id":193');
  for (const bad of [
    '',
    '\n',
    line.trimEnd(),
    line + '\n',
    line + ' ',
    line + next.trimEnd(),
    'bad\n' + line,
    ' ' + line,
    line.replace('192', '192.0'),
    line.replace('192', '0'),
    line.replace('192', '-1'),
    line.replace('192', '1.5'),
    line.replace('192', '9007199254740992'),
    line.replace('384', '0'),
    line.replace('384', '1.5'),
    line.replace('384', '9007199254740992'),
    line.replace('{', '{"run_id":191,'),
    line.replace('{', '{"extra":1,'),
    line + line.replace('384', '385'),
    line + next + line,
    // The second manifest is missing. Never fall back to the valid first one.
    line + next,
  ]) {
    files.set(source, bad);
    await assert.rejects(f.verify(), refused);
  }
  // The chosen name must also agree with the cohort in its contents.
  files.set(manifest.replace('-192.json', '-193.json'), files.get(manifest)!);
  await assert.rejects(f.verify(), refused);
  assert.deepEqual(calls, []);
});

Then('the qualification rejects a partial run, a retry or a substituted GitHub artifact', async () => {
  const { manifest, source, slots } = fixture();
  for (const [file, text] of [
    [manifest, qualificationManifest(cohort, { ...slots, 'build-anchor:1': 'c'.repeat(64) })],
    [manifest, qualificationManifest({ ...cohort, launcher_sha: '0'.repeat(40) }, slots)],
    [source, JSON.stringify({ run_id: 192, id: 384, digest: 'sha256:' + '0'.repeat(64) }) + '\n'],
    [source, JSON.stringify({ run_id: 192, id: 384, digest: 'invalid' }) + '\n'],
  ] as const) {
    const changed = fixture();
    changed.files.set(file, text);
    await assert.rejects(changed.verify(), refused);
  }
  const repository = fixture().run.repository;
  for (const change of [
    { id: 193 },
    { run_attempt: 2 },
    { status: 'in_progress' },
    { conclusion: 'failure' },
    { conclusion: 'cancelled' },
    { event: 'pull_request' },
    { path: '.github/workflows/other.yml' },
    { repository: { ...repository, id: 0 }, head_repository: { ...repository, id: 0 } },
    { repository: { ...repository, id: 1.5 }, head_repository: { ...repository, id: 1.5 } },
    { repository: { ...repository, full_name: 'other/architect-os' } },
    { head_repository: { ...repository, full_name: 'other/architect-os' } },
    { head_repository: { ...repository, id: 2 } },
    { head_branch: 'other' },
    { head_sha: 'b'.repeat(40) },
    { actor: { login: 'other' } },
    { triggering_actor: { login: 'other' } },
  ]) {
    const changed = fixture();
    Object.assign(changed.run, change);
    await assert.rejects(changed.verify(), refused);
    assert.equal(changed.calls.length, 1);
  }
  const workflow = fixture().artifact.workflow_run;
  for (const change of [
    { id: 385 },
    { digest: 'sha256:' + '0'.repeat(64) },
    { name: 'openai-specimens-192-1-partial' },
    { expired: true },
    { workflow_run: { ...workflow, id: 193 } },
    { workflow_run: { ...workflow, repository_id: 2 } },
    { workflow_run: { ...workflow, head_repository_id: 2 } },
    { workflow_run: { ...workflow, head_branch: 'other' } },
    { workflow_run: { ...workflow, head_sha: '0'.repeat(40) } },
  ]) {
    const changed = fixture();
    Object.assign(changed.artifact, change);
    await assert.rejects(changed.verify(), refused);
    assert.equal(changed.calls.length, 2);
  }
});

Then('the qualification bounds both GitHub replies and conceals transport errors', async () => {
  const f = fixture();
  const runText = JSON.stringify(f.run);
  const atLimit = runText.padEnd(EVIDENCE_MAX_BYTES);
  const serveRun = (response: Response) =>
    f.verify(async (url) => (String(url).endsWith('/runs/192') ? response : Response.json(f.artifact)));
  await serveRun(new Response(atLimit));
  const failed = new Response(runText, { status: 502 });
  await assert.rejects(serveRun(failed), refused);
  assert.equal(failed.bodyUsed, true);
  // A replacement character could leave valid JSON with an otherwise acceptable run.
  const bytes = Buffer.from(JSON.stringify({ ...f.run, extra: '?' }));
  bytes[bytes.indexOf('?')] = 0xff;
  await assert.rejects(serveRun(new Response(bytes)), refused);
  await assert.rejects(serveRun(new Response(atLimit + ' ')), refused);
  await assert.rejects(
    f.verify(async (url) =>
      String(url).endsWith('/runs/192')
        ? Response.json(f.run)
        : new Response(JSON.stringify(f.artifact).padEnd(EVIDENCE_MAX_BYTES) + ' '),
    ),
    refused,
  );
  for (const failure of [
    () => new Response(null),
    () => new Response('{'),
    () => new Response('', { status: 404 }),
    () => {
      throw Error('private diagnostic');
    },
  ])
    await assert.rejects(
      fixture().verify(async () => failure()),
      refused,
    );
});
